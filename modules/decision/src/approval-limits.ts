// Plafonds de montant (§14.10, S-17) : jusqu'à quel coût chaque rôle décide. Chaque réglage est une version datée, qui
// vaut pour les dossiers ouverts ensuite ; la base la fige sur chacun et refuse un choix au-dessus.
import type { ApprovalLimitsRequest, ApprovalLimitsResponse } from '@nexttransit/contracts';
import { activeTenant, recordProcessing, sql, tenantCurrency, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, assignableRoles, type MembershipId } from '@nexttransit/domain';
import { translated, type Caller, type Reader } from './caller.js';

export async function readApprovalLimits(transaction: TenantTransaction, reader: Reader): Promise<ApprovalLimitsResponse> {
  if (!(await reader.can('decision_case.read', null))) throw new AccessDenied();
  const { rows: deciding } = await sql<{ role: string }>`
    SELECT p.role_code AS role FROM iam.role_permission p WHERE p.permission_code = 'decision_case.decide'`.execute(transaction);
  const roles = assignableRoles.filter((role) => deciding.some((one) => one.role === role));
  const { rows } = await sql<{ limits: Record<string, string | null>; currency: string; setAt: string; setBy: string | null; author: MembershipId }>`
    SELECT p.limits, p.currency, to_json(p.created_at) #>> '{}' AS "setAt", m.display_name AS "setBy", p.created_by AS author
    FROM decision.approval_policy p
    LEFT JOIN iam.tenant_member_view m ON m.tenant_id = p.tenant_id AND m.membership_id = p.created_by AND m.status = 'ACTIVE'
    ORDER BY p.created_at DESC, p.id DESC LIMIT 1`.execute(transaction);
  const [policy] = rows;
  await recordProcessing(transaction, {
    operation: 'READ',
    purpose: 'decision_follow_up',
    subjectType: 'membership',
    subjectIds: policy && policy.author !== reader.self ? [policy.author] : [],
  });
  return {
    policy: policy
      ? {
          limits: roles.flatMap((role) => {
            const amount = policy.limits[role];
            return amount === undefined ? [] : [{ role, amount }];
          }),
          currency: policy.currency,
          setAt: policy.setAt,
          setBy: policy.setBy,
        }
      : null,
    roles,
    currency: await tenantCurrency(transaction),
    canManage: await reader.can('approval_limit.manage', null),
  };
}

/** Fixe les plafonds (`approval_limit.manage` sur tout le client). Un dossier déjà ouvert garde les siens. */
export async function setApprovalLimits(
  transaction: TenantTransaction,
  caller: Caller,
  { limits }: ApprovalLimitsRequest,
): Promise<void> {
  if (!(await caller.can('approval_limit.manage', null))) throw new AccessDenied();
  await translated(() =>
    transaction
      .insertInto('decision.approval_policy')
      .values({
        tenant_id: activeTenant,
        limits: JSON.stringify(Object.fromEntries(limits.map(({ role, amount }) => [role, amount]))),
        created_by: caller.membershipId,
      })
      .execute(),
  );
}
