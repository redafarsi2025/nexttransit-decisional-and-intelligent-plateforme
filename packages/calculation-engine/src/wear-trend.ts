// Tendance d'usure d'un point de mesure (pneu, plaquette, batterie, autre pièce), à partir de relevés manuels.
//
// Méthode : droite des moindres carrés de la mesure selon l'usage de la pièce. La fourchette vient de la loi de
// Student ; le passage à la limite, du théorème de Fieller. L'écart type retenu n'est jamais plus petit que celui
// de l'instrument (erreur maximale / √3) : des mesures parfaitement alignées gardent donc une fourchette.
// C'est une prolongation de ce qui a été observé, pas une durée de vie restante.
import { PartUsage, type Fitting, type MeterReading, type Position, type UsageFault, type UsageUnit } from './part-usage.js';
import { parseDecimal, parseInstant, parsePositive, toNumber, type Micro } from './quantity.js';
import { studentQuantile } from './student.js';

/** Change à chaque modification qui peut changer un résultat. */
const formula = { id: 'WEAR_TREND', version: 1 } as const;
const dayLength = 86_400_000;

export interface WearMeasurement {
  readonly id: string;
  readonly at: string;
  readonly value: string;
  /** Erreur maximale de l'instrument, dans l'unité de la mesure (0,1 pour ± 0,1 mm). */
  readonly readingError: string;
  /** Compteur de l'équipement au moment de la mesure ; `null` si la pièce est déposée ou si rien n'a été noté. */
  readonly reading: MeterReading | null;
}

/** Réglages du client ou de son pack. Aucun n'a de valeur par défaut ici. */
export interface WearTrendSettings {
  /** Trois au moins : par deux points passe toujours une droite, sans rien dire de sa précision. */
  readonly minimumMeasurements: number;
  /** Usage minimal entre la première et la dernière mesure retenues. */
  readonly minimumUsage: string;
  /** Durée minimale d'observation pour traduire l'usage restant en dates. */
  readonly minimumPaceDays: number;
  /** Confiance de la fourchette, entre 0 et 1 exclus (0.9 pour 90 %). */
  readonly confidence: number;
}

export interface WearTrendInput {
  /** `DECREASING` : l'usure fait baisser la mesure (profondeur, épaisseur) ; `INCREASING` : elle la fait monter (jeu). */
  readonly direction: 'DECREASING' | 'INCREASING';
  readonly usageUnit: UsageUnit;
  /** La vitesse est rendue pour cet usage : « 1000 » km, « 100 » heures. */
  readonly rateBasis: string;
  readonly measurements: readonly WearMeasurement[];
  readonly fittings: readonly Fitting[];
  /** Remplacements et rechapages. Une mesure prise à cet instant appartient à la nouvelle série. */
  readonly renewedAt: readonly string[];
  /** Limite fixée par le client ; `null` s'il n'en a pas donné. */
  readonly limit: string | null;
  readonly settings: WearTrendSettings;
}

export interface Range {
  readonly low: number;
  readonly high: number;
}

export type ExclusionReason =
  | 'BEFORE_RENEWAL'
  /** La mesure revient en arrière sans remplacement enregistré : l'une des deux est à vérifier. */
  | 'REVERSED'
  /** La pièce s'est usée sans servir, au-delà des erreurs de lecture : une mesure ou un relevé est à vérifier. */
  | 'WORN_WITHOUT_USE'
  | UsageFault;

/** Une contradiction arrête le calcul : la valeur fausse est peut-être celle qui reste. Un manque ne l'arrête pas. */
const contradictions: readonly ExclusionReason[] = ['REVERSED', 'WORN_WITHOUT_USE', 'USAGE_INCONSISTENT'];

export type Projection =
  | {
      readonly status: 'EXPECTED';
      /** Usage restant après `reference`, jamais un seul chiffre. Zéro en borne basse : la limite est peut-être déjà atteinte. */
      readonly remainingUsage: Range;
      /** Usage par jour, du plus lent au plus rapide observé. `null` : observation trop courte. */
      readonly dailyUsage: Range | null;
      /** `to` est `null` si la pièce peut ne plus servir : aucune date au plus tard. */
      readonly period: { readonly from: string; readonly to: string | null } | null;
    }
  | {
      readonly status: 'NONE';
      /** `LATEST_USAGE_UNKNOWN` : l'usage de la dernière mesure manque ; compléter son relevé de compteur. */
      readonly reason: 'NO_LIMIT' | 'LIMIT_REACHED' | 'LATEST_USAGE_UNKNOWN' | 'TREND_DISAGREES_WITH_LATEST';
    };

export type WearOutcome =
  | { readonly status: 'INSUFFICIENT_DATA'; readonly missing: 'MEASUREMENTS' | 'USAGE' }
  /** Des mesures ou des relevés se contredisent (voir `excluded`) : corriger, ou enregistrer le remplacement. */
  | { readonly status: 'TO_VERIFY' }
  /** Les mesures ne permettent pas d'affirmer que la pièce s'use ; la borne basse de la vitesse peut être négative. */
  | { readonly status: 'NO_MEASURABLE_WEAR'; readonly rate: Range }
  | { readonly status: 'TREND'; readonly rate: Range & { readonly estimate: number }; readonly projection: Projection };

export interface WearTrend {
  readonly formula: typeof formula;
  /** Tout ce qui a servi au calcul : le même `input` redonne le même résultat. */
  readonly input: WearTrendInput;
  /** Mesures retenues, dans l'ordre du temps ; `usage` compté depuis la première. */
  readonly kept: readonly { readonly measurementId: string; readonly usage: number }[];
  readonly excluded: readonly {
    readonly measurementId: string;
    readonly reason: ExclusionReason;
    /** La mesure que celle-ci contredit : l'une des deux est fausse. `null` si elle contredit une pose. */
    readonly against: string | null;
  }[];
  /** Dernière mesure retenue : l'usage restant et les dates se comptent à partir d'elle. */
  readonly reference: { readonly measurementId: string; readonly at: string } | null;
  /** Une mesure a-t-elle atteint la limite depuis le dernier remplacement ? `null` sans limite ou sans mesure. */
  readonly limitReached: boolean | null;
  readonly outcome: WearOutcome;
}

interface Point {
  readonly source: WearMeasurement;
  readonly at: number;
  /** Mesure orientée : elle baisse toujours quand la pièce s'use. */
  readonly level: Micro;
  readonly error: Micro;
}

interface Located extends Point {
  readonly position: Position;
  /** Usage par rapport à la dernière mesure retenue : zéro pour elle, négatif avant. */
  readonly usage: Micro;
}

function checkSettings({ minimumMeasurements, minimumPaceDays, confidence }: WearTrendSettings): void {
  if (!Number.isInteger(minimumMeasurements) || minimumMeasurements < 3) {
    throw new RangeError('minimumMeasurements : entier supérieur ou égal à 3 attendu');
  }
  if (!Number.isFinite(minimumPaceDays) || minimumPaceDays <= 0) {
    throw new RangeError('minimumPaceDays : durée strictement positive attendue');
  }
  if (!(confidence > 0 && confidence < 1)) throw new RangeError('confidence : entre 0 et 1 exclus');
}

export function wearTrend(input: WearTrendInput): WearTrend {
  const { settings } = input;
  checkSettings(settings);
  const minimumUsage = parsePositive(settings.minimumUsage, 'minimumUsage');
  const rateBasis = toNumber(parsePositive(input.rateBasis, 'rateBasis'));
  const sign = input.direction === 'DECREASING' ? 1n : -1n;
  const limit = input.limit === null ? null : sign * parseDecimal(input.limit, 'limit');
  const renewedAt = Math.max(-Infinity, ...input.renewedAt.map((at) => parseInstant(at, 'renewedAt')));
  const partUsage = new PartUsage(input.fittings, input.usageUnit, renewedAt);
  if (new Set(input.measurements.map(({ id }) => id)).size < input.measurements.length) {
    throw new RangeError('measurements : identifiant en double');
  }

  const excluded: WearTrend['excluded'][number][] = [];
  const exclude = ({ source }: Point, reason: ExclusionReason, against: Point | null = null) => {
    excluded.push({ measurementId: source.id, reason, against: against?.source.id ?? null });
  };

  const points = input.measurements
    .map((source) => ({
      source,
      at: parseInstant(source.at, 'measurement.at'),
      level: sign * parseDecimal(source.value, 'measurement.value'),
      error: parsePositive(source.readingError, 'measurement.readingError'),
    }))
    // Au même instant, la moins usée d'abord : le résultat ne dépend pas de l'ordre de saisie.
    .sort((a, b) => a.at - b.at || Number(b.level - a.level));
  const series = points.filter((point) => {
    if (point.at >= renewedAt) return true;
    exclude(point, 'BEFORE_RENEWAL');
    return false;
  });

  // Chaque mesure se compare à la plus usée déjà vue, aux erreurs des deux lectures près.
  let mostWorn: Point | undefined;
  const consistent: Point[] = [];
  for (const point of series) {
    if (mostWorn && point.level > mostWorn.level + mostWorn.error + point.error) {
      exclude(point, 'REVERSED', mostWorn);
      continue;
    }
    consistent.push(point);
    if (!mostWorn || point.level < mostWorn.level) mostWorn = point;
  }
  // L'usure ne se répare pas : une limite atteinte le reste, même si une mesure suivante remonte.
  const limitReached = limit === null || !mostWorn ? null : mostWorn.level <= limit;

  // De la plus récente à la plus ancienne : après un trou dans les relevés, c'est l'usure récente qui compte.
  const kept: Located[] = [];
  for (const point of consistent.toReversed()) {
    const position = partUsage.locate(point.at, point.source.reading);
    if (typeof position === 'string') {
      exclude(point, position);
      continue;
    }
    const next = kept[0];
    const step = next ? partUsage.between(position, next.position) : 0n;
    if (typeof step === 'string' || step < 0n) {
      if (typeof step === 'string') exclude(point, step);
      else exclude(point, 'USAGE_INCONSISTENT', next);
      continue;
    }
    const usage = (next?.usage ?? 0n) - step;
    const unused = kept.find((k) => k.usage === usage && point.level > k.level + k.error + point.error);
    if (unused) {
      exclude(point, 'WORN_WITHOUT_USE', unused);
      continue;
    }
    kept.unshift({ ...point, position, usage });
  }

  const consistentLatest = consistent.at(-1);
  const first = kept[0];
  const reference = kept.at(-1);
  // Deux lectures au même usage (saisie en double, pièce en stock) n'apprennent rien sur la vitesse : elles comptent
  // pour un seul point, à leur moyenne.
  const samples = [...Map.groupBy(kept, ({ usage }) => usage)].map(([usage, group]) => ({
    usage: toNumber(usage),
    level: sum(group.map(({ level }) => toNumber(level))) / group.length,
  }));
  const outcome = (): WearOutcome => {
    if (excluded.some(({ reason }) => contradictions.includes(reason))) return { status: 'TO_VERIFY' };
    if (!first || samples.length < settings.minimumMeasurements) {
      return { status: 'INSUFFICIENT_DATA', missing: 'MEASUREMENTS' };
    }
    if (-first.usage < minimumUsage) return { status: 'INSUFFICIENT_DATA', missing: 'USAGE' };
    const instrument = Math.max(...kept.map(({ error }) => toNumber(error))) / Math.sqrt(3);
    const line = fit(samples, instrument, settings.confidence);
    const rate = { low: -line.slope.high * rateBasis, high: -line.slope.low * rateBasis };
    if (line.slope.high >= 0) return { status: 'NO_MEASURABLE_WEAR', rate };
    const projection = (): Projection => {
      if (limit === null) return { status: 'NONE', reason: 'NO_LIMIT' };
      if (limitReached) return { status: 'NONE', reason: 'LIMIT_REACHED' };
      if (reference?.source !== consistentLatest?.source) return { status: 'NONE', reason: 'LATEST_USAGE_UNKNOWN' };
      return project(line, kept, limit, settings.minimumPaceDays);
    };
    return {
      status: 'TREND',
      rate: { ...rate, estimate: -line.slope.estimate * rateBasis },
      projection: projection(),
    };
  };

  return {
    formula,
    input,
    kept: kept.map(({ source, usage }) => ({
      measurementId: source.id,
      usage: toNumber(usage - (first?.usage ?? 0n)),
    })),
    excluded,
    reference: reference ? { measurementId: reference.source.id, at: reference.source.at } : null,
    limitReached,
    outcome: outcome(),
  };
}

interface Line {
  readonly meanUsage: number;
  readonly meanLevel: number;
  readonly slope: Range & { readonly estimate: number };
  /** Demi-largeur au carré de la fourchette, pour une mesure isolée. */
  readonly spread: number;
  readonly count: number;
  readonly usageSquares: number;
}

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

function fit(
  points: readonly { readonly usage: number; readonly level: number }[],
  instrument: number,
  confidence: number,
): Line {
  const count = points.length;
  const meanUsage = sum(points.map(({ usage }) => usage)) / count;
  const meanLevel = sum(points.map(({ level }) => level)) / count;
  const usageSquares = sum(points.map(({ usage }) => (usage - meanUsage) ** 2));
  const estimate = sum(points.map(({ usage, level }) => (usage - meanUsage) * (level - meanLevel))) / usageSquares;
  const residualSquares = sum(
    points.map(({ usage, level }) => (level - meanLevel - estimate * (usage - meanUsage)) ** 2),
  );
  const deviation = Math.max(Math.sqrt(residualSquares / (count - 2)), instrument);
  const halfWidth = studentQuantile(confidence, count - 2) * deviation;
  const slopeHalfWidth = halfWidth / Math.sqrt(usageSquares);
  return {
    meanUsage,
    meanLevel,
    slope: { low: estimate - slopeHalfWidth, estimate, high: estimate + slopeHalfWidth },
    spread: halfWidth ** 2,
    count,
    usageSquares,
  };
}

/** Appelée seulement quand la pente est sûrement négative : la fourchette de Fieller est alors bornée des deux côtés. */
function project(
  { meanUsage, meanLevel, slope, spread, count, usageSquares }: Line,
  points: readonly Located[],
  limit: Micro,
  minimumPaceDays: number,
): Projection {
  const margin = meanLevel - toNumber(limit);
  // Le carré de la pente moins celui de sa demi-largeur, sous une forme qui reste strictement positive une fois arrondie.
  const a = slope.low * slope.high;
  const root = Math.sqrt((margin ** 2 * spread) / usageSquares + (a * spread) / count);
  const crossing = (offset: number) => meanUsage + (-slope.estimate * margin + offset) / a;
  const high = crossing(root);
  // La droite aurait déjà passé la limite alors que la dernière mesure ne l'a pas atteinte : elle ne décrit plus la pièce.
  if (high <= 0) return { status: 'NONE', reason: 'TREND_DISAGREES_WITH_LATEST' };
  const remainingUsage = { low: Math.max(crossing(-root), 0), high };
  const dailyUsage = observedPace(points, minimumPaceDays);
  return { status: 'EXPECTED', remainingUsage, dailyUsage, period: toPeriod(points, remainingUsage, dailyUsage) };
}

/**
 * Le plus rapide se cherche entre deux mesures quelconques : un arrêt ne doit pas repousser la date au plus tôt.
 * Le plus lent, seulement jusqu'à la dernière mesure : un arrêt ancien et terminé ne compte pas seul.
 */
function observedPace(points: readonly Located[], minimumDays: number): Range | null {
  const paces = (ends: readonly Located[]) =>
    ends.flatMap((end) =>
      points
        .map(({ at, usage }) => ({ days: (end.at - at) / dayLength, usage: toNumber(end.usage - usage) }))
        .filter(({ days }) => days >= minimumDays)
        .map(({ days, usage }) => usage / days),
    );
  const recent = paces(points.slice(-1));
  return recent.length === 0 ? null : { low: Math.min(...recent), high: Math.max(...paces(points)) };
}

function toPeriod(points: readonly Located[], remaining: Range, pace: Range | null) {
  const start = points.at(-1)?.at;
  if (start === undefined || pace === null || pace.high === 0) return null;
  const date = (days: number): string | null => {
    const moment = new Date(start + days * dayLength);
    return Number.isNaN(moment.getTime()) ? null : moment.toISOString();
  };
  const from = date(remaining.low / pace.high);
  return from === null ? null : { from, to: pace.low === 0 ? null : date(remaining.high / pace.low) };
}
