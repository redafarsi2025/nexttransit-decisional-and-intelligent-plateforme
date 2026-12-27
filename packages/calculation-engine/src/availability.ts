// FL-01 (disponibilité) et FL-02 (immobilisation non planifiée), §11.6, §16.3, ARB-38.
//
// Le temps se compte en millisecondes entières, sans arrondi, puis s'affiche en jours. Le temps suivi d'un actif va de
// son activation à sa sortie, dans la période demandée : avant l'activation, personne ne sait s'il était disponible.
// HYPOTHÈSE O-03 : un arrêt planifié qui déborde devient non planifié à partir de sa fin prévue.
import { parseInstant } from './quantity.js';

/**
 * Change à chaque modification qui peut changer un résultat, y compris chez ceux qui préparent les données.
 * Version 2, 23/12/2026 : le suivi s'arrête au jour de sortie dit par le client, plus à son enregistrement.
 * Version 3, 27/12/2026 : le temps compte sur le site où était l'actif, plus sur son site actuel.
 */
const formula = { id: 'FL-01', version: 3 } as const;
/** FL-02 est le temps non planifié du même calcul : les deux changent de version ensemble. */
export const unplannedFormula = { id: 'FL-02', version: 3 } as const;

export interface Stop {
  readonly startedAt: string;
  /** `null` : encore immobilisé. */
  readonly endedAt: string | null;
  /** Fin prévue d'un arrêt planifié ; `null` : une panne, non planifiée dès son début. */
  readonly plannedEndAt: string | null;
}

/** Un actif suivi, ou l'un de ses séjours sur un site : il revient alors une fois par séjour, sans chevauchement. */
export interface TrackedAsset<Id extends string = string> {
  readonly id: Id;
  /** `null` : jamais activé. */
  readonly activatedAt: string | null;
  /** `null` : toujours dans le parc. */
  readonly retiredAt: string | null;
  /** Dernier fait connu avant la fin de la période (relevé, anomalie, remise en service) ; `null` : aucun. */
  readonly lastInformationAt: string | null;
  /** Ses immobilisations ; elles ne se chevauchent jamais. */
  readonly stops: readonly Stop[];
}

export interface AvailabilityInput<Id extends string = string> {
  /** `to` est exclu et jamais dans le futur : à l'appelant de le borner à maintenant. */
  readonly period: { readonly from: string; readonly to: string };
  readonly assets: readonly TrackedAsset<Id>[];
}

/** Durées en millisecondes : `available + planned + unplanned = tracked`. */
export interface AvailabilityTotals {
  readonly tracked: number;
  readonly available: number;
  readonly planned: number;
  readonly unplanned: number;
  /** Arrêts qui ont du temps non planifié dans la période ; à cheval sur deux séjours, un arrêt ne fait qu'un dans le total. */
  readonly unplannedStops: number;
  /** Pourcentage au dixième, arrondi vers le bas : 100.0 veut dire aucun arrêt. `null` : rien de mesuré. */
  readonly rate: string | null;
}

export type AssetState = 'AVAILABLE' | 'PLANNED' | 'UNPLANNED';

export type AssetAvailability<Id extends string = string> =
  | { readonly id: Id; readonly status: 'MEASURED'; readonly totals: AvailabilityTotals; readonly stateAtEnd: AssetState | null }
  /** Suivi, mais aucun fait dans la période depuis l'activation : ni disponible ni arrêté, « inconnu » (§11.6). Hors du taux. */
  | { readonly id: Id; readonly status: 'UNKNOWN'; readonly tracked: number }
  /** Jamais activé, activé après la période ou sorti avant. */
  | { readonly id: Id; readonly status: 'NOT_TRACKED' };

export interface Availability<Id extends string = string> {
  readonly formula: typeof formula;
  readonly assets: readonly AssetAvailability<Id>[];
  /** Somme des actifs mesurés seulement. */
  readonly fleet: AvailabilityTotals;
  /** Temps suivi des actifs inconnus, laissé hors du taux. */
  readonly unknown: number;
}

interface Span {
  readonly start: number;
  readonly end: number;
}

const overlap = (a: Span, b: Span): number => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

/** Des entiers exacts : un parc de mille actifs sur dix ans dépasse la précision d'un nombre à virgule. */
function rateOf(available: number, tracked: number): string | null {
  if (tracked === 0) return null;
  const tenths = (BigInt(available) * 1000n) / BigInt(tracked);
  return `${String(tenths / 10n)}.${String(tenths % 10n)}`;
}

function totalsOf(tracked: number, planned: number, unplanned: number, unplannedStops: number): AvailabilityTotals {
  const available = tracked - planned - unplanned;
  return { tracked, available, planned, unplanned, unplannedStops, rate: rateOf(available, tracked) };
}

interface ReadStop extends Span {
  /** Début du temps non planifié : le début d'une panne, la fin prévue d'un arrêt planifié. */
  readonly unplannedFrom: number;
}

function readStops({ id, stops }: TrackedAsset): ReadStop[] {
  const read = stops
    .map(({ startedAt, endedAt, plannedEndAt }) => {
      const start = parseInstant(startedAt, 'startedAt');
      return {
        start,
        end: endedAt === null ? Infinity : parseInstant(endedAt, 'endedAt'),
        unplannedFrom: plannedEndAt === null ? start : parseInstant(plannedEndAt, 'plannedEndAt'),
      };
    })
    .sort((a, b) => a.start - b.start || a.end - b.end);
  let free = -Infinity;
  for (const { start, end } of read) {
    if (end < start) throw new RangeError(`stops : fin avant le début (actif ${id})`);
    if (start < free) throw new RangeError(`stops : deux arrêts en même temps (actif ${id})`);
    free = end;
  }
  return read;
}

/** `unplannedKeys` reçoit chaque arrêt non planifié compté : ceux d'un actif ne se chevauchent pas, son début le désigne. */
function measure<Id extends string>(asset: TrackedAsset<Id>, period: Span, unplannedKeys: Set<string>): AssetAvailability<Id> {
  const { id } = asset;
  const stops = readStops(asset);
  if (asset.activatedAt === null) return { id, status: 'NOT_TRACKED' };
  const retired = asset.retiredAt === null ? Infinity : parseInstant(asset.retiredAt, 'retiredAt');
  const life = { start: parseInstant(asset.activatedAt, 'activatedAt'), end: retired };
  const tracked = overlap(life, period);
  if (tracked === 0) return { id, status: 'NOT_TRACKED' };
  const span = { start: Math.max(life.start, period.start), end: Math.min(life.end, period.end) };

  const last = asset.lastInformationAt === null ? -Infinity : parseInstant(asset.lastInformationAt, 'lastInformationAt');
  // Un arrêt en cours pendant le suivi est lui-même un fait. Ce qui précède l'activation ne dit rien du temps suivi.
  if (last < span.start && !stops.some((stop) => overlap(stop, span) > 0)) return { id, status: 'UNKNOWN', tracked };

  let planned = 0;
  let unplanned = 0;
  let unplannedStops = 0;
  for (const { start, end, unplannedFrom } of stops) {
    planned += overlap({ start, end: Math.min(end, unplannedFrom) }, span);
    const over = overlap({ start: unplannedFrom, end }, span);
    unplanned += over;
    if (over > 0) {
      unplannedStops += 1;
      unplannedKeys.add(`${id}|${String(start)}`);
    }
  }
  const current = stops.find(({ start, end }) => start < period.end && period.end < end);
  const state = !current ? 'AVAILABLE' : period.end < current.unplannedFrom ? 'PLANNED' : 'UNPLANNED';
  return {
    id,
    status: 'MEASURED',
    totals: totalsOf(tracked, planned, unplanned, unplannedStops),
    stateAtEnd: retired <= period.end ? null : state,
  };
}

export function fleetAvailability<Id extends string>(input: AvailabilityInput<Id>): Availability<Id> {
  const period = { start: parseInstant(input.period.from, 'from'), end: parseInstant(input.period.to, 'to') };
  if (period.end < period.start) throw new RangeError('period : fin avant le début');
  const unplannedKeys = new Set<string>();
  const assets = input.assets.map((asset) => measure(asset, period, unplannedKeys));
  let [tracked, planned, unplanned, unknown] = [0, 0, 0, 0];
  for (const asset of assets) {
    if (asset.status === 'UNKNOWN') unknown += asset.tracked;
    if (asset.status !== 'MEASURED') continue;
    tracked += asset.totals.tracked;
    planned += asset.totals.planned;
    unplanned += asset.totals.unplanned;
  }
  return { formula, assets, fleet: totalsOf(tracked, planned, unplanned, unplannedKeys.size), unknown };
}
