// Les compteurs de chaque équipement en service, pour les échéances d'entretien : le dernier compteur valide, et un plus
// ancien pour l'usage quotidien moyen. Saisie, fichier ou dépense : tout compteur valide compte, sans télématique.
import { sql, type AssetLifecycle, type MeterKind, type TenantTransaction } from '@nexttransit/database';
import type { AssetClassId, AssetId, OrgNodeId } from '@nexttransit/domain';
import type { Reader } from './caller.js';

export interface MeterDay {
  /** « AAAA-MM-JJ », au calendrier du client. */
  on: string;
  /** Décimale exacte. */
  value: string;
}
export interface MeteredAsset {
  id: AssetId;
  internalCode: string;
  classId: AssetClassId;
  className: string;
  siteId: OrgNodeId;
  siteName: string;
  lifecycle: AssetLifecycle;
  /** Un par compteur suivi ; `last` à `null` : aucun relevé valide. */
  meters: { kind: MeterKind; last: MeterDay | null; since: MeterDay | null }[];
}

/**
 * Les équipements en service que la personne peut lire, ou un seul, quel que soit son état. `since` est le plus ancien
 * compteur des `usageDays` jours qui précèdent le dernier ; à défaut, le plus récent d'avant.
 * `usageDays` vient du réglage du client ; `null` : pas réglé, `since` reste vide.
 */
export async function listMeteredAssets(
  transaction: TenantTransaction,
  reader: Reader,
  { usageDays, assetId = null }: { usageDays: number | null; assetId?: AssetId | null },
): Promise<MeteredAsset[]> {
  const { rows } = await sql<MeteredAsset>`
    SELECT a.id, a.internal_code AS "internalCode", c.id AS "classId", c.name AS "className", n.id AS "siteId",
      n.name AS "siteName", a.lifecycle, m.meters
    FROM assets.asset a
    JOIN assets.asset_class c ON c.tenant_id = a.tenant_id AND c.id = a.class_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    JOIN org.org_node n ON n.tenant_id = e.tenant_id AND n.id = e.org_node_id
    CROSS JOIN LATERAL (
      SELECT coalesce(json_agg(json_build_object('kind', k.kind, 'last', u.last, 'since', u.since) ORDER BY k.kind DESC), '[]') AS meters
      FROM assets.asset_meter k
      LEFT JOIN LATERAL (
        WITH points AS MATERIALIZED (
          SELECT p.day, p.value, json_build_object('on', to_char(p.day, 'YYYY-MM-DD'), 'value', trim_scale(round(p.value, 6))::text) AS point
          FROM assets.meter_points(k.tenant_id, k.asset_id, k.kind) p
        ), latest AS (SELECT day, point FROM points ORDER BY day DESC, value DESC LIMIT 1)
        SELECT l.point AS last, (
          SELECT p.point FROM points p WHERE p.day < l.day AND ${usageDays}::int IS NOT NULL
          ORDER BY p.day < l.day - ${usageDays}::int,
            CASE WHEN p.day < l.day - ${usageDays}::int THEN l.day - p.day ELSE p.day - l.day END, p.value DESC
          LIMIT 1
        ) AS since FROM latest l
      ) u ON true
      WHERE k.tenant_id = a.tenant_id AND k.asset_id = a.id
    ) m
    WHERE e.org_node_id IN ${reader.visibleNodes('asset.read')}
      AND CASE WHEN ${assetId}::uuid IS NULL THEN a.lifecycle IN ('ACTIVE', 'IN_TRANSFER') ELSE a.id = ${assetId}::uuid END
    ORDER BY a.internal_code, a.id`.execute(transaction);
  return rows;
}

/** Un nouveau client a-t-il déjà un équipement en service, et un relevé qui compte ? (§31.7) S'arrête au premier trouvé. */
export async function fleetBegun(transaction: TenantTransaction, reader: Reader): Promise<{ assets: boolean; readings: boolean }> {
  const running = sql`FROM assets.asset a JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id`;
  const visible = sql`e.org_node_id IN ${reader.visibleNodes('asset.read')} AND a.lifecycle IN ('ACTIVE', 'IN_TRANSFER')`;
  const { rows } = await sql<{ assets: boolean; readings: boolean }>`
    SELECT EXISTS (SELECT ${running} WHERE ${visible}) AS assets, EXISTS (
      SELECT ${running} JOIN assets.asset_meter k ON k.tenant_id = a.tenant_id AND k.asset_id = a.id
      CROSS JOIN LATERAL assets.meter_points(k.tenant_id, k.asset_id, k.kind) p WHERE ${visible}
    ) AS readings`.execute(transaction);
  return rows[0] ?? { assets: false, readings: false };
}
