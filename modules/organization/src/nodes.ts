// Arbre d'organisation. L'ordre des niveaux et l'absence de boucle sont tenus par la base.
import { activeTenant, lockTenant, sql, type Expression, type OrgNodeType, type TenantTransaction } from '@nexttransit/database';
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
  await lockTenant(transaction);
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
  await lockTenant(transaction);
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

/** Termine un nœud. Il reste lisible avec tout ce qu'il contient, mais plus rien n'y change. */
export async function endNode(
  transaction: TenantTransaction,
  caller: Caller,
  node: OrgNodeId,
): Promise<void> {
  await lockTenant(transaction);
  await requireManage(caller, node);
  await transaction
    .updateTable('org.org_node')
    .set({ valid_to: sql`greatest(statement_timestamp(), valid_from)`, version: sql`version + 1` })
    .where('id', '=', node)
    .execute();
}

/** Remonte du nœud de la requête jusqu'à sa racine : un seul niveau terminé suffit. */
export const isClosed = sql<boolean>`EXISTS (
  WITH RECURSIVE line AS (
    SELECT n.tenant_id, n.parent_id, n.valid_to FROM org.org_node n WHERE n.id = org_node.id
    UNION ALL
    SELECT n.tenant_id, n.parent_id, n.valid_to
    FROM line JOIN org.org_node n ON n.tenant_id = line.tenant_id AND n.id = line.parent_id
  )
  SELECT FROM line WHERE valid_to <= statement_timestamp()
)`;

/** Le lieu et tout ce qu'il contient, terminés compris, lui-même d'abord ; vide : il n'existe pas chez ce client. */
export async function nodesUnder(transaction: TenantTransaction, node: OrgNodeId): Promise<{ id: OrgNodeId; name: string }[]> {
  const { rows } = await sql<{ id: OrgNodeId; name: string }>`
    WITH RECURSIVE tree AS (
      SELECT n.tenant_id, n.id, n.name, 0 AS depth FROM org.org_node n WHERE n.id = ${node}
      UNION ALL
      SELECT n.tenant_id, n.id, n.name, tree.depth + 1
      FROM tree JOIN org.org_node n ON n.tenant_id = tree.tenant_id AND n.parent_id = tree.id
    )
    SELECT id, name FROM tree ORDER BY depth, name, id`.execute(transaction);
  return rows;
}

export interface NodeSummary {
  id: OrgNodeId;
  type: OrgNodeType;
  parentId: OrgNodeId | null;
  code: string;
  name: string;
  /** Terminé, ou contenu dans un nœud terminé : lecture seule. */
  closed: boolean;
}

/** `visible` est le filtre du module identity : `authorize(…).visibleNodes('organization.read')`. */
export async function listNodes(
  transaction: TenantTransaction,
  visible: Expression<OrgNodeId>,
): Promise<NodeSummary[]> {
  return transaction
    .selectFrom('org.org_node')
    .select(['id', 'type', 'parent_id as parentId', 'code', 'name'])
    .select(isClosed.as('closed'))
    .where('id', 'in', visible)
    .orderBy('code')
    .execute();
}
