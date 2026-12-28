import { describe, expect, it } from 'vitest';
import { meanDuration, repairDuration, repeatedRepairs, shareOf, usagePerFailure } from './maintenance-indicators.js';

const day = 86_400_000;
const hour = 3_600_000;

describe('indicateurs d’entretien et de réparation', () => {
  it('une part s’arrondit du côté défavorable, et ne se calcule pas sur rien', () => {
    expect(shareOf(2, 3, 'UP')).toBe('66.6');
    expect(shareOf(2, 3, 'DOWN')).toBe('66.7');
    expect(shareOf(3, 3, 'UP')).toBe('100');
    expect(shareOf(0, 4, 'DOWN')).toBe('0');
    expect(shareOf(0, 0, 'UP')).toBeNull();
  });

  it('FL-14 : du premier « En cours » à la signature, sans l’attente de pièces', () => {
    const steps = [
      { status: 'PROPOSED', at: 0 },
      // Attendre des pièces avant de commencer n'est pas encore réparer.
      { status: 'WAITING_PARTS', at: 1 * hour },
      { status: 'IN_PROGRESS', at: 10 * hour },
      { status: 'WAITING_PARTS', at: 12 * hour },
      { status: 'IN_PROGRESS', at: 30 * hour },
      { status: 'TO_VERIFY', at: 33 * hour },
      { status: 'IN_PROGRESS', at: 34 * hour },
      { status: 'TO_VERIFY', at: 35 * hour },
    ];
    expect(repairDuration(steps, 36 * hour)).toBe(8 * hour);
    expect(repairDuration([{ status: 'PROPOSED', at: 0 }], hour)).toBeNull();
    expect(meanDuration([hour, 2 * hour])).toEqual({ total: 3 * hour, mean: 1.5 * hour });
    expect(meanDuration([])).toBeNull();
  });

  it('FL-07 : même équipement et même système, dans la fenêtre du client, limite comprise', () => {
    const repair = (id: string, key: string, openedAt: number, closedAt = openedAt + 1) => ({ id, key, openedAt: openedAt * day, closedAt: closedAt * day });
    const repairs = [
      repair('a', 'camion freins', 0, 1),
      repair('b', 'camion freins', 31, 32),
      repair('c', 'camion freins', 63, 64),
      repair('d', 'camion moteur', 33),
      repair('e', 'autre freins', 33),
      // Menées en même temps : f n'est pas revenue après e.
      repair('f', 'autre freins', 33, 40),
    ];
    // b s'ouvre 30 jours après la clôture de a : égal compte. c s'ouvre 31 jours après celle de b.
    expect([...repeatedRepairs(repairs, 30)]).toEqual(['b']);
    expect([...repeatedRepairs(repairs, 31)]).toEqual(['b', 'c']);
  });

  it('FL-15 : aucun chiffre sous l’effectif minimal, ni sans usage', () => {
    expect(usagePerFailure(['10000', '2500.5'], 5, 5)).toEqual({ status: 'COMPUTED', usage: '12500.5', value: '2500.1' });
    expect(usagePerFailure(['10000'], 4, 5)).toEqual({ status: 'INSUFFICIENT_DATA', missing: 'ENOUGH_FAILURES' });
    expect(usagePerFailure([], 9, 5)).toEqual({ status: 'INSUFFICIENT_DATA', missing: 'USAGE' });
  });
});
