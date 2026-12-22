// Ce que vise un dossier : un actif, dont il suit le site, ou un nœud de l'organisation ; et l'entité juridique qui le
// porte. Lecture seule.
import { sql, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type AssetId, type LegalEntityId, type OrgNodeId } from '@nexttransit/domain';

export interface Target {
  /** `null` : le dossier ne porte pas sur un actif. */
  assetId: AssetId | null;
  /** Le nœud qui dit qui a le droit : le site de l'actif, ou le nœud du dossier. */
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
    .select('e.org_node_id')
    .where('a.id', '=', assetId)
    .executeTakeFirst();
  if (!found) throw new AccessDenied();
  return { ...(await targetAt(transaction, found.org_node_id)), assetId };
}

/** Un nœud de l'organisation, pour un dossier qui ne porte pas sur un actif. */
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
  return { assetId: null, site: node, legalEntityId: rows[0]?.legal_entity_id ?? null };
}
