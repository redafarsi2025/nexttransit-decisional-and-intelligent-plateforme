// Anomalies (§21, annexe D « Anomalie », M-06) : signalées par une personne, sans télématique, puis triées ou
// rejetées avec motif. Le déclarant ne baisse jamais la gravité ; une baisse ou un rejet se justifie toujours.
// Ces règles sont tenues par la base ; le module refuse d'abord avec un code clair.
import type { StopOutcome } from '@nexttransit/contracts';
import { activeTenant, sql, type DefectSeverity, type DefectStatus, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type AssetId, type DefectId, type DowntimeEventId, type WorkOrderId } from '@nexttransit/domain';
import { randomUUID } from 'node:crypto';
import { refuse, translated, type Caller, type Reader } from './caller.js';
import { openDowntime } from './downtimes.js';
import { recordMaintenanceEvent } from './outbox.js';
import { targetOf, type Target } from './places.js';
import { systemRefusals } from './systems.js';
import { description, pastInstant, reason } from './values.js';

const rank: Record<DefectSeverity, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };

export interface NewDefect {
  assetId: AssetId;
  severity: DefectSeverity;
  /** Système touché, de la liste commune ; absent : non précisé. */
  systemCode?: string | null | undefined;
  description: string;
  observedAt: Date;
  /** Déclarer aussi l'actif immobilisé (panne), depuis l'heure où l'anomalie a été vue. */
  immobilize: boolean;
  /** Saisie sans réseau : la version des arrêts que la personne voyait, et l'heure de son geste. Absent : en ligne. */
  field?: { seenStop: string; happenedAt: Date; timeDoubtful: boolean } | undefined;
}

export interface ReportedDefect {
  defectId: DefectId;
  downtimeId: DowntimeEventId | null;
  stop: StopOutcome | null;
  maybeDouble: boolean;
}

/** Signale une anomalie (`defect.report`) ; avec `immobilize`, déclare la panne (`downtime.declare`). */
export async function reportDefect(transaction: TenantTransaction, caller: Caller, defect: NewDefect): Promise<ReportedDefect> {
  const target = await targetOf(transaction, defect.assetId);
  if (!(await caller.can('defect.report', target.site))) throw new AccessDenied();
  if (defect.immobilize && !(await caller.can('downtime.declare', target.site))) throw new AccessDenied();
  if (target.lifecycle === 'RETIRED') refuse('maintenance.asset_retired');
  const observedAt = pastInstant(defect.observedAt);
  const systemCode = defect.systemCode ?? null;
  // Les signalements et les arrêts d'un même actif se suivent : deux personnes au même moment se voient.
  await sql`SELECT pg_advisory_xact_lock(hashtextextended('maintenance.downtime_event:' || ${target.id}, 0))`.execute(transaction);
  const row = await translated(
    () =>
      transaction
        .insertInto('maintenance.defect')
        .values({
          tenant_id: activeTenant,
          asset_id: target.id,
          reported_severity: defect.severity,
          severity: defect.severity,
          system_code: systemCode,
          description: description(defect.description),
          observed_at: observedAt,
          reported_by: caller.membershipId,
        })
        .returning(['id', 'reported_at', 'version'])
        .executeTakeFirstOrThrow(),
    { ...systemRefusals, defect_asset_retired: 'maintenance.asset_retired', defect_future: 'maintenance.date_future' },
  );
  const correlationId = randomUUID();
  await recordMaintenanceEvent(transaction, {
    type: 'DefectReported',
    aggregateType: 'defect',
    aggregateId: row.id,
    aggregateVersion: row.version,
    payload: { assetId: target.id, severity: defect.severity, systemCode, reportedAt: row.reported_at.toISOString() },
    occurredAt: observedAt,
    actor: caller.userId,
    target,
    channel: caller.channel,
    correlationId,
  });
  const maybeDouble = await flagDoubles(transaction, caller, { defectId: row.id, assetId: target.id, systemCode });
  if (!defect.immobilize) return { defectId: row.id, downtimeId: null, stop: null, maybeDouble };
  const stop = defect.field ? await stopAsSeen(transaction, caller, target, { defectId: row.id, ...defect.field }) : 'STARTED';
  if (stop !== 'STARTED') return { defectId: row.id, downtimeId: null, stop, maybeDouble };
  const downtimeId = await openDowntime(
    transaction,
    caller,
    target,
    // La panne commence quand l'actif est déclaré indisponible (ARB-38), pas à l'heure constatée : un actif vu
    // défaillant le matin et immobilisé le soir a servi entre-temps. Sans réseau, c'est l'heure du geste sur le terrain.
    { cause: 'BREAKDOWN', startedAt: defect.field?.happenedAt ?? row.reported_at, plannedEndAt: null, defectId: row.id },
    correlationId,
  );
  return { defectId: row.id, downtimeId, stop, maybeDouble };
}

/**
 * Le même équipement, le même système, une autre personne, et une anomalie encore ouverte : peut-être la même panne
 * (HYPOTHÈSE, à confirmer par Akram). Les deux restent, une personne tranche.
 */
async function flagDoubles(
  transaction: TenantTransaction,
  caller: Caller,
  { defectId, assetId, systemCode }: { defectId: DefectId; assetId: AssetId; systemCode: string | null },
): Promise<boolean> {
  const others = await transaction
    .selectFrom('maintenance.defect')
    .select('id')
    .where('asset_id', '=', assetId)
    .where('id', '<>', defectId)
    .where('reported_by', '<>', caller.membershipId)
    .where('status', 'in', ['REPORTED', 'TRIAGED', 'LINKED'])
    .where('system_code', 'is not distinct from', systemCode)
    .execute();
  if (others.length === 0) return false;
  await transaction
    .insertInto('maintenance.defect_double')
    .values(others.map(({ id }) => ({ tenant_id: activeTenant, asset_id: assetId, defect_id: defectId, other_id: id })))
    .execute();
  return true;
}

/** L'arrêt demandé sans réseau : à ouvrir si rien n'a changé depuis, déjà en cours, ou à trancher. */
async function stopAsSeen(
  transaction: TenantTransaction,
  caller: Caller,
  target: Target,
  { defectId, seenStop, happenedAt, timeDoubtful }: { defectId: DefectId; seenStop: string; happenedAt: Date; timeDoubtful: boolean },
): Promise<StopOutcome> {
  const { version, stopped, overlaps } = await transaction
    .selectFrom('maintenance.downtime_event')
    .select(sql<string>`count(*) || '/' || count(ended_at)`.as('version'))
    .select(sql<boolean>`coalesce(bool_or(ended_at IS NULL), false)`.as('stopped'))
    .select(sql<boolean>`coalesce(bool_or(ended_at > ${happenedAt}), false)`.as('overlaps'))
    .where('asset_id', '=', target.id)
    .executeTakeFirstOrThrow();
  if (stopped) return 'ALREADY';
  // Le début d'un arrêt ne se corrige plus : une heure douteuse passe d'abord par une personne.
  if (version === seenStop && !overlaps && !timeDoubtful) return 'STARTED';
  await transaction
    .insertInto('maintenance.field_conflict')
    .values({
      tenant_id: activeTenant,
      kind: 'STOP',
      asset_id: target.id,
      defect_id: defectId,
      work_order_id: null,
      requested_status: null,
      seen_status: null,
      found_status: null,
      happened_at: happenedAt,
      time_doubtful: timeDoubtful,
      reported_by: caller.membershipId,
    })
    .execute();
  return 'TO_SETTLE';
}

const changeRefusals = {
  ...systemRefusals,
  defect_closed: 'maintenance.defect_closed',
  defect_transition: 'maintenance.defect_closed',
  defect_reporter_lowers: 'maintenance.reporter_lowers',
  defect_transition_justified: 'maintenance.reason_required',
} as const;

/** L'anomalie, verrouillée pour le changement, et son actif ; refus d'accès sans `defect.triage` sur son site. */
async function forChange(transaction: TenantTransaction, caller: Caller, defectId: DefectId) {
  const found = await transaction
    .selectFrom('maintenance.defect')
    .select(['asset_id', 'severity', 'system_code', 'status', 'reported_by'])
    .where('id', '=', defectId)
    .forNoKeyUpdate()
    .executeTakeFirst();
  if (!found) throw new AccessDenied();
  const target = await targetOf(transaction, found.asset_id);
  if (!(await caller.can('defect.triage', target.site))) throw new AccessDenied();
  if (found.status !== 'REPORTED' && found.status !== 'TRIAGED') refuse('maintenance.defect_closed');
  return { ...found, target };
}

/** L'heure du tri, toujours posée par la base ; une heure absente n'est jamais remplacée par une autre. */
function triagedAt(at: Date | null): Date {
  if (at === null) throw new Error('maintenance.defect.triaged_at absent après un tri');
  return at;
}

export interface Triage {
  defectId: DefectId;
  severity: DefectSeverity;
  /** Obligatoire pour baisser la gravité. */
  reason?: string | null;
  /** Système touché ; absent : inchangé, `null` : non précisé. */
  systemCode?: string | null | undefined;
}

/** Trie une anomalie : confirme ou change sa gravité et son système (`defect.triage`). */
export async function triageDefect(transaction: TenantTransaction, caller: Caller, triage: Triage): Promise<void> {
  const defect = await forChange(transaction, caller, triage.defectId);
  const why = reason(triage.reason);
  const systemCode = triage.systemCode === undefined ? defect.system_code : triage.systemCode;
  if (defect.status === 'TRIAGED' && defect.severity === triage.severity && defect.system_code === systemCode) refuse('maintenance.nothing_changed');
  if (rank[triage.severity] < rank[defect.severity]) {
    if (defect.reported_by === caller.membershipId) refuse('maintenance.reporter_lowers');
    if (why === null) refuse('maintenance.reason_required');
  }
  const row = await translated(
    () =>
      transaction
        .updateTable('maintenance.defect')
        .set({
          severity: triage.severity,
          system_code: systemCode,
          status: 'TRIAGED',
          triaged_by: caller.membershipId,
          triage_reason: why,
        })
        .where('id', '=', triage.defectId)
        .returning(['version', 'triaged_at'])
        .executeTakeFirstOrThrow(),
    changeRefusals,
  );
  await recordMaintenanceEvent(transaction, {
    type: 'DefectTriaged',
    aggregateType: 'defect',
    aggregateId: triage.defectId,
    aggregateVersion: row.version,
    payload: { assetId: defect.target.id, fromSeverity: defect.severity, toSeverity: triage.severity },
    occurredAt: triagedAt(row.triaged_at),
    actor: caller.userId,
    target: defect.target,
    channel: caller.channel,
    correlationId: randomUUID(),
  });
}

/** Rejette une anomalie, avec son motif (`defect.triage`). Un rejet est définitif. */
export async function rejectDefect(
  transaction: TenantTransaction,
  caller: Caller,
  { defectId, reason: text }: { defectId: DefectId; reason: string },
): Promise<void> {
  const defect = await forChange(transaction, caller, defectId);
  const why = reason(text) ?? refuse('maintenance.reason_required');
  const row = await translated(
    () =>
      transaction
        .updateTable('maintenance.defect')
        .set({ status: 'REJECTED', triaged_by: caller.membershipId, rejection_reason: why })
        .where('id', '=', defectId)
        .returning(['version', 'triaged_at'])
        .executeTakeFirstOrThrow(),
    changeRefusals,
  );
  await recordMaintenanceEvent(transaction, {
    type: 'DefectRejected',
    aggregateType: 'defect',
    aggregateId: defectId,
    aggregateVersion: row.version,
    payload: { assetId: defect.target.id, severity: defect.severity },
    occurredAt: triagedAt(row.triaged_at),
    actor: caller.userId,
    target: defect.target,
    channel: caller.channel,
    correlationId: randomUUID(),
  });
}

export interface DefectChange {
  fromStatus: DefectStatus;
  toStatus: DefectStatus;
  fromSeverity: DefectSeverity;
  toSeverity: DefectSeverity;
  fromSystemCode: string | null;
  toSystemCode: string | null;
  at: Date;
  reason: string | null;
}

export interface DefectSummary {
  id: DefectId;
  assetId: AssetId;
  severity: DefectSeverity;
  reportedSeverity: DefectSeverity;
  status: DefectStatus;
  systemCode: string | null;
  description: string;
  observedAt: Date;
  reportedAt: Date;
  reportedByMe: boolean;
  rejectionReason: string | null;
  workOrderId: WorkOrderId | null;
  history: DefectChange[];
}

/** Anomalies d'un actif, de la plus récente à la plus ancienne, avec leur historique. Lire l'actif suffit. */
export async function listDefects(
  transaction: TenantTransaction,
  reader: Reader,
  assetId: AssetId,
  { limit }: { limit: number },
): Promise<DefectSummary[]> {
  const rows = await transaction
    .selectFrom('maintenance.defect as d')
    .innerJoin('assets.asset as a', (join) => join.onRef('a.tenant_id', '=', 'd.tenant_id').onRef('a.id', '=', 'd.asset_id'))
    .innerJoin('org.operational_entity as e', (join) =>
      join.onRef('e.tenant_id', '=', 'a.tenant_id').onRef('e.id', '=', 'a.entity_id'),
    )
    .select(['d.id', 'd.asset_id', 'd.severity', 'd.reported_severity', 'd.status', 'd.system_code', 'd.description'])
    .select(['d.observed_at', 'd.reported_at', 'd.reported_by', 'd.rejection_reason', 'd.work_order_id'])
    .where('d.asset_id', '=', assetId)
    .where('e.org_node_id', 'in', reader.visibleNodes('asset.read'))
    .orderBy('d.reported_at', 'desc')
    .orderBy('d.id', 'desc')
    .limit(limit)
    .execute();
  const ids = rows.map(({ id }) => id);
  const changes =
    ids.length === 0
      ? []
      : await transaction
          .selectFrom('maintenance.defect_transition')
          .select(['defect_id', 'from_status', 'to_status', 'from_severity', 'to_severity', 'at', 'reason'])
          .select(['from_system_code', 'to_system_code'])
          .where('defect_id', 'in', ids)
          .orderBy('at')
          .orderBy('id')
          .execute();
  return rows.map((row) => ({
    id: row.id,
    assetId: row.asset_id,
    severity: row.severity,
    reportedSeverity: row.reported_severity,
    status: row.status,
    systemCode: row.system_code,
    description: row.description,
    observedAt: row.observed_at,
    reportedAt: row.reported_at,
    reportedByMe: row.reported_by === reader.self,
    rejectionReason: row.rejection_reason,
    workOrderId: row.work_order_id,
    history: changes
      .filter(({ defect_id }) => defect_id === row.id)
      .map((change) => ({
        fromStatus: change.from_status,
        toStatus: change.to_status,
        fromSeverity: change.from_severity,
        toSeverity: change.to_severity,
        fromSystemCode: change.from_system_code,
        toSystemCode: change.to_system_code,
        at: change.at,
        reason: change.reason,
      })),
  }));
}
