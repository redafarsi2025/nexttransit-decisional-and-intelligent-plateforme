// Arbre d'organisation. L'ordre des niveaux et l'absence de boucle sont tenus par la base.
import { activeTenant, sql, type Expression, type OrgNodeType, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type MembershipId, type OrgNodeId } from '@nexttransit/domain';

/** Ce que l'application fournit : qui agit, et la décision du module identity. */
export interface Caller {
  membershipId: MembershipId;
  can: (permission: 'organization.manage', node: OrgNodeId | null) => Promise<boolean>;
}

async function requireManage(caller: Caller, node: OrgNodeId | null): Promise<void> {
  if (!(await caller.can('organization.manage', node))) throw new AccessDenied();
}

/** Le type d'un nœud ne change jamais. */
async function typeOf(transaction: TenantTransaction, node: OrgNodeId): Promise<OrgNodeType> {
  const found = await transaction
    .selectFrom('org.org_node')
    .select('type')
    .where('id', '=', node)
    .executeTakeFirst();
  if (!found) throw new AccessDenied();
  return found.type;
}

export interface NewNode {
  type: OrgNodeType;
  /** `null` pour une entité juridique seulement ; il faut alors le droit sur tout le client. */
  parent: OrgNodeId | null;
  code: string;
  name: string;
}

export async function createNode(
  transaction: TenantTransaction,
  caller: Caller,
  { type, parent, code, name }: NewNode,
): Promise<OrgNodeId> {
  await requireManage(caller, parent);
  const { id } = await transaction
    .insertInto('org.org_node')
    .values({
      tenant_id: activeTenant,
      type,
      parent_id: parent,
      parent_type: parent && (await typeOf(transaction, parent)),
      code,
      name,
      created_by: caller.membershipId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

/** Déplace un nœud et tout ce qu'il contient. Demande le droit au départ et à l'arrivée. */
export async function moveNode(
  transaction: TenantTransaction,
  caller: Caller,
  node: OrgNodeId,
  newParent: OrgNodeId,
): Promise<void> {
  await requireManage(caller, node);
  await requireManage(caller, newParent);
  await transaction
    .updateTable('org.org_node')
    .set({
      parent_id: newParent,
      parent_type: await typeOf(transaction, newParent),
      version: sql`version + 1`,
    })
    .where('id', '=', node)
    .execute();
}

/** Termine un nœud. Tout ce qu'il contient devient inaccessible avec lui. */
export async function endNode(
  transaction: TenantTransaction,
  caller: Caller,
  node: OrgNodeId,
): Promise<void> {
  await requireManage(caller, node);
  await transaction
    .updateTable('org.org_node')
    .set({ valid_to: sql`greatest(statement_timestamp(), valid_from)`, version: sql`version + 1` })
    .where('id', '=', node)
    .execute();
}

export interface NodeSummary {
  id: OrgNodeId;
  type: OrgNodeType;
  parentId: OrgNodeId | null;
  code: string;
  name: string;
}

/** `visible` est le filtre du module identity : `authorize(…).visibleNodes('organization.read')`. */
export async function listNodes(
  transaction: TenantTransaction,
  visible: Expression<OrgNodeId>,
): Promise<NodeSummary[]> {
  return transaction
    .selectFrom('org.org_node')
    .select(['id', 'type', 'parent_id as parentId', 'code', 'name'])
    .where('id', 'in', visible)
    .orderBy('code')
    .execute();
}
