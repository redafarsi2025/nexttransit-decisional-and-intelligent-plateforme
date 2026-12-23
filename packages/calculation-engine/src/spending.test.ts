import { describe, expect, it } from 'vitest';
import { compareExact, subtractExact, sumExact } from './exact.js';
import { recordedSpending } from './spending.js';

describe('Dépenses renseignées', () => {
  it('additionne sans nombre flottant, avec sa formule', () => {
    const result = recordedSpending('FL-08', ['0.1', '0.2', '900719925474099312.25']);
    expect(result).toEqual({
      formula: { id: 'FL-08', version: 1 },
      outcome: { status: 'COMPUTED', amount: '900719925474099312.55' },
    });
  });
  it('dit qu’aucune dépense n’est renseignée, sans jamais rendre zéro', () => {
    expect(recordedSpending('DP-01', []).outcome).toEqual({ status: 'INSUFFICIENT_DATA', missing: 'EXPENSES' });
  });
});

describe('Décimales exactes avec leur signe', () => {
  it('additionne, soustrait et compare', () => {
    expect(sumExact(['-1.5', '0.000001', '1'])).toBe('-0.499999');
    expect(sumExact([])).toBe('0');
    expect(subtractExact('10', '10.00')).toBe('0');
    expect([compareExact('90', '90.0'), compareExact('-1', '0'), compareExact('97.3', '95')]).toEqual([0, -1, 1]);
  });
  it('refuse un texte vide, un exposant ou plus de six décimales', () => {
    for (const text of ['', '1e3', '1.0000001', '1,5', '+1']) expect(() => sumExact([text])).toThrow(RangeError);
  });
});
