// Le parc rangé par site, pour la carte (mission 3.40) : sur son site, ou en transfert vers un autre. Aucun boîtier : rien
// ici ne dit où est l'équipement, seulement à quel site il est rattaché. Aucun nom de personne.
import type { MapSiteResponse } from '@nexttransit/contracts';
import { sql, type TenantTransaction } from '@nexttransit/database';
import type { AssetId, OrgNodeId } from '@nexttransit/domain';
import type { Reader } from './caller.js';

type Equipment = Pick<MapSiteResponse['equipment'][number], 'assetId' | 'code' | 'className' | 'transfer'>;

const openMovement = sql`m.tenant_id = a.tenant_id AND m.asset_id = a.id AND m.arrived_at IS NULL AND m.cancelled_at IS NULL`;

/** Chaque équipement du parc, son site, et s'il en est parti : de quoi compter, sans rien nommer. */
export async function fleetBySite(
  transaction: TenantTransaction,
  reader: Reader,
): Promise<{ id: AssetId; site: OrgNodeId; inTransfer: boolean }[]> {
  const { rows } = await sql<{ id: AssetId; site: OrgNodeId; inTransfer: boolean }>`
    SELECT a.id, e.org_node_id AS site, EXISTS (SELECT FROM assets.asset_movement m WHERE ${openMovement}) AS "inTransfer"
    FROM assets.asset a
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE a.lifecycle <> 'RETIRED' AND e.org_node_id IN ${reader.visibleNodes('asset.read')}`.execute(transaction);
  return rows;
}

/** Les équipements d'un site, et ceux qui viennent vers lui d'un site que la personne lit aussi. */
export async function siteFleet(
  transaction: TenantTransaction,
  reader: Reader,
  site: OrgNodeId,
  { limit }: { limit: number },
): Promise<{ equipment: Equipment[]; truncated: boolean; expected: MapSiteResponse['expected']; expectedTruncated: boolean }> {
  const readable = reader.visibleNodes('asset.read');
  const { rows } = await sql<Equipment>`
    SELECT a.id AS "assetId", a.internal_code AS code, c.name AS "className",
      (SELECT json_build_object('to', json_build_object('name', t.name), 'departedAt', m.departed_at)
        FROM assets.asset_movement m JOIN org.org_node t ON t.tenant_id = m.tenant_id AND t.id = m.to_node_id
        WHERE ${openMovement}) AS transfer
    FROM assets.asset a
    JOIN assets.asset_class c ON c.tenant_id = a.tenant_id AND c.id = a.class_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE a.lifecycle <> 'RETIRED' AND e.org_node_id = ${site} AND e.org_node_id IN ${readable}
    ORDER BY a.internal_code, a.id LIMIT ${limit + 1}`.execute(transaction);
  const { rows: expected } = await sql<MapSiteResponse['expected'][number]>`
    SELECT a.id AS "assetId", a.internal_code AS code, c.name AS "className",
      json_build_object('id', f.id, 'name', f.name) AS "from", to_json(m.departed_at) #>> '{}' AS "departedAt"
    FROM assets.asset_movement m
    JOIN assets.asset a ON ${openMovement}
    JOIN assets.asset_class c ON c.tenant_id = a.tenant_id AND c.id = a.class_id
    JOIN org.org_node f ON f.tenant_id = m.tenant_id AND f.id = m.from_node_id
    WHERE m.to_node_id = ${site} AND m.to_node_id IN ${readable} AND m.from_node_id IN ${readable}
    ORDER BY m.departed_at, m.id LIMIT ${limit + 1}`.execute(transaction);
  return { equipment: rows.slice(0, limit), truncated: rows.length > limit, expected: expected.slice(0, limit), expectedTruncated: expected.length > limit };
}
