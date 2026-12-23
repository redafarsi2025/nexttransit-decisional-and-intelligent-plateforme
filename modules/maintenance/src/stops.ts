// Les arrêts d'une période, sur les actifs que la personne peut lire. La disponibilité et le coût partent de la même
// lecture : calculés ensemble, ils ne se contredisent pas, même si un arrêt s'écrit entre-temps.
import { sql, type DowntimeCause, type TenantTransaction } from '@nexttransit/database';
import type { AssetClassId, AssetId, DefectId, DowntimeEventId } from '@nexttransit/domain';
import type { Reader } from './caller.js';

export interface StopRow {
  id: DowntimeEventId;
  assetId: AssetId;
  classId: AssetClassId;
  cause: DowntimeCause;
  startedAt: Date;
  plannedEndAt: Date | null;
  endedAt: Date | null;
  defectId: DefectId | null;
  /** Le coût se lit sur le site de cet actif (`downtime_cost.read`). */
  costReadable: boolean;
}

export interface StopQuestion {
  from: Date;
  to: Date;
  tracked: readonly { id: AssetId }[];
}

export async function stopsOf(transaction: TenantTransaction, reader: Reader, { from, to, tracked }: StopQuestion): Promise<StopRow[]> {
  const { rows } = await sql<StopRow>`
    SELECT d.id, d.asset_id AS "assetId", a.class_id AS "classId", d.cause, d.started_at AS "startedAt",
      d.planned_end_at AS "plannedEndAt", d.ended_at AS "endedAt", d.defect_id AS "defectId",
      e.org_node_id IN ${reader.visibleNodes('downtime_cost.read')} AS "costReadable"
    FROM maintenance.downtime_event d
    JOIN assets.asset a ON a.tenant_id = d.tenant_id AND a.id = d.asset_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE d.started_at < ${to} AND (d.ended_at IS NULL OR d.ended_at > ${from})
      AND d.asset_id = ANY(${tracked.map(({ id }) => id)}::uuid[]) AND e.org_node_id IN ${reader.visibleNodes('asset.read')}
    ORDER BY d.started_at, d.id`.execute(transaction);
  return rows;
}
