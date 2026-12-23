// Sommes et comparaisons exactes de décimales écrites en texte, avec leur signe : jamais un nombre à virgule flottante.
const signed = /^(-?)(\d+)(?:\.(\d{1,6}))?$/;

function parse(text: string): bigint {
  const match = signed.exec(text);
  if (!match) throw new RangeError('décimale attendue');
  const [, sign = '', whole = '', fraction = ''] = match;
  const size = BigInt(whole + fraction.padEnd(6, '0'));
  return sign === '' ? size : -size;
}

function format(value: bigint): string {
  const digits = (value < 0n ? -value : value).toString().padStart(7, '0');
  const fraction = digits.slice(-6).replace(/0+$/, '');
  return `${value < 0n ? '-' : ''}${digits.slice(0, -6)}${fraction === '' ? '' : `.${fraction}`}`;
}

/** La somme exacte, sans zéro inutile ; « 0 » pour une liste vide : à l'appelant de dire si elle a un sens. */
export const sumExact = (values: readonly string[]): string =>
  format(values.reduce((sum, value) => sum + parse(value), 0n));

export const subtractExact = (a: string, b: string): string => format(parse(a) - parse(b));

/** Négatif : `a` est plus petit ; zéro : égaux, « 90 » et « 90.0 » compris. */
export function compareExact(a: string, b: string): number {
  const difference = parse(a) - parse(b);
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}
