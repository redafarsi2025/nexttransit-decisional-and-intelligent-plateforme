// Le sujet, la période et la page d'un indicateur, dans l'adresse de l'écran : un chiffre s'ouvre sur ses lignes, et ce
// lien peut se garder ou s'envoyer.
import type { IndicatorCode } from '@nexttransit/contracts';

export const indicatorCriteria = ['from', 'to', 'currency', 'meter', 'asset', 'contract', 'node', 'part', 'page'] as const;
export type IndicatorCriteria = Partial<Record<(typeof indicatorCriteria)[number], string>>;

export function indicatorHref(code: IndicatorCode, criteria: IndicatorCriteria): string {
  const text = new URLSearchParams(criteria).toString();
  return text === '' ? `/indicators/${code}` : `/indicators/${code}?${text}`;
}
