// Registre de l'atelier (§31.5, §31.6, §31.8 ; mission 3.29) : les ordres ouverts, les anomalies à trier et les équipements
// à l'arrêt de tout le périmètre. L'accueil compte avec ces mêmes requêtes : un compte s'ouvre sur ses propres lignes.
// Aucun nom de personne : rien à inscrire au carnet.
import type { DefectGesture, DefectShow, DefectToHandle, HomeCardOf, OpenWorkOrder, StoppedAsset, WorkOrderGesture, WorkOrderShow } from '@nexttransit/contracts';
import { sql, type RawBuilder, type TenantTransaction } from '@nexttransit/database';
import type { MaintenancePermission, Reader } from './caller.js';

/** Les instants sortent en objets Date ; l'API les écrit en ISO. */
type Dated<T, K extends keyof T> = Omit<T, K> & { [P in K]: Date | Extract<T[P], null> };
export type OpenOrderRow = Dated<OpenWorkOrder, 'since' | 'stoppedSince'>;
export type DefectRow = Dated<DefectToHandle, 'observedAt' | 'stoppedSince'>;
export type StoppedRow = Dated<StoppedAsset, 'startedAt' | 'plannedEndAt'>;

/** L'équipement que vise la ligne `alias`, et son site : lire l'équipement suffit, et il le faut. */
const placed = (alias: 'w' | 'd' | 't' | 'x') => sql`
  JOIN assets.asset a ON a.tenant_id = ${sql.ref(`${alias}.tenant_id`)} AND a.id = ${sql.ref(`${alias}.asset_id`)}
  JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
  JOIN org.org_node n ON n.tenant_id = e.tenant_id AND n.id = e.org_node_id`;
const asset = sql`json_build_object('id', a.id, 'internalCode', a.internal_code, 'siteName', n.name) AS asset`;
const at = (reader: Reader, permission: MaintenancePermission) => sql<boolean>`e.org_node_id IN ${reader.visibleNodes(permission)}`;
/** L'arrêt en cours : un équipement n'en a qu'un, la base le garantit. */
const stop = sql`LEFT JOIN maintenance.downtime_event s ON s.tenant_id = a.tenant_id AND s.asset_id = a.id AND s.ended_at IS NULL`;
const severityRank = (column: RawBuilder<unknown>) => sql`array_position(ARRAY['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'], ${column})`;

// ————— Ordres de travail —————

/** L'état où un ordre attend ce geste, et le droit de le faire (les chemins de `moveWorkOrder` et `releaseWorkOrder`). */
const gestures: Record<WorkOrderGesture, { states: readonly string[]; permission: MaintenancePermission }> = {
  release: { states: ['TO_VERIFY'], permission: 'work_order.release' },
  approve: { states: ['PROPOSED'], permission: 'work_order.manage' },
  work: { states: ['APPROVED', 'WAITING_PARTS', 'IN_PROGRESS'], permission: 'work_order.execute' },
};
const awaits = (reader: Reader, gesture: WorkOrderGesture) =>
  sql<boolean>`(w.status = ANY (${[...gestures[gesture].states]}::text[]) AND ${at(reader, gestures[gesture].permission)})`;

/**
 * Les ordres ouverts que la personne lit, ou ceux qui attendent un geste d'elle : équipement à l'arrêt d'abord, puis la plus
 * haute gravité traitée, puis le plus ancien. `mine` : tous les gestes à la fois, la remise en service d'abord.
 */
export async function listOpenOrders(
  transaction: TenantTransaction,
  reader: Reader,
  { show, limit }: { show: WorkOrderShow | 'mine'; limit: number },
): Promise<{ items: OpenOrderRow[]; open: number; waiting: Record<WorkOrderGesture, number> }> {
  const [release, approve, work] = (['release', 'approve', 'work'] as const).map((one) => awaits(reader, one)) as [RawBuilder<boolean>, RawBuilder<boolean>, RawBuilder<boolean>];
  const chosen = { all: sql`true`, release, approve, work, mine: sql`(${release} OR ${approve} OR ${work})` }[show];
  const visible = sql`FROM maintenance.work_order w ${placed('w')}
    WHERE w.status NOT IN ('CLOSED', 'CANCELLED') AND ${at(reader, 'asset.read')}`;
  const { rows: items } = await sql<OpenOrderRow>`
    SELECT w.id, w.number, ${asset}, w.kind, w.description, w.status, m.at AS since, f.severity, s.started_at AS "stoppedSince",
      EXISTS (SELECT FROM maintenance.labour_entry l WHERE l.tenant_id = w.tenant_id AND l.work_order_id = w.id AND l.recorded_by = ${reader.self}) AS worked
    FROM maintenance.work_order w ${placed('w')} ${stop}
    CROSS JOIN LATERAL (
      SELECT max(t.at) AS at FROM maintenance.work_order_transition t WHERE t.tenant_id = w.tenant_id AND t.work_order_id = w.id
    ) m
    LEFT JOIN LATERAL (
      SELECT d.severity FROM maintenance.defect d WHERE d.tenant_id = w.tenant_id AND d.work_order_id = w.id
      ORDER BY ${severityRank(sql`d.severity`)} LIMIT 1
    ) f ON true
    WHERE w.status NOT IN ('CLOSED', 'CANCELLED') AND ${at(reader, 'asset.read')} AND ${chosen}
    ORDER BY ${show === 'mine' ? sql`w.status <> 'TO_VERIFY', w.status <> 'PROPOSED',` : sql``} s.started_at IS NULL,
      ${severityRank(sql`f.severity`)} NULLS LAST, w.proposed_at, w.id
    LIMIT ${limit}`.execute(transaction);
  const { rows } = await sql<{ open: number } & Record<WorkOrderGesture, number>>`
    SELECT count(*)::integer AS open, (count(*) FILTER (WHERE ${release}))::integer AS release,
      (count(*) FILTER (WHERE ${approve}))::integer AS approve, (count(*) FILTER (WHERE ${work}))::integer AS work ${visible}`.execute(transaction);
  const { open, ...waiting } = rows[0] ?? { open: 0, release: 0, approve: 0, work: 0 };
  return { items, open, waiting };
}

// ————— Anomalies à trier, ou à réparer —————

/** L'anomalie `d` attend d'être triée, ou, une fois triée, qu'un ordre la prenne : chaque geste avec son droit, au lieu de l'équipement. */
const defectAwaits = (reader: Reader): Record<DefectGesture, RawBuilder<boolean>> => ({
  triage: sql`(d.status = 'REPORTED' AND ${at(reader, 'defect.triage')})`,
  order: sql`(d.status = 'TRIAGED' AND a.lifecycle <> 'RETIRED' AND ${at(reader, 'work_order.propose')})`,
});

/** Équipement à l'arrêt ou non, la plus grave d'abord, puis la plus ancienne. */
export async function listDefectsToHandle(
  transaction: TenantTransaction,
  reader: Reader,
  { show, limit }: { show: DefectShow; limit: number },
): Promise<{ waiting: Record<DefectGesture, number>; items: DefectRow[] }> {
  const { triage, order } = defectAwaits(reader);
  const chosen = { all: sql`(${triage} OR ${order})`, triage, order }[show];
  const visible = at(reader, 'asset.read');
  const { rows: items } = await sql<DefectRow>`
    SELECT d.id, CASE WHEN d.status = 'REPORTED' THEN 'triage' ELSE 'order' END AS waits, ${asset}, d.severity, d.system_code AS "systemCode",
      d.description, d.observed_at AS "observedAt", s.started_at AS "stoppedSince"
    FROM maintenance.defect d ${placed('d')} ${stop} WHERE ${visible} AND ${chosen}
    ORDER BY ${severityRank(sql`d.severity`)}, d.reported_at, d.id LIMIT ${limit}`.execute(transaction);
  const { rows } = await sql<Record<DefectGesture, number>>`
    SELECT (count(*) FILTER (WHERE ${triage}))::integer AS triage, (count(*) FILTER (WHERE ${order}))::integer AS "order"
    FROM maintenance.defect d ${placed('d')} WHERE ${visible} AND d.status IN ('REPORTED', 'TRIAGED')`.execute(transaction);
  return { waiting: rows[0] ?? { triage: 0, order: 0 }, items };
}

// ————— Équipements à l'arrêt —————

/** Les équipements visibles à l'arrêt en ce moment, sans fin déclarée : le plus ancien arrêt d'abord. */
export async function listStoppedAssets(
  transaction: TenantTransaction,
  reader: Reader,
  { limit }: { limit: number },
): Promise<{ total: number; items: StoppedRow[] }> {
  const now = sql`t.ended_at IS NULL AND ${at(reader, 'asset.read')}`;
  const { rows: items } = await sql<StoppedRow>`
    SELECT t.id, ${asset}, t.cause, t.planned, t.started_at AS "startedAt", t.planned_end_at AS "plannedEndAt",
      coalesce(t.planned_end_at < statement_timestamp(), false) AS late
    FROM maintenance.downtime_event t ${placed('t')} WHERE ${now}
    ORDER BY t.started_at, t.id LIMIT ${limit}`.execute(transaction);
  const { rows } = await sql<{ total: number }>`
    SELECT count(*)::integer AS total FROM maintenance.downtime_event t ${placed('t')} WHERE ${now}`.execute(transaction);
  return { total: rows[0]?.total ?? 0, items };
}

// ————— Saisies du terrain à trancher —————

/** Un double encore à trancher : ni rejeté, ni résolu, ni déjà en réparation des deux côtés. */
export const choosable = sql`x.verdict IS NULL AND d.status IN ('REPORTED', 'TRIAGED', 'LINKED') AND o.status IN ('REPORTED', 'TRIAGED', 'LINKED')
  AND NOT (d.status = 'LINKED' AND o.status = 'LINKED')`;

type SettleRow = Dated<HomeCardOf<'SETTLE'>['lines'][number], 'since'>;

/** Ce que la personne a le droit de trancher parmi `listToSettle`, sans les noms de ceux qui ont saisi. */
export async function countToSettle(
  transaction: TenantTransaction,
  reader: Reader,
  { limit }: { limit: number },
): Promise<{ toSettle: number; lines: SettleRow[] }> {
  const { rows } = await sql<SettleRow & { total: number }>`
    SELECT q.kind, q.id, q."assetId", q."assetCode", q.since, (count(*) OVER ())::integer AS total FROM (
      SELECT x.kind, x.id, a.id AS "assetId", a.internal_code AS "assetCode", x.reported_at AS since
      FROM maintenance.field_conflict x ${placed('x')}
      WHERE x.outcome IS NULL AND ${at(reader, 'asset.read')} AND CASE WHEN x.kind = 'STOP' THEN ${at(reader, 'downtime.declare')}
        ELSE ${at(reader, 'work_order.execute')} OR ${at(reader, 'work_order.manage')} END
      UNION ALL
      SELECT 'DOUBLE', x.id, a.id, a.internal_code, x.detected_at
      FROM maintenance.defect_double x ${placed('x')}
      JOIN maintenance.defect d ON d.tenant_id = x.tenant_id AND d.id = x.defect_id
      JOIN maintenance.defect o ON o.tenant_id = x.tenant_id AND o.id = x.other_id
      WHERE ${choosable} AND ${at(reader, 'asset.read')} AND ${at(reader, 'defect.triage')}
    ) q ORDER BY q.since, q.id LIMIT ${limit}`.execute(transaction);
  return { toSettle: rows[0]?.total ?? 0, lines: rows.map(({ kind, id, assetId, assetCode, since }) => ({ kind, id, assetId, assetCode, since })) };
}

/** Une anomalie a-t-elle déjà été signalée sur un équipement visible ? Le dernier pas du parcours d'un nouveau client. */
export async function hasDefect(transaction: TenantTransaction, reader: Reader): Promise<boolean> {
  const { rows } = await sql<{ found: boolean }>`
    SELECT EXISTS (SELECT FROM maintenance.defect d ${placed('d')} WHERE ${at(reader, 'asset.read')}) AS found`.execute(transaction);
  return rows[0]?.found === true;
}
