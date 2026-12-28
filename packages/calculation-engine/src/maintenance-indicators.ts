// Les indicateurs d'entretien et de réparation (annexe B, §16.4) : le calcul seul, sur des nombres déjà lus. Aucun minimum
// par défaut : celui de FL-15 est donné par l'appelant.
import { sumExact } from './exact.js';

/** Versions en vigueur, les mêmes qu'au registre (kpi.kpi_version). */
export const maintenanceFormulas = {
  'FL-03': { id: 'FL-03', version: 1 },
  'FL-04': { id: 'FL-04', version: 1 },
  'FL-07': { id: 'FL-07', version: 1 },
  'FL-14': { id: 'FL-14', version: 1 },
  'FL-15': { id: 'FL-15', version: 1 },
} as const;

/**
 * Une part en pour cent, au dixième, arrondie du côté défavorable : vers le bas quand « plus haut » est mieux, vers le haut
 * sinon. Une cible n'est ainsi jamais dite atteinte à cause d'un arrondi. `null` : rien à diviser.
 */
export function shareOf(part: number, whole: number, better: 'UP' | 'DOWN'): string | null {
  if (whole === 0) return null;
  const scaled = BigInt(part) * 1000n;
  const total = BigInt(whole);
  const tenths = better === 'UP' ? scaled / total : (scaled + total - 1n) / total;
  return tenths % 10n === 0n ? String(tenths / 10n) : `${String(tenths / 10n)}.${String(tenths % 10n)}`;
}

/** Durée moyenne en millisecondes entières ; `null` : aucune réparation mesurée. */
export function meanDuration(durations: readonly number[]): { total: number; mean: number } | null {
  if (durations.length === 0) return null;
  const total = durations.reduce((sum, one) => sum + one, 0);
  return { total, mean: Math.round(total / durations.length) };
}

export interface RepairStep {
  readonly status: string;
  /** Millisecondes. */
  readonly at: number;
}

/**
 * FL-14 (ARB-41) : du premier passage à « En cours » jusqu'à la remise en service, sans le temps passé en attente de pièces.
 * `steps` : les états de l'ordre, dans l'ordre du temps. `null` : l'ordre n'est jamais passé à « En cours ».
 */
export function repairDuration(steps: readonly RepairStep[], releasedAt: number): number | null {
  const start = steps.find(({ status }) => status === 'IN_PROGRESS')?.at;
  if (start === undefined || start > releasedAt) return null;
  let waited = 0;
  steps.forEach(({ status, at }, index) => {
    if (status !== 'WAITING_PARTS') return;
    const until = Math.min(steps[index + 1]?.at ?? releasedAt, releasedAt);
    waited += Math.max(0, until - Math.max(at, start));
  });
  return releasedAt - start - waited;
}

/** Une réparation close d'un équipement, avec son système ; millisecondes. */
export interface DatedRepair {
  readonly id: string;
  /** Équipement et système réunis. */
  readonly key: string;
  readonly openedAt: number;
  readonly closedAt: number;
}

/**
 * FL-07 : les réparations ouvertes au plus `windowDays` jours après la clôture d'une autre du même équipement et du même
 * système. Un délai égal à la fenêtre compte. Deux ordres menés en même temps ne se répètent pas. `repairs` contient aussi
 * les réparations d'avant la période, pour comparer.
 */
export function repeatedRepairs(repairs: readonly DatedRepair[], windowDays: number): Set<string> {
  const span = windowDays * 86_400_000;
  const closures = new Map<string, number[]>();
  for (const { key, closedAt } of repairs) closures.set(key, [...(closures.get(key) ?? []), closedAt]);
  return new Set(
    repairs
      .filter(({ key, openedAt }) => closures.get(key)?.some((closedAt) => closedAt <= openedAt && openedAt - closedAt <= span))
      .map(({ id }) => id),
  );
}

export type FailureInterval =
  | { readonly status: 'INSUFFICIENT_DATA'; readonly missing: 'USAGE' | 'ENOUGH_FAILURES' }
  | { readonly status: 'COMPUTED'; readonly usage: string; readonly value: string };

/** FL-15 : usage total ÷ pannes, au dixième. Sous l'effectif minimal, aucun chiffre : une moyenne de deux cas ne dit rien. */
export function usagePerFailure(usages: readonly string[], failures: number, minimumFailures: number): FailureInterval {
  const usage = sumExact(usages);
  if (usage === '0') return { status: 'INSUFFICIENT_DATA', missing: 'USAGE' };
  if (failures < Math.max(1, minimumFailures)) return { status: 'INSUFFICIENT_DATA', missing: 'ENOUGH_FAILURES' };
  const [whole = '', fraction = ''] = usage.split('.');
  const unit = 100_000n * BigInt(failures);
  const tenths = (2n * BigInt(whole + fraction.padEnd(6, '0')) + unit) / (2n * unit);
  return { status: 'COMPUTED', usage, value: tenths % 10n === 0n ? String(tenths / 10n) : `${String(tenths / 10n)}.${String(tenths % 10n)}` };
}
