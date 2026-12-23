// Ce que l'application fournit au module : qui agit, et la décision du module identity.
import type { Expression, TenantTransaction } from '@nexttransit/database';
import { sql } from '@nexttransit/database';
import { AccessDenied, RuleViolation, type MembershipId, type OrgNodeId } from '@nexttransit/domain';

export type CommercialPermission = 'contract.read' | 'contract.manage' | 'contract.confirm';

export interface Reader {
  /** Sous-requête des nœuds permis : `authorize(…).visibleNodes(permission)`. */
  visibleNodes: (permission: CommercialPermission) => Expression<OrgNodeId>;
  /** `node` à `null` : la permission vaut pour tout le client, même avant le premier lieu. */
  can: (permission: CommercialPermission, node: OrgNodeId | null) => Promise<boolean>;
  /** L'appartenance de la personne qui lit ; `null` pour un accès support. */
  self: MembershipId | null;
}
export interface Caller extends Reader {
  membershipId: MembershipId;
}

/** Refus du module, par un code stable traduit à l'écran (section `Contracts.refusal` des messages). */
export const commercialRefusals = [
  'commercial.code_invalid',
  'commercial.name_invalid',
  'commercial.date_invalid',
  'commercial.amount_invalid',
  'commercial.currency_invalid',
  'commercial.role_required',
  'commercial.party_exists',
  'commercial.party_unknown',
  'commercial.party_role',
  'commercial.party_closed',
  'commercial.party_role_used',
  'commercial.contract_exists',
  'commercial.place_refused',
  'commercial.period_reversed',
  'commercial.signed_future',
  'commercial.record_closed',
  'commercial.record_changed',
  'commercial.already_confirmed',
  'commercial.confirm_own',
  'commercial.confirm_incomplete',
] as const;
export type CommercialRefusal = (typeof commercialRefusals)[number];

export function refuse(code: CommercialRefusal): never {
  throw new RuleViolation(code);
}

/** Les règles sont tenues par la base ; ses refus deviennent les codes du module. */
const refusals: Record<string, CommercialRefusal> = {
  third_party_code_key: 'commercial.party_exists',
  third_party_name_key_check: 'commercial.name_invalid',
  third_party_role: 'commercial.role_required',
  third_party_role_used: 'commercial.party_role_used',
  third_party_closed: 'commercial.record_closed',
  contract_code_key: 'commercial.contract_exists',
  contract_period: 'commercial.period_reversed',
  contract_place: 'commercial.place_refused',
  contract_party_role: 'commercial.party_role',
  contract_party_closed: 'commercial.party_closed',
  contract_signed_future: 'commercial.signed_future',
  contract_closed: 'commercial.record_closed',
  contract_confirm_own: 'commercial.confirm_own',
  contract_confirm_incomplete: 'commercial.confirm_incomplete',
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

/** Les tiers sont communs à tout le client : il suffit d'avoir le droit quelque part. */
export async function demandSomewhere(
  transaction: TenantTransaction,
  reader: Reader,
  permission: CommercialPermission,
): Promise<void> {
  if (await reader.can(permission, null)) return;
  const { rows } = await sql<{ allowed: boolean }>`SELECT EXISTS ${reader.visibleNodes(permission)} AS allowed`.execute(
    transaction,
  );
  if (rows[0]?.allowed !== true) throw new AccessDenied();
}
