// Lecture stricte des valeurs reçues. Un texte vide ou mal écrit est refusé : il ne devient jamais zéro.

/** Quantité exacte, en millionièmes : les comparaisons à une limite ne souffrent d'aucun arrondi. */
export type Micro = bigint;

const decimal = /^\d{1,12}(\.\d{1,6})?$/;
const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** Décimale en texte avec un point, comme dans packages/contracts. */
export function parseDecimal(text: string, field: string): Micro {
  if (!decimal.test(text)) throw new RangeError(`${field} : décimale attendue`);
  const [whole = '', fraction = ''] = text.split('.');
  return BigInt(whole + fraction.padEnd(6, '0'));
}

export function parsePositive(text: string, field: string): Micro {
  const value = parseDecimal(text, field);
  if (value === 0n) throw new RangeError(`${field} : valeur strictement positive attendue`);
  return value;
}

export const toNumber = (value: Micro): number => Number(value) / 1e6;

/** Instant avec son décalage : sans lui, la date dépendrait du fuseau du serveur. */
export function parseInstant(text: string, field: string): number {
  const time = instant.test(text) ? Date.parse(text) : Number.NaN;
  // Date.parse lit le 30 février comme le 2 mars.
  const calendar = text.slice(0, 10);
  if (Number.isNaN(time) || new Date(`${calendar}T00:00Z`).toISOString().slice(0, 10) !== calendar) {
    throw new RangeError(`${field} : instant ISO avec décalage attendu`);
  }
  return time;
}
