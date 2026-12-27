import { describe, expect, it } from 'vitest';
import { atAveragePrice, fuelConsumption, fuelDrift, fuelIntervals, type FuelFill, type FuelInterval } from './fuel-use.js';

/** Un plein complet avec son compteur, sauf ce que l'essai change. */
function fill(id: string, day: string, meter: string | null, change: Partial<FuelFill> = {}): FuelFill {
  return { id, day, meter, litres: '100', fullTank: true, meterGap: meter === null ? 'ABSENT' : null, ...change };
}
function interval(litres: string | null, usage: string): FuelInterval {
  const point = { id: 'a', day: '2026-01-01', meter: '0' };
  return { from: point, to: point, fills: [], litres, usage };
}

describe('Intervalles entre deux pleins complets', () => {
  it('compte les pleins partiels jusqu\'au plein complet, et jamais les litres du premier', () => {
    const { roles, intervals } = fuelIntervals([
      fill('c', '2026-01-20', '1800', { litres: '150.5' }),
      fill('a', '2026-01-01', '1000', { litres: '400' }),
      fill('b', '2026-01-10', '1400', { litres: '49.5', fullTank: false }),
    ]);
    expect(intervals).toEqual([
      {
        from: { id: 'a', day: '2026-01-01', meter: '1000' },
        to: { id: 'c', day: '2026-01-20', meter: '1800' },
        fills: ['b', 'c'],
        litres: '200',
        usage: '800',
      },
    ]);
    expect(Object.fromEntries(roles)).toEqual({ a: 'BOUNDARY', b: 'PARTIAL', c: 'BOUNDARY' });
  });
  it('ne mesure rien avec des pleins partiels ou un seul plein complet', () => {
    expect(fuelIntervals([fill('a', '2026-01-01', '1000'), fill('b', '2026-01-02', '1200', { fullTank: false })]).intervals).toEqual([]);
    expect(fuelIntervals([]).intervals).toEqual([]);
  });
  it('ne prend pas une mention absente pour un plein complet, ni pour un « non »', () => {
    const { roles, intervals } = fuelIntervals([fill('a', '2026-01-01', '1000'), fill('b', '2026-01-02', '1200', { fullTank: null })]);
    expect(intervals).toEqual([]);
    expect(roles.get('b')).toBe('NOT_SAID');
  });
  it('garde les litres d\'un plein complet sans compteur utilisable, qui n\'est pas une borne', () => {
    const { roles, intervals } = fuelIntervals([
      fill('a', '2026-01-01', '1000'),
      fill('b', '2026-01-02', null),
      fill('c', '2026-01-03', null, { meterGap: 'SET_ASIDE' }),
      fill('d', '2026-01-04', null, { meterGap: 'CONTRADICTED' }),
      fill('e', '2026-01-05', '2000'),
    ]);
    expect(intervals).toMatchObject([{ fills: ['b', 'c', 'd', 'e'], litres: '400', usage: '1000' }]);
    expect(['b', 'c', 'd'].map((id) => roles.get(id))).toEqual(['NO_METER', 'SET_ASIDE', 'CONTRADICTED']);
  });
  it('dit un intervalle non mesuré quand un plein n\'a pas ses litres', () => {
    const { intervals } = fuelIntervals([
      fill('a', '2026-01-01', '1000', { litres: null }),
      fill('b', '2026-01-02', '1100', { litres: null, fullTank: false }),
      fill('c', '2026-01-03', '1200'),
      fill('d', '2026-01-04', '1300'),
    ]);
    expect(intervals.map(({ litres }) => litres)).toEqual([null, '100']);
  });
  it('range les pleins d\'un même jour par leur compteur', () => {
    const { intervals } = fuelIntervals([
      fill('a', '2026-01-01', '1000'),
      fill('c', '2026-01-02', '1500', { litres: '70' }),
      fill('b', '2026-01-02', '1200', { litres: '30' }),
    ]);
    expect(intervals.map(({ litres, usage }) => [litres, usage])).toEqual([['30', '200'], ['70', '300']]);
  });
  it('ne fait pas de borne d\'un jour dont l\'ordre des pleins est inconnu', () => {
    const { roles, intervals } = fuelIntervals([
      fill('a', '2026-01-01', '1000'),
      fill('b', '2026-01-02', '1200'),
      fill('c', '2026-01-02', null, { fullTank: false }),
      fill('d', '2026-01-03', '1400'),
    ]);
    expect(roles.get('b')).toBe('SAME_DAY');
    expect(intervals).toMatchObject([{ fills: ['b', 'c', 'd'], litres: '300', usage: '400' }]);
  });
  it('réunit les pleins du même jour au même compteur, le plein complet en dernier', () => {
    const { intervals } = fuelIntervals([
      fill('a', '2026-01-01', '1000'),
      fill('b', '2026-01-02', '1200'),
      fill('c', '2026-01-02', '1200.0', { litres: '20' }),
      fill('d', '2026-01-02', '1200', { litres: '5', fullTank: false }),
    ]);
    expect(intervals).toMatchObject([{ litres: '125', usage: '200' }]);
  });
  it('écarte un compteur qui recule', () => {
    const { roles, intervals } = fuelIntervals([fill('a', '2026-01-01', '1000'), fill('b', '2026-01-02', '900'), fill('c', '2026-01-03', '1500')]);
    expect(roles.get('b')).toBe('CONTRADICTED');
    expect(intervals).toMatchObject([{ litres: '200', usage: '500' }]);
  });
  it('garde un intervalle sans usage : ses litres restent à expliquer', () => {
    const { intervals } = fuelIntervals([fill('a', '2026-01-01', '1000'), fill('b', '2026-01-03', '1000')]);
    expect(intervals).toMatchObject([{ litres: '100', usage: '0' }]);
  });
});

describe('Consommation (FL-10)', () => {
  it('dit les litres aux cent kilomètres, ou par heure, sans les mélanger', () => {
    const intervals = [interval('300', '1000'), interval('200.5', '500')];
    expect(fuelConsumption('KM', intervals)).toEqual({
      formula: { id: 'FL-10', version: 1 },
      outcome: { status: 'COMPUTED', value: '33.37', litres: '500.5', usage: '1500' },
    });
    expect(fuelConsumption('HOURS', [interval('105', '10')]).outcome).toMatchObject({ value: '10.5' });
  });
  it('arrondit le demi vers le haut', () => {
    expect(fuelConsumption('HOURS', [interval('1.005', '1')]).outcome).toMatchObject({ value: '1.01' });
    expect(fuelConsumption('HOURS', [interval('1.004999', '1')]).outcome).toMatchObject({ value: '1' });
  });
  it('laisse de côté l\'intervalle non mesuré, litres et usage ensemble', () => {
    expect(fuelConsumption('KM', [interval('300', '1000'), interval(null, '9000')]).outcome).toMatchObject({ value: '30', usage: '1000' });
  });
  it('nomme ce qui manque, sans jamais rendre zéro', () => {
    const missing = (intervals: FuelInterval[]) => fuelConsumption('KM', intervals).outcome;
    expect(missing([])).toEqual({ status: 'INSUFFICIENT_DATA', missing: 'TWO_FULL_TANKS' });
    expect(missing([interval(null, '10')])).toMatchObject({ missing: 'LITRES' });
    expect(missing([interval('50', '0')])).toMatchObject({ missing: 'USAGE' });
  });
});

describe('Cumul des écarts', () => {
  const settings = { kind: 'KM', reference: '30', marginPercent: '5', limitLitres: '40' } as const;
  // Pour 1 000 km : 300 L attendus, 15 L d'écart permis.
  it('ajoute les écarts qui se répètent, au-delà de l\'écart permis', () => {
    const drift = fuelDrift(settings, [interval('330', '1000'), interval('330', '1000'), interval('330', '1000')]);
    expect(drift.steps.map((step) => [step?.gap, step?.total, step?.over])).toEqual([
      ['30', '15', false],
      ['30', '30', false],
      ['30', '45', true],
    ]);
    expect(drift).toMatchObject({ formula: { id: 'FUEL_DRIFT', version: 1 }, total: '45', over: true });
  });
  it('ne garde jamais une avance : le cumul ne descend pas sous zéro', () => {
    const drift = fuelDrift(settings, [interval('200', '1000'), interval('335', '1000')]);
    expect(drift.steps.map((step) => [step?.gap, step?.total])).toEqual([['-100', '0'], ['35', '20']]);
  });
  it('ne dépasse la limite qu\'au-dessus d\'elle', () => {
    expect(fuelDrift(settings, [interval('355', '1000')]).over).toBe(false);
    expect(fuelDrift(settings, [interval('355.0001', '1000')])).toMatchObject({ total: '40', over: true });
  });
  it('laisse le cumul en place sur un intervalle non mesuré', () => {
    const drift = fuelDrift(settings, [interval('330', '1000'), interval(null, '1000')]);
    expect(drift.steps[1]).toBeNull();
    expect(drift.total).toBe('15');
    expect(fuelDrift(settings, [interval(null, '1000')]).total).toBeNull();
    expect(fuelDrift(settings, []).total).toBeNull();
  });
  it('ne compare que ce que le client a réglé', () => {
    const step = (change: object) => fuelDrift({ ...settings, ...change }, [interval('400', '1000')]).steps[0];
    expect(step({ marginPercent: null })).toEqual({ expected: '300', gap: '100', total: null, over: null });
    expect(step({ limitLitres: null })).toEqual({ expected: '300', gap: '100', total: '85', over: null });
    expect(step({ marginPercent: '0' })).toMatchObject({ total: '100', over: true });
  });
  it('compte en heures pour un engin', () => {
    const drift = fuelDrift({ ...settings, kind: 'HOURS', reference: '12.5' }, [interval('150', '10')]);
    expect(drift.steps[0]).toMatchObject({ expected: '125', gap: '25', total: '18.75' });
  });
  it('refuse une référence ou une limite nulle', () => {
    expect(() => fuelDrift({ ...settings, reference: '0' }, [])).toThrow(RangeError);
    expect(() => fuelDrift({ ...settings, limitLitres: '0' }, [])).toThrow(RangeError);
  });
});

it('chiffre les litres au prix moyen payé', () => {
  expect(atAveragePrice('45', { amount: '31000', litres: '1000' })).toBe('1395');
  expect(atAveragePrice('0.5', { amount: '1', litres: '3' })).toBe('0.17');
});
