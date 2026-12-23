// Lecture d'une cellule : nombre décimal exact (jamais un nombre flottant), date, instant, code.
// Le sens d'un séparateur ou d'un ordre de date n'est jamais deviné : il vient de la correspondance choisie.
import { normalizeCode } from '@nexttransit/domain';

export type DecimalSeparator = ',' | '.';
export type DateOrder = 'DMY' | 'MDY' | 'YMD';

/** Espaces de séparation des milliers, y compris les espaces insécables des tableurs en français. */
const spaces = /[ \u00a0\u202f]/g;

/**
 * Rend le nombre sous forme canonique (« 12345.5 », « -3 », « 0.25 ») ou `null` s'il est illisible.
 * Avec la virgule décimale, le point ne peut séparer que des milliers, et inversement.
 */
export function readDecimal(text: string, separator: DecimalSeparator): string | null {
  const thousands = separator === ',' ? '.' : ',';
  const compact = text.trim().replace(spaces, '');
  const escape = (character: string) => `\\${character}`;
  const grouped = new RegExp(
    `^([+-]?)(\\d{1,3}(?:${escape(thousands)}\\d{3})+|\\d+)(?:${escape(separator)}(\\d+))?$`,
  );
  const match = grouped.exec(compact);
  if (!match) return null;
  const sign = match[1] === '-' ? '-' : '';
  const integer = (match[2] ?? '').replaceAll(thousands, '').replace(/^0+(?=\d)/, '');
  const fraction = (match[3] ?? '').replace(/0+$/, '');
  const value = fraction === '' ? integer : `${integer}.${fraction}`;
  return value === '0' ? '0' : sign + value;
}

export const isNegative = (decimal: string) => decimal.startsWith('-');

interface Parts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** Décalage en minutes s'il est écrit (« Z », « +01:00 ») ; sinon l'heure est celle du client. */
  offset: number | null;
  hasTime: boolean;
}

const time = String.raw`(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?`;
const iso = new RegExp(String.raw`^(\d{4})-(\d{2})-(\d{2})${time}(Z|[+-]\d{2}:\d{2})?$`);
// Le même séparateur deux fois : « 01-01/2026 » est refusé.
const ordered = new RegExp(String.raw`^(\d{1,4})([/.-])(\d{1,2})\2(\d{1,4})${time}$`);

function readParts(text: string, order: DateOrder): Parts | null {
  const value = text.trim();
  const toTime = (hour?: string, minute?: string, second?: string) => ({
    hour: Number(hour ?? 0),
    minute: Number(minute ?? 0),
    second: Number(second ?? 0),
    hasTime: hour !== undefined,
  });
  const isoMatch = iso.exec(value);
  if (isoMatch) {
    const [, year, month, day, hour, minute, second, zone] = isoMatch;
    let offset: number | null = null;
    if (zone === 'Z') offset = 0;
    else if (zone) {
      const [hours, minutes] = [Number(zone.slice(1, 3)), Number(zone.slice(4))];
      // Les décalages réels vont de -12:00 à +14:00.
      if (hours > 14 || minutes > 59 || (hours === 14 && minutes > 0)) return null;
      offset = (zone.startsWith('-') ? -1 : 1) * (hours * 60 + minutes);
    }
    return { year: Number(year), month: Number(month), day: Number(day), ...toTime(hour, minute, second), offset };
  }
  const match = ordered.exec(value);
  if (!match) return null;
  const [, first = '', , middle = '', last = '', hour, minute, second] = match;
  const [year, month, day] =
    order === 'DMY' ? [last, middle, first] : order === 'MDY' ? [last, first, middle] : [first, middle, last];
  if (year.length !== 4 || day.length > 2) return null;
  return { year: Number(year), month: Number(month), day: Number(day), ...toTime(hour, minute, second), offset: null };
}

function isRealDate({ year, month, day, hour, minute, second }: Parts): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    hour < 24 &&
    minute < 60 &&
    second < 60
  );
}

/** Décalage d'un fuseau à un instant donné, en millisecondes, par la base horaire de Node (ICU). */
function zoneOffset(instant: number, timeZone: string): number {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  });
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(format.formatToParts(instant).find((one) => one.type === type)?.value);
  const wall = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'));
  return wall - (instant - (instant % 1000));
}

/** Date seule, sans heure : « AAAA-MM-JJ », ou `null`. */
export function readDate(text: string, order: DateOrder): string | null {
  const parts = readParts(text, order);
  if (!parts || parts.hasTime || parts.offset !== null || !isRealDate(parts)) return null;
  const pad = (value: number, size = 2) => String(value).padStart(size, '0');
  return `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}`;
}

/**
 * Instant en UTC. Sans décalage écrit, l'heure est celle du fuseau du client ; une date sans heure vaut
 * minuit dans ce fuseau.
 */
export function readInstant(text: string, order: DateOrder, timeZone: string): Date | null {
  const parts = readParts(text, order);
  if (!parts || !isRealDate(parts)) return null;
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  if (parts.offset !== null) return new Date(wall - parts.offset * 60_000);
  // Deux passes : le décalage peut changer entre l'heure lue et l'heure UTC cherchée (heure d'été).
  const first = wall - zoneOffset(wall, timeZone);
  return new Date(wall - zoneOffset(first, timeZone));
}

/** Oui ou non, dans les trois langues du produit et comme l'écrivent les tableurs. Tout autre mot est illisible. */
const words = {
  true: ['oui', 'o', 'yes', 'y', 'true', 'vrai', '1', 'x', 'نعم'],
  false: ['non', 'n', 'no', 'false', 'faux', '0', 'لا'],
};
export function readBoolean(text: string): 'true' | 'false' | null {
  const word = text.trim().toLocaleLowerCase('und');
  return words.true.includes(word) ? 'true' : words.false.includes(word) ? 'false' : null;
}

/** Code : espaces de bord retirés, espaces intérieurs réduits à un, en majuscules (forme commune à tous les modules). */
export const readCode = normalizeCode;
