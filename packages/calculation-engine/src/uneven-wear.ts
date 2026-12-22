// Usure irrégulière d'un pneu : comparaison des trois zones d'un même contrôle.
import { parseDecimal, parsePositive } from './quantity.js';

const formula = { id: 'UNEVEN_TIRE_WEAR', version: 1 } as const;
const zones = ['INNER', 'CENTER', 'OUTER'] as const;
export type TireZone = (typeof zones)[number];

export interface UnevenWearInput {
  /** Profondeur de chaque zone ; `null` si elle n'a pas été mesurée. */
  readonly depths: Readonly<Record<TireZone, string | null>>;
  /** Erreur maximale de l'instrument, dans l'unité des profondeurs. */
  readonly readingError: string;
  /** Écart accepté entre deux zones, fixé par le client. */
  readonly maximumGap: string;
}

export interface UnevenWear {
  readonly formula: typeof formula;
  readonly input: UnevenWearInput;
  readonly outcome:
    | { readonly status: 'INSUFFICIENT_DATA'; readonly missing: readonly TireZone[] }
    | { readonly status: 'EVEN' }
    /** L'écart dépasse la limite du client, mais pas ce que l'instrument peut confondre : mesurer à nouveau. */
    | { readonly status: 'WITHIN_READING_ERROR' }
    /** Un contrôle est à proposer (pression, géométrie, suspension). La cause n'est pas donnée. */
    | { readonly status: 'UNEVEN'; readonly wornZones: readonly TireZone[]; readonly missing: readonly TireZone[] };
}

export function unevenWear(input: UnevenWearInput): UnevenWear {
  const maximumGap = parseDecimal(input.maximumGap, 'maximumGap');
  const confusable = 2n * parsePositive(input.readingError, 'readingError');
  const missing = zones.filter((zone) => input.depths[zone] === null);
  const measured = zones.flatMap((zone) => {
    const text = input.depths[zone];
    return text === null ? [] : [{ zone, depth: parseDecimal(text, zone) }];
  });
  const deepest = measured.reduce((most, { depth }) => (depth > most ? depth : most), 0n);
  const beyond = (gap: bigint) => measured.filter(({ depth }) => deepest - depth > gap).map(({ zone }) => zone);

  const wornZones = beyond(maximumGap > confusable ? maximumGap : confusable);
  const outcome = (): UnevenWear['outcome'] => {
    // Deux zones suffisent pour constater un écart, jamais pour l'écarter.
    if (wornZones.length > 0) return { status: 'UNEVEN', wornZones, missing };
    if (missing.length > 0) return { status: 'INSUFFICIENT_DATA', missing };
    return beyond(maximumGap).length > 0 ? { status: 'WITHIN_READING_ERROR' } : { status: 'EVEN' };
  };
  return { formula, input, outcome: outcome() };
}
