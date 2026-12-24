// Contrôle des valeurs reçues d'une saisie ou d'un fichier. Les mêmes règles que la base, pour refuser avec un code clair.
import { earliestDay, textLimits } from '@nexttransit/contracts';
import { normalizeCode } from '@nexttransit/domain';
import { refuse, type CommercialRefusal } from './caller.js';

/** Code d'un tiers ou d'un contrat : la forme canonique que les dépenses et les fichiers citent. */
export function recordCode(text: string): string {
  const code = normalizeCode(text);
  if (code === '' || code.length > textLimits.code || /\p{Cc}/u.test(code)) refuse('commercial.code_invalid');
  return code;
}

/** Un texte sur une ligne, jamais vide. */
export function textLine(text: string, max: number): string {
  const value = text.trim().replace(/\s+/g, ' ');
  if (value === '' || value.length > max || /\p{Cc}/u.test(value)) refuse('commercial.name_invalid');
  return value;
}

/** Vide ou absent : `null`, jamais une valeur par défaut. */
export function optional<T>(text: string | null | undefined, check: (text: string) => T): T | null {
  return text === null || text === undefined || text.trim() === '' ? null : check(text);
}

/** Date calendaire « AAAA-MM-JJ » réelle ; une année mal lue (« 0226 ») se refuse. */
export function calendarDay(text: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const date = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
  if (!date || date.toISOString().slice(0, 10) !== text || text < earliestDay) refuse('commercial.date_invalid');
  return text;
}

/** Montant : décimale exacte strictement positive, en texte. */
export function amount(text: string): string {
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(text) || !/[1-9]/.test(text)) refuse('commercial.amount_invalid');
  return text;
}

/** Devise ISO 4217, trois lettres. */
export function currencyCode(text: string): string {
  const code = normalizeCode(text);
  if (!/^[A-Z]{3}$/.test(code)) refuse('commercial.currency_invalid' satisfies CommercialRefusal);
  return code;
}
