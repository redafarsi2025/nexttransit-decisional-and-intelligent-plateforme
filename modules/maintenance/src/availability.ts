// Disponibilité du parc (FL-01) et immobilisation non planifiée (FL-02), lues dans les immobilisations : un ordre de
// travail signé ne dit pas qu'un actif est disponible. Le calcul est dans packages/calculation-engine.
import {
  fleetAvailability,
  type AssetAvailability,
  type Availability,
  type AvailabilityTotals,
  type Stop,
} from '@nexttransit/calculation-engine';
import { sql, type TenantTransaction } from '@nexttransit/database';
import type { AssetId } from '@nexttransit/domain';
import type { Reader } from './caller.js';

/** Ce que le module Actifs sait du suivi d'un actif ; l'application le transmet. */
export interface TrackedAsset {
  id: AssetId;
  activatedAt: Date | null;
  retiredAt: Date | null;
  lastReadingAt: Date | null;
}

export type AvailabilityRow<T extends TrackedAsset> = {
  asset: T;
  trackedSince: Date;
  /** Dernier fait connu avant la fin de la période, toutes sources confondues ; `null` : aucun. */
  lastInformationAt: Date | null;
  result: Exclude<AssetAvailability<AssetId>, { status: 'NOT_TRACKED' }>;
};
export interface AvailabilityReport<T extends TrackedAsset> {
  formula: Availability['formula'];
  fleet: AvailabilityTotals;
  /** Temps suivi, en millisecondes, des actifs sans aucun fait dans la période depuis leur activation. */
  unknown: number;
  /** Actifs suivis : ceux qui ont le plus d'arrêt non planifié d'abord, les inconnus à la fin. */
  rows: AvailabilityRow<T>[];
  /** Hors du calcul : jamais activés, puis activés après la période ou sortis avant. */
  excluded: { draft: number; outside: number };
}

interface StopRow {
  asset_id: AssetId;
  started_at: Date;
  planned_end_at: Date | null;
  ended_at: Date | null;
}

const iso = (at: Date | null): string | null => at?.toISOString() ?? null;
const latest = (...dates: (Date | null | undefined)[]): Date | null =>
  dates.reduce<Date | null>((last, at) => (at && (!last || at > last) ? at : last), null);

function byImportance<T extends TrackedAsset>({ result: a }: AvailabilityRow<T>, { result: b }: AvailabilityRow<T>): number {
  if (a.status !== 'MEASURED' || b.status !== 'MEASURED') {
    return Number(a.status !== 'MEASURED') - Number(b.status !== 'MEASURED');
  }
  return b.totals.unplanned - a.totals.unplanned || b.totals.planned - a.totals.planned;
}

/**
 * `tracked` : les actifs que la personne peut lire, dans l'ordre à garder entre égaux. Les arrêts se relisent avec le
 * même droit (`asset.read`) : un actif transmis par erreur n'aurait aucun fait et sortirait « inconnu ».
 */
export async function availabilityOf<T extends TrackedAsset>(
  transaction: TenantTransaction,
  reader: Reader,
  { from, to, tracked }: { from: Date; to: Date; tracked: readonly T[] },
): Promise<AvailabilityReport<T>> {
  const nodes = reader.visibleNodes('asset.read');
  const { rows: stopRows } = await sql<StopRow>`
    SELECT d.asset_id, d.started_at, d.planned_end_at, d.ended_at
    FROM maintenance.downtime_event d
    JOIN assets.asset a ON a.tenant_id = d.tenant_id AND a.id = d.asset_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE d.started_at < ${to} AND (d.ended_at IS NULL OR d.ended_at >= ${from}) AND e.org_node_id IN ${nodes}`.execute(
    transaction,
  );
  // Une anomalie rejetée n'est pas un fait ; la signature d'un ordre dit que quelqu'un a vu l'actif. Un fait d'après
  // la sortie ne dit rien du temps suivi.
  const { rows: factRows } = await sql<{ asset_id: AssetId; at: Date }>`
    SELECT f.asset_id, max(f.at) AS at FROM (
      SELECT d.tenant_id, d.asset_id, d.observed_at AS at FROM maintenance.defect d WHERE d.status <> 'REJECTED'
      UNION ALL SELECT d.tenant_id, d.asset_id, d.started_at FROM maintenance.downtime_event d
      UNION ALL SELECT d.tenant_id, d.asset_id, d.ended_at FROM maintenance.downtime_event d WHERE d.ended_at IS NOT NULL
      UNION ALL SELECT w.tenant_id, w.asset_id, r.signed_at FROM maintenance.technical_release r
        JOIN maintenance.work_order w ON w.tenant_id = r.tenant_id AND w.id = r.work_order_id
    ) f
    JOIN assets.asset a ON a.tenant_id = f.tenant_id AND a.id = f.asset_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    LEFT JOIN jsonb_to_recordset(${JSON.stringify(
      tracked.flatMap(({ id, retiredAt }) => (retiredAt ? [{ id, until: retiredAt.toISOString() }] : [])),
    )}::jsonb) AS gone(id uuid, until timestamptz) ON gone.id = a.id
    WHERE f.at < least(${to}, gone.until) AND e.org_node_id IN ${nodes}
    GROUP BY f.asset_id`.execute(transaction);

  const stops = new Map<AssetId, Stop[]>();
  for (const row of stopRows) {
    const stop = {
      startedAt: row.started_at.toISOString(),
      endedAt: iso(row.ended_at),
      plannedEndAt: iso(row.planned_end_at),
    };
    stops.set(row.asset_id, [...(stops.get(row.asset_id) ?? []), stop]);
  }
  const facts = new Map(factRows.map(({ asset_id, at }) => [asset_id, at]));
  const known = new Map(tracked.map((asset) => [asset.id, latest(asset.lastReadingAt, facts.get(asset.id))]));
  const { formula, fleet, unknown, assets: results } = fleetAvailability<AssetId>({
    period: { from: from.toISOString(), to: to.toISOString() },
    assets: tracked.map(({ id, activatedAt, retiredAt }) => ({
      id,
      activatedAt: iso(activatedAt),
      retiredAt: iso(retiredAt),
      lastInformationAt: iso(known.get(id) ?? null),
      stops: stops.get(id) ?? [],
    })),
  });

  const rows: AvailabilityRow<T>[] = [];
  const excluded = { draft: 0, outside: 0 };
  for (const [index, asset] of tracked.entries()) {
    const result = results[index];
    const trackedSince = asset.activatedAt;
    if (trackedSince === null) excluded.draft += 1;
    else if (!result || result.status === 'NOT_TRACKED') excluded.outside += 1;
    else rows.push({ asset, trackedSince, lastInformationAt: known.get(asset.id) ?? null, result });
  }
  return { formula, fleet, unknown, rows: rows.sort(byImportance), excluded };
}
