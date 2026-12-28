// Ce que l'application fournit au module : qui agit, la décision du module identity, et le canal de la commande.
import { RuleViolation, type MembershipId, type OrgNodeId, type UserId } from '@nexttransit/domain';
import type { Expression } from '@nexttransit/database';

export type MaintenancePermission =
  | 'asset.read'
  | 'defect.report'
  | 'defect.triage'
  | 'downtime.declare'
  | 'downtime.plan'
  | 'downtime.release'
  | 'work_order.propose'
  | 'work_order.manage'
  | 'work_order.execute'
  | 'work_order.release'
  | 'work_order_labour.read'
  | 'downtime_cost.read'
  | 'downtime_cost.manage'
  | 'service_plan.manage'
  | 'inspection.record'
  | 'inspection_limit.manage';

export interface Reader {
  /** Sous-requête des nœuds permis : `authorize(…).visibleNodes(permission)`. */
  visibleNodes: (permission: MaintenancePermission) => Expression<OrgNodeId>;
  can: (permission: MaintenancePermission, node: OrgNodeId | null) => Promise<boolean>;
  /** L'appartenance de la personne qui lit ; `null` pour un accès support. */
  self: MembershipId | null;
}
export interface Caller extends Reader {
  membershipId: MembershipId;
  /** La personne, pour l'acteur des événements (§8.1). */
  userId: UserId;
  channel: 'web' | 'mobile' | 'api';
}

/** Refus du module, par un code stable traduit à l'écran (section `Maintenance.refusal` des messages). */
export const maintenanceRefusals = [
  'maintenance.description_invalid',
  'maintenance.reason_invalid',
  'maintenance.reason_required',
  'maintenance.date_invalid',
  'maintenance.date_future',
  'maintenance.asset_retired',
  'maintenance.defect_closed',
  'maintenance.nothing_changed',
  'maintenance.system_unknown',
  'maintenance.reporter_lowers',
  'maintenance.downtime_open',
  'maintenance.downtime_overlap',
  'maintenance.downtime_closed',
  'maintenance.planned_end_required',
  'maintenance.planned_end_forbidden',
  'maintenance.planned_end_before_start',
  'maintenance.end_before_start',
  'maintenance.downtime_work_order_open',
  'maintenance.text_invalid',
  'maintenance.quantity_invalid',
  'maintenance.defect_not_triaged',
  'maintenance.work_order_closed',
  'maintenance.work_order_transition',
  'maintenance.work_order_incomplete',
  'maintenance.work_order_not_open',
  'maintenance.labour_end_before_start',
  'maintenance.labour_too_long',
  'maintenance.labour_overlap',
  'maintenance.parts_exist',
  'maintenance.no_parts_declared',
  'maintenance.own_work',
  'maintenance.needless_exception',
  'maintenance.rate_target',
  'maintenance.asset_unknown',
  'maintenance.amount_invalid',
  'maintenance.plan_target',
  'maintenance.plan_name_used',
  'maintenance.plan_retired',
  'maintenance.plan_changed',
  'maintenance.plan_replaces',
  'maintenance.plan_not_applied',
  'maintenance.plan_criteria',
  'maintenance.plan_margins',
  'maintenance.plan_meter',
  'maintenance.meter_value_invalid',
  'maintenance.baseline_before_order',
  'maintenance.baseline_proven',
  'maintenance.service_ordered',
  'maintenance.service_order_kind',
  'maintenance.point_name_used',
  'maintenance.point_retired',
  'maintenance.point_other_class',
  'maintenance.unit_unknown',
  'maintenance.limits_invalid',
  'maintenance.limits_changed',
  'maintenance.value_invalid',
  'maintenance.inspection_empty',
  'maintenance.measurement_discarded',
  'maintenance.already_settled',
  'maintenance.needs_network',
] as const;
export type MaintenanceRefusal = (typeof maintenanceRefusals)[number];

export function refuse(code: MaintenanceRefusal): never {
  throw new RuleViolation(code);
}

/**
 * La base tient les règles ; ses refus deviennent les codes du module. Une autre erreur passe telle quelle.
 * La transaction est perdue après un refus de la base : le refus traduit l'annule entière.
 */
export async function translated<T>(work: () => Promise<T>, refusals: Record<string, MaintenanceRefusal>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const { constraint } = error as { constraint?: unknown };
    const code = typeof constraint === 'string' ? refusals[constraint] : undefined;
    if (code) refuse(code);
    throw error;
  }
}
