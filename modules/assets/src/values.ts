// Contrôle des valeurs reçues d'une saisie. Les mêmes règles que la base, pour refuser avec un code clair.
import { earliestDay, modelYearRange, textLimits } from '@nexttransit/contracts';
import { normalizeCode } from '@nexttransit/domain';
import { refuse } from './caller.js';

/** Code d'une classe : majuscules, chiffres et soulignés (`PORTEUR`, `ENGIN_TP`). */
export function classCode(text: string): string {
  const code = normalizeCode(text);
  if (!/^[A-Z][A-Z0-9_]*$/.test(code) || code.length > textLimits.shortCode) refuse('assets.code_invalid');
  return code;
}

/** Identifiant interne, immatriculation, châssis, numéro de série : forme canonique commune à l'import. */
export function identifierCode(text: string): string {
  const code = normalizeCode(text);
  if (code === '' || code.length > textLimits.code) refuse('assets.code_invalid');
  return code;
}

/** Nom ou libellé donné par le client. Vide : absent. */
export function optionalName(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  const name = text.trim().replace(/\s+/g, ' ');
  if (name === '') return null;
  if (name.length > textLimits.name || /\p{Cc}/u.test(name)) refuse('assets.name_invalid');
  return name;
}

export function requiredName(text: string): string {
  return optionalName(text) ?? refuse('assets.name_invalid');
}

/** Décimale exacte, positive ou nulle, en texte (« 125000.5 »). Jamais un nombre flottant. */
export function reading(text: string): string {
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(text)) refuse('assets.value_invalid');
  return text;
}

/** Usage quotidien maximal : décimale strictement positive, ou absent. */
export function dailyMaximum(text: string | null): string | null {
  if (text === null) return null;
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(text) || !/[1-9]/.test(text)) refuse('assets.value_invalid');
  return text;
}

export function modelYear(year: number | null | undefined): number | null {
  if (year === null || year === undefined) return null;
  if (!Number.isInteger(year) || year < modelYearRange.min || year > modelYearRange.max) refuse('assets.year_invalid');
  return year;
}

/** Date calendaire « AAAA-MM-JJ », vérifiée comme date réelle. */
export function calendarDate(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const date = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
  if (!date || date.toISOString().slice(0, 10) !== text) refuse('assets.date_invalid');
  return text;
}

/** Jour d'une dépense ou d'une sortie du parc : une année mal lue (« 0226 ») se refuse ici. */
export function recentDay(text: string): string {
  if (calendarDate(text) === null || text < earliestDay) refuse('assets.date_invalid');
  return text;
}

/** Décimale exacte strictement positive : montant, litres, quantité, prix. */
export function positive(text: string): string {
  if (!/[1-9]/.test(reading(text))) refuse('assets.value_invalid');
  return text;
}

/** Devise ISO 4217, trois lettres. Le code est vérifié dans sa forme, pas dans une liste. */
export function currencyCode(text: string): string {
  const code = normalizeCode(text);
  if (!/^[A-Z]{3}$/.test(code)) refuse('assets.expense_currency_invalid');
  return code;
}

/** Pourcentage de 0 à 100, en décimale exacte. */
export function percent(text: string): string {
  if (!/^(100(\.0{1,6})?|\d{1,2}(\.\d{1,6})?)$/.test(text)) refuse('assets.expense_percent_invalid');
  return text;
}
