// Contrôle des valeurs reçues d'une saisie. Les mêmes règles que la base, pour refuser avec un code clair.
import { refuse } from './caller.js';

/** Ce que la personne a vu, dans ses mots : plusieurs lignes, sans autre caractère de contrôle. */
export function description(text: string): string {
  const value = text.trim();
  if (value === '' || value.length > 2000 || /[^\P{Cc}\n]|[\p{Zl}\p{Zp}]/u.test(value)) {
    refuse('maintenance.description_invalid');
  }
  return value;
}

/** Motif d'un tri, d'un rejet ou d'une fin : une ligne. Vide ou absent : `null`. */
export function reason(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  const value = text.trim().replace(/\s+/g, ' ');
  if (value === '') return null;
  if (value.length > 500 || /\p{Cc}/u.test(value)) refuse('maintenance.reason_invalid');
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
