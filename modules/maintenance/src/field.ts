// Saisie sans réseau (§9.6, mission 3.8) : ce que le téléphone garde de la maintenance, et ce qu'une personne tranche.
// Un changement d'état fait sur une version dépassée n'est jamais appliqué tout seul ; deux personnes qui signalent la
// même panne sont gardées toutes les deux. Rien ne se perd, rien ne s'écrase.
import type {
  DefectDoubleVerdict,
  FieldConflictOutcome,
  FieldResponse,
  ToSettleResponse,
} from '@nexttransit/contracts';
import { recordProcessing, sql, type DefectStatus, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  type AssetId,
  type DefectDoubleId,
  type DefectId,
  type FieldConflictId,
  type MembershipId,
  type OrgNodeId,
} from '@nexttransit/domain';
import { randomUUID } from 'node:crypto';
import { refuse, translated, type Caller, type Reader } from './caller.js';
import { rejectDefect } from './defects.js';
import { openDowntime } from './downtimes.js';
import { targetOf } from './places.js';
import { pastInstant } from './values.js';
import { moveWorkOrder, movesWithoutReason } from './work-orders.js';

// ————— Ce que le téléphone garde —————

type Field = Pick<FieldResponse, 'points' | 'workOrders'>;
export interface FieldAsset {
  stopVersion: string;
  stoppedSince: Date | null;
  openDefects: FieldResponse['assets'][number]['openDefects'];
}

/** L'état des arrêts et les anomalies ouvertes de ces équipements. Sans description ni nom : un téléphone se perd. */
export async function fieldAssets(transaction: TenantTransaction, assetIds: readonly AssetId[]): Promise<Map<AssetId, FieldAsset>> {
  const { rows } = await sql<{ id: AssetId; stop_version: string; stopped_since: string | null; defects: FieldAsset['openDefects'] }>`
    SELECT a.id, s.version AS stop_version, s.since AS stopped_since,
      coalesce((SELECT json_agg(json_build_object('id', d.id, 'severity', d.severity, 'systemCode', d.system_code,
          'observedAt', d.observed_at) ORDER BY d.observed_at DESC)
        FROM maintenance.defect d
        WHERE d.asset_id = a.id AND d.status IN ('REPORTED', 'TRIAGED', 'LINKED')), '[]') AS defects
    FROM unnest(${assetIds}::uuid[]) AS a (id)
    CROSS JOIN LATERAL (
      SELECT count(*) || '/' || count(e.ended_at) AS version, max(e.started_at) FILTER (WHERE e.ended_at IS NULL) AS since
      FROM maintenance.downtime_event e WHERE e.asset_id = a.id
    ) s`.execute(transaction);
  return new Map(
    rows.map(({ id, stop_version, stopped_since, defects }) => [
      id,
      { stopVersion: stop_version, stoppedSince: stopped_since === null ? null : new Date(stopped_since), openDefects: defects },
    ]),
  );
}

/** Les ordres que la personne peut faire avancer, et les points de mesure des classes ; `limit` borne les ordres. */
export async function fieldWork(
  transaction: TenantTransaction,
  reader: Reader,
  { limit }: { limit: number },
): Promise<Field> {
  const orders = await sql<Field['workOrders'][number]>`
    SELECT o.id, o.asset_id AS "assetId", o.number, o.kind, o.status, o.description, o.no_parts_reason IS NOT NULL AS "noParts",
      (SELECT count(*)::integer FROM maintenance.work_order_transition t WHERE t.work_order_id = o.id) AS step
    FROM maintenance.work_order o
    JOIN assets.asset a ON a.tenant_id = o.tenant_id AND a.id = o.asset_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE o.status IN ('APPROVED', 'WAITING_PARTS', 'IN_PROGRESS') AND e.org_node_id IN ${reader.visibleNodes('work_order.execute')}
    ORDER BY o.number DESC
    LIMIT ${limit}`.execute(transaction);
  const points = await sql<Field['points'][number]>`
    SELECT p.id, p.class_id AS "classId", p.system_code AS "systemCode", p.name, p.position, p.method, p.unit_code AS "unitCode"
    FROM maintenance.measurement_point p WHERE p.retired_at IS NULL
    ORDER BY lower(p.name), lower(coalesce(p.position, '')), p.id`.execute(transaction);
  return { workOrders: orders.rows, points: points.rows };
}

// ————— À trancher —————

/** Les noms de ceux qui ont saisi sont montrés : leur lecture s'inscrit au carnet (loi 18-07). */
const recordAuthors = (transaction: TenantTransaction, { self }: Reader, authors: readonly MembershipId[]) =>
  recordProcessing(transaction, {
    operation: 'READ',
    purpose: 'field_entry_follow_up',
    subjectType: 'membership',
    subjectIds: [...new Set(authors)].filter((id) => id !== self),
  });

/** Qui peut joindre une photo depuis le terrain : une panne qu'il signale, un ordre qu'il fait, sur un site au moins. */
export async function demandFieldFiles(transaction: TenantTransaction, reader: Reader): Promise<void> {
  const { rows } = await sql<{ allowed: boolean }>`
    SELECT EXISTS ${reader.visibleNodes('defect.report')} OR EXISTS ${reader.visibleNodes('work_order.execute')} AS allowed`.execute(transaction);
  if (rows[0]?.allowed !== true) throw new AccessDenied();
}

const nameOf = (member: string) => sql`(SELECT m.display_name FROM iam.tenant_member_view m
  WHERE m.membership_id = ${sql.ref(member)} AND m.status = 'ACTIVE')`;
/** Une anomalie qui se rejette encore : ni traitée par un ordre, ni close. */
const rejectable: readonly DefectStatus[] = ['REPORTED', 'TRIAGED'];

type Conflict = ToSettleResponse['conflicts'][number];
type Double = ToSettleResponse['doubles'][number];
const iso = (value: string | null) => (value === null ? null : new Date(value).toISOString());

/** Ce qui attend un choix sur les équipements que la personne lit, le plus ancien d'abord. */
export async function listToSettle(
  transaction: TenantTransaction,
  reader: Reader,
  { assetId, limit }: { assetId: AssetId | null; limit: number },
): Promise<ToSettleResponse> {
  const place = sql`JOIN assets.asset a ON a.tenant_id = x.tenant_id AND a.id = x.asset_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id`;
  const visible = sql`e.org_node_id IN ${reader.visibleNodes('asset.read')} ${assetId === null ? sql`` : sql`AND a.id = ${assetId}`}`;
  const conflicts = await sql<Omit<Conflict, 'canSettle'> & { site: OrgNodeId; author: MembershipId }>`
    SELECT x.id, x.kind, x.asset_id AS "assetId", a.internal_code AS "assetCode", e.org_node_id AS site, x.reported_by AS author,
      x.happened_at AS "happenedAt", x.time_doubtful AS "timeDoubtful", x.reported_at AS "reportedAt", ${nameOf('x.reported_by')} AS "reportedBy",
      CASE WHEN x.kind = 'STOP' THEN (SELECT json_build_object('defectId', d.id, 'description', d.description,
          'stoppedSince', s.since, 'lastStoppedAt', s.started, 'lastReleasedAt', s.ended)
        FROM maintenance.defect d CROSS JOIN LATERAL (
          SELECT max(t.started_at) FILTER (WHERE t.ended_at IS NULL) AS since, max(t.started_at) AS started, max(t.ended_at) AS ended
          FROM maintenance.downtime_event t WHERE t.tenant_id = x.tenant_id AND t.asset_id = x.asset_id
        ) s WHERE d.tenant_id = x.tenant_id AND d.id = x.defect_id) END AS stop,
      CASE WHEN x.kind = 'WORK_ORDER_STATUS' THEN (SELECT json_build_object('id', o.id, 'number', o.number,
          'requested', x.requested_status, 'seen', x.seen_status, 'found', x.found_status, 'status', o.status)
        FROM maintenance.work_order o WHERE o.tenant_id = x.tenant_id AND o.id = x.work_order_id) END AS "workOrder"
    FROM maintenance.field_conflict x ${place}
    WHERE x.outcome IS NULL AND ${visible}
    ORDER BY x.reported_at, x.id LIMIT ${limit + 1}`.execute(transaction);
  const one = (alias: string) => sql`json_build_object('id', ${sql.ref(`${alias}.id`)}, 'severity', ${sql.ref(`${alias}.severity`)},
    'status', ${sql.ref(`${alias}.status`)}, 'systemCode', ${sql.ref(`${alias}.system_code`)}, 'description', ${sql.ref(`${alias}.description`)},
    'observedAt', ${sql.ref(`${alias}.observed_at`)}, 'reportedAt', ${sql.ref(`${alias}.reported_at`)}, 'reportedBy', ${nameOf(`${alias}.reported_by`)})`;
  const doubles = await sql<Omit<Double, 'canSettle'> & { site: OrgNodeId; authors: MembershipId[] }>`
    SELECT x.id, x.asset_id AS "assetId", a.internal_code AS "assetCode", e.org_node_id AS site,
      json_build_array(d.reported_by, o.reported_by) AS authors, ${one('d')} AS defect, ${one('o')} AS other
    FROM maintenance.defect_double x ${place}
    JOIN maintenance.defect d ON d.tenant_id = x.tenant_id AND d.id = x.defect_id
    JOIN maintenance.defect o ON o.tenant_id = x.tenant_id AND o.id = x.other_id
    WHERE x.verdict IS NULL AND ${visible}
      -- Rejetée, résolue ou déjà en réparation des deux côtés : il n'y a plus rien à choisir.
      AND d.status IN ('REPORTED', 'TRIAGED', 'LINKED') AND o.status IN ('REPORTED', 'TRIAGED', 'LINKED')
      AND NOT (d.status = 'LINKED' AND o.status = 'LINKED')
    ORDER BY x.detected_at, x.id LIMIT ${limit + 1}`.execute(transaction);
  await recordAuthors(transaction, reader, [
    ...conflicts.rows.map(({ author }) => author),
    ...doubles.rows.flatMap(({ authors }) => authors),
  ]);
  const settles = async (kind: Conflict['kind'], site: OrgNodeId) =>
    kind === 'STOP'
      ? reader.can('downtime.declare', site)
      : (await reader.can('work_order.execute', site)) || (await reader.can('work_order.manage', site));
  const dated = (defect: Double['defect']) => ({
    ...defect,
    observedAt: new Date(defect.observedAt).toISOString(),
    reportedAt: new Date(defect.reportedAt).toISOString(),
  });
  const result: ToSettleResponse = {
    conflicts: [],
    doubles: [],
    truncated: conflicts.rows.length > limit || doubles.rows.length > limit,
  };
  for (const conflict of conflicts.rows.slice(0, limit)) {
    const { id, assetId, assetCode, kind, reportedBy, timeDoubtful, workOrder } = conflict;
    result.conflicts.push({
      ...{ id, assetId, assetCode, kind, reportedBy, timeDoubtful },
      workOrder: workOrder && { ...workOrder, canApply: movesWithoutReason(workOrder.status, workOrder.requested) },
      happenedAt: new Date(conflict.happenedAt).toISOString(),
      reportedAt: new Date(conflict.reportedAt).toISOString(),
      stop: conflict.stop && {
        ...conflict.stop,
        stoppedSince: iso(conflict.stop.stoppedSince),
        lastStoppedAt: iso(conflict.stop.lastStoppedAt),
        lastReleasedAt: iso(conflict.stop.lastReleasedAt),
      },
      canSettle: await settles(kind, conflict.site),
    });
  }
  for (const { id, assetId, assetCode, defect, other, site } of doubles.rows.slice(0, limit)) {
    const canSettle = await reader.can('defect.triage', site);
    result.doubles.push({ id, assetId, assetCode, defect: dated(defect), other: dated(other), canSettle });
  }
  return result;
}

const settleRefusals = { to_settle_done: 'maintenance.already_settled' } as const;

/** Applique la version du terrain, ou garde la situation trouvée. Le choix est signé et définitif. */
export async function settleConflict(
  transaction: TenantTransaction,
  caller: Caller,
  { conflictId, outcome, startedAt }: { conflictId: FieldConflictId; outcome: FieldConflictOutcome; startedAt: Date | null },
): Promise<void> {
  const found = await transaction
    .selectFrom('maintenance.field_conflict')
    .selectAll()
    .where('id', '=', conflictId)
    .forNoKeyUpdate()
    .executeTakeFirst();
  if (!found) throw new AccessDenied();
  const target = await targetOf(transaction, found.asset_id);
  const may =
    found.kind === 'STOP'
      ? await caller.can('downtime.declare', target.site)
      : (await caller.can('work_order.execute', target.site)) || (await caller.can('work_order.manage', target.site));
  if (!may) throw new AccessDenied();
  if (found.outcome !== null) refuse('maintenance.already_settled');
  if (outcome === 'APPLIED') {
    if (found.defect_id !== null) {
      const { status } = await transaction
        .selectFrom('maintenance.defect')
        .select('status')
        .where('id', '=', found.defect_id)
        .executeTakeFirstOrThrow();
      if (status === 'REJECTED' || status === 'RESOLVED') refuse('maintenance.defect_closed');
      const stop = { cause: 'BREAKDOWN', startedAt: startedAt ? pastInstant(startedAt) : found.happened_at, plannedEndAt: null } as const;
      await openDowntime(transaction, caller, target, { ...stop, defectId: found.defect_id }, randomUUID());
    }
    if (found.work_order_id !== null && found.requested_status !== null) {
      const order = await transaction
        .selectFrom('maintenance.work_order')
        .select('status')
        .where('id', '=', found.work_order_id)
        .forNoKeyUpdate()
        .executeTakeFirstOrThrow();
      if (order.status !== found.requested_status) {
        await moveWorkOrder(transaction, caller, { workOrderId: found.work_order_id, to: found.requested_status });
      }
    }
  }
  await translated(
    () =>
      transaction
        .updateTable('maintenance.field_conflict')
        .set({ outcome, settled_by: caller.membershipId })
        .where('id', '=', conflictId)
        .execute(),
    settleRefusals,
  );
}

/**
 * Dit si deux anomalies racontent la même panne. Même panne : une seule reste, l'autre est rejetée avec le motif. Celle
 * qu'un ordre traite, ou qui tient l'équipement à l'arrêt, est gardée ; sinon, la première arrivée.
 */
export async function settleDouble(
  transaction: TenantTransaction,
  caller: Caller,
  { doubleId, verdict, reason }: { doubleId: DefectDoubleId; verdict: DefectDoubleVerdict; reason: string | null },
): Promise<void> {
  const pair = await transaction
    .selectFrom('maintenance.defect_double')
    .selectAll()
    .where('id', '=', doubleId)
    .forNoKeyUpdate()
    .executeTakeFirst();
  if (!pair) throw new AccessDenied();
  const target = await targetOf(transaction, pair.asset_id);
  if (!(await caller.can('defect.triage', target.site))) throw new AccessDenied();
  if (pair.verdict !== null) refuse('maintenance.already_settled');
  if (verdict === 'SAME') await rejectDefect(transaction, caller, { defectId: await toReject(transaction, pair), reason: reason ?? '' });
  await translated(
    () =>
      transaction
        .updateTable('maintenance.defect_double')
        .set({ verdict, settled_by: caller.membershipId })
        .where('id', '=', doubleId)
        .execute(),
    settleRefusals,
  );
}

async function toReject(transaction: TenantTransaction, pair: { defect_id: DefectId; other_id: DefectId }): Promise<DefectId> {
  const both = await transaction
    .selectFrom('maintenance.defect as d')
    .select(['d.id', 'd.status'])
    .select(
      sql<boolean>`EXISTS (SELECT FROM maintenance.downtime_event s
        WHERE s.tenant_id = d.tenant_id AND s.defect_id = d.id AND s.ended_at IS NULL)`.as('stops'),
    )
    .where('d.id', 'in', [pair.defect_id, pair.other_id])
    .orderBy('d.id')
    .forNoKeyUpdate('d')
    .execute();
  const closed: readonly DefectStatus[] = ['REJECTED', 'RESOLVED'];
  if (both.some(({ status }) => closed.includes(status))) refuse('maintenance.defect_closed');
  const free = both.filter(({ status }) => rejectable.includes(status));
  // La dernière arrivée d'abord ; celle qui tient l'arrêt seulement s'il n'y a pas d'autre choix.
  const [chosen] = free.sort((one, other) => Number(one.stops) - Number(other.stops) || Number(other.id === pair.defect_id) - Number(one.id === pair.defect_id));
  return chosen?.id ?? refuse('maintenance.defect_closed');
}
