// Contrôle des textes reçus d'une saisie. Les mêmes règles que la base, pour refuser avec un code clair.
import { textLimits } from '@nexttransit/contracts';
import { refuse } from './caller.js';

/** Un texte sur plusieurs lignes, dans les mots de la personne, sans autre caractère de contrôle. */
export function paragraph(text: string, max: number = textLimits.text): string {
  const value = text.trim();
  if (value === '' || value.length > max || /[^\P{Cc}\n]|[\p{Zl}\p{Zp}]/u.test(value)) refuse('decision.text_invalid');
  return value;
}

/** Un texte sur une ligne, jamais vide. */
export function textLine(text: string, max: number = textLimits.note): string {
  const value = text.trim().replace(/\s+/g, ' ');
  if (value === '' || value.length > max || /\p{Cc}/u.test(value)) refuse('decision.text_invalid');
  return value;
}

/** Un motif facultatif : vide ou absent, `null`. */
export function reason(text: string | null | undefined): string | null {
  return text === null || text === undefined || text.trim() === '' ? null : textLine(text);
}
