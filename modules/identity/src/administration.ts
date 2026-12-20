// Donner et retirer des accès. Toute règle qui empêche une élévation est ici ou dans la base.
import { activeTenant, lockTenant, sql, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type MembershipId, type OrgNodeId, type UserId } from '@nexttransit/domain';
import { authorize, type Actor, type Permission } from './authorization.js';

/** Rôles qu'un client peut donner (§31.5). SUPPORT n'en est pas : il passe par un accès temporaire. */
export const assignableRoles = [
  'TENANT_ADMIN',
  'EXECUTIVE',
  'FINANCE_EXECUTIVE',
  'FLEET_MANAGER',
  'WORKSHOP_MANAGER',
  'TECHNICIAN',
  'OPERATOR',
  'CONTROLLER',
  'AUDITOR',
] as const;
export type AssignableRole = (typeof assignableRoles)[number];

function memberOf(actor: Actor): MembershipId {
  if (actor.kind !== 'MEMBER') throw new AccessDenied();
  return actor.membershipId;
}

/** Exige la permission, et toutes celles du rôle : personne ne donne plus que ce qu'il a, ni pour plus longtemps. */
async function requireDelegation(
  transaction: TenantTransaction,
  actor: Actor,
  permission: Permission,
  role: string,
  node: OrgNodeId | null,
  until?: Date | null,
): Promise<void> {
  const { can } = authorize(transaction, actor);
  const given = await transaction
    .selectFrom('iam.role_permission')
    .select('permission_code')
    .where('role_code', '=', role)
    .execute();
  for (const needed of [permission, ...given.map((row) => row.permission_code as Permission)]) {
    if (!(await can(needed, node, until))) throw new AccessDenied();
  }
}

/** Pour retirer un accès sur un nœud terminé, où plus personne n'a de droit, il faut l'avoir sur tout le client. */
async function reachableScope(
  transaction: TenantTransaction,
  actor: Actor,
  permission: Permission,
  node: OrgNodeId | null,
): Promise<OrgNodeId | null> {
  return (await authorize(transaction, actor).can(permission, node)) ? node : null;
}

/** Attribution en cours ou à venir. */
const isOpen = sql<boolean>`(valid_to IS NULL OR valid_to > statement_timestamp())`;

export interface RoleGrant {
  membershipId: MembershipId;
  role: AssignableRole;
  /** `null` : tout le client. */
  node: OrgNodeId | null;
  /** Par défaut, dès maintenant et sans fin. */
  validFrom?: Date;
  validTo?: Date;
}

/** Donne un rôle et rend l'identifiant de l'attribution. */
export async function assignRole(
  transaction: TenantTransaction,
  actor: Actor,
  grant: RoleGrant,
): Promise<string> {
  const author = memberOf(actor);
  await lockTenant(transaction);
  if (grant.membershipId === author) throw new AccessDenied();
  await requireDelegation(transaction, actor, 'role.assign', grant.role, grant.node, grant.validTo ?? null);
  const target = await transaction
    .selectFrom('iam.tenant_membership')
    .select('id')
    .where('id', '=', grant.membershipId)
    .where('status', '<>', 'REVOKED')
    .executeTakeFirst();
  if (!target) throw new AccessDenied();
  const { id } = await transaction
    .insertInto('iam.role_assignment')
    .values({
      tenant_id: activeTenant,
      membership_id: target.id,
      role_code: grant.role,
      scope: grant.node === null ? 'TENANT' : 'NODE',
      org_node_id: grant.node,
      valid_from: grant.validFrom,
      valid_to: grant.validTo ?? null,
      created_by: author,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

/** Termine une attribution en cours ou à venir. Elle reste lisible. */
export async function endRole(
  transaction: TenantTransaction,
  actor: Actor,
  assignmentId: string,
): Promise<void> {
  const author = memberOf(actor);
  await lockTenant(transaction);
  const assignment = await transaction
    .selectFrom('iam.role_assignment')
    .select(['membership_id', 'role_code', 'org_node_id'])
    .where('id', '=', assignmentId)
    .where(isOpen)
    .executeTakeFirst();
  if (!assignment || assignment.membership_id === author) throw new AccessDenied();
  const scope = await reachableScope(transaction, actor, 'role.assign', assignment.org_node_id);
  await requireDelegation(transaction, actor, 'role.assign', assignment.role_code, scope);
  await transaction
    .updateTable('iam.role_assignment')
    .set({ valid_to: sql`greatest(statement_timestamp(), valid_from)`, version: sql`version + 1` })
    .where('id', '=', assignmentId)
    .execute();
}

/**
 * Suspend, réactive ou révoque un membre. Une révocation termine aussi ses rôles : s'il est réinvité un
 * jour, il ne les retrouve pas. Un membre révoqué ne revient que par une nouvelle invitation.
 */
export async function changeMembershipStatus(
  transaction: TenantTransaction,
  actor: Actor,
  membershipId: MembershipId,
  status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED',
): Promise<void> {
  const author = memberOf(actor);
  await lockTenant(transaction);
  const allowed = await authorize(transaction, actor).can('member.manage', null);
  if (!allowed || membershipId === author) throw new AccessDenied();
  // Suspendre ferme ses rôles, réactiver les rouvre : il faut en avoir toutes les permissions.
  const roles = await transaction
    .selectFrom('iam.role_assignment')
    .select(['role_code', 'org_node_id'])
    .where('membership_id', '=', membershipId)
    .where(isOpen)
    .execute();
  for (const { role_code, org_node_id } of roles) {
    const scope = await reachableScope(transaction, actor, 'member.manage', org_node_id);
    await requireDelegation(transaction, actor, 'member.manage', role_code, scope);
  }
  const changed = await transaction
    .updateTable('iam.tenant_membership')
    .set({
      status,
      revoked_at: status === 'REVOKED' ? sql`statement_timestamp()` : null,
      version: sql`version + 1`,
    })
    .where('id', '=', membershipId)
    .where('status', '<>', 'REVOKED')
    .returning('id')
    .executeTakeFirst();
  if (!changed) throw new AccessDenied();
  if (status !== 'REVOKED') return;
  await transaction
    .updateTable('iam.role_assignment')
    .set({ valid_to: sql`greatest(statement_timestamp(), valid_from)`, version: sql`version + 1` })
    .where('membership_id', '=', membershipId)
    .where(isOpen)
    .execute();
}

export interface SupportGrant {
  /** Personne de l'équipe de support. Jamais un membre du client, quel que soit son état. */
  userId: UserId;
  reason: string;
  /** `null` : tout le client. */
  node: OrgNodeId | null;
  /** 72 au plus, contrôlé par la base. */
  hours: number;
}

export async function grantSupportAccess(
  transaction: TenantTransaction,
  actor: Actor,
  grant: SupportGrant,
): Promise<string> {
  const author = memberOf(actor);
  await lockTenant(transaction);
  await requireDelegation(transaction, actor, 'support.grant', 'SUPPORT', grant.node);
  const member = await transaction
    .selectFrom('iam.tenant_membership')
    .select('id')
    .where('user_id', '=', grant.userId)
    .executeTakeFirst();
  if (member) throw new AccessDenied();
  const { id } = await transaction
    .insertInto('iam.support_access_grant')
    .values({
      tenant_id: activeTenant,
      user_id: grant.userId,
      reason: grant.reason,
      scope: grant.node === null ? 'TENANT' : 'NODE',
      org_node_id: grant.node,
      granted_by: author,
      expires_at: sql`now() + make_interval(hours => ${grant.hours}::integer)`,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

export async function revokeSupportAccess(
  transaction: TenantTransaction,
  actor: Actor,
  grantId: string,
): Promise<void> {
  memberOf(actor);
  await lockTenant(transaction);
  const grant = await transaction
    .selectFrom('iam.support_access_grant')
    .select('org_node_id')
    .where('id', '=', grantId)
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  if (!grant) throw new AccessDenied();
  const scope = await reachableScope(transaction, actor, 'support.grant', grant.org_node_id);
  await requireDelegation(transaction, actor, 'support.grant', 'SUPPORT', scope);
  await transaction
    .updateTable('iam.support_access_grant')
    .set({ revoked_at: sql`statement_timestamp()`, version: sql`version + 1` })
    .where('id', '=', grantId)
    .execute();
}
