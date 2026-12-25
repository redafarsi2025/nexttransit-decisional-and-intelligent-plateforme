// Ce que l'application fournit au module : qui agit, la décision du module identity, et le canal de la commande.
import type { AlertDataPermission } from '@nexttransit/contracts';
import type { Expression } from '@nexttransit/database';
import { RuleViolation, type MembershipId, type OrgNodeId, type UserId } from '@nexttransit/domain';

export type DecisionPermission =
  | 'decision_case.read'
  | 'decision_case.prepare'
  | 'decision_case.decide'
  | 'decision_action.execute'
  | 'approval_limit.manage';
export type AlertPermission = 'alert.read' | 'alert.treat' | 'alert_rule.manage';
/** Un dossier de contrat montre sa fiche, une alerte montre ses faits : il faut aussi le droit de les lire. */
export type NodePermission = DecisionPermission | AlertPermission | AlertDataPermission | 'downtime_cost.read';
/** Les membres actifs qui ont toutes ces permissions sur ce lieu (`membersWith` du module identity). */
export type MembersWith = (permissions: readonly NodePermission[], node: OrgNodeId) => Promise<MembershipId[]>;

export interface Reader {
  /** Sous-requête des nœuds permis : `authorize(…).visibleNodes(permission)`. */
  visibleNodes: (permission: NodePermission) => Expression<OrgNodeId>;
  can: (permission: NodePermission, node: OrgNodeId | null) => Promise<boolean>;
  /** L'appartenance de la personne qui lit ; `null` pour un accès support. */
  self: MembershipId | null;
  membersWith: MembersWith;
}
/** La personne a-t-elle toutes ces permissions sur tout le client ? */
export async function canEverywhere(reader: Reader, permissions: readonly NodePermission[]): Promise<boolean> {
  for (const permission of permissions) if (!(await reader.can(permission, null))) return false;
  return true;
}

export interface Caller extends Reader {
  membershipId: MembershipId;
  /** La personne, pour l'acteur des événements (§8.1). */
  userId: UserId;
  channel: 'web' | 'mobile' | 'api';
}

/** Refus du module, par un code stable traduit à l'écran (section `Decision.refusal` des messages). */
export const decisionRefusals = [
  'decision.text_invalid',
  'decision.reason_required',
  'decision.asset_retired',
  'decision.contract_closed',
  'decision.origin_not_triaged',
  'decision.origin_rejected',
  'decision.case_already_open',
  'decision.due_past',
  'decision.case_closed',
  'decision.case_transition',
  'decision.case_not_open',
  'decision.case_incomplete',
  'decision.reliability_required',
  'decision.not_corroborated',
  'decision.contract_unconfirmed',
  'decision.contract_changed',
  'decision.evidence_state',
  'decision.evidence_exists',
  'decision.case_not_prepared',
  'decision.case_changed',
  'decision.review_past',
  'decision.low_reliability',
  'decision.own_case',
  'decision.needless_exception',
  'decision.alert_closed',
  'decision.alert_transition',
  'decision.alert_owner',
  'decision.alert_future',
  'decision.alert_snooze_date',
  'decision.alert_snooze_critical',
  'decision.alert_outcome',
  'decision.alert_subject',
  'decision.alert_refuted',
  'decision.rule_policy',
  'decision.rule_raises',
  'decision.rule_responsible',
  'decision.rule_escalation',
  'decision.strength_required',
  'decision.strength_above',
  'decision.baseline_required',
  'decision.baseline_indicator',
  'decision.over_limit',
  'decision.cost_unknown',
  'decision.not_decided',
  'decision.action_required',
  'decision.action_needless',
  'decision.action_owner',
  'decision.action_due_past',
  'decision.action_changed',
  'decision.action_same',
  'decision.action_finished',
  'decision.action_proof',
  'decision.action_done_date',
  'decision.follow_up_closed',
  'decision.review_early',
  'decision.review_action_open',
  'decision.review_no_action',
  'decision.review_no_baseline',
  'decision.review_indicator',
  'decision.review_period',
  'decision.review_not_measured',
  'decision.review_next_past',
  'decision.lesson_required',
  'decision.limits_invalid',
  'decision.limits_unlimited',
  'decision.rule_parameter',
  'decision.rule_awaiting',
  'decision.cost_lines',
  'decision.cost_stop',
  'decision.option_replaced',
  'decision.cost_record',
] as const;
export type DecisionRefusal = (typeof decisionRefusals)[number];

export function refuse(code: DecisionRefusal): never {
  throw new RuleViolation(code);
}

/** Les règles sont tenues par la base ; ses refus deviennent les codes du module. */
const refusals: Record<string, DecisionRefusal> = {
  control_case_asset_retired: 'decision.asset_retired',
  control_case_contract_closed: 'decision.contract_closed',
  control_case_contract_open_key: 'decision.case_already_open',
  control_case_contract_unconfirmed: 'decision.contract_unconfirmed',
  control_case_contract_changed: 'decision.contract_changed',
  decision_contract_changed: 'decision.contract_changed',
  case_item_contract_key: 'decision.evidence_exists',
  control_case_origin: 'decision.origin_not_triaged',
  control_case_origin_rejected: 'decision.origin_rejected',
  decision_origin_rejected: 'decision.origin_rejected',
  control_case_origin_open_key: 'decision.case_already_open',
  control_case_due_past: 'decision.due_past',
  control_case_closed: 'decision.case_closed',
  control_case_transition: 'decision.case_transition',
  control_case_incomplete: 'decision.case_incomplete',
  control_case_reliability_required: 'decision.reliability_required',
  control_case_uncorroborated: 'decision.not_corroborated',
  case_transition_justified: 'decision.reason_required',
  case_entry_status: 'decision.case_not_open',
  case_item_defect_state: 'decision.evidence_state',
  case_item_defect_key: 'decision.evidence_exists',
  case_item_downtime_key: 'decision.evidence_exists',
  decision_status: 'decision.case_not_prepared',
  decision_case_changed: 'decision.case_changed',
  decision_review_past: 'decision.review_past',
  decision_low_reliability: 'decision.low_reliability',
  decision_own_case: 'decision.own_case',
  decision_needless_exception: 'decision.needless_exception',
  alert_closed: 'decision.alert_closed',
  alert_transition: 'decision.alert_transition',
  alert_owner: 'decision.alert_owner',
  alert_future: 'decision.alert_future',
  alert_snooze_date: 'decision.alert_snooze_date',
  alert_snooze_critical: 'decision.alert_snooze_critical',
  alert_outcome_verdict: 'decision.alert_outcome',
  alert_event_justified: 'decision.reason_required',
  control_case_alert_closed: 'decision.alert_closed',
  control_case_alert_subject: 'decision.alert_subject',
  control_case_alert_open_key: 'decision.case_already_open',
  case_item_alert_subject: 'decision.alert_subject',
  control_case_alert_refuted: 'decision.alert_refuted',
  decision_alert_refuted: 'decision.alert_refuted',
  case_item_alert_key: 'decision.evidence_exists',
  rule_setting_policy: 'decision.rule_policy',
  rule_setting_raises: 'decision.rule_raises',
  rule_setting_responsible: 'decision.rule_responsible',
  control_case_strength_required: 'decision.strength_required',
  control_case_strength_above: 'decision.strength_above',
  decision_baseline_required: 'decision.baseline_required',
  decision_baseline_indicator: 'decision.baseline_indicator',
  // La preuve citée n'est pas dans ce dossier.
  decision_baseline_fkey: 'decision.baseline_indicator',
  decision_over_limit: 'decision.over_limit',
  decision_cost_unknown: 'decision.cost_unknown',
  action_decision: 'decision.action_needless',
  action_owner: 'decision.action_owner',
  action_due_past: 'decision.action_due_past',
  action_change: 'decision.action_same',
  action_finished: 'decision.action_finished',
  action_proof: 'decision.action_proof',
  action_done_date: 'decision.action_done_date',
  action_event_justified: 'decision.reason_required',
  action_closed: 'decision.follow_up_closed',
  outcome_closed: 'decision.follow_up_closed',
  outcome_early: 'decision.review_early',
  outcome_action_open: 'decision.review_action_open',
  outcome_no_action: 'decision.review_no_action',
  outcome_no_baseline: 'decision.review_no_baseline',
  outcome_indicator: 'decision.review_indicator',
  outcome_period: 'decision.review_period',
  outcome_not_measured: 'decision.review_not_measured',
  outcome_next_past: 'decision.review_next_past',
  outcome_lesson_required: 'decision.lesson_required',
  approval_policy_limits: 'decision.limits_invalid',
  approval_policy_unlimited: 'decision.limits_unlimited',
  rule_setting_parameter: 'decision.rule_parameter',
  rule_setting_awaiting: 'decision.rule_awaiting',
  decision_option_lines: 'decision.cost_lines',
  decision_option_stop: 'decision.cost_stop',
  decision_option_course: 'decision.cost_lines',
  // L'option corrigée est d'un autre dossier, ou l'a déjà été.
  decision_option_replaces_fkey: 'decision.option_replaced',
  decision_option_replaces_key: 'decision.option_replaced',
  decision_option_replaced: 'decision.option_replaced',
  outcome_cost_lines: 'decision.cost_lines',
  outcome_cost_record: 'decision.cost_record',
};

/** Une autre erreur passe telle quelle. Après un refus, la transaction entière est annulée. */
export async function translated<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const { constraint } = error as { constraint?: unknown };
    const code = typeof constraint === 'string' ? refusals[constraint] : undefined;
    if (code) refuse(code);
    throw error;
  }
}
