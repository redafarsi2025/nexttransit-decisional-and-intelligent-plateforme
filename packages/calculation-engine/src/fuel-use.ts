// FL-10, consommation de carburant entre deux pleins complets, puis cumul des écarts avec la référence du client
// (CUSUM, §17.2 M1 ramené aux pleins : aucun niveau de cuve ne se mesure sans boîtier). Entre deux pleins complets, le
// carburant versé est celui qui a servi ; un plein partiel seul ne dit rien. Aucun seuil ici : référence, écart permis
// et limite viennent du client.
import { sumExact } from './exact.js';
import { parseDecimal, parsePositive } from './quantity.js';

/** Changent à chaque modification qui peut changer un résultat, comme au registre des indicateurs. */
const consumptionFormula = { id: 'FL-10', version: 1 } as const;
const driftFormula = { id: 'FUEL_DRIFT', version: 1 } as const;
/** Décimales d'une consommation et d'un volume rendus, arrondis au plus proche. */
const decimals = 2;

export type FuelMeterKind = 'KM' | 'HOURS';
/** On dit les litres pour cent kilomètres, ou pour une heure de marche. */
const usageShown: Record<FuelMeterKind, bigint> = { KM: 100n, HOURS: 1n };

export interface FuelFill {
  readonly id: string;
  /** « AAAA-MM-JJ ». Une dépense n'a pas d'heure. */
  readonly day: string;
  /** `null` : litres non écrits. */
  readonly litres: string | null;
  /** `null` : la mention manque, ce qui n'est pas « non ». */
  readonly fullTank: boolean | null;
  /** Compteur écrit avec ce plein, s'il est utilisable ; sinon `null`, et `meterGap` dit pourquoi. */
  readonly meter: string | null;
  readonly meterGap: 'ABSENT' | 'SET_ASIDE' | 'CONTRADICTED' | null;
}

/** Ce que vaut un plein pour la mesure : une borne, ou la raison qui l'en empêche. Ses litres comptent toujours. */
export type FillRole = 'BOUNDARY' | 'PARTIAL' | 'NOT_SAID' | 'NO_METER' | 'SET_ASIDE' | 'CONTRADICTED' | 'SAME_DAY';

export interface FillPoint {
  readonly id: string;
  readonly day: string;
  readonly meter: string;
}
export interface FuelInterval {
  /** Le plein complet d'où l'on part : ses litres ont servi avant lui. */
  readonly from: FillPoint;
  readonly to: FillPoint;
  /** Les pleins versés depuis `from`, `to` compris. */
  readonly fills: readonly string[];
  /** `null` : l'un d'eux ne dit pas ses litres, l'intervalle n'est pas mesuré. */
  readonly litres: string | null;
  readonly usage: string;
}

/** Les pleins dans l'ordre. Le même jour, seul le compteur les départage : s'il manque à l'un, l'ordre est inconnu. */
function ordered(fills: readonly FuelFill[]): { fill: FuelFill; placed: boolean }[] {
  const days = new Map<string, FuelFill[]>();
  for (const fill of fills) days.set(fill.day, [...(days.get(fill.day) ?? []), fill]);
  return [...days.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([, sameDay]) => {
      const placed = sameDay.length === 1 || sameDay.every(({ meter }) => meter !== null);
      if (placed) {
        // Au même compteur, le plein complet vient en dernier : rien ne se verse dans un réservoir plein.
        sameDay.sort((a, b) => {
          const gap = parseDecimal(a.meter ?? '0', 'meter') - parseDecimal(b.meter ?? '0', 'meter');
          return gap === 0n ? Number(a.fullTank === true) - Number(b.fullTank === true) : gap < 0n ? -1 : 1;
        });
      }
      return sameDay.map((fill) => ({ fill, placed }));
    });
}

const gapRole = { ABSENT: 'NO_METER', SET_ASIDE: 'SET_ASIDE', CONTRADICTED: 'CONTRADICTED' } as const;

/** Découpe les pleins d'un équipement, pour un de ses compteurs, en intervalles de plein complet à plein complet. */
export function fuelIntervals(fills: readonly FuelFill[]): { roles: ReadonlyMap<string, FillRole>; intervals: FuelInterval[] } {
  const roles = new Map<string, FillRole>();
  const intervals: FuelInterval[] = [];
  const row = ordered(fills);
  let from: FillPoint | null = null;
  let since: FuelFill[] = [];
  for (const [index, { fill, placed }] of row.entries()) {
    since.push(fill);
    if (fill.fullTank !== true) {
      roles.set(fill.id, fill.fullTank === null ? 'NOT_SAID' : 'PARTIAL');
      continue;
    }
    if (fill.meter === null) {
      roles.set(fill.id, gapRole[fill.meterGap ?? 'ABSENT']);
      continue;
    }
    if (!placed) {
      roles.set(fill.id, 'SAME_DAY');
      continue;
    }
    const usage: bigint = from === null ? 0n : parseDecimal(fill.meter, 'meter') - parseDecimal(from.meter, 'meter');
    if (usage < 0n) {
      roles.set(fill.id, 'CONTRADICTED');
      continue;
    }
    roles.set(fill.id, 'BOUNDARY');
    const next = row[index + 1]?.fill;
    // Deux pleins complets du même jour au même compteur sont un seul plein, payé en deux fois.
    if (next?.day === fill.day && next.fullTank === true && next.meter !== null && parseDecimal(next.meter, 'meter') === parseDecimal(fill.meter, 'meter')) continue;
    const to: FillPoint = { id: fill.id, day: fill.day, meter: fill.meter };
    if (from !== null) {
      const litres = since.map((one) => one.litres);
      intervals.push({
        from,
        to,
        fills: since.map(({ id }) => id),
        litres: litres.every((one) => one !== null) ? sumExact(litres) : null,
        usage: decimalOf(usage, 6),
      });
    }
    from = to;
    since = [];
  }
  return { roles, intervals };
}

export interface FuelConsumption {
  readonly formula: typeof consumptionFormula;
  readonly outcome:
    | { readonly status: 'INSUFFICIENT_DATA'; readonly missing: 'TWO_FULL_TANKS' | 'LITRES' | 'USAGE' }
    /** `value` : litres aux cent kilomètres, ou par heure de marche. Kilomètres et heures ne se mélangent jamais. */
    | { readonly status: 'COMPUTED'; readonly value: string; readonly litres: string; readonly usage: string };
}

/**
 * Consommation (FL-10) : litres des intervalles mesurés ÷ leur usage. Un intervalle sans litres n'y entre pas. `kind` à
 * `null` : l'équipement n'a pas de compteur d'usage, rien ne se mesure.
 */
export function fuelConsumption(kind: FuelMeterKind | null, intervals: readonly FuelInterval[]): FuelConsumption {
  const missing = (what: 'TWO_FULL_TANKS' | 'LITRES' | 'USAGE'): FuelConsumption => ({
    formula: consumptionFormula,
    outcome: { status: 'INSUFFICIENT_DATA', missing: what },
  });
  if (kind === null || intervals.length === 0) return missing('TWO_FULL_TANKS');
  const measured = intervals.flatMap(({ litres, usage }) => (litres === null ? [] : [{ litres, usage }]));
  if (measured.length === 0) return missing('LITRES');
  const litres = sumExact(measured.map((one) => one.litres));
  const usage = sumExact(measured.map((one) => one.usage));
  if (usage === '0') return missing('USAGE');
  const value = rounded(micro(litres) * usageShown[kind], micro(usage));
  return { formula: consumptionFormula, outcome: { status: 'COMPUTED', value, litres, usage } };
}

export interface FuelDriftSettings {
  readonly kind: FuelMeterKind;
  /** Consommation attendue par le client, aux cent kilomètres ou par heure. */
  readonly reference: string;
  /** Écart permis, en pour cent de ce qui est attendu ; `null` : pas réglé, aucun cumul. */
  readonly marginPercent: string | null;
  /** Cumul à partir duquel le client veut regarder ; `null` : pas réglé, aucune comparaison. */
  readonly limitLitres: string | null;
}
export interface FuelDriftStep {
  /** Litres attendus pour cet usage. */
  readonly expected: string;
  /** Litres versés moins litres attendus, avec son signe. */
  readonly gap: string;
  /** Cumul après cet intervalle ; il ne descend pas sous zéro. */
  readonly total: string | null;
  readonly over: boolean | null;
}
export interface FuelDrift {
  readonly formula: typeof driftFormula;
  /** Un par intervalle ; `null` : non mesuré, le cumul ne bouge pas. */
  readonly steps: readonly (FuelDriftStep | null)[];
  /** Le dernier cumul ; `null` : rien n'est comparé. */
  readonly total: string | null;
  readonly over: boolean | null;
}

/**
 * Cumul des écarts : S = max(0, S + versé − attendu − écart permis). Un écart isolé s'efface ; un petit écart qui revient
 * à chaque plein s'ajoute. Un cumul élevé est un écart à expliquer, jamais une preuve.
 */
export function fuelDrift(settings: FuelDriftSettings, intervals: readonly FuelInterval[]): FuelDrift {
  const reference = parsePositive(settings.reference, 'reference');
  const margin = settings.marginPercent === null ? null : parseDecimal(settings.marginPercent, 'marginPercent');
  const limit = settings.limitLitres === null ? null : parsePositive(settings.limitLitres, 'limitLitres');
  // Tout se compte exactement : litres (10⁻⁶) × usage montré × cent pour cent (10⁻⁶), sans division.
  const perLitre = 10n ** 6n * usageShown[settings.kind];
  const whole = 100n * 10n ** 6n;
  const scale = 10n ** 6n * perLitre * whole;
  let total = 0n;
  const steps = intervals.map(({ litres, usage }): FuelDriftStep | null => {
    if (litres === null) return null;
    const expected = reference * micro(usage) * whole;
    const gap = micro(litres) * perLitre * whole - expected;
    if (margin !== null) {
      total += gap - (expected / whole) * margin;
      if (total < 0n) total = 0n;
    }
    return {
      expected: rounded(expected, scale),
      gap: rounded(gap, scale),
      total: margin === null ? null : rounded(total, scale),
      over: margin === null || limit === null ? null : total * 10n ** 6n > limit * scale,
    };
  });
  const last = steps.findLast((step) => step !== null);
  return { formula: driftFormula, steps, total: last?.total ?? null, over: last?.over ?? null };
}

/** Ce que valent ces litres au prix moyen payé (montant ÷ litres des mêmes pleins), au centième. */
export function atAveragePrice(litres: string, paid: { amount: string; litres: string }): string {
  return rounded(micro(litres) * micro(paid.amount), micro(paid.litres) * 10n ** 6n);
}

/** Une somme peut dépasser la forme d'une saisie. */
function micro(text: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text);
  if (!match) throw new RangeError('décimale attendue');
  return BigInt((match[1] ?? '') + (match[2] ?? '').padEnd(6, '0'));
}

/** Rapport exact arrondi au plus proche, le demi en s'éloignant de zéro. */
function rounded(numerator: bigint, denominator: bigint): string {
  const size = (numerator < 0n ? -numerator : numerator) * 10n ** BigInt(decimals);
  const value = (2n * size + denominator) / (2n * denominator);
  return `${numerator < 0n && value > 0n ? '-' : ''}${decimalOf(value, decimals)}`;
}

function decimalOf(value: bigint, scale: number): string {
  const digits = value.toString().padStart(scale + 1, '0');
  const fraction = digits.slice(-scale).replace(/0+$/, '');
  return digits.slice(0, -scale) + (fraction === '' ? '' : `.${fraction}`);
}
