import { recordProcessing, type MembershipStatus, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type MembershipId, type OrgNodeId } from '@nexttransit/domain';
import { isOpen } from './administration.js';
import { authorize, type Actor } from './authorization.js';

export interface MemberSummary {
  id: MembershipId;
  displayName: string;
  email: string;
  status: MembershipStatus;
  /** Attributions en cours ou à venir. `nodeId: null` : tout le client. */
  roles: { assignmentId: string; role: string; nodeId: OrgNodeId | null; validFrom: Date; validTo: Date | null }[];
}

/** Les membres du client, sauf ceux qui sont révoqués. */
export async function listMembers(transaction: TenantTransaction, actor: Actor): Promise<MemberSummary[]> {
  if (!(await authorize(transaction, actor).can('member.read', null))) throw new AccessDenied();
  const members = await transaction
    .selectFrom('iam.tenant_member_view')
    .select(['membership_id as id', 'display_name as displayName', 'email', 'status'])
    .orderBy('display_name')
    .orderBy('membership_id')
    .execute();
  // Nom et adresse de chacun : consultation inscrite au carnet (loi 18-07, art. 41 bis 3 ; S-04).
  await recordProcessing(transaction, {
    operation: 'READ',
    purpose: 'member_administration',
    subjectType: 'membership',
    subjectIds: members.map(({ id }) => id),
  });
  const roles = await transaction
    .selectFrom('iam.role_assignment')
    .select(['id', 'membership_id', 'role_code', 'org_node_id', 'valid_from', 'valid_to'])
    .where(isOpen)
    .orderBy('created_at')
    .execute();
  return members.map((member) => ({
    ...member,
    roles: roles
      .filter((role) => role.membership_id === member.id)
      .map((role) => ({
        assignmentId: role.id,
        role: role.role_code,
        nodeId: role.org_node_id,
        validFrom: role.valid_from,
        validTo: role.valid_to,
      })),
  }));
}
