// FL-08 (coût d'un actif) et DP-01 (dépenses renseignées) : la somme des dépenses qui comptent, dans une seule devise.
// Rien n'est réparti ni estimé : un poste que personne n'a renseigné n'est pas zéro, il n'est pas dans la somme.
import { sumExact } from './exact.js';

const formulas = { 'FL-08': { id: 'FL-08', version: 1 }, 'DP-01': { id: 'DP-01', version: 1 } } as const;

export interface RecordedSpending {
  readonly formula: (typeof formulas)[keyof typeof formulas];
  readonly outcome:
    | { readonly status: 'COMPUTED'; readonly amount: string }
    /** Aucune dépense renseignée : ce qui n'est pas zéro. */
    | { readonly status: 'INSUFFICIENT_DATA'; readonly missing: 'EXPENSES' };
}

/** `amounts` : une décimale exacte par dépense, non annulée, toutes dans la même devise. */
export function recordedSpending(id: keyof typeof formulas, amounts: readonly string[]): RecordedSpending {
  return {
    formula: formulas[id],
    outcome:
      amounts.length === 0
        ? { status: 'INSUFFICIENT_DATA', missing: 'EXPENSES' }
        : { status: 'COMPUTED', amount: sumExact(amounts) },
  };
}
