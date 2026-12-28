// Immobilisations (§11.6, ARB-30) : une personne déclare un actif indisponible, daté, avec son motif, puis le remet
// en service. Une seule période ouverte par actif, sans chevauchement : la base le tient. La disponibilité et
// FL-01, FL-02 se calculent à partir de ces périodes (mission 2.6).
import { activeTenant, sql, type DowntimeCause, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type AssetId, type DefectId, type DowntimeEventId } from '@nexttransit/domain';
import { randomUUID } from 'node:crypto';
import { refuse, translated, type Caller, type Reader } from './caller.js';
import { recordMaintenanceEvent } from './outbox.js';
import { targetOf, type Target } from './places.js';
import { pastInstant, reason } from './values.js';

const startRefusals = {
  downtime_event_open: 'maintenance.downtime_open',
  downtime_event_open_key: 'maintenance.downtime_open',
  downtime_event_overlap: 'maintenance.downtime_overlap',
  downtime_event_reason: 'maintenance.reason_required',
  downtime_event_asset_retired: 'maintenance.asset_retired',
  downtime_event_future: 'maintenance.date_future',
  downtime_event_planned_order_check: 'maintenance.planned_end_before_start',
} as const;

export interface NewDowntime {
  assetId: AssetId;
  cause: DowntimeCause;
  startedAt: Date;
  /** Obligatoire pour un arrêt planifié ; absent pour une panne. */
  plannedEndAt: Date | null;
  note?: string | null;
}

/**
 * Écrit une période ouverte, après les contrôles de droits faits par l'appelant. Une heure saisie passe d'abord par
 * `pastInstant` ; celle que la base vient de poser n'y passe pas : si l'horloge de la base avance un peu sur celle de
 * l'application, elle semblerait future. La base refuse aussi un début futur, selon sa propre horloge.
 */
export async function openDowntime(
  transaction: TenantTransaction,
  caller: Caller,
  target: Target,
  downtime: Omit<NewDowntime, 'assetId'> & { defectId: DefectId | null },
  correlationId: string,
): Promise<DowntimeEventId> {
  const planned = downtime.cause !== 'BREAKDOWN';
  if (planned && downtime.plannedEndAt === null) refuse('maintenance.planned_end_required');
  if (!planned && downtime.plannedEndAt !== null) refuse('maintenance.planned_end_forbidden');
  const { startedAt } = downtime;
  if (downtime.plannedEndAt !== null) {
    if (Number.isNaN(downtime.plannedEndAt.getTime())) refuse('maintenance.date_invalid');
    if (downtime.plannedEndAt.getTime() <= startedAt.getTime()) refuse('maintenance.planned_end_before_start');
  }
  if (target.lifecycle === 'RETIRED') refuse('maintenance.asset_retired');
  // §11.6 : une déclaration manuelle porte son motif ; celle qui naît d'une anomalie a l'anomalie pour motif.
  const note = reason(downtime.note);
  if (downtime.defectId === null && note === null) refuse('maintenance.reason_required');
  const row = await translated(
    () =>
      transaction
        .insertInto('maintenance.downtime_event')
        .values({
          tenant_id: activeTenant,
          asset_id: target.id,
          cause: downtime.cause,
          started_at: startedAt,
          planned_end_at: downtime.plannedEndAt,
          defect_id: downtime.defectId,
          note,
          declared_by: caller.membershipId,
        })
        .returning(['id', 'planned', 'started_at', 'planned_end_at', 'version'])
        .executeTakeFirstOrThrow(),
    startRefusals,
  );
  await recordMaintenanceEvent(transaction, {
    type: 'DowntimeStarted',
    aggregateType: 'downtime_event',
    aggregateId: row.id,
    aggregateVersion: row.version,
    payload: {
      assetId: target.id,
      cause: downtime.cause,
      planned: row.planned,
      startedAt: row.started_at.toISOString(),
      plannedEndAt: row.planned_end_at?.toISOString() ?? null,
      defectId: downtime.defectId,
    },
    occurredAt: row.started_at,
    actor: caller.userId,
    target,
    channel: caller.channel,
    correlationId,
  });
  return row.id;
}

/**
 * Déclare un actif immobilisé. Une panne (`downtime.declare`) n'a pas de fin prévue ; un créneau d'atelier ou un
 * contrôle légal réservé (`downtime.plan`) en a une.
 */
export async function declareDowntime(
  transaction: TenantTransaction,
  caller: Caller,
  downtime: NewDowntime,
): Promise<DowntimeEventId> {
  const target = await targetOf(transaction, downtime.assetId);
  const permission = downtime.cause === 'BREAKDOWN' ? 'downtime.declare' : 'downtime.plan';
  if (!(await caller.can(permission, target.site))) throw new AccessDenied();
  const startedAt = pastInstant(downtime.startedAt);
  return openDowntime(transaction, caller, target, { ...downtime, startedAt, defectId: null }, randomUUID());
}

export interface DowntimeEnd {
  downtimeId: DowntimeEventId;
  endedAt: Date;
  note?: string | null;
}

/**
 * Remet l'actif en service (O-03 : par le chef d'atelier, HYPOTHÈSE), quand aucun ordre de travail n'y est ouvert.
 * Sinon, l'ordre se signe ou s'annule d'abord : sa signature termine la panne dont il répare la cause (M-10, 2.4).
 */
export async function endDowntime(transaction: TenantTransaction, caller: Caller, end: DowntimeEnd): Promise<void> {
  const found = await transaction
    .selectFrom('maintenance.downtime_event')
    .select(['asset_id', 'started_at', 'ended_at', 'planned'])
    .where('id', '=', end.downtimeId)
    .forNoKeyUpdate()
    .executeTakeFirst();
  if (!found) throw new AccessDenied();
  const target = await targetOf(transaction, found.asset_id);
  if (!(await caller.can('downtime.release', target.site))) throw new AccessDenied();
  if (found.ended_at !== null) refuse('maintenance.downtime_closed');
  // Un ordre de travail ouvert sur l'actif : le signer ou l'annuler d'abord (M-10).
  const openOrder = await transaction
    .selectFrom('maintenance.work_order')
    .select('id')
    .where('asset_id', '=', target.id)
    .where('status', 'not in', ['CLOSED', 'CANCELLED'])
    .executeTakeFirst();
  if (openOrder) refuse('maintenance.downtime_work_order_open');
  const endedAt = pastInstant(end.endedAt);
  if (endedAt.getTime() < found.started_at.getTime()) refuse('maintenance.end_before_start');
  const row = await translated(
    () =>
      transaction
        .updateTable('maintenance.downtime_event')
        .set({ ended_at: endedAt, ended_by: caller.membershipId, end_note: reason(end.note) })
        .where('id', '=', end.downtimeId)
        .returning(['ended_at', 'version'])
        .executeTakeFirstOrThrow(),
    {
      downtime_event_closed: 'maintenance.downtime_closed',
      downtime_event_future: 'maintenance.date_future',
      downtime_event_end_order_check: 'maintenance.end_before_start',
      downtime_event_work_order_open: 'maintenance.downtime_work_order_open',
    },
  );
  await recordMaintenanceEvent(transaction, {
    type: 'DowntimeEnded',
    aggregateType: 'downtime_event',
    aggregateId: end.downtimeId,
    aggregateVersion: row.version,
    payload: {
      assetId: target.id,
      planned: found.planned,
      startedAt: found.started_at.toISOString(),
      endedAt: endedAt.toISOString(),
    },
    occurredAt: endedAt,
    actor: caller.userId,
    target,
    channel: caller.channel,
    correlationId: randomUUID(),
  });
}

export interface DowntimeSummary {
  id: DowntimeEventId;
  assetId: AssetId;
  cause: DowntimeCause;
  planned: boolean;
  startedAt: Date;
  plannedEndAt: Date | null;
  endedAt: Date | null;
  defectId: DefectId | null;
  note: string | null;
  endNote: string | null;
}

/** Immobilisations d'un actif, de la plus récente à la plus ancienne. Lire l'actif suffit. */
export async function listDowntimes(
  transaction: TenantTransaction,
  reader: Reader,
  assetId: AssetId,
  { limit }: { limit: number },
): Promise<DowntimeSummary[]> {
  const rows = await transaction
    .selectFrom('maintenance.downtime_event as d')
    .innerJoin('assets.asset as a', (join) => join.onRef('a.tenant_id', '=', 'd.tenant_id').onRef('a.id', '=', 'd.asset_id'))
    .innerJoin('org.operational_entity as e', (join) =>
      join.onRef('e.tenant_id', '=', 'a.tenant_id').onRef('e.id', '=', 'a.entity_id'),
    )
    .select(['d.id', 'd.asset_id', 'd.cause', 'd.planned', 'd.started_at', 'd.planned_end_at', 'd.ended_at'])
    .select(['d.defect_id', 'd.note', 'd.end_note'])
    .where('d.asset_id', '=', assetId)
    .where('e.org_node_id', 'in', reader.visibleNodes('asset.read'))
    .orderBy('d.started_at', 'desc')
    .orderBy('d.id', 'desc')
    .limit(limit)
    .execute();
  return rows.map((row) => ({
    id: row.id,
    assetId: row.asset_id,
    cause: row.cause,
    planned: row.planned,
    startedAt: row.started_at,
    plannedEndAt: row.planned_end_at,
    endedAt: row.ended_at,
    defectId: row.defect_id,
    note: row.note,
    endNote: row.end_note,
  }));
}

/** Ceux de ces équipements qui sont à l'arrêt maintenant, et depuis quand. L'appelant a déjà vérifié qu'ils se lisent. */
export async function stoppedAmong(transaction: TenantTransaction, assetIds: readonly AssetId[]): Promise<Map<AssetId, Date>> {
  if (assetIds.length === 0) return new Map();
  const { rows } = await sql<{ id: AssetId; since: Date }>`
    SELECT e.asset_id AS id, e.started_at AS since FROM maintenance.downtime_event e
    WHERE e.ended_at IS NULL AND e.asset_id = ANY (${[...assetIds]}::uuid[])`.execute(transaction);
  return new Map(rows.map(({ id, since }) => [id, since]));
}
