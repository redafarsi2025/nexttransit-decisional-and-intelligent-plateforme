// FL-09, coût par unité d'usage (km ou heure moteur) : dépenses comptées entre deux relevés, divisées par l'usage entre eux.
// Une dépense d'avant le premier relevé ou d'après le dernier n'est pas comptée : son usage n'est pas mesuré.
import { parseDecimal } from './quantity.js';

/** Coût par unité d'usage (FL-09). Change à chaque modification qui peut changer un résultat, comme au registre des indicateurs. */
const formula = { id: 'FL-09', version: 1 } as const;
/** Décimales du résultat, arrondi au plus proche. */
const decimals = 4;

export interface MeterPoint {
  /** Jour du relevé, « AAAA-MM-JJ ». */
  readonly day: string;
  readonly value: string;
}

export interface UnitCostInput {
  /** Dépenses datées après le premier relevé et au plus tard le jour du dernier, dans une seule devise. */
  readonly spent: string | null;
  /** Premier et dernier relevés retenus de la période ; `null` : aucun. */
  readonly first: MeterPoint | null;
  readonly last: MeterPoint | null;
  /** Deux relevés voisins qui se contredisent (baisse, ou saut au-delà de l'usage possible) ; absent : aucun. */
  readonly conflict?: { readonly before: MeterPoint; readonly after: MeterPoint } | null;
}

export interface UnitCost {
  readonly formula: typeof formula;
  readonly input: UnitCostInput;
  readonly outcome:
    /** Un coût n'est jamais zéro par défaut : ce qui manque est nommé. */
    | { readonly status: 'INSUFFICIENT_DATA'; readonly missing: 'TWO_READINGS' | 'CONSISTENT_READINGS' | 'USAGE' | 'EXPENSES' }
    | { readonly status: 'COMPUTED'; readonly usage: string; readonly cost: string };
}

/** Un montant exact peut dépasser la forme d'une saisie : c'est une somme. */
function parseSum(text: string): bigint {
  if (!/^\d+(\.\d{1,6})?$/.test(text)) throw new RangeError('spent : décimale attendue');
  const [whole = '', fraction = ''] = text.split('.');
  return BigInt(whole + fraction.padEnd(6, '0'));
}

function format(value: bigint, scale: number): string {
  const digits = value.toString().padStart(scale + 1, '0');
  const fraction = digits.slice(-scale).replace(/0+$/, '');
  return digits.slice(0, -scale) + (fraction === '' ? '' : `.${fraction}`);
}

export function unitCost(input: UnitCostInput): UnitCost {
  const { spent, first, last, conflict } = input;
  const missing = (what: 'TWO_READINGS' | 'CONSISTENT_READINGS' | 'USAGE' | 'EXPENSES'): UnitCost => ({
    formula,
    input,
    outcome: { status: 'INSUFFICIENT_DATA', missing: what },
  });
  if (first === null || last === null || first.day >= last.day) return missing('TWO_READINGS');
  // L'un des deux est faux, sans savoir lequel : aucun usage n'est annoncé.
  if (conflict) return missing('CONSISTENT_READINGS');
  const usage = parseDecimal(last.value, 'last') - parseDecimal(first.value, 'first');
  if (usage <= 0n) return missing('USAGE');
  if (spent === null) return missing('EXPENSES');
  // Millionièmes de part et d'autre : ils s'annulent. Arrondi au plus proche, le demi vers le haut.
  const scaled = parseSum(spent) * 10n ** BigInt(decimals);
  const cost = (2n * scaled + usage) / (2n * usage);
  return { formula, input, outcome: { status: 'COMPUTED', usage: format(usage, 6), cost: format(cost, decimals) } };
}
