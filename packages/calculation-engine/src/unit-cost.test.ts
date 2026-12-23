import { describe, expect, it } from 'vitest';
import { unitCost } from './unit-cost.js';

const first = { day: '2026-01-01', value: '1000' };
const last = { day: '2026-01-31', value: '4000' };

describe('Coût par unité d\'usage', () => {
  it('divise les dépenses par l\'usage entre les deux relevés, avec sa formule et ses entrées', () => {
    const result = unitCost({ spent: '90000.50', first, last });
    expect(result.outcome).toEqual({ status: 'COMPUTED', usage: '3000', cost: '30.0002' });
    expect(result.formula).toEqual({ id: 'UNIT_COST', version: 1 });
    expect(result.input.spent).toBe('90000.50');
  });
  it('arrondit au plus proche, le demi vers le haut, sans nombre flottant', () => {
    expect(unitCost({ spent: '1', first, last: { ...last, value: '1003' } }).outcome).toMatchObject({ cost: '0.3333' });
    expect(unitCost({ spent: '0.0001', first, last: { ...last, value: '1002' } }).outcome).toMatchObject({ cost: '0.0001' });
    expect(unitCost({ spent: '123456789012345678.25', first, last: { ...last, value: '1001' } }).outcome).toMatchObject({
      cost: '123456789012345678.25',
    });
  });
  it('nomme ce qui manque, sans jamais rendre zéro', () => {
    expect(unitCost({ spent: '10', first: null, last: null }).outcome).toEqual({ status: 'INSUFFICIENT_DATA', missing: 'TWO_READINGS' });
    expect(unitCost({ spent: '10', first, last: first }).outcome).toMatchObject({ missing: 'TWO_READINGS' });
    expect(unitCost({ spent: '10', first, last: { ...last, value: '1000' } }).outcome).toMatchObject({ missing: 'USAGE' });
    expect(unitCost({ spent: null, first, last }).outcome).toMatchObject({ missing: 'EXPENSES' });
  });
  it('ne calcule rien quand deux relevés voisins se contredisent', () => {
    const conflict = { before: { day: '2026-01-10', value: '2000' }, after: { day: '2026-01-11', value: '90000' } };
    expect(unitCost({ spent: '10', first, last, conflict }).outcome).toEqual({
      status: 'INSUFFICIENT_DATA',
      missing: 'CONSISTENT_READINGS',
    });
    expect(unitCost({ spent: '10', first, last, conflict: null }).outcome.status).toBe('COMPUTED');
  });
  it('refuse une valeur mal écrite', () => {
    expect(() => unitCost({ spent: '', first, last })).toThrow(RangeError);
    expect(() => unitCost({ spent: '10,5', first, last })).toThrow(RangeError);
  });
});
