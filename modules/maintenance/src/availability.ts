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
import { staysRead, stopsOf, type Stay, type StopRow } from './stops.js';

/** Un séjour d'un actif sur un site et son suivi, donnés par le module Actifs ; l'application les transmet. */
export interface TrackedAsset extends Stay {
  /** Arrivée sur ce site et départ, s'il y en a : un arrêt qui les dépasse est partagé avec un autre site. */
  arrivedAt: Date | null;
  leftAt: Date | null;
  /** Début et fin du suivi sur ce site. */
  activatedAt: Date | null;
  retiredAt: Date | null;
  /** Dernier fait connu du module Actifs pendant ce séjour. */
  lastSeenAt: Date | null;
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
  /** Temps suivi, en millisecondes, des séjours sans aucun fait dans la période depuis leur début. */
  unknown: number;
  /** Une ligne par séjour suivi : ceux qui ont le plus d'arrêt non planifié d'abord, les inconnus à la fin. */
  rows: AvailabilityRow<T>[];
  /** Actifs hors du calcul, une fois chacun : jamais activés (`activatedAt` à `null`), activés après la période ou sortis avant. */
  excluded: T[];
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
 * `tracked` : les séjours que la personne peut lire, dans l'ordre à garder entre égaux. Les arrêts se relisent avec le
 * même droit (`asset.read`) : un séjour transmis par erreur n'aurait aucun fait de ce module. `stops` : les
 * arrêts déjà lus pour cette période (`stopsOf`).
 */
export async function availabilityOf<T extends TrackedAsset>(
  transaction: TenantTransaction,
  reader: Reader,
  { from, to, tracked, stops: read }: { from: Date; to: Date; tracked: readonly T[]; stops?: readonly StopRow[] },
): Promise<AvailabilityReport<T>> {
  const stopRows = read ?? (await stopsOf(transaction, reader, { from, to, tracked }));
  // Une anomalie rejetée n'est pas un fait ; la signature d'un ordre dit que quelqu'un a vu l'actif. Un fait d'avant
  // l'arrivée ou d'après le départ ne dit rien du temps suivi sur ce site.
  // Chaque source se lit pour un actif et un séjour : réunies d'abord, elles se reliraient en entier pour chaque actif.
  const during = sql`f.at < least(${to}, gone.until) AND (s.starts_at IS NULL OR f.at >= s.starts_at)`;
  const { rows: factRows } = await sql<{ stay: number; at: Date }>`
    SELECT t.stay, last.at FROM ${staysRead(reader, tracked)}
    LEFT JOIN jsonb_to_recordset(${JSON.stringify(
      tracked.flatMap(({ retiredAt }, stay) => (retiredAt ? [{ stay, until: retiredAt.toISOString() }] : [])),
    )}::jsonb) AS gone(stay int, until timestamptz) ON gone.stay = t.stay
    CROSS JOIN LATERAL (SELECT greatest(
      (SELECT max(f.at) FROM (SELECT d.observed_at AS at FROM maintenance.defect d
        WHERE d.tenant_id = a.tenant_id AND d.asset_id = a.id AND d.status <> 'REJECTED') f WHERE ${during}),
      (SELECT max(f.at) FROM (SELECT unnest(ARRAY[d.started_at, d.ended_at]) AS at FROM maintenance.downtime_event d
        WHERE d.tenant_id = a.tenant_id AND d.asset_id = a.id) f WHERE ${during}),
      (SELECT max(f.at) FROM (SELECT r.signed_at AS at FROM maintenance.work_order w
        JOIN maintenance.technical_release r ON r.tenant_id = w.tenant_id AND r.work_order_id = w.id
        WHERE w.tenant_id = a.tenant_id AND w.asset_id = a.id) f WHERE ${during})
    ) AS at) last
    WHERE last.at IS NOT NULL`.execute(transaction);

  const stops = new Map<number, Stop[]>();
  for (const row of stopRows) {
    const stop = {
      startedAt: row.startedAt.toISOString(),
      endedAt: iso(row.endedAt),
      plannedEndAt: iso(row.plannedEndAt),
    };
    stops.set(row.stay, [...(stops.get(row.stay) ?? []), stop]);
  }
  const facts = new Map(factRows.map(({ stay, at }) => [stay, at]));
  const known = tracked.map(({ lastSeenAt }, stay) => latest(lastSeenAt, facts.get(stay)));
  const { formula, fleet, unknown, assets: results } = fleetAvailability<AssetId>({
    period: { from: from.toISOString(), to: to.toISOString() },
    assets: tracked.map(({ id, activatedAt, retiredAt }, stay) => ({
      id,
      activatedAt: iso(activatedAt),
      retiredAt: iso(retiredAt),
      lastInformationAt: iso(known[stay] ?? null),
      stops: stops.get(stay) ?? [],
    })),
  });

  const rows: AvailabilityRow<T>[] = [];
  const left: T[] = [];
  for (const [stay, asset] of tracked.entries()) {
    const result = results[stay];
    if (asset.activatedAt === null || !result || result.status === 'NOT_TRACKED') left.push(asset);
    else rows.push({ asset, trackedSince: asset.activatedAt, lastInformationAt: known[stay] ?? null, result });
  }
  // Un actif suivi sur un autre de ses sites n'est pas hors du calcul ; écarté, il ne se dit qu'une fois.
  const said = new Set(rows.map(({ asset }) => asset.id));
  const excluded = left.filter(({ id }) => !said.has(id) && said.add(id));
  return { formula, fleet, unknown, rows: rows.sort(byImportance), excluded };
}
