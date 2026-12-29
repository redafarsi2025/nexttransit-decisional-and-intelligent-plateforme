import { describe, expect, it } from 'vitest';
import { ageText, isOld, legsOf } from './tracks';

const at = (minute: number, afterGap = false) => ({
  latitude: 36 + minute / 100,
  longitude: 3,
  measuredAt: new Date(Date.UTC(2026, 11, 28, 8, minute)).toISOString(),
  afterGap,
});

describe('trajet du jour', () => {
  it('s’interrompt à chaque trou, sans perdre un point', () => {
    const legs = legsOf([at(0), at(1), at(20, true), at(40, true), at(41)]);
    expect(legs.map(({ line }) => line.length)).toEqual([2, 1, 2]);
    expect(legs.map(({ from, to }) => [from.slice(14, 16), to.slice(14, 16)])).toEqual([['00', '01'], ['20', '20'], ['40', '41']]);
    expect(legs[0]?.line[1]).toEqual([3, 36.01]);
  });
  it('sans position, n’a aucune partie', () => {
    expect(legsOf([])).toEqual([]);
  });
});

describe('âge d’un signal', () => {
  const now = '2026-12-28T12:00:00.000Z';
  it('se dit en secondes, en minutes, en heures puis en jours, jamais plus vieux qu’il n’est', () => {
    expect(ageText('fr', '2026-12-28T11:48:01.000Z', now)).toBe('il y a 11 minutes');
    expect(ageText('fr', '2026-12-28T11:59:20.500Z', now)).toBe('il y a 39 secondes');
    expect(ageText('fr', '2026-12-28T10:01:00.000Z', now)).toBe('il y a 1 heure');
    expect(ageText('en', '2026-12-26T11:00:00.000Z', now)).toBe('2 days ago');
  });
  it('n’est jamais négatif, même si le boîtier est un peu en avance', () => {
    expect(ageText('fr', '2026-12-28T12:01:00.000Z', now)).toBe('il y a 0 seconde');
  });
  it('devient ancien après le délai, pas à la minute même', () => {
    expect(isOld('2026-12-28T11:55:00.000Z', now, 5)).toBe(false);
    expect(isOld('2026-12-28T11:54:59.000Z', now, 5)).toBe(true);
  });
});
