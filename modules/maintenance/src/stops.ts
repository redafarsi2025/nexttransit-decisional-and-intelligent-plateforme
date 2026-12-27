// Les arrêts d'une période, sur les actifs que la personne peut lire. La disponibilité et le coût partent de la même
// lecture : calculés ensemble, ils ne se contredisent pas, même si un arrêt s'écrit entre-temps. Un arrêt à cheval sur
// un transfert revient une fois par séjour : chaque site compte sa part.
import { sql, type DowntimeCause, type RawBuilder, type TenantTransaction } from '@nexttransit/database';
import type { AssetClassId, AssetId, AssetMovementId, DefectId, DowntimeEventId } from '@nexttransit/domain';
import type { Reader } from './caller.js';

export interface StopRow {
  id: DowntimeEventId;
  /** Rang, dans la liste demandée, du séjour où tombe cette part. */
  stay: number;
  assetId: AssetId;
  classId: AssetClassId;
  cause: DowntimeCause;
  /** L'arrêt entier, même s'il déborde du séjour. */
  startedAt: Date;
  plannedEndAt: Date | null;
  endedAt: Date | null;
  defectId: DefectId | null;
  /** Le coût se lit (`downtime_cost.read`) sur le site de ce séjour, ou sur le site actuel de l'actif. */
  costReadable: boolean;
}

/** Un séjour d'un actif sur un site, donné par le module Actifs. */
export interface Stay {
  id: AssetId;
  /** Le transfert qui a terminé ce séjour ; `null` : le site actuel. */
  leftBy: AssetMovementId | null;
}

export interface StopQuestion {
  from: Date;
  to: Date;
  tracked: readonly Stay[];
}

/**
 * Les séjours transmis (`t.stay` : leur rang), relus en base avec le droit de les lire : sur leur site (`s`), ou sur le
 * site actuel de l'actif (`e`), que son historique suit. Un séjour transmis par erreur ne donne rien.
 */
export const staysRead = (reader: Reader, tracked: readonly Stay[]): RawBuilder<unknown> => sql`
  jsonb_to_recordset(${JSON.stringify(tracked.map(({ id, leftBy }, stay) => ({ stay, id, leftBy })))}::jsonb) AS t(stay int, id uuid, "leftBy" uuid)
  JOIN assets.asset a ON a.id = t.id
  JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
  JOIN assets.asset_stay s ON s.tenant_id = a.tenant_id AND s.asset_id = a.id AND s.left_by IS NOT DISTINCT FROM t."leftBy"
    AND (s.org_node_id IN ${reader.visibleNodes('asset.read')} OR e.org_node_id IN ${reader.visibleNodes('asset.read')})`;

export async function stopsOf(transaction: TenantTransaction, reader: Reader, { from, to, tracked }: StopQuestion): Promise<StopRow[]> {
  const costs = reader.visibleNodes('downtime_cost.read');
  const { rows } = await sql<StopRow>`
    SELECT d.id, t.stay, d.asset_id AS "assetId", a.class_id AS "classId", d.cause, d.started_at AS "startedAt",
      d.planned_end_at AS "plannedEndAt", d.ended_at AS "endedAt", d.defect_id AS "defectId",
      s.org_node_id IN ${costs} OR e.org_node_id IN ${costs} AS "costReadable"
    FROM ${staysRead(reader, tracked)}
    JOIN maintenance.downtime_event d ON d.tenant_id = a.tenant_id AND d.asset_id = a.id
    WHERE d.started_at < ${to} AND (d.ended_at IS NULL OR d.ended_at > ${from})
      AND (s.ends_at IS NULL OR d.started_at < s.ends_at) AND (s.starts_at IS NULL OR d.ended_at IS NULL OR d.ended_at > s.starts_at)
    ORDER BY d.started_at, d.id, s.starts_at NULLS FIRST`.execute(transaction);
  return rows;
}
