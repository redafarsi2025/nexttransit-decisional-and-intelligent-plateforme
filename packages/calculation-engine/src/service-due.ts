// CAE-01, échéance d'un entretien préventif (§21 « Calcul des échéances »). Un plan peut suivre des kilomètres, des heures
// moteur, des cycles et des jours : le premier seuil atteint compte. Un relevé absent ne vaut jamais zéro : le critère dit
// alors ce qui lui manque. Une date tirée de l'usage est une projection, et le résultat le dit.
import { compareExact, subtractExact, sumExact } from './exact.js';
import { parseDecimal, parsePositive } from './quantity.js';

/** Change à chaque modification qui peut changer un résultat, comme au registre des indicateurs. */
export const serviceDueFormula = { id: 'CAE-01', version: 1 } as const;
/** Au-delà, une projection ne dit plus rien d'utile : un siècle. */
const farthestDays = 36_500;

export type ServiceMeterKind = 'KM' | 'HOURS' | 'CYCLES';
export type ServiceCriterionKind = ServiceMeterKind | 'DAYS';
/** À venir ; dans le préavis ; atteint, dans la tolérance ; tolérance dépassée ; une donnée manque. */
export type ServiceState = 'UPCOMING' | 'SOON' | 'DUE' | 'OVERDUE' | 'UNKNOWN';
export type ServiceGap =
  /** Aucun dernier entretien connu. */
  | 'NO_BASELINE'
  /** Dernier entretien connu, mais pas le compteur de ce jour-là. */
  | 'NO_BASELINE_METER'
  /** Aucun relevé depuis le dernier entretien, et aucun usage connu pour estimer. */
  | 'NO_READING'
  /** Un relevé postérieur plus petit que le compteur du dernier entretien, ou antérieur plus grand : l'un des deux est faux. */
  | 'METER_BEHIND';

export interface ServiceCriterion {
  readonly kind: ServiceCriterionKind;
  /** Décimales exactes dans l'unité du critère ; des jours entiers pour `DAYS`. */
  readonly interval: string;
  /** Avant l'échéance : « bientôt dû ». */
  readonly notice: string;
  /** Après l'échéance : au-delà, « en retard ». */
  readonly tolerance: string;
}
export interface ServicePoint {
  /** « AAAA-MM-JJ », au calendrier du client. */
  readonly on: string;
  readonly value: string;
}
export interface ServiceMeter {
  /** Dernier compteur valide connu. */
  readonly last: ServicePoint;
  /** Un compteur valide plus ancien, pour l'usage quotidien moyen ; `null` : un seul compteur connu. */
  readonly since: ServicePoint | null;
}
export interface ServiceBaseline {
  readonly doneOn: string;
  /** Compteur de l'entretien, avec le jour où il a été lu. Absent : inconnu. */
  readonly meters: Partial<Record<ServiceMeterKind, ServicePoint>>;
}
export interface ServiceDueInput {
  readonly today: string;
  readonly criteria: readonly ServiceCriterion[];
  /** `null` : le dernier entretien n'est pas connu. */
  readonly baseline: ServiceBaseline | null;
  readonly meters: Partial<Record<ServiceMeterKind, ServiceMeter>>;
}

export interface ServiceUsage {
  /** Arrondi au dixième. */
  readonly perDay: string;
  readonly from: string;
  readonly to: string;
}
export interface CriterionDue extends ServiceCriterion {
  readonly state: ServiceState;
  /** Ce qui manque ; `null` quand l'état est connu. */
  readonly missing: ServiceGap | null;
  /** Compteur du dernier entretien et compteur le plus récent ; toujours `null` pour `DAYS`. */
  readonly reference: ServicePoint | null;
  readonly current: ServicePoint | null;
  /** Compteur auquel l'entretien est dû ; `null` pour `DAYS` ou si la référence manque. */
  readonly dueValue: string | null;
  /** Ce qui reste, dans l'unité du critère ; négatif une fois l'échéance passée. */
  readonly remaining: string | null;
  readonly dueOn: string | null;
  /** La date vient de l'usage moyen, pas du calendrier. */
  readonly projected: boolean;
  readonly usage: ServiceUsage | null;
  /** Aucun relevé depuis l'entretien : l'état se lit sur le compteur de l'entretien, et l'usage moyen donne la date. */
  readonly unread: boolean;
  /** Le dernier relevé est d'avant l'échéance, mais l'usage moyen dit qu'elle est sans doute déjà atteinte. */
  readonly likelyReached: boolean;
}
export interface ServiceDue {
  readonly formula: typeof serviceDueFormula;
  /** Le plus avancé des critères : un préavis peut être atteint avant celui du critère qui décide. */
  readonly state: ServiceState;
  /** Le critère dont le seuil tombe le premier ; `null` : aucun critère n'est calculable. */
  readonly deciding: ServiceCriterionKind | null;
  readonly dueOn: string | null;
  readonly projected: boolean;
  readonly likelyReached: boolean;
  readonly criteria: readonly CriterionDue[];
}

const ranks: Record<ServiceState, number> = { OVERDUE: 4, DUE: 3, SOON: 2, UPCOMING: 1, UNKNOWN: 0 };

function dayNumber(day: string, field: string): number {
  const time = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T00:00:00Z`) : Number.NaN;
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== day) throw new RangeError(`${field} : jour attendu`);
  return time / 86_400_000;
}
const dayOf = (number: number) => new Date(number * 86_400_000).toISOString().slice(0, 10);

/** `remaining` signé : au-dessus du préavis, dans le préavis, dans la tolérance, au-delà. */
function stateOf(remaining: string, { notice, tolerance }: ServiceCriterion): ServiceState {
  if (compareExact(remaining, notice) > 0) return 'UPCOMING';
  if (compareExact(remaining, '0') > 0) return 'SOON';
  return compareExact(sumExact([remaining, tolerance]), '0') >= 0 ? 'DUE' : 'OVERDUE';
}

interface Pace {
  used: bigint;
  days: number;
  usage: ServiceUsage;
}
/** Usage moyen entre deux compteurs ; `null` : même jour, compteur immobile ou en baisse. */
function paceOf(from: ServicePoint, to: ServicePoint): Pace | null {
  const days = dayNumber(to.on, 'on') - dayNumber(from.on, 'on');
  const used = parseDecimal(to.value, 'value') - parseDecimal(from.value, 'value');
  if (days <= 0 || used <= 0n) return null;
  // Millionièmes, ramenés au dixième le plus proche.
  const unit = 100_000n * BigInt(days);
  const tenths = (2n * used + unit) / (2n * unit);
  const perDay = tenths % 10n === 0n ? String(tenths / 10n) : `${String(tenths / 10n)}.${String(tenths % 10n)}`;
  return { used, days, usage: { perDay, from: from.on, to: to.on } };
}

/** Le jour où l'usage moyen amène le compteur à l'échéance ; dans le passé si elle est déjà atteinte. */
function projection(from: string, remaining: string, { used, days }: Pace): string | null {
  const late = remaining.startsWith('-');
  const left = parseDecimal(late ? remaining.slice(1) : remaining, 'remaining') * BigInt(days);
  const count = late ? left / used : (left + used - 1n) / used;
  if (count > BigInt(farthestDays)) return null;
  return dayOf(dayNumber(from, 'on') + (late ? -Number(count) : Number(count)));
}

function criterionDue(criterion: ServiceCriterion, input: ServiceDueInput): CriterionDue {
  parsePositive(criterion.interval, 'interval');
  parseDecimal(criterion.notice, 'notice');
  parseDecimal(criterion.tolerance, 'tolerance');
  const today = dayNumber(input.today, 'today');
  const blank = {
    ...criterion,
    state: 'UNKNOWN',
    missing: null,
    reference: null,
    current: null,
    dueValue: null,
    remaining: null,
    dueOn: null,
    projected: false,
    usage: null,
    unread: false,
    likelyReached: false,
  } as const;
  const { baseline } = input;
  if (baseline === null) return { ...blank, missing: 'NO_BASELINE' };
  if (criterion.kind === 'DAYS') {
    const due = dayNumber(baseline.doneOn, 'doneOn') + Number(criterion.interval);
    const remaining = String(due - today);
    return { ...blank, state: stateOf(remaining, criterion), remaining, dueOn: dayOf(due) };
  }
  const reference = baseline.meters[criterion.kind];
  if (!reference) return { ...blank, missing: 'NO_BASELINE_METER' };
  const dueValue = sumExact([reference.value, criterion.interval]);
  const meter = input.meters[criterion.kind];
  const fresh = meter !== undefined && meter.last.on > reference.on;
  // Un compteur ne recule pas : un relevé qui contredit celui de l'entretien n'annonce rien.
  const contrary = [meter?.last, meter?.since].find((one) => {
    if (!one || one.on === reference.on) return false;
    const gap = compareExact(one.value, reference.value);
    return one.on > reference.on ? gap < 0 : gap > 0;
  });
  if (contrary) return { ...blank, missing: 'METER_BEHIND', reference, current: contrary, dueValue };
  const sameDay = meter?.last.on === reference.on && compareExact(meter.last.value, reference.value) > 0;
  // Le compteur de l'entretien est lui-même un compteur connu : sans relevé plus récent, l'usage repart de lui.
  const current = meter !== undefined && (fresh || sameDay) ? meter.last : reference;
  const pace = (meter?.since ? paceOf(meter.since, meter.last) : null) ?? paceOf(reference, current);
  const usage = pace?.usage ?? null;
  const unread = !fresh && dayNumber(reference.on, 'on') < today;
  if (unread && pace === null) return { ...blank, missing: 'NO_READING', reference, dueValue };
  const remaining = subtractExact(dueValue, current.value);
  const state = stateOf(remaining, criterion);
  const dueOn = pace && projection(current.on, remaining, pace);
  return {
    ...blank,
    state,
    reference,
    current,
    dueValue,
    remaining,
    dueOn,
    projected: dueOn !== null,
    usage,
    unread,
    likelyReached: (state === 'UPCOMING' || state === 'SOON') && dueOn !== null && dueOn <= input.today,
  };
}

/** Le jour le plus proche d'abord ; un jour inconnu vient après. */
export function earliestFirst(a: string | null, b: string | null): number {
  if (a === null || b === null) return Number(a === null) - Number(b === null);
  return a.localeCompare(b);
}
const reached = ({ state }: CriterionDue) => state === 'DUE' || state === 'OVERDUE';
/** Le premier seuil atteint : ceux qui le sont déjà, puis le jour le plus proche ; à jour égal, l'état le plus avancé. */
const byThreshold = (a: CriterionDue, b: CriterionDue) =>
  Number(reached(b)) - Number(reached(a)) || earliestFirst(a.dueOn, b.dueOn) || ranks[b.state] - ranks[a.state];

export function serviceDue(input: ServiceDueInput): ServiceDue {
  const criteria = input.criteria.map((criterion) => criterionDue(criterion, input));
  const known = criteria.filter(({ state }) => state !== 'UNKNOWN').sort(byThreshold);
  const [first] = known;
  const state = known.reduce<ServiceState>((most, one) => (ranks[one.state] > ranks[most] ? one.state : most), 'UNKNOWN');
  // « À venir » se dit seulement si tous les critères sont connus : celui qui manque est peut-être déjà atteint.
  const incomplete = known.length < criteria.length && state === 'UPCOMING';
  return {
    formula: serviceDueFormula,
    state: incomplete ? 'UNKNOWN' : state,
    deciding: first?.kind ?? null,
    dueOn: first?.dueOn ?? null,
    projected: first?.projected ?? false,
    // Déjà atteinte par un critère, l'échéance n'est plus « sans doute » atteinte.
    likelyReached: !known.some(reached) && known.some(({ likelyReached }) => likelyReached),
    criteria,
  };
}
