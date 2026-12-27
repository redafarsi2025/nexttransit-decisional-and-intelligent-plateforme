// Où partent les jours d'arrêt, et ce qu'ils coûtent (FL-20, §16.5, ARB-30, ARB-38, ARB-41 ; mission 3.1).
//
// Chaque instant d'un arrêt appartient à une seule étape, lue dans ce qui a été enregistré : la somme des étapes est
// l'arrêt entier. Le coût est une estimation : temps non planifié × coût d'une journée d'arrêt donné par le client.
// Le temps se compte en millisecondes entières et l'argent en millionièmes ; seul le montant rendu est arrondi.
import { parseInstant, parsePositive } from './quantity.js';

/**
 * Change à chaque modification qui peut changer un résultat, y compris chez ceux qui préparent les données.
 * Version 2, 27/12/2026 : le temps compte sur le site où était l'actif, plus sur son site actuel.
 */
const formula = { id: 'FL-20', version: 2 } as const;
const dayLength = 86_400_000n;

/** Dans l'ordre où un arrêt les traverse. */
export const stopSteps = [
  /** À l'arrêt, sans anomalie signalée ni ordre de travail. */
  'REPORT',
  /** Anomalie signalée, pas encore triée. */
  'TRIAGE',
  /** Anomalie triée, sans ordre de travail. */
  'ORDER',
  /** Ordre proposé, pas encore approuvé. */
  'APPROVE',
  /** Ordre approuvé, travail pas commencé : l'attente devant l'atelier, jamais mêlée à la réparation (ARB-41). */
  'START',
  'PARTS',
  'REPAIR',
  /** Travail fini, remise en service pas encore signée. */
  'VERIFY',
  /** Plus rien d'ouvert, mais l'actif n'a pas été remis en service. */
  'RELEASE',
] as const;
export type StopStep = (typeof stopSteps)[number];

/** Les étapes que l'enregistrement d'une anomalie ou d'un ordre peut dire ; les deux autres se déduisent du reste. */
export type TrackStep = Exclude<StopStep, 'REPORT' | 'RELEASE'>;

/**
 * Entre plusieurs dossiers ouverts en même temps : quelqu'un travaille, sinon une pièce manque, sinon l'ordre le plus
 * avancé qui attend encore, un ordre fini à vérifier, et les anomalies sans ordre en dernier : elles seules
 * n'empêchent pas de remettre l'actif en service.
 */
const rank: readonly TrackStep[] = ['REPAIR', 'PARTS', 'START', 'APPROVE', 'VERIFY', 'ORDER', 'TRIAGE'];

/** Une anomalie ou un ordre de travail de l'actif, et ses étapes datées. */
export interface StopTrack {
  /** L'anomalie qui a causé l'arrêt : tant qu'elle est ouverte, c'est son étape qui compte. */
  readonly main: boolean;
  /** Au même instant, la dernière l'emporte. `null` : clos à cet instant. */
  readonly marks: readonly { readonly at: string; readonly step: TrackStep | null }[];
}

/** Coût d'une journée d'arrêt à partir d'un instant ; `null` : retiré à partir de cet instant. */
export interface DailyCost {
  readonly from: string;
  readonly cost: { readonly amount: string; readonly currency: string } | null;
}

/** Un arrêt, ou sa part pendant un séjour de l'actif sur un site : il revient alors une fois par séjour. */
export interface CostedStop<Id extends string = string> {
  readonly id: Id;
  readonly startedAt: string;
  /** `null` : encore immobilisé. */
  readonly endedAt: string | null;
  /** Fin prévue d'un arrêt planifié ; `null` : une panne, non planifiée dès son début. */
  readonly plannedEndAt: string | null;
  /** Le suivi de l'actif : hors de lui, un arrêt ne compte pas, comme dans FL-02. */
  readonly trackedFrom: string;
  readonly trackedTo: string | null;
  readonly tracks: readonly StopTrack[];
  /** Coûts propres à l'actif, puis ceux de sa classe : le premier donné à cet instant l'emporte. */
  readonly ownCosts: readonly DailyCost[];
  readonly classCosts: readonly DailyCost[];
}

export interface Money {
  readonly currency: string;
  /** Arrondi au centième, le demi vers le haut. */
  readonly amount: string;
}

/** Durées en millisecondes. */
export interface StopTime {
  readonly planned: number;
  readonly unplanned: number;
  /** Part du temps non planifié sans coût d'une journée d'arrêt : elle n'est dans aucun montant. */
  readonly uncosted: number;
  /** Une ligne par devise, jamais additionnées ; vide : rien n'a pu être chiffré, ce qui n'est pas zéro. */
  readonly costs: readonly Money[];
}

export interface StepTime extends StopTime {
  readonly step: StopStep;
  /** Arrêts qui ont du temps dans cette étape ; un arrêt partagé entre deux séjours n'en fait qu'un. */
  readonly stops: number;
}

export interface DowntimeCost<Id extends string = string> {
  readonly formula: typeof formula;
  readonly total: StopTime;
  /** Seulement les étapes qui ont du temps, dans l'ordre de l'arrêt. */
  readonly steps: readonly StepTime[];
  /** Arrêts qui ont du temps dans la période, dans l'ordre reçu ; `index` : leur rang parmi ceux reçus. */
  readonly stops: readonly { readonly id: Id; readonly index: number; readonly total: StopTime; readonly steps: readonly Omit<StepTime, 'stops'>[] }[];
}

class Tally {
  planned = 0;
  unplanned = 0;
  uncosted = 0;
  readonly stops = new Set<string>();
  /** Devise → temps × coût journalier, en millisecondes × millionièmes. */
  private readonly costs = new Map<string, bigint>();

  add(time: number, planned: boolean, cost: { amount: bigint; currency: string } | null): void {
    if (planned) this.planned += time;
    else {
      this.unplanned += time;
      if (cost) this.costs.set(cost.currency, (this.costs.get(cost.currency) ?? 0n) + BigInt(time) * cost.amount);
      else this.uncosted += time;
    }
  }

  result(): StopTime {
    const { planned, unplanned, uncosted } = this;
    const unit = dayLength * 10_000n; // un centième, en millisecondes × millionièmes
    const costs = [...this.costs]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([currency, sum]) => {
        const digits = ((2n * sum + unit) / (2n * unit)).toString().padStart(3, '0');
        return { currency, amount: `${digits.slice(0, -2)}.${digits.slice(-2)}` };
      });
    return { planned, unplanned, uncosted, costs };
  }
}

/** Le dernier élément daté au plus tard de cet instant ; la liste est triée. */
function lastAt<T extends { at: number }>(sorted: readonly T[], at: number): T | undefined {
  return sorted.findLast((one) => one.at <= at);
}

const byTime = (a: { at: number }, b: { at: number }) => a.at - b.at;

function readTracks(tracks: readonly StopTrack[]) {
  return tracks.map(({ main, marks }) => ({
    main,
    marks: marks.map(({ at, step }) => ({ at: parseInstant(at, 'marks'), step })).sort(byTime),
  }));
}

function stepAt(tracks: ReturnType<typeof readTracks>, start: number, at: number): StopStep {
  const open = tracks.flatMap(({ main, marks }) => {
    const step = lastAt(marks, at)?.step;
    return step ? [{ main, step }] : [];
  });
  const cause = open.find(({ main }) => main);
  if (cause) return cause.step;
  const ahead = rank.find((step) => open.some((one) => one.step === step));
  if (ahead) return ahead;
  const closed = tracks.some(({ marks }) => marks.some((mark) => mark.step === null && start <= mark.at && mark.at <= at));
  return closed ? 'RELEASE' : 'REPORT';
}

function readCosts(costs: readonly DailyCost[]) {
  return costs
    .map(({ from, cost }) => ({
      at: parseInstant(from, 'from'),
      cost: cost && { amount: parsePositive(cost.amount, 'amount'), currency: cost.currency },
    }))
    .sort(byTime);
}

export function downtimeCost<Id extends string>(input: {
  /** `to` est exclu et jamais dans le futur : à l'appelant de le borner à maintenant. */
  readonly period: { readonly from: string; readonly to: string };
  readonly stops: readonly CostedStop<Id>[];
}): DowntimeCost<Id> {
  const from = parseInstant(input.period.from, 'from');
  const to = parseInstant(input.period.to, 'to');
  if (to < from) throw new RangeError('period : fin avant le début');
  const total = new Tally();
  const everyStep = new Map<StopStep, Tally>();
  const stops: DowntimeCost<Id>['stops'][number][] = [];

  for (const [index, stop] of input.stops.entries()) {
    const start = parseInstant(stop.startedAt, 'startedAt');
    const end = stop.endedAt === null ? Infinity : parseInstant(stop.endedAt, 'endedAt');
    if (end < start) throw new RangeError(`stops : fin avant le début (${stop.id})`);
    const unplannedFrom = stop.plannedEndAt === null ? start : parseInstant(stop.plannedEndAt, 'plannedEndAt');
    const left = stop.trackedTo === null ? Infinity : parseInstant(stop.trackedTo, 'trackedTo');
    const first = Math.max(from, start, parseInstant(stop.trackedFrom, 'trackedFrom'));
    const last = Math.min(to, end, left);
    if (last <= first) continue;

    const tracks = readTracks(stop.tracks);
    const [own, shared] = [readCosts(stop.ownCosts), readCosts(stop.classCosts)];
    // Entre deux coupures voisines, ni l'étape, ni le coût, ni « planifié » ne changent.
    const cuts = [unplannedFrom, ...tracks.flatMap(({ marks }) => marks.map(({ at }) => at)), ...[...own, ...shared].map(({ at }) => at)];
    const bounds = [...new Set([first, ...cuts.filter((at) => first < at && at < last), last])].sort((a, b) => a - b);

    const sum = new Tally();
    const steps = new Map<StopStep, Tally>();
    for (const [cut, at] of bounds.slice(0, -1).entries()) {
      const time = (bounds[cut + 1] ?? at) - at;
      const step = stepAt(tracks, start, at);
      const cost = lastAt(own, at)?.cost ?? lastAt(shared, at)?.cost ?? null;
      const mine = steps.get(step) ?? new Tally();
      steps.set(step, mine);
      const all = everyStep.get(step) ?? new Tally();
      everyStep.set(step, all);
      for (const tally of [sum, mine, all, total]) tally.add(time, at < unplannedFrom, cost);
    }
    for (const step of steps.keys()) everyStep.get(step)?.stops.add(stop.id);
    stops.push({
      id: stop.id,
      index,
      total: sum.result(),
      steps: stopSteps.flatMap((step) => {
        const tally = steps.get(step);
        return tally ? [{ step, ...tally.result() }] : [];
      }),
    });
  }
  return {
    formula,
    total: total.result(),
    steps: stopSteps.flatMap((step) => {
      const tally = everyStep.get(step);
      return tally ? [{ step, ...tally.result(), stops: tally.stops.size }] : [];
    }),
    stops,
  };
}
