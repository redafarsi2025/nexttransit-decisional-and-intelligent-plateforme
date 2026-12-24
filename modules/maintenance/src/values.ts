// Contrôle des valeurs reçues d'une saisie. Les mêmes règles que la base, pour refuser avec un code clair.
import { earliestDay, latestDay, textLimits } from '@nexttransit/contracts';
import { refuse } from './caller.js';

/** Ce que la personne a vu, dans ses mots : plusieurs lignes, sans autre caractère de contrôle. */
export function description(text: string): string {
  const value = text.trim();
  if (value === '' || value.length > textLimits.text || /[^\P{Cc}\n]|[\p{Zl}\p{Zp}]/u.test(value)) {
    refuse('maintenance.description_invalid');
  }
  return value;
}

/** Motif d'un tri, d'un rejet ou d'une fin : une ligne. Vide ou absent : `null`. */
export function reason(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  const value = text.trim().replace(/\s+/g, ' ');
  if (value === '') return null;
  if (value.length > textLimits.note || /\p{Cc}/u.test(value)) refuse('maintenance.reason_invalid');
  return value;
}

/** Une heure passée ou présente : jamais une date impossible ni future. */
export function pastInstant(at: Date): Date {
  if (Number.isNaN(at.getTime())) refuse('maintenance.date_invalid');
  if (at.getTime() > Date.now()) refuse('maintenance.date_future');
  return at;
}

/** Un texte court sur une ligne (désignation, fournisseur) : jamais vide, sans caractère de contrôle. */
export function textLine(text: string, max: number): string {
  const value = text.trim().replace(/\s+/g, ' ');
  if (value === '' || value.length > max || /\p{Cc}/u.test(value)) refuse('maintenance.text_invalid');
  return value;
}

/** Un jour du calendrier « AAAA-MM-JJ », qui existe. */
export function calendarDay(text: string): string {
  const [year = 0, month = 0, day = 0] = /^\d{4}-\d{2}-\d{2}$/.test(text) ? text.split('-').map(Number) : [];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.toISOString().slice(0, 10) !== text || text < earliestDay || text > latestDay) refuse('maintenance.date_invalid');
  return text;
}

/** Montant exact strictement positif, en texte. */
export function moneyAmount(text: string): string {
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(text) || !/[1-9]/.test(text)) refuse('maintenance.amount_invalid');
  return text;
}
