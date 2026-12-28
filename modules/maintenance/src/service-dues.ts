// Échéances d'entretien (CAE-01, S-FL-04) : recalculées à chaque lecture depuis les plans en vigueur, le dernier entretien
// connu et les compteurs, que l'application donne. Rien n'est rangé : une échéance suit toujours le dernier relevé.
import {
  earliestFirst,
  serviceDue,
  type ServiceBaseline,
  type ServiceDue,
  type ServiceMeter,
  type ServiceMeterKind,
  type ServiceState,
} from '@nexttransit/calculation-engine';
import { sql, tenantToday, type AssetLifecycle, type TenantTransaction, type WorkOrderStatus } from '@nexttransit/database';
import type { AssetClassId, AssetId, OrgNodeId, ServicePlanId, WorkOrderId } from '@nexttransit/domain';
import type { Reader } from './caller.js';
import { currentCriteria, type PlanCriterion } from './service-plans.js';

/** Un équipement que la personne peut lire, avec ses compteurs : donné par le module des actifs. */
export interface ServicedAsset {
  id: AssetId;
  internalCode: string;
  classId: AssetClassId;
  className: string;
  siteId: OrgNodeId;
  siteName: string;
  lifecycle: AssetLifecycle;
  meters: { kind: ServiceMeterKind; last: { on: string; value: string } | null; since: { on: string; value: string } | null }[];
}

export interface AssetServiceDue extends Omit<ServiceDue, 'formula'> {
  plan: { id: ServicePlanId; name: string; work: string; systemCode: string | null; own: boolean };
  asset: { id: AssetId; internalCode: string; className: string; siteName: string };
  /** `declared` : la dernière ligne vient d'une personne ; elle peut compléter l'ordre du même jour, et se retire. */
  lastService: { doneOn: string; declared: boolean; workOrder: { id: WorkOrderId; number: number } | null } | null;
  workOrder: { id: WorkOrderId; number: number; status: WorkOrderStatus } | null;
}

const order: Record<ServiceState, number> = { OVERDUE: 0, DUE: 1, SOON: 2, UNKNOWN: 3, UPCOMING: 4 };
/** Le plus avancé d'abord ; une échéance « sans doute atteinte » passe avant celles qui manquent d'une donnée. */
const rank = (due: AssetServiceDue) => (due.likelyReached && order[due.state] > order.SOON ? order.SOON + 0.5 : order[due.state]);
const byUrgency = (a: AssetServiceDue, b: AssetServiceDue) =>
  rank(a) - rank(b) ||
  earliestFirst(a.dueOn, b.dueOn) ||
  a.asset.internalCode.localeCompare(b.asset.internalCode) ||
  a.plan.name.localeCompare(b.plan.name);

interface Known {
  planId: ServicePlanId;
  assetId: AssetId;
  baseline: ServiceBaseline | null;
  lastService: AssetServiceDue['lastService'];
}

/** Les échéances de ces équipements, la plus avancée d'abord. `formula` : celle du calcul, montrée avec le résultat. */
export async function serviceDuesOf(
  transaction: TenantTransaction,
  equipment: readonly ServicedAsset[],
): Promise<{ today: string; dues: AssetServiceDue[]; assetsWithoutPlan: number }> {
  const today = await tenantToday(transaction);
  const ids = equipment.map(({ id }) => id);
  const { rows: plans } = await sql<{
    id: ServicePlanId;
    classId: AssetClassId | null;
    assetId: AssetId | null;
    replacesId: ServicePlanId | null;
    name: string;
    work: string;
    systemCode: string | null;
    criteria: PlanCriterion[];
  }>`
    SELECT p.id, p.class_id AS "classId", p.asset_id AS "assetId", p.replaces_id AS "replacesId", p.name, p.work,
      p.system_code AS "systemCode", ${currentCriteria} AS criteria
    FROM maintenance.service_plan p
    WHERE p.retired_at IS NULL AND (p.asset_id IS NULL OR p.asset_id = ANY(${ids}::uuid[]))
    ORDER BY p.id`.execute(transaction);
  const { rows: known } = await sql<Known>`
    SELECT b.plan_id AS "planId", b.asset_id AS "assetId",
      CASE WHEN b.done_on IS NOT NULL THEN json_build_object('doneOn', to_char(b.done_on, 'YYYY-MM-DD'), 'meters', json_strip_nulls(json_build_object(
        'KM', CASE WHEN b.km_on IS NOT NULL THEN json_build_object('on', to_char(b.km_on, 'YYYY-MM-DD'), 'value', trim_scale(b.km_value)::text) END,
        'HOURS', CASE WHEN b.hours_on IS NOT NULL THEN json_build_object('on', to_char(b.hours_on, 'YYYY-MM-DD'), 'value', trim_scale(b.hours_value)::text) END,
        'CYCLES', CASE WHEN b.cycles_on IS NOT NULL THEN json_build_object('on', to_char(b.cycles_on, 'YYYY-MM-DD'), 'value', trim_scale(b.cycles_value)::text) END
      ))) END AS baseline,
      CASE WHEN b.done_on IS NOT NULL THEN json_build_object('doneOn', to_char(b.done_on, 'YYYY-MM-DD'), 'declared', b.source = 'DECLARED',
        'workOrder', CASE WHEN w.id IS NOT NULL THEN json_build_object('id', w.id, 'number', w.number) END) END AS "lastService"
    FROM (SELECT DISTINCT tenant_id, asset_id, plan_id FROM maintenance.service_baseline WHERE asset_id = ANY(${ids}::uuid[])) k
    CROSS JOIN LATERAL maintenance.known_service(k.tenant_id, k.asset_id, k.plan_id) b
    -- L'ordre signé ce jour-là, même quand une déclaration a complété ses compteurs.
    LEFT JOIN LATERAL (
      SELECT o.work_order_id FROM maintenance.service_baseline o
      WHERE o.tenant_id = b.tenant_id AND o.asset_id = b.asset_id AND o.plan_id = b.plan_id AND o.source = 'WORK_ORDER' AND o.done_on = b.done_on
      ORDER BY o.created_at DESC, o.id DESC LIMIT 1
    ) signed ON true
    LEFT JOIN maintenance.work_order w ON w.tenant_id = b.tenant_id AND w.id = signed.work_order_id`.execute(transaction);
  const { rows: orders } = await sql<{ planId: ServicePlanId; assetId: AssetId } & NonNullable<AssetServiceDue['workOrder']>>`
    SELECT s.plan_id AS "planId", s.asset_id AS "assetId", w.id, w.number, w.status
    FROM maintenance.work_order_service s
    JOIN maintenance.work_order w ON w.tenant_id = s.tenant_id AND w.id = s.work_order_id
    WHERE s.asset_id = ANY(${ids}::uuid[]) AND w.status NOT IN ('CLOSED', 'CANCELLED')`.execute(transaction);
  const keyOf = (one: { planId: ServicePlanId; assetId: AssetId }) => `${one.assetId} ${one.planId}`;
  const last = new Map(known.map((one) => [keyOf(one), one]));
  const open = new Map(orders.map((one) => [keyOf(one), { id: one.id, number: one.number, status: one.status }]));

  let assetsWithoutPlan = 0;
  const dues = equipment.flatMap((asset) => {
    const own = plans.filter((plan) => plan.assetId === asset.id);
    const replaced = new Set(own.map(({ replacesId }) => replacesId));
    const applied = [...own, ...plans.filter((plan) => plan.classId === asset.classId && !replaced.has(plan.id))];
    if (applied.length === 0) assetsWithoutPlan += 1;
    const meters: Partial<Record<ServiceMeterKind, ServiceMeter>> = {};
    for (const { kind, last: latest, since } of asset.meters) if (latest) meters[kind] = { last: latest, since };
    return applied.map((plan): AssetServiceDue => {
      const key = keyOf({ planId: plan.id, assetId: asset.id });
      const found = last.get(key);
      const { state, deciding, dueOn, projected, likelyReached, criteria } = serviceDue({
        today,
        criteria: plan.criteria,
        baseline: found?.baseline ?? null,
        meters,
      });
      return {
        plan: { id: plan.id, name: plan.name, work: plan.work, systemCode: plan.systemCode, own: plan.assetId !== null },
        asset: { id: asset.id, internalCode: asset.internalCode, className: asset.className, siteName: asset.siteName },
        state,
        deciding,
        dueOn,
        projected,
        likelyReached,
        criteria,
        lastService: found?.lastService ?? null,
        workOrder: open.get(key) ?? null,
      };
    });
  });
  return { today, dues: dues.sort(byUrgency), assetsWithoutPlan };
}

/**
 * Parmi ces échéances, celles qui attendent la personne : dues ou en retard, sans ordre ouvert, sur un site où elle a le
 * droit d'en proposer un. L'ordre d'urgence est gardé.
 */
export async function awaitedServices(
  transaction: TenantTransaction,
  reader: Reader,
  equipment: readonly Pick<ServicedAsset, 'id' | 'siteId'>[],
  dues: readonly AssetServiceDue[],
): Promise<{ waiting: AssetServiceDue[]; unsure: number }> {
  const { rows } = await sql<{ id: OrgNodeId }>`SELECT n.id FROM org.org_node n WHERE n.id IN ${reader.visibleNodes('work_order.propose')}`.execute(transaction);
  const allowed = new Set(rows.map(({ id }) => id));
  const sites = new Map(equipment.map(({ id, siteId }) => [id, siteId]));
  const free = dues.filter(({ workOrder, asset }) => {
    const site = sites.get(asset.id);
    return workOrder === null && site !== undefined && allowed.has(site);
  });
  const waiting = free.filter(({ state }) => state === 'OVERDUE' || state === 'DUE');
  return { waiting, unsure: free.filter((due) => !waiting.includes(due) && (due.state === 'UNKNOWN' || due.likelyReached)).length };
}

/**
 * L'entretien `b` (maintenance.service_baseline) fait par un ordre a-t-il tenu sa tolérance ? Un seul critère dépassé suffit
 * à dire non ; tous connus et tenus, à dire oui ; sinon NULL.
 */
export const withinTolerance = sql`(SELECT CASE WHEN bool_or(NOT d.within_tolerance) THEN false WHEN count(d.within_tolerance) = count(*) AND count(*) > 0
      AND count(*) = (SELECT count(*) FROM maintenance.service_plan_criterion c
        WHERE c.tenant_id = b.tenant_id AND c.plan_id = b.plan_id AND c.plan_version = min(d.plan_version)) THEN true END
    FROM maintenance.due_item d
    WHERE d.tenant_id = b.tenant_id AND d.work_order_id = b.work_order_id AND d.plan_id = b.plan_id)`;

export interface CompletedService {
  planId: ServicePlanId;
  planName: string;
  doneOn: string;
  workOrder: { id: WorkOrderId; number: number };
  withinTolerance: boolean | null;
  meters: { kind: ServiceMeterKind; on: string; value: string }[];
}

/** Entretiens d'un actif faits par un ordre, du plus récent au plus ancien. Lire l'actif suffit. */
export async function listCompletedServices(
  transaction: TenantTransaction,
  reader: Reader,
  assetId: AssetId,
  { limit }: { limit: number },
): Promise<CompletedService[]> {
  const { rows } = await sql<CompletedService>`
    SELECT b.plan_id AS "planId", s.plan_name AS "planName", to_char(b.done_on, 'YYYY-MM-DD') AS "doneOn",
      json_build_object('id', w.id, 'number', w.number) AS "workOrder",
      ${withinTolerance} AS "withinTolerance",
      (SELECT coalesce(json_agg(json_build_object('kind', m.kind, 'on', to_char(m.day, 'YYYY-MM-DD'), 'value', trim_scale(m.value)::text)), '[]')
        FROM (VALUES ('KM', b.km_on, b.km_value), ('HOURS', b.hours_on, b.hours_value), ('CYCLES', b.cycles_on, b.cycles_value))
          m (kind, day, value) WHERE m.day IS NOT NULL) AS meters
    FROM maintenance.service_baseline b
    JOIN maintenance.work_order_service s ON s.tenant_id = b.tenant_id AND s.work_order_id = b.work_order_id AND s.plan_id = b.plan_id
    JOIN maintenance.work_order w ON w.tenant_id = b.tenant_id AND w.id = b.work_order_id
    JOIN assets.asset a ON a.tenant_id = b.tenant_id AND a.id = b.asset_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE b.asset_id = ${assetId} AND b.source = 'WORK_ORDER' AND e.org_node_id IN ${reader.visibleNodes('asset.read')}
    ORDER BY b.created_at DESC, b.id DESC LIMIT ${limit}`.execute(transaction);
  return rows;
}
