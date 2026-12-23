// Les indicateurs que calcule ce module pour le registre commun : disponibilité (FL-01), immobilisation non planifiée
// (FL-02) et coût d'immobilisation (FL-20). Les calculs sont ceux des écrans, availabilityOf et downtimeCostsOf ; ici,
// chaque chiffre sort avec ses lignes : le temps suivi de chaque équipement, et chaque arrêt, comptés ou écartés.
import { unplannedFormula } from '@nexttransit/calculation-engine';
import type { IndicatorGap, IndicatorLine, IndicatorQuestion, IndicatorReading } from '@nexttransit/contracts';
import type { TenantTransaction } from '@nexttransit/database';
import type { AssetId, OrgNodeId } from '@nexttransit/domain';
import { availabilityOf, type AvailabilityReport, type AvailabilityRow, type TrackedAsset } from './availability.js';
import type { Reader } from './caller.js';
import { downtimeCostsOf, type CostedDowntime, type DowntimeCostReport } from './downtime-costs.js';
import { stopsOf } from './stops.js';

/** Ce que le module Actifs dit de chaque équipement ; l'application le transmet. */
interface Equipment extends TrackedAsset {
  internalCode: string;
  className: string;
  siteId: OrgNodeId;
  siteName: string;
}

interface Facts {
  tracked: readonly Equipment[];
  availability: AvailabilityReport<Equipment>;
  downtime: DowntimeCostReport<Equipment>;
}

async function factsOf(
  transaction: TenantTransaction,
  reader: Reader,
  { subject, period: { from, to } }: IndicatorQuestion,
  all: readonly Equipment[],
): Promise<Facts> {
  const tracked = all.filter(
    ({ id, siteId }) =>
      subject.kind === 'ALL' ||
      (subject.kind === 'NODE' && subject.nodes.includes(siteId)) ||
      (subject.kind === 'ASSET' && subject.id === id),
  );
  // Une seule lecture des arrêts : le total et ses lignes parlent du même instant.
  const stops = await stopsOf(transaction, reader, { from, to, tracked });
  return {
    tracked,
    availability: await availabilityOf(transaction, reader, { from, to, tracked, stops }),
    downtime: await downtimeCostsOf(transaction, reader, { from, to, tracked, stops }),
  };
}

const duration = (value: number) => ({ value: String(value), unit: 'DURATION' as const });

const assetLine = (asset: Equipment, more: Pick<IndicatorLine, 'counted' | 'reason' | 'quantity' | 'base'>): IndicatorLine => ({
  recordType: 'ASSET',
  recordId: asset.id,
  parentId: null,
  label: asset.internalCode,
  nodeId: asset.siteId,
  place: asset.siteName,
  day: null,
  startedAt: asset.activatedAt,
  endedAt: asset.retiredAt,
  origin: null,
  ...more,
});
const stopLine = (
  { id, asset, startedAt, endedAt }: CostedDowntime<Equipment>,
  counted: boolean,
  reason: IndicatorLine['reason'],
  quantity: IndicatorLine['quantity'],
): IndicatorLine => ({
  counted,
  reason,
  recordType: 'DOWNTIME',
  recordId: id,
  parentId: asset.id,
  label: asset.internalCode,
  nodeId: asset.siteId,
  place: asset.siteName,
  day: null,
  startedAt,
  endedAt,
  quantity,
  base: null,
  origin: null,
});

const isMeasured = ({ result }: AvailabilityRow<Equipment>) => result.status === 'MEASURED';
const measuredIds = ({ availability }: Facts): Set<AssetId> =>
  new Set(availability.rows.filter(isMeasured).map(({ asset }) => asset.id));

/** Les équipements suivis sans aucun fait : ni disponibles, ni arrêtés. */
function unknownGap({ availability }: Facts): IndicatorGap[] {
  const count = availability.rows.filter((row) => !isMeasured(row)).length;
  return count > 0 ? [{ code: 'UNKNOWN_STATE', count, ...(availability.unknown > 0 ? { duration: availability.unknown } : {}) }] : [];
}

/** Les équipements que le calcul n'a pas pu suivre, avec leur raison. */
function excludedAssets({ tracked, availability }: Facts): IndicatorLine[] {
  const rows = new Map(availability.rows.map((row) => [row.asset.id, row]));
  return tracked.flatMap((asset) => {
    const row = rows.get(asset.id);
    if (row?.result.status === 'MEASURED') return [];
    const none = { counted: false, quantity: null, base: null };
    if (row?.result.status === 'UNKNOWN') {
      return [assetLine(asset, { counted: false, reason: 'UNKNOWN_STATE', quantity: duration(row.result.tracked), base: null })];
    }
    return [assetLine(asset, { ...none, reason: asset.activatedAt === null ? 'NOT_ACTIVATED' : 'OUTSIDE_PERIOD' })];
  });
}

const nothingTracked: IndicatorReading['outcome'] = { status: 'INSUFFICIENT_DATA', missing: 'TRACKED_ASSETS' };

/** Temps suivi de chaque équipement, moins chacun de ses arrêts : la somme est le temps disponible. */
async function availability(
  transaction: TenantTransaction,
  reader: Reader,
  question: IndicatorQuestion,
  tracked: readonly Equipment[],
): Promise<IndicatorReading> {
  const facts = await factsOf(transaction, reader, question, tracked);
  const { formula, fleet, rows } = facts.availability;
  const measured = measuredIds(facts);
  const stops = facts.downtime.stops.filter(({ asset }) => measured.has(asset.id));
  return {
    formula,
    outcome:
      fleet.rate === null
        ? nothingTracked
        : { status: 'COMPUTED', value: fleet.rate, numerator: String(fleet.available), denominator: String(fleet.tracked) },
    lines: [
      ...rows.flatMap(({ asset, result }) =>
        result.status === 'MEASURED'
          ? [assetLine(asset, { counted: fleet.rate !== null, reason: 'TRACKED_TIME', quantity: duration(result.totals.tracked), base: String(result.totals.tracked) })]
          : [],
      ),
      ...stops.flatMap((stop) => [
        ...(stop.total.unplanned > 0 ? [stopLine(stop, true, 'UNPLANNED', duration(-stop.total.unplanned))] : []),
        ...(stop.total.planned > 0 ? [stopLine(stop, true, 'PLANNED', duration(-stop.total.planned))] : []),
      ]),
      ...excludedAssets(facts),
    ],
    gaps: unknownGap(facts),
    currencies: [],
  };
}

/** Un arrêt planifié qui déborde donne deux lignes : son temps non planifié compte, l'autre non (HYPOTHÈSE O-03). */
const plannedPart = (stop: CostedDowntime<Equipment>): IndicatorLine[] =>
  stop.total.planned > 0 ? [stopLine(stop, false, 'PLANNED', duration(stop.total.planned))] : [];

async function unplanned(
  transaction: TenantTransaction,
  reader: Reader,
  question: IndicatorQuestion,
  tracked: readonly Equipment[],
): Promise<IndicatorReading> {
  const facts = await factsOf(transaction, reader, question, tracked);
  const { fleet } = facts.availability;
  const measured = measuredIds(facts);
  const total = String(fleet.unplanned);
  return {
    formula: unplannedFormula,
    // Aucun arrêt chez des équipements suivis : zéro est alors un vrai zéro.
    outcome: measured.size === 0 ? nothingTracked : { status: 'COMPUTED', value: total, numerator: total, denominator: null },
    lines: [
      ...facts.downtime.stops
        .filter(({ asset }) => measured.has(asset.id))
        .flatMap((stop) => [
          ...(stop.total.unplanned > 0 ? [stopLine(stop, true, 'UNPLANNED', duration(stop.total.unplanned))] : []),
          ...plannedPart(stop),
        ]),
      ...excludedAssets(facts),
    ],
    gaps: unknownGap(facts),
    currencies: [],
  };
}

async function downtimeCost(
  transaction: TenantTransaction,
  reader: Reader,
  question: IndicatorQuestion,
  tracked: readonly Equipment[],
): Promise<IndicatorReading> {
  const { currency } = question;
  const facts = await factsOf(transaction, reader, question, tracked);
  const { formula, total, hidden, stops } = facts.downtime;
  const amount = total.costs.find((one) => one.currency === currency)?.amount;
  // Des équipements suivis, sans un instant d'arrêt non planifié : le coût est vraiment nul.
  const free = measuredIds(facts).size > 0 && total.unplanned === 0;
  const value = amount ?? (free ? '0' : undefined);
  // Leur coût est connu, dans une autre devise : le total ne le dit pas, il faut l'écrire à côté.
  const elsewhere = stops.filter((stop) => stop.total.costs.some((one) => one.currency !== currency)).length;
  return {
    formula,
    outcome:
      value !== undefined
        ? { status: 'COMPUTED', value, numerator: value, denominator: null }
        : measuredIds(facts).size === 0
          ? nothingTracked
          : { status: 'INSUFFICIENT_DATA', missing: 'DAILY_COST' },
    lines: [
      ...stops.flatMap((stop) => {
        const { costs, uncosted, unplanned: time } = stop.total;
        return [
          ...costs.map((cost) =>
            cost.currency === currency
              ? stopLine(stop, true, 'UNPLANNED', { value: cost.amount, unit: 'MONEY', currency })
              : stopLine(stop, false, 'OTHER_CURRENCY', { value: cost.amount, unit: 'MONEY', currency: cost.currency }),
          ),
          ...(!stop.costReadable && time > 0
            ? [stopLine(stop, false, 'COST_HIDDEN', duration(time))]
            : uncosted > 0
              ? [stopLine(stop, false, 'NO_DAILY_COST', duration(uncosted))]
              : []),
          ...plannedPart(stop),
        ];
      }),
      ...excludedAssets(facts),
    ],
    gaps: [
      ...(elsewhere > 0 ? [{ code: 'OTHER_COST_CURRENCY' as const, count: elsewhere }] : []),
      ...(total.uncosted - hidden > 0 ? [{ code: 'NO_DAILY_COST' as const, duration: total.uncosted - hidden }] : []),
      ...(hidden > 0 ? [{ code: 'COST_HIDDEN' as const, duration: hidden }] : []),
      ...unknownGap(facts),
    ],
    currencies: total.costs.map((one) => one.currency),
  };
}

/** `tracked` : tous les équipements que la personne peut lire ; chaque indicateur garde ceux du sujet demandé. */
export const downtimeIndicators = { 'FL-01': availability, 'FL-02': unplanned, 'FL-20': downtimeCost };
