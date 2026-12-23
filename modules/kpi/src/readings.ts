// Un chiffre ne sort du registre que s'il s'ouvre sur ses lignes : version en vigueur, somme des lignes comptées, et
// rien de compté quand rien n'est calculé.
import { compareExact, subtractExact, sumExact } from '@nexttransit/calculation-engine';
import {
  indicatorLineLimit,
  type IndicatorQuestion,
  type IndicatorReading,
  type IndicatorResponse,
  type IndicatorSummary,
} from '@nexttransit/contracts';
import { refuse } from './caller.js';
import type { IndicatorDefinition } from './registry.js';

export interface CheckedReading {
  definition: IndicatorDefinition;
  question: IndicatorQuestion;
  reading: IndicatorReading;
}

/** Ce que rend un module, vérifié. Une erreur ici est un défaut du module, jamais une faute de la personne. */
export function checkReading(definition: IndicatorDefinition, question: IndicatorQuestion, reading: IndicatorReading): CheckedReading {
  verifyReading(definition, question, reading);
  return { definition, question, reading };
}

/** Les mêmes contrôles, pour un calcul que personne ne demande : celui d'une règle d'alerte. */
export function verifyReading(
  definition: Pick<IndicatorDefinition, 'code' | 'version' | 'subjects' | 'unit' | 'nature'>,
  question: IndicatorQuestion,
  reading: IndicatorReading,
): void {
  const wrong = (what: string): never => {
    throw new Error(`Indicateur ${definition.code} : ${what}`);
  };
  if (reading.lines.length > indicatorLineLimit) refuse('kpi.too_many_lines');
  if (reading.formula.id !== definition.code || reading.formula.version !== definition.version) {
    wrong(`formule ${reading.formula.id} version ${String(reading.formula.version)}, registre en version ${String(definition.version)}`);
  }
  if (!definition.subjects.includes(question.subject.kind)) refuse('kpi.subject_refused');
  const counted = reading.lines.filter((line) => line.counted);
  if (reading.outcome.status !== 'COMPUTED') {
    if (counted.length > 0) wrong('des lignes comptées sans valeur');
    return;
  }
  const { numerator, denominator } = reading.outcome;
  const money = definition.unit === 'MONEY' || definition.unit === 'MONEY_PER_USE';
  if (counted.some(({ quantity }) => quantity !== null && quantity.unit !== (money ? 'MONEY' : 'DURATION'))) wrong('deux unités');
  if (counted.some(({ quantity }) => quantity?.unit === 'MONEY' && quantity.currency !== question.currency)) wrong('deux devises');
  // Seul un montant estimé s'arrondit ligne par ligne : un demi-centime au plus pour chacune, et pour le total.
  const gap = roundingOf(numerator, reading.lines)?.replace('-', '') ?? '0';
  const allowed = definition.nature === 'ESTIMATED' ? ((counted.length + 1) * 0.005).toFixed(3) : '0';
  if (compareExact(gap, allowed) > 0) wrong('le numérateur n’est pas la somme de ses lignes');
  const bases = counted.flatMap(({ base }) => (base === null ? [] : [base]));
  if (denominator !== null && compareExact(sumExact(bases), denominator) !== 0) wrong('le dénominateur n’est pas la somme de ses lignes');
}

/** Le numérateur moins la somme des lignes comptées : chacune est arrondie au centième ; `null` : aucun écart. */
export function roundingOf(numerator: string, lines: readonly Pick<IndicatorReading['lines'][number], 'counted' | 'quantity'>[]): string | null {
  const sum = sumExact(lines.flatMap(({ counted, quantity }) => (counted && quantity ? [quantity.value] : [])));
  const difference = subtractExact(numerator, sum);
  return difference === '0' ? null : difference;
}

export function targetReached({ direction }: Pick<IndicatorDefinition, 'direction'>, value: string, target: string | null): boolean | null {
  if (target === null || direction === 'NEUTRAL') return null;
  const order = compareExact(value, target);
  return direction === 'UP' ? order >= 0 : order <= 0;
}

/** Les champs de la définition que montre un panneau. */
export function factsOfDefinition(definition: IndicatorDefinition) {
  const { code, version, since, assumption, domain, steward, unit, direction, nature, aggregation, subjects, acceptsTarget } = definition;
  return { code, version, since, assumption, domain, steward, unit, direction, nature, aggregation, subjects, acceptsTarget };
}

/** La devise et le compteur ne se disent que pour un indicateur qui s'en sert. */
export const usedChoices = ({ unit }: Pick<IndicatorDefinition, 'unit'>, { currency, meter }: Pick<IndicatorQuestion, 'currency' | 'meter'>) => ({
  currency: unit === 'MONEY' || unit === 'MONEY_PER_USE' ? currency : null,
  meter: unit === 'MONEY_PER_USE' ? meter : null,
});

export function pageOf<T>(lines: readonly T[], page: number, size: number): { lines: T[]; page: number; pages: number } {
  return { lines: lines.slice((page - 1) * size, page * size), page, pages: Math.max(1, Math.ceil(lines.length / size)) };
}

export type ReadLine = IndicatorResponse['lines'][number];
export function lineToRead(line: IndicatorReading['lines'][number]): ReadLine {
  const { reason, recordType, recordId, parentId, label, place, day, startedAt, endedAt, quantity, base, origin } = line;
  return {
    reason,
    recordType,
    recordId,
    parentId,
    label,
    place,
    day,
    startedAt: startedAt?.toISOString() ?? null,
    endedAt: endedAt?.toISOString() ?? null,
    quantity: quantity?.value ?? null,
    unit: quantity?.unit ?? null,
    currency: quantity?.unit === 'MONEY' ? quantity.currency : null,
    base,
    origin,
  };
}

/** Le panneau d'un calcul du moment. */
export function presentReading(
  { definition, question, reading }: CheckedReading,
  { label, part, page, size }: { label: string | null; part: 'counted' | 'excluded'; page: number; size: number },
): IndicatorResponse {
  const { outcome, gaps, currencies } = reading;
  const { subject, period } = question;
  const counted = reading.lines.filter((line) => line.counted);
  const excluded = reading.lines.filter((line) => !line.counted);
  const shown = pageOf(part === 'counted' ? counted : excluded, page, size);
  const summary: IndicatorSummary = {
    ...factsOfDefinition(definition),
    target: definition.target,
    subject: { kind: subject.kind, id: subject.kind === 'ALL' ? null : subject.id, label },
    period: { firstDay: period.firstDay, lastDay: period.lastDay, from: period.from.toISOString(), to: period.to.toISOString() },
    ...usedChoices(definition, question),
    outcome:
      outcome.status === 'COMPUTED'
        ? { ...outcome, targetReached: targetReached(definition, outcome.value, definition.target) }
        : outcome,
    gaps,
  };
  return {
    ...summary,
    responsible: definition.responsible,
    currencies,
    frozen: null,
    rounding: outcome.status === 'COMPUTED' ? roundingOf(outcome.numerator, reading.lines) : null,
    counts: { counted: counted.length, excluded: excluded.length },
    part,
    lines: shown.lines.map(lineToRead),
    page: shown.page,
    pages: shown.pages,
  };
}

