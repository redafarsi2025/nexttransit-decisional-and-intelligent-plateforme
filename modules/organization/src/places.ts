// Entités juridiques et lieux qu'une personne peut viser. Une entité juridique est un nœud de l'arbre et sa fiche.
import { activeTenant, lockTenant, sql, type Expression, type OrgNodeType, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, RuleViolation, type LegalEntityId, type OrgNodeId } from '@nexttransit/domain';
import { createNode, type Caller } from './nodes.js';

/** Refus de l'organisation, par un code stable traduit à l'écran (section `Fleet.refusal`). */
export const organizationRefusals = [
  'organization.code_in_use',
  'organization.person_not_allowed',
  'organization.person_closed',
  'organization.person_holds_asset',
  'organization.not_a_site',
] as const;

/** Un code de nœud est unique chez le client, terminé ou non : il désigne un lieu dans les imports et les rapports. */
async function requireFreeCode(transaction: TenantTransaction, code: string): Promise<void> {
  const taken = await transaction.selectFrom('org.org_node').select('id').where('code', '=', code.trim()).executeTakeFirst();
  if (taken) throw new RuleViolation('organization.code_in_use');
}

/**
 * Crée une entité juridique : son nœud, à la racine de l'arbre, et sa fiche. Forme juridique, NIF, NIS et RC
 * restent vides : ils seront saisis par le client, jamais remplis d'office.
 */
export async function createLegalEntity(
  transaction: TenantTransaction,
  caller: Caller,
  { code, name }: { code: string; name: string },
): Promise<{ nodeId: OrgNodeId; legalEntityId: LegalEntityId }> {
  await lockTenant(transaction);
  // Le droit avant le code : sans lui, personne n'apprend quels codes sont pris.
  if (!(await caller.can('organization.manage', null))) throw new AccessDenied();
  await requireFreeCode(transaction, code);
  const nodeId = await createNode(transaction, caller, { type: 'LEGAL_ENTITY', parent: null, code, name });
  const { id } = await transaction
    .insertInto('org.legal_entity')
    .values({ tenant_id: activeTenant, org_node_id: nodeId, created_by: caller.membershipId })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { nodeId, legalEntityId: id };
}

/** Crée un site ou une équipe sous un lieu ; la base refuse un ordre de niveaux impossible. Le droit se lit sur le parent. */
async function createUnder(
  transaction: TenantTransaction,
  caller: Caller,
  type: 'SITE' | 'TEAM',
  { parent, code, name }: { parent: OrgNodeId; code: string; name: string },
): Promise<OrgNodeId> {
  await lockTenant(transaction);
  const found = await transaction.selectFrom('org.org_node').select('type').where('id', '=', parent).executeTakeFirst();
  if (!found) throw new AccessDenied();
  if (!(await caller.can('organization.manage', parent))) throw new AccessDenied();
  await requireFreeCode(transaction, code);
  return createNode(transaction, caller, { type, parent, code, name });
}

type NewPlace = { parent: OrgNodeId; code: string; name: string };
/** Un site se place sous une entité juridique ou une unité. */
export const createSite = (transaction: TenantTransaction, caller: Caller, site: NewPlace) => createUnder(transaction, caller, 'SITE', site);
/** Une équipe se place aussi sous un site. Elle peut avoir des équipements, sans nommer personne. */
export const createTeam = (transaction: TenantTransaction, caller: Caller, team: NewPlace) => createUnder(transaction, caller, 'TEAM', team);

export interface PlaceSummary {
  id: OrgNodeId;
  type: OrgNodeType;
  parentId: OrgNodeId | null;
  code: string;
  name: string;
  legalEntityId: LegalEntityId | null;
  closed: boolean;
}

/**
 * Nœuds où la personne a une permission, avec l'entité juridique qui porte chacun. `visible` est le filtre du
 * module identity : `authorize(…).visibleNodes(permission)`.
 */
export async function listPlaces(
  transaction: TenantTransaction,
  visible: Expression<OrgNodeId>,
): Promise<PlaceSummary[]> {
  const { rows } = await sql<{
    id: OrgNodeId;
    type: OrgNodeType;
    parent_id: OrgNodeId | null;
    code: string;
    name: string;
    legal_entity_id: LegalEntityId | null;
    closed: boolean;
  }>`
    WITH RECURSIVE line AS (
      SELECT n.tenant_id, n.id AS start, n.id, n.parent_id, n.valid_to, 0 AS depth
      FROM org.org_node n WHERE n.id IN ${visible}
      UNION ALL
      SELECT n.tenant_id, line.start, n.id, n.parent_id, n.valid_to, line.depth + 1
      FROM line JOIN org.org_node n ON n.tenant_id = line.tenant_id AND n.id = line.parent_id
    )
    SELECT n.id, n.type, n.parent_id, n.code, n.name,
      (SELECT le.id FROM line JOIN org.legal_entity le ON le.tenant_id = line.tenant_id AND le.org_node_id = line.id
       WHERE line.start = n.id ORDER BY line.depth LIMIT 1) AS legal_entity_id,
      EXISTS (SELECT FROM line WHERE line.start = n.id AND line.valid_to <= statement_timestamp()) AS closed
    FROM org.org_node n
    WHERE n.id IN ${visible}
    ORDER BY n.code, n.id`.execute(transaction);
  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    parentId: row.parent_id,
    code: row.code,
    name: row.name,
    legalEntityId: row.legal_entity_id,
    closed: row.closed,
  }));
}
