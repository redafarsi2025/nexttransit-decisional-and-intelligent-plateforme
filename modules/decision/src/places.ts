// Ce que vise un dossier : un actif ou un contrat, dont il suit le lieu, ou un nœud de l'organisation ; et l'entité juridique qui le
// porte. Lecture seule.
import { sql, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  type AssetId,
  type ContractId,
  type LegalEntityId,
  type OperationalEntityId,
  type OrgNodeId,
} from '@nexttransit/domain';

export interface Target {
  /** `null` : le dossier ne porte pas sur un actif. */
  assetId: AssetId | null;
  /** `null` : le dossier ne porte pas sur un contrat ni un chantier. */
  contractId: ContractId | null;
  /** L'entité opérationnelle de l'actif ou du contrat ; `null` : le dossier porte sur un lieu. */
  entityId: OperationalEntityId | null;
  /** Le nœud qui dit qui a le droit : le site de l'actif, le lieu du contrat, ou le nœud du dossier. */
  site: OrgNodeId;
  legalEntityId: LegalEntityId | null;
}

/** L'actif et son site ; refus d'accès s'il n'existe pas chez ce client. */
export async function targetOf(transaction: TenantTransaction, assetId: AssetId): Promise<Target> {
  const found = await transaction
    .selectFrom('assets.asset as a')
    .innerJoin('org.operational_entity as e', (join) =>
      join.onRef('e.tenant_id', '=', 'a.tenant_id').onRef('e.id', '=', 'a.entity_id'),
    )
    .select(['e.id', 'e.org_node_id'])
    .where('a.id', '=', assetId)
    .executeTakeFirst();
  if (!found) throw new AccessDenied();
  return { ...(await targetAt(transaction, found.org_node_id)), assetId, entityId: found.id };
}

/** Le contrat ou le chantier et son lieu ; refus d'accès s'il n'existe pas chez ce client. */
export async function contractTarget(transaction: TenantTransaction, contractId: ContractId): Promise<Target> {
  const found = await transaction
    .selectFrom('commercial.contract as k')
    .innerJoin('org.operational_entity as e', (join) =>
      join.onRef('e.tenant_id', '=', 'k.tenant_id').onRef('e.id', '=', 'k.entity_id'),
    )
    .select(['e.id', 'e.org_node_id'])
    .where('k.id', '=', contractId)
    .executeTakeFirst();
  if (!found) throw new AccessDenied();
  return { ...(await targetAt(transaction, found.org_node_id)), contractId, entityId: found.id };
}

/** Un nœud de l'organisation, pour un dossier qui ne porte ni sur un actif ni sur un contrat. */
export async function targetAt(transaction: TenantTransaction, node: OrgNodeId): Promise<Target> {
  const { rows } = await sql<{ legal_entity_id: LegalEntityId | null }>`
    WITH RECURSIVE line AS (
      SELECT n.tenant_id, n.id, n.parent_id, 0 AS depth FROM org.org_node n WHERE n.id = ${node}
      UNION ALL
      SELECT n.tenant_id, n.id, n.parent_id, line.depth + 1
      FROM line JOIN org.org_node n ON n.tenant_id = line.tenant_id AND n.id = line.parent_id
    )
    SELECT (SELECT le.id FROM line JOIN org.legal_entity le ON le.tenant_id = line.tenant_id AND le.org_node_id = line.id
      ORDER BY line.depth LIMIT 1) AS legal_entity_id`.execute(transaction);
  return { assetId: null, contractId: null, entityId: null, site: node, legalEntityId: rows[0]?.legal_entity_id ?? null };
}
