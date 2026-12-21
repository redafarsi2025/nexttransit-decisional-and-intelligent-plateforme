// Inviter une personne, c'est lui donner un rôle plus tard : les mêmes droits sont exigés, deux fois.
import {
  activeTenant,
  callAuthFunction,
  lockTenant,
  recordProcessing,
  sql,
  withTenant,
  type AcceptanceOutcome,
  type Database,
  type Locale,
  type TenantTransaction,
} from '@nexttransit/database';
import {
  AccessDenied,
  RuleViolation,
  type AssignableRole,
  type MembershipId,
  type OrgNodeId,
  type UserId,
} from '@nexttransit/domain';
import type { NewAccount } from './accounts.js';
import { memberOf, reachableScope, requireDelegation } from './administration.js';
import { authorize, type Actor } from './authorization.js';
import { durations } from './assumptions.js';
import { hashPassword, hashToken, newToken } from './secrets.js';

/**
 * Gérer les membres, et donner ce rôle. Le rôle invité n'a pas de fin : un droit temporaire ne suffit donc pas.
 * Vérifié à l'invitation, puis à l'acceptation : l'auteur peut avoir perdu ses droits entre les deux.
 */
async function requireInvitationRights(
  transaction: TenantTransaction,
  author: Actor,
  role: string,
  node: OrgNodeId | null,
): Promise<void> {
  if (!(await authorize(transaction, author).can('member.manage', null, null))) throw new AccessDenied();
  await requireDelegation(transaction, author, 'role.assign', role, node, null);
}

export interface NewInvitation {
  email: string;
  role: AssignableRole;
  /** `null` : tout le client. */
  node: OrgNodeId | null;
}

/** Crée l'invitation et rend son identifiant. Le jeton est créé plus tard, au moment de l'envoi. */
export async function inviteMember(
  transaction: TenantTransaction,
  actor: Actor,
  { email, role, node }: NewInvitation,
): Promise<string> {
  const author = memberOf(actor);
  await lockTenant(transaction);
  await requireInvitationRights(transaction, actor, role, node);
  const member = await transaction
    .selectFrom('iam.tenant_member_view')
    .select('membership_id')
    .where(sql<string>`lower(email)`, '=', sql<string>`lower(${email})`)
    .executeTakeFirst();
  if (member) throw new RuleViolation('invitation_already_member');
  const { id } = await transaction
    .insertInto('iam.invitation')
    .values({
      tenant_id: activeTenant,
      email,
      role_code: role,
      scope: node === null ? 'TENANT' : 'NODE',
      org_node_id: node,
      created_by: author,
      expires_at: sql`now() + make_interval(secs => ${durations.invitation}::integer)`,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

export interface InvitationSummary {
  id: string;
  email: string;
  role: string;
  nodeId: OrgNodeId | null;
  invitedBy: MembershipId;
  expiresAt: Date;
}

/** Les invitations sans réponse, expirées comprises. */
export async function listInvitations(
  transaction: TenantTransaction,
  actor: Actor,
): Promise<InvitationSummary[]> {
  if (!(await authorize(transaction, actor).can('member.read', null))) throw new AccessDenied();
  const invitations = await transaction
    .selectFrom('iam.invitation')
    .select(['id', 'email', 'role_code as role', 'org_node_id as nodeId'])
    .select(['created_by as invitedBy', 'expires_at as expiresAt'])
    .where('accepted_at', 'is', null)
    .where('cancelled_at', 'is', null)
    .orderBy('created_at')
    .execute();
  // L'adresse de chaque invité : consultation inscrite au carnet (loi 18-07, art. 41 bis 3 ; S-04).
  await recordProcessing(transaction, {
    operation: 'READ',
    purpose: 'member_administration',
    subjectType: 'invitation',
    subjectIds: invitations.map(({ id }) => id),
  });
  return invitations;
}

/** Annuler retire un accès promis : mêmes droits que pour révoquer un membre qui aurait ce rôle. */
export async function cancelInvitation(
  transaction: TenantTransaction,
  actor: Actor,
  invitationId: string,
): Promise<void> {
  memberOf(actor);
  await lockTenant(transaction);
  const invitation = await transaction
    .selectFrom('iam.invitation')
    .select(['role_code', 'org_node_id'])
    .where('id', '=', invitationId)
    .where('accepted_at', 'is', null)
    .where('cancelled_at', 'is', null)
    .executeTakeFirst();
  const isManager = await authorize(transaction, actor).can('member.manage', null);
  if (!invitation || !isManager) throw new AccessDenied();
  const scope = await reachableScope(transaction, actor, 'member.manage', invitation.org_node_id);
  await requireDelegation(transaction, actor, 'member.manage', invitation.role_code, scope);
  await transaction
    .updateTable('iam.invitation')
    .set({ cancelled_at: sql`statement_timestamp()`, version: sql`version + 1` })
    .where('id', '=', invitationId)
    .execute();
}

export interface InvitationMessage {
  token: string;
  email: string;
  tenantName: string;
  locale: Locale;
}

/** Pour le worker : pose un jeton neuf sur une invitation en cours. Un nouvel essai d'envoi remplace le précédent. */
export async function issueInvitationToken(
  transaction: TenantTransaction,
  invitationId: string,
): Promise<InvitationMessage | null> {
  const token = newToken();
  const invitation = await transaction
    .updateTable('iam.invitation')
    .set({ token_hash: hashToken(token), version: sql`version + 1` })
    .where('id', '=', invitationId)
    .where('accepted_at', 'is', null)
    .where('cancelled_at', 'is', null)
    .where('expires_at', '>', sql<Date>`statement_timestamp()`)
    .returning('email')
    .executeTakeFirst();
  if (!invitation) return null;
  const tenant = await transaction
    .selectFrom('iam.tenant')
    .select(['name', 'default_locale'])
    .executeTakeFirstOrThrow();
  return { token, email: invitation.email, tenantName: tenant.name, locale: tenant.default_locale };
}

/**
 * Accepte une invitation, avec un compte connecté (`userId`) ou nouveau (`account`). `INVALID` pour tout jeton
 * refusé, sans dire pourquoi : inconnu, expiré, annulé, ou auteur qui n'a plus les droits.
 *
 * L'écriture passe par nt_auth, car nt_app ne crée ni compte ni appartenance. Elle a lieu pendant que cette
 * transaction tient le verrou du client : les droits de l'auteur ne peuvent pas changer entre les deux.
 */
export async function acceptInvitation(
  { auth, api }: { auth: Database; api: Database },
  token: string,
  userId: UserId | null,
  account?: NewAccount,
): Promise<AcceptanceOutcome | 'INVALID'> {
  const tokenHash = hashToken(token);
  const [found] = await callAuthFunction(auth, 'iam.find_invitation', tokenHash);
  if (!found) return 'INVALID';
  const secretHash = account ? await hashPassword(account.password) : null;
  try {
    return await withTenant(api, found.tenant_id, async (transaction) => {
      await lockTenant(transaction);
      const invitation = await transaction
        .selectFrom('iam.invitation')
        .select(['role_code', 'org_node_id', 'created_by'])
        .where('id', '=', found.invitation_id)
        .executeTakeFirstOrThrow();
      const author: Actor = { kind: 'MEMBER', membershipId: invitation.created_by };
      await requireInvitationRights(transaction, author, invitation.role_code, invitation.org_node_id);
      const [accepted] = await callAuthFunction(
        auth,
        'iam.accept_invitation',
        tokenHash,
        userId,
        account?.displayName ?? null,
        secretHash,
      );
      return accepted?.outcome ?? 'INVALID';
    });
  } catch (error) {
    if (error instanceof AccessDenied) return 'INVALID';
    throw error;
  }
}
