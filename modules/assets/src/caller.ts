// Ce que l'application fournit au module : qui agit, la décision du module identity, et le canal de la commande.
import { RuleViolation, type MembershipId, type OrgNodeId, type UserId } from '@nexttransit/domain';
import type { Expression } from '@nexttransit/database';

export type AssetPermission = 'asset.read' | 'asset.manage' | 'meter.record';

export interface Reader {
  /** Sous-requête des nœuds permis : `authorize(…).visibleNodes(permission)`. */
  visibleNodes: (permission: AssetPermission) => Expression<OrgNodeId>;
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
] as const;
export type AssetRefusal = (typeof assetRefusals)[number];

export function refuse(code: AssetRefusal): never {
  throw new RuleViolation(code);
}
