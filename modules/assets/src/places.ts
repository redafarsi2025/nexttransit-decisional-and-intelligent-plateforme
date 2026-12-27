// Où se trouve un actif : son site, et l'entité juridique qui le porte. Lecture de l'arbre d'organisation seulement.
import { sql, type AssetLifecycle, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type AssetClassId, type AssetId, type LegalEntityId, type OrgNodeId } from '@nexttransit/domain';
import type { Reader } from './caller.js';

/** L'entité juridique au-dessus d'un nœud, et le type du nœud. Rien si le nœud n'existe pas chez ce client. */
export async function placeOf(
  transaction: TenantTransaction,
  node: OrgNodeId,
): Promise<{ type: string; legalEntityId: LegalEntityId | null } | undefined> {
  const { rows } = await sql<{ type: string; legal_entity_id: LegalEntityId | null }>`
    WITH RECURSIVE line AS (
      SELECT n.tenant_id, n.id, n.parent_id, n.type, 0 AS depth FROM org.org_node n WHERE n.id = ${node}
      UNION ALL
      SELECT n.tenant_id, n.id, n.parent_id, n.type, line.depth + 1
      FROM line JOIN org.org_node n ON n.tenant_id = line.tenant_id AND n.id = line.parent_id
    )
    SELECT (SELECT type FROM line WHERE depth = 0) AS type,
      (SELECT le.id FROM line JOIN org.legal_entity le ON le.tenant_id = line.tenant_id AND le.org_node_id = line.id
       ORDER BY line.depth LIMIT 1) AS legal_entity_id
    WHERE EXISTS (SELECT FROM line)`.execute(transaction);
  const found = rows[0];
  return found && { type: found.type, legalEntityId: found.legal_entity_id };
}

/** Le lieu visé, s'il est lisible par la personne : son type, et s'il est fermé, lui ou un lieu qui le contient. */
export async function visiblePlace(
  transaction: TenantTransaction,
  caller: Reader,
  node: OrgNodeId,
): Promise<{ type: string; closed: boolean }> {
  const { rows } = await sql<{ type: string; closed: boolean }>`
    WITH RECURSIVE line AS (
      SELECT n.tenant_id, n.parent_id, n.valid_to FROM org.org_node n WHERE n.id = ${node}
      UNION ALL
      SELECT n.tenant_id, n.parent_id, n.valid_to
      FROM line JOIN org.org_node n ON n.tenant_id = line.tenant_id AND n.id = line.parent_id
    )
    SELECT n.type, EXISTS (SELECT FROM line WHERE valid_to <= statement_timestamp()) AS closed
    FROM org.org_node n WHERE n.id = ${node} AND n.id IN ${caller.visibleNodes('asset.read')}`.execute(transaction);
  if (!rows[0]) throw new AccessDenied();
  return rows[0];
}

export interface AssetPlace {
  id: AssetId;
  classId: AssetClassId;
  internalCode: string;
  lifecycle: AssetLifecycle;
  version: number;
  site: OrgNodeId;
}

/** Lit un actif et son site. Avec `lock`, les changements d'un même actif passent l'un après l'autre. */
export async function assetPlace(transaction: TenantTransaction, assetId: AssetId, lock = false): Promise<AssetPlace> {
  let query = transaction
    .selectFrom('assets.asset as a')
    .innerJoin('org.operational_entity as e', (join) =>
      join.onRef('e.tenant_id', '=', 'a.tenant_id').onRef('e.id', '=', 'a.entity_id'),
    )
    .select(['a.id', 'a.class_id', 'a.internal_code', 'a.lifecycle', 'a.version', 'e.org_node_id'])
    .where('a.id', '=', assetId);
  if (lock) query = query.forNoKeyUpdate('a');
  const found = await query.executeTakeFirst();
  if (!found) throw new AccessDenied();
  return {
    id: found.id,
    classId: found.class_id,
    internalCode: found.internal_code,
    lifecycle: found.lifecycle,
    version: found.version,
    site: found.org_node_id,
  };
}
