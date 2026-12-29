// Où étaient les équipements. Le véhicule d'une position se lit dans les périodes de son boîtier, à l'heure de la mesure :
// une position en retard va à celui qui portait le boîtier à ce moment-là. Chaque lecture est inscrite au carnet.
import type { PositionSource, TrackResponse, VehiclePosition } from '@nexttransit/contracts';
import { recordRepeatedReading, sql, tenantPeriod, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type AssetId } from '@nexttransit/domain';
import type { Reader } from './caller.js';
import { positionPurpose } from './reception.js';

const iso = (instant: string) => sql`to_char(${sql.raw(instant)} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
/** Ce qu'a mesuré le boîtier `m` pendant qu'il était sur l'équipement. */
const during = sql`p.tenant_id = m.tenant_id AND p.device_id = m.device_id
  AND p.measured_at >= date_trunc('second', m.valid_from) AND p.measured_at < coalesce(m.valid_to, 'infinity')`;
/** Une période annulée n'a jamais compté. */
const held = sql`m.tenant_id = a.tenant_id AND m.asset_id = a.id AND m.valid_to IS DISTINCT FROM m.valid_from`;

/** Finalité du trajet d'un jour : le carnet la distingue de la dernière position, et garde le jour lu. */
const trackPurpose = 'vehicle_track';

/** La dernière position et le dernier signal de chaque équipement qui porte, ou a porté, un boîtier. */
export async function lastPositions(
  transaction: TenantTransaction,
  reader: Reader,
  { readLogMinutes }: { readLogMinutes: number },
): Promise<VehiclePosition[]> {
  const { rows } = await sql<VehiclePosition>`
    SELECT a.id AS "assetId", a.internal_code AS code, c.name AS "className",
      json_build_object('id', n.id, 'name', n.name) AS site,
      ${iso('carried.detached_at')} AS "detachedAt", ${iso('signal.measured_at')} AS "lastSignalAt",
      CASE WHEN place.measured_at IS NOT NULL THEN json_build_object('latitude', place.latitude, 'longitude', place.longitude,
        'measuredAt', ${iso('place.measured_at')}, 'source', place.source, 'trial', place.trial) END AS position
    FROM assets.asset a
    JOIN assets.asset_class c ON c.tenant_id = a.tenant_id AND c.id = a.class_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    JOIN org.org_node n ON n.tenant_id = e.tenant_id AND n.id = e.org_node_id
    JOIN LATERAL (
      SELECT CASE WHEN bool_and(m.valid_to IS NOT NULL) THEN max(m.valid_to) END AS detached_at
      FROM telemetry.device_mapping m WHERE ${held} HAVING count(*) > 0
    ) carried ON true
    LEFT JOIN LATERAL (
      SELECT last.* FROM telemetry.device_mapping m CROSS JOIN LATERAL (
        SELECT p.measured_at, p.latitude, p.longitude, p.source, p.trial FROM telemetry.gps_position p
        WHERE ${during} AND p.latitude IS NOT NULL ORDER BY p.measured_at DESC LIMIT 1
      ) last WHERE ${held} ORDER BY last.measured_at DESC LIMIT 1
    ) place ON true
    LEFT JOIN LATERAL (
      SELECT last.measured_at FROM telemetry.device_mapping m CROSS JOIN LATERAL (
        SELECT p.measured_at FROM telemetry.gps_position p WHERE ${during} ORDER BY p.measured_at DESC LIMIT 1
      ) last WHERE ${held} ORDER BY last.measured_at DESC LIMIT 1
    ) signal ON true
    WHERE a.lifecycle <> 'RETIRED' AND n.id IN ${reader.visibleNodes('position.read')}
    ORDER BY a.internal_code, a.id`.execute(transaction);
  await recordRepeatedReading(transaction, { purpose: positionPurpose, subjectType: 'asset', subjectIds: rows.map(({ assetId }) => assetId), minutes: readLogMinutes });
  return rows;
}

/**
 * Le trajet d'un équipement pendant un jour du client ; `null` : ce jour n'est pas commencé. Au-delà de `maxPoints`, des
 * points sont écartés du dessin, jamais les bords d'un trou.
 */
export async function dayTrack(
  transaction: TenantTransaction,
  reader: Reader,
  assetId: AssetId,
  day: string,
  { silenceMinutes, maxPoints, readLogMinutes }: { silenceMinutes: number; maxPoints: number; readLogMinutes: number },
): Promise<TrackResponse | null> {
  const { rows: visible } = await sql`
    SELECT FROM assets.asset a
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE a.id = ${assetId} AND e.org_node_id IN ${reader.visibleNodes('position.read')}`.execute(transaction);
  if (visible.length === 0) throw new AccessDenied();
  const period = await tenantPeriod(transaction, { from: day, to: day });
  if (!period) return null;
  await recordRepeatedReading(transaction, { purpose: trackPurpose, subjectType: 'asset', subjectIds: [assetId], minutes: readLogMinutes, day });
  const { rows } = await sql<{
    latitude: number;
    longitude: number;
    measuredAt: string;
    source: PositionSource;
    trial: boolean;
    afterGap: boolean;
    total: number;
  }>`
    WITH received AS (
      SELECT p.measured_at, p.latitude, p.longitude, p.source, p.trial,
        coalesce(p.measured_at - lag(p.measured_at) OVER track > make_interval(mins => ${silenceMinutes}), false) AS after_gap,
        coalesce(lead(p.measured_at) OVER track - p.measured_at > make_interval(mins => ${silenceMinutes}), false) AS before_gap,
        row_number() OVER track AS rank, count(*) OVER () AS total
      FROM telemetry.device_mapping m
      JOIN assets.asset a ON ${held}
      JOIN telemetry.gps_position p ON ${during}
      WHERE a.id = ${assetId} AND p.latitude IS NOT NULL AND p.measured_at >= ${period.from} AND p.measured_at < ${period.to}
      WINDOW track AS (ORDER BY p.measured_at, p.id)
    )
    SELECT latitude::float8 AS latitude, longitude::float8 AS longitude, ${iso('measured_at')} AS "measuredAt", source, trial,
      after_gap AS "afterGap", total::int AS total
    FROM received
    WHERE after_gap OR before_gap OR rank IN (1, total) OR rank % ceil(total::numeric / ${maxPoints})::bigint = 0
    ORDER BY rank`.execute(transaction);
  return {
    assetId,
    day,
    silenceMinutes,
    received: rows[0]?.total ?? 0,
    points: rows.map(({ latitude, longitude, measuredAt, source, trial, afterGap }) => ({ latitude, longitude, measuredAt, source, trial, afterGap })),
  };
}
