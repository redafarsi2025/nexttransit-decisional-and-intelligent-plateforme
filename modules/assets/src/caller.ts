// Ce que l'application fournit au module : qui agit, la décision du module identity, et le canal de la commande.
import {
  RuleViolation,
  type MembershipId,
  type OrgNodeId,
  type UserId,
} from '@nexttransit/domain';
import type { Expression } from '@nexttransit/database';

export type AssetPermission =
  | 'asset.read'
  | 'asset.manage'
  | 'meter.record'
  | 'expense.read'
  | 'expense.manage'
  /** Litres et consommation, sans aucun montant. */
  | 'fuel.read'
  | 'assignment.read'
  | 'assignment.manage';
/** Une dépense cite un contrat : sa fiche se montre à qui peut la lire. */
export type NodePermission = AssetPermission | 'contract.read';

export interface Reader {
  /** Sous-requête des nœuds permis : `authorize(…).visibleNodes(permission)`. */
  visibleNodes: (permission: NodePermission) => Expression<OrgNodeId>;
  /** `node` à `null` : la permission vaut pour tout le client, même avant le premier lieu. */
  can: (permission: AssetPermission, node: OrgNodeId | null) => Promise<boolean>;
}
export interface Caller extends Reader {
  membershipId: MembershipId;
  /** La personne, pour l'acteur des événements (§8.1). */
  userId: UserId;
  /** Par où la commande est arrivée. Un import passe par le registre, qui écrit « import ». */
  channel: 'web' | 'mobile' | 'api';
}

/** Refus du module, par un code stable traduit à l'écran (section `Assets.refusal` des messages). */
export const assetRefusals = [
  'assets.code_invalid',
  'assets.name_invalid',
  'assets.value_invalid',
  'assets.year_invalid',
  'assets.date_invalid',
  'assets.class_exists',
  'assets.asset_exists',
  'assets.identifier_in_use',
  'assets.not_a_site',
  'assets.meter_not_in_class',
  'assets.reading_future',
  'assets.reading_exists',
  'assets.asset_retired',
  'assets.lifecycle_transition',
  'assets.exit_future',
  'assets.exit_before_commissioning',
  'assets.exit_unfinished',
  'assets.expense_category_exists',
  'assets.expense_category_closed',
  'assets.expense_price_nature',
  'assets.expense_percent_invalid',
  'assets.expense_currency_invalid',
  'assets.expense_window_invalid',
  'assets.expense_place_required',
  'assets.expense_cancelled',
  'assets.expense_reason_required',
  'assets.fuel_meter_absent',
  'assets.fuel_setting_incomplete',
  'assets.document_type_exists',
  'assets.document_type_closed',
  'assets.document_withdrawn',
  'assets.exit_custody',
  'assets.custody_future',
  'assets.site_closed',
  'assets.movement_open',
  'assets.movement_same_site',
  'assets.movement_order',
  'assets.arrival_before_return',
  'assets.movement_ended',
  'assets.arrival_order',
  'assets.assignment_overlap',
  'assets.assignment_movement',
  'assets.assignment_ended',
  'assets.assignment_order',
  'assets.not_a_team',
  'assets.person_not_allowed',
  'assets.person_closed',
] as const;
export type AssetRefusal = (typeof assetRefusals)[number];

export function refuse(code: AssetRefusal): never {
  throw new RuleViolation(code);
}

/**
 * La base tient les règles ; ses refus deviennent les codes du module. Une autre erreur passe telle quelle.
 * La transaction est perdue après un refus de la base : le refus traduit l'annule entière.
 */
export async function translated<T>(work: () => Promise<T>, refusals: Record<string, AssetRefusal>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const { constraint } = error as { constraint?: unknown };
    const code = typeof constraint === 'string' ? refusals[constraint] : undefined;
    if (code) refuse(code);
    throw error;
  }
}
