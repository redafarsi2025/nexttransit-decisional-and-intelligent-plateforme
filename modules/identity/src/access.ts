// Avant que le client soit connu : connexion de nt_auth, par les fonctions étroites seulement.
import { callAuthFunction, type Database, type MembershipStatus, type TenantStatus } from '@nexttransit/database';
import type { MembershipId, TenantId, UserId } from '@nexttransit/domain';
import type { Actor } from './authorization.js';

export interface MembershipSummary {
  tenantId: TenantId;
  tenantName: string;
  tenantStatus: TenantStatus;
  membershipStatus: MembershipStatus;
}

/** Les clients d'une personne dont l'identité vient d'être vérifiée. */
export async function listMemberships(auth: Database, userId: UserId): Promise<MembershipSummary[]> {
  const rows = await callAuthFunction(auth, 'iam.list_memberships', userId);
  return rows.map((row) => ({
    tenantId: row.tenant_id,
    tenantName: row.tenant_name,
    tenantStatus: row.tenant_status,
    membershipStatus: row.membership_status,
  }));
}

/** À quel titre cette personne entre chez ce client ; `null` pour tout refus, sans en dire la cause. */
export async function resolveAccess(
  auth: Database,
  userId: UserId,
  tenantId: TenantId,
): Promise<Actor | null> {
  const [access] = await callAuthFunction(auth, 'iam.resolve_access', userId, tenantId);
  if (!access) return null;
  return access.membership_id === null
    ? { kind: 'SUPPORT', userId }
    : { kind: 'MEMBER', membershipId: access.membership_id as MembershipId };
}
