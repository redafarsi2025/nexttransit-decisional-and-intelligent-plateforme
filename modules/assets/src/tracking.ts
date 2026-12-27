// Le suivi de chaque actif, pour les calculs des autres modules : depuis quand, jusqu'à quand, et le dernier fait connu.
// Un transfert ne déplace pas le passé : chaque séjour sur un site fait une ligne, et son temps compte sur ce site.
import { sql, tenantTimeZone, type TenantTransaction } from '@nexttransit/database';
import type { AssetId, AssetMovementId, OrgNodeId } from '@nexttransit/domain';
import type { Reader } from './caller.js';

/** Un séjour d'un actif sur un site ; un actif jamais transféré n'en a qu'un. */
export interface AssetTracking {
  id: AssetId;
  /** Le transfert qui a terminé ce séjour ; `null` : le site actuel. */
  leftBy: AssetMovementId | null;
  internalCode: string;
  className: string;
  /** Le site de ce séjour. */
  siteId: OrgNodeId;
  siteName: string;
  /** La personne peut lire l'actif aujourd'hui, pas seulement son passé sur un de ses sites. */
  canOpen: boolean;
  /** Arrivée confirmée sur ce site ; `null` : il y était dès le début. */
  arrivedAt: Date | null;
  /** Arrivée confirmée sur le site suivant ; `null` : il y est encore. */
  leftAt: Date | null;
  /** Début du suivi sur ce site : l'activation, ou l'arrivée si elle est plus tardive. `null` : brouillon, jamais activé. */
  activatedAt: Date | null;
  /**
   * Fin du suivi sur ce site : `leftAt`, sinon la fin du jour de sortie dit par le client, ou l'heure où la sortie est
   * enregistrée si ce jour est inconnu ou pas encore fini. Avant `activatedAt` si l'actif était déjà parti : il n'a
   * alors jamais été suivi. `null` : toujours sur ce site.
   */
  retiredAt: Date | null;
  /**
   * Dernier fait connu de ce module pendant ce séjour, avant la fin demandée et celle du suivi : relevé valide tous
   * compteurs confondus, arrivée ou départ d'un transfert, car quelqu'un a alors vu l'actif. `null` : aucun.
   */
  lastSeenAt: Date | null;
}

/**
 * Les séjours qui touchent la période, brouillons et sortis compris : l'appelant dit lesquels il écarte. Sans `asset`,
 * ceux des sites que la personne peut lire, même si l'actif est parti depuis. Avec `asset`, tous les séjours de cet
 * actif, si la personne peut le lire aujourd'hui : son historique le suit.
 */
export async function listTracking(
  transaction: TenantTransaction,
  reader: Reader,
  { from, until, asset }: { from: Date; until: Date; asset?: AssetId },
): Promise<AssetTracking[]> {
  const timeZone = await tenantTimeZone(transaction);
  const readable = reader.visibleNodes('asset.read');
  const { rows } = await sql<AssetTracking>`
    SELECT a.id, s.left_by AS "leftBy", a.internal_code AS "internalCode", c.name AS "className", n.id AS "siteId", n.name AS "siteName",
      e.org_node_id IN ${readable} AS "canOpen", s.starts_at AS "arrivedAt", s.ends_at AS "leftAt",
      CASE WHEN a.activated_at IS NOT NULL THEN greatest(a.activated_at, s.starts_at) END AS "activatedAt", track.until AS "retiredAt",
      greatest(
        CASE WHEN s.starts_at < least(${until}, track.until) THEN s.starts_at END,
        (SELECT max(m.departed_at) FROM assets.asset_movement m
          WHERE m.tenant_id = a.tenant_id AND m.asset_id = a.id AND m.cancelled_at IS NULL AND m.departed_at < least(${until}, track.until)
            AND (s.starts_at IS NULL OR m.departed_at >= s.starts_at) AND (s.ends_at IS NULL OR m.departed_at < s.ends_at)),
        (SELECT max(last.read_at) FROM assets.asset_meter m
          CROSS JOIN LATERAL (
            SELECT r.read_at FROM assets.meter_reading r
            WHERE r.tenant_id = m.tenant_id AND r.asset_meter_id = m.id AND r.quality = 'VALID'
              AND r.read_at < least(${until}, track.until) AND (s.starts_at IS NULL OR r.read_at >= s.starts_at)
            ORDER BY r.read_at DESC LIMIT 1
          ) last
          WHERE m.tenant_id = a.tenant_id AND m.asset_id = a.id)
      ) AS "lastSeenAt"
    FROM assets.asset a
    JOIN assets.asset_stay s ON s.tenant_id = a.tenant_id AND s.asset_id = a.id
    JOIN assets.asset_class c ON c.tenant_id = a.tenant_id AND c.id = a.class_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    JOIN org.org_node n ON n.tenant_id = s.tenant_id AND n.id = s.org_node_id
    -- Le jour de sortie compte en entier, comme pour une dépense (règle 8). least ignore ce qui est inconnu.
    CROSS JOIN LATERAL (
      SELECT least(a.retired_at, (a.exited_on + 1)::timestamp AT TIME ZONE ${timeZone}, s.ends_at) AS until
    ) track
    WHERE ${asset === undefined ? sql`s.org_node_id IN ${readable}` : sql`a.id = ${asset} AND e.org_node_id IN ${readable}`}
      -- Un brouillon n'a pas de temps suivi : il ne se dit qu'une fois, à son site actuel.
      AND CASE WHEN a.activated_at IS NULL THEN s.left_by IS NULL
        ELSE (s.starts_at IS NULL OR s.starts_at < ${until}) AND (s.ends_at IS NULL OR (s.ends_at > ${from} AND s.ends_at > a.activated_at)) END
    ORDER BY a.internal_code, a.id, s.starts_at NULLS FIRST`.execute(transaction);
  return rows;
}
