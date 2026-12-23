// Le suivi de chaque actif, pour les calculs des autres modules : depuis quand, jusqu'à quand, et le dernier relevé.
import { sql, tenantTimeZone, type TenantTransaction } from '@nexttransit/database';
import type { AssetId, OrgNodeId } from '@nexttransit/domain';
import type { Reader } from './caller.js';

export interface AssetTracking {
  id: AssetId;
  internalCode: string;
  className: string;
  /** Le nœud qui dit qui peut lire l'actif. */
  siteId: OrgNodeId;
  siteName: string;
  /** `null` : brouillon, jamais activé. */
  activatedAt: Date | null;
  /**
   * Fin du suivi : la fin du jour de sortie dit par le client, ou l'heure où la sortie est enregistrée si ce jour
   * est inconnu ou pas encore fini. Avant `activatedAt` si l'actif était déjà parti : il n'a alors jamais été suivi. `null` : toujours dans le parc.
   */
  retiredAt: Date | null;
  /** Dernier relevé valide avant l'instant demandé et la fin du suivi, exclus, tous compteurs confondus ; `null` : aucun. */
  lastReadingAt: Date | null;
}

/** Tous les actifs que la personne peut lire, brouillons et sortis compris : l'appelant dit lesquels il écarte. */
export async function listTracking(
  transaction: TenantTransaction,
  reader: Reader,
  { until }: { until: Date },
): Promise<AssetTracking[]> {
  const timeZone = await tenantTimeZone(transaction);
  const { rows } = await sql<AssetTracking>`
    SELECT a.id, a.internal_code AS "internalCode", c.name AS "className", n.id AS "siteId", n.name AS "siteName",
      a.activated_at AS "activatedAt", track.until AS "retiredAt",
      (SELECT max(last.read_at) FROM assets.asset_meter m
        CROSS JOIN LATERAL (
          SELECT r.read_at FROM assets.meter_reading r
          WHERE r.tenant_id = m.tenant_id AND r.asset_meter_id = m.id AND r.quality = 'VALID' AND r.read_at < least(${until}, track.until)
          ORDER BY r.read_at DESC LIMIT 1
        ) last
        WHERE m.tenant_id = a.tenant_id AND m.asset_id = a.id) AS "lastReadingAt"
    FROM assets.asset a
    JOIN assets.asset_class c ON c.tenant_id = a.tenant_id AND c.id = a.class_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    JOIN org.org_node n ON n.tenant_id = e.tenant_id AND n.id = e.org_node_id
    -- Le jour de sortie compte en entier, comme pour une dépense (règle 8). least ignore ce qui est inconnu.
    CROSS JOIN LATERAL (
      SELECT least(a.retired_at, (a.exited_on + 1)::timestamp AT TIME ZONE ${timeZone}) AS until
    ) track
    WHERE e.org_node_id IN ${reader.visibleNodes('asset.read')}
    ORDER BY a.internal_code`.execute(transaction);
  return rows;
}
