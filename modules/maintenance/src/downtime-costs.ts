// Où partent les jours d'arrêt et ce qu'ils coûtent (mission 3.1, FL-20). Les étapes viennent de ce qui est déjà
// enregistré : anomalies, ordres de travail et leurs historiques. Rien n'est saisi en plus, sauf le coût d'une journée
// d'arrêt. Le calcul est dans packages/calculation-engine.
import {
  downtimeCost,
  type DailyCost,
  type DowntimeCost,
  type StopStep,
  type StopTime,
  type StopTrack,
  type TrackStep,
} from '@nexttransit/calculation-engine';
import {
  sql,
  type DefectSeverity,
  type DefectStatus,
  type DowntimeCause,
  type TenantTransaction,
  type WorkOrderStatus,
} from '@nexttransit/database';
import type { AssetClassId, AssetId, DefectId, DowntimeEventId, WorkOrderId } from '@nexttransit/domain';
import type { TrackedAsset } from './availability.js';
import type { Reader } from './caller.js';
import { costsInForce } from './downtime-rates.js';

/** L'étape que dit l'état d'un ordre ; `null` : plus rien n'est à faire. */
const orderStep: Record<WorkOrderStatus, TrackStep | null> = {
  PROPOSED: 'APPROVE',
  APPROVED: 'START',
  WAITING_PARTS: 'PARTS',
  IN_PROGRESS: 'REPAIR',
  TO_VERIFY: 'VERIFY',
  CLOSED: null,
  CANCELLED: null,
};
/** Rattachée, l'anomalie suit son ordre. */
const defectStep: Record<Exclude<DefectStatus, 'LINKED'>, TrackStep | null> = {
  REPORTED: 'TRIAGE',
  TRIAGED: 'ORDER',
  RESOLVED: null,
  REJECTED: null,
};

interface StopRow {
  id: DowntimeEventId;
  assetId: AssetId;
  classId: AssetClassId;
  cause: DowntimeCause;
  startedAt: Date;
  plannedEndAt: Date | null;
  endedAt: Date | null;
  defectId: DefectId | null;
  /** Le coût se lit sur le site de cet actif (`downtime_cost.read`). */
  costReadable: boolean;
}
interface OrderMark {
  id: WorkOrderId;
  assetId: AssetId;
  number: number;
  status: WorkOrderStatus;
  at: Date;
}
interface DefectRow {
  id: DefectId;
  assetId: AssetId;
  reportedSeverity: DefectSeverity;
  observedAt: Date;
  reportedAt: Date;
}
interface DefectMark {
  defectId: DefectId;
  status: DefectStatus;
  /** Gravité à partir de cet instant. */
  severity: DefectSeverity;
  at: Date;
  /** L'ordre auquel elle est rattachée à cet instant, seulement pour `LINKED`. */
  orderId: WorkOrderId | null;
}

interface Order {
  id: WorkOrderId;
  number: number;
  marks: { status: WorkOrderStatus; at: Date }[];
}
interface Defect extends DefectRow {
  marks: DefectMark[];
}
type Mark = StopTrack['marks'][number];

export interface CostedDowntime<T extends TrackedAsset> {
  id: DowntimeEventId;
  asset: T;
  classId: AssetClassId;
  cause: DowntimeCause;
  startedAt: Date;
  plannedEndAt: Date | null;
  endedAt: Date | null;
  /** L'anomalie qui l'a causé : vue, puis signalée. Ce délai précède l'arrêt et n'y compte pas. */
  defect: { observedAt: Date; reportedAt: Date } | null;
  /** Ordres de travail ouverts pendant l'arrêt. */
  workOrders: { id: WorkOrderId; number: number }[];
  /** `false` : la personne voit les jours, pas le coût. */
  costReadable: boolean;
  total: StopTime;
  steps: DowntimeCost['stops'][number]['steps'];
}

export interface DowntimeCostReport<T extends TrackedAsset> {
  formula: DowntimeCost['formula'];
  total: StopTime;
  steps: DowntimeCost['steps'];
  /** Temps non planifié des arrêts dont la personne ne peut pas lire le coût : il n'est ni chiffré ni « sans coût ». */
  hidden: number;
  /** Ce temps caché, étape par étape. */
  hiddenSteps: ReadonlyMap<StopStep, number>;
  /** Classes dont un arrêt lu n'a pas pu être chiffré en entier, avec ce temps, la plus longue d'abord. */
  withoutCost: { classId: AssetClassId; className: string; uncosted: number }[];
  /** Le plus long temps non planifié d'abord. */
  stops: CostedDowntime<T>[];
}

const mark = (at: Date, step: TrackStep | null): Mark => ({ at: at.toISOString(), step });

function groupBy<T, K>(rows: readonly T[], key: (row: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

/** Les étapes d'une anomalie ; rattachée, celles de son ordre tant qu'elle l'est (`follow`), ou rien. */
function defectMarks({ reportedAt, marks }: Defect, orders: ReadonlyMap<WorkOrderId, Order>, follow: boolean): Mark[] {
  const steps = [mark(reportedAt, defectStep.REPORTED)];
  for (const [index, { status, at, orderId }] of marks.entries()) {
    if (status !== 'LINKED') {
      steps.push(mark(at, defectStep[status]));
      continue;
    }
    const until = marks[index + 1]?.at.getTime() ?? Infinity;
    const states = (follow && orderId ? orders.get(orderId)?.marks : undefined) ?? [];
    const before = states.findLast((state) => state.at.getTime() <= at.getTime());
    steps.push(mark(at, before ? orderStep[before.status] : null));
    for (const state of states) {
      if (at.getTime() < state.at.getTime() && state.at.getTime() < until) steps.push(mark(state.at, orderStep[state.status]));
    }
  }
  return steps;
}

/** La gravité du moment : relevée ou baissée après l'arrêt, elle n'en change pas les étapes. */
function criticalDuring({ startedAt, endedAt }: StopRow, { reportedAt, reportedSeverity, marks }: Defect): boolean {
  const levels = [{ at: reportedAt, severity: reportedSeverity }, ...marks];
  return levels.some(({ at, severity }, index) => {
    const until = levels[index + 1]?.at;
    return severity === 'CRITICAL' && (endedAt === null || at < endedAt) && (until === undefined || until > startedAt);
  });
}

/**
 * Ce qui était ouvert pendant l'arrêt : l'anomalie qui l'a causé, les ordres de l'actif, et ses autres anomalies si elles
 * sont nées pendant l'arrêt ou y ont été critiques. Une anomalie plus ancienne et non critique n'explique pas un arrêt.
 */
function tracksOf(stop: StopRow, orders: readonly Order[], defects: readonly Defect[], byId: ReadonlyMap<WorkOrderId, Order>): StopTrack[] {
  return [
    ...orders.map(({ marks }) => ({ main: false, marks: marks.map(({ at, status }) => mark(at, orderStep[status])) })),
    ...defects
      .filter((defect) => defect.id === stop.defectId || defect.reportedAt >= stop.startedAt || criticalDuring(stop, defect))
      .map((defect) => {
        const main = defect.id === stop.defectId;
        return { main, marks: defectMarks(defect, byId, main) };
      }),
  ];
}

/** Ouvert à un moment de l'arrêt. */
function during({ startedAt, endedAt }: StopRow, { marks }: Order, to: Date): boolean {
  const last = marks.at(-1);
  const over = last && orderStep[last.status] === null ? last.at : null;
  const first = marks[0]?.at;
  return first !== undefined && first < (endedAt ?? to) && (over === null || over > startedAt);
}

/**
 * `tracked` : les actifs que la personne peut lire, comme pour la disponibilité. Les arrêts se relisent avec le même
 * droit (`asset.read`), et leur coût avec `downtime_cost.read` : sans ce droit, les jours se voient, pas l'argent.
 */
export async function downtimeCostsOf<T extends TrackedAsset & { className: string }>(
  transaction: TenantTransaction,
  reader: Reader,
  { from, to, tracked }: { from: Date; to: Date; tracked: readonly T[] },
): Promise<DowntimeCostReport<T>> {
  const nodes = reader.visibleNodes('asset.read');
  const { rows: stopRows } = await sql<StopRow>`
    SELECT d.id, d.asset_id AS "assetId", a.class_id AS "classId", d.cause, d.started_at AS "startedAt",
      d.planned_end_at AS "plannedEndAt", d.ended_at AS "endedAt", d.defect_id AS "defectId",
      e.org_node_id IN ${reader.visibleNodes('downtime_cost.read')} AS "costReadable"
    FROM maintenance.downtime_event d
    JOIN assets.asset a ON a.tenant_id = d.tenant_id AND a.id = d.asset_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE d.started_at < ${to} AND (d.ended_at IS NULL OR d.ended_at > ${from}) AND e.org_node_id IN ${nodes}
    ORDER BY d.started_at, d.id`.execute(transaction);
  const byAsset = new Map(tracked.map((asset) => [asset.id, asset]));
  // Un actif jamais activé n'est pas suivi : ses arrêts ne comptent pas, comme dans FL-02.
  const stops = stopRows.flatMap((stop) => {
    const asset = byAsset.get(stop.assetId);
    return asset?.activatedAt ? [{ stop, asset, trackedFrom: asset.activatedAt }] : [];
  });

  // Ce qui a fini avant le premier de ces arrêts de l'actif ne les explique pas. RLS et jointures bornent au client.
  const since = sql`
    since AS (
      SELECT d.tenant_id, d.asset_id, min(d.started_at) AS at FROM maintenance.downtime_event d
      WHERE d.id = ANY(${stops.map(({ stop }) => stop.id)}::uuid[])
      GROUP BY d.tenant_id, d.asset_id
    )`;
  const { rows: orderMarks } = await sql<OrderMark>`
    WITH ${since}
    SELECT w.id, w.asset_id AS "assetId", w.number, t.to_status AS status, t.at
    FROM since s
    JOIN maintenance.work_order w ON w.tenant_id = s.tenant_id AND w.asset_id = s.asset_id
    JOIN maintenance.work_order_transition t ON t.tenant_id = w.tenant_id AND t.work_order_id = w.id
    WHERE t.at < ${to} AND NOT EXISTS (
      SELECT FROM maintenance.work_order_transition f
      WHERE f.tenant_id = w.tenant_id AND f.work_order_id = w.id AND f.to_status IN ('CLOSED', 'CANCELLED') AND f.at < s.at
    )
    ORDER BY w.number, t.at, t.id`.execute(transaction);
  const { rows: defectRows } = await sql<DefectRow>`
    WITH ${since}
    SELECT d.id, d.asset_id AS "assetId", d.reported_severity AS "reportedSeverity", d.observed_at AS "observedAt", d.reported_at AS "reportedAt"
    FROM since s
    JOIN maintenance.defect d ON d.tenant_id = s.tenant_id AND d.asset_id = s.asset_id
    WHERE d.reported_at < ${to} AND NOT EXISTS (
      SELECT FROM maintenance.defect_transition f
      WHERE f.tenant_id = d.tenant_id AND f.defect_id = d.id AND f.to_status IN ('RESOLVED', 'REJECTED') AND f.at < s.at
    )
    ORDER BY d.reported_at, d.id`.execute(transaction);
  // Une anomalie rendue au tri par l'annulation de son ordre ne le nomme plus. Les deux historiques sont écrits par la
  // même commande, à la même heure exacte : c'est ce qui retrouve l'ordre annulé. Sinon, c'est l'ordre qu'elle nomme.
  const { rows: defectMarkRows } = await sql<DefectMark>`
    SELECT t.defect_id AS "defectId", t.to_status AS status, t.to_severity AS severity, t.at,
      CASE WHEN t.to_status = 'LINKED' THEN coalesce((
        SELECT c.work_order_id FROM maintenance.defect_transition n
        JOIN maintenance.work_order_transition c ON c.tenant_id = n.tenant_id AND c.at = n.at AND c.to_status = 'CANCELLED'
        JOIN maintenance.work_order w ON w.tenant_id = c.tenant_id AND w.id = c.work_order_id AND w.asset_id = d.asset_id
        WHERE n.tenant_id = t.tenant_id AND n.defect_id = t.defect_id AND n.from_status = 'LINKED' AND n.at >= t.at
        ORDER BY n.at LIMIT 1
      ), d.work_order_id) END AS "orderId"
    FROM maintenance.defect_transition t
    JOIN maintenance.defect d ON d.tenant_id = t.tenant_id AND d.id = t.defect_id
    WHERE t.defect_id = ANY(${defectRows.map(({ id }) => id)}::uuid[]) AND t.at < ${to}
    ORDER BY t.at, t.id`.execute(transaction);

  const orders = new Map<WorkOrderId, Order>();
  for (const { id, number, status, at } of orderMarks) {
    const order = orders.get(id) ?? { id, number, marks: [] };
    order.marks.push({ status, at });
    orders.set(id, order);
  }
  const ordersOf = new Map(
    [...groupBy(orderMarks, ({ assetId }) => assetId)].map(([asset, marks]) => [
      asset,
      [...new Set(marks.map(({ id }) => id))].flatMap((id) => orders.get(id) ?? []),
    ]),
  );
  const marksOf = groupBy(defectMarkRows, ({ defectId }) => defectId);
  const defectsOf = groupBy(
    defectRows.map((defect): Defect => ({ ...defect, marks: marksOf.get(defect.id) ?? [] })),
    ({ assetId }) => assetId,
  );

  const readable = stops.filter(({ stop }) => stop.costReadable);
  const costs = await costsInForce(transaction, {
    assetIds: readable.map(({ stop }) => stop.assetId),
    classIds: readable.map(({ stop }) => stop.classId),
  });
  const none: DailyCost[] = [];
  const calculated = downtimeCost<DowntimeEventId>({
    period: { from: from.toISOString(), to: to.toISOString() },
    stops: stops.map(({ stop, asset, trackedFrom }) => ({
      id: stop.id,
      startedAt: stop.startedAt.toISOString(),
      endedAt: stop.endedAt?.toISOString() ?? null,
      plannedEndAt: stop.plannedEndAt?.toISOString() ?? null,
      trackedFrom: trackedFrom.toISOString(),
      trackedTo: asset.retiredAt?.toISOString() ?? null,
      tracks: tracksOf(stop, ordersOf.get(stop.assetId) ?? [], defectsOf.get(stop.assetId) ?? [], orders),
      ownCosts: (stop.costReadable && costs.get(stop.assetId)) || none,
      classCosts: (stop.costReadable && costs.get(stop.classId)) || none,
    })),
  });

  const known = new Map(stops.map((one) => [one.stop.id, one]));
  let hidden = 0;
  const hiddenSteps = new Map<StopStep, number>();
  const withoutCost = new Map<AssetClassId, DowntimeCostReport<T>['withoutCost'][number]>();
  const counted = calculated.stops.flatMap(({ id, total, steps }): CostedDowntime<T>[] => {
    const found = known.get(id);
    if (!found) return [];
    const { stop, asset } = found;
    if (!stop.costReadable) {
      hidden += total.unplanned;
      for (const { step, unplanned } of steps) hiddenSteps.set(step, (hiddenSteps.get(step) ?? 0) + unplanned);
    } else if (total.uncosted > 0) {
      const missing = withoutCost.get(stop.classId) ?? { classId: stop.classId, className: asset.className, uncosted: 0 };
      missing.uncosted += total.uncosted;
      withoutCost.set(stop.classId, missing);
    }
    const cause = defectsOf.get(stop.assetId)?.find((defect) => defect.id === stop.defectId);
    return [
      {
        id,
        asset,
        classId: stop.classId,
        cause: stop.cause,
        startedAt: stop.startedAt,
        plannedEndAt: stop.plannedEndAt,
        endedAt: stop.endedAt,
        defect: cause ? { observedAt: cause.observedAt, reportedAt: cause.reportedAt } : null,
        workOrders: (ordersOf.get(stop.assetId) ?? [])
          .filter((order) => during(stop, order, to))
          .map((order) => ({ id: order.id, number: order.number })),
        costReadable: stop.costReadable,
        total,
        steps,
      },
    ];
  });
  return {
    formula: calculated.formula,
    total: calculated.total,
    steps: calculated.steps,
    hidden,
    hiddenSteps,
    withoutCost: [...withoutCost.values()].sort((a, b) => b.uncosted - a.uncosted),
    stops: counted.sort((a, b) => b.total.unplanned - a.total.unplanned || b.total.planned - a.total.planned),
  };
}
