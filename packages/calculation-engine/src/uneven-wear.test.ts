import { expect, test } from 'vitest';
import { unevenWear, type UnevenWearInput } from './uneven-wear.js';

const outcome = (INNER: string | null, CENTER: string | null, OUTER: string | null, change?: Partial<UnevenWearInput>) =>
  unevenWear({ depths: { INNER, CENTER, OUTER }, readingError: '0.1', maximumGap: '1.5', ...change }).outcome;

test('un écart égal à la limite du client reste régulier ; au-delà, la zone usée est nommée', () => {
  expect(outcome('5.0', '6.5', '6.0')).toEqual({ status: 'EVEN' });
  expect(outcome('4.9', '6.5', '6.0')).toEqual({ status: 'UNEVEN', wornZones: ['INNER'], missing: [] });
  expect(outcome('6.5', '6.0', '4.9')).toMatchObject({ wornZones: ['OUTER'] });
  expect(outcome('6.5', '4.0', '6.4')).toMatchObject({ wornZones: ['CENTER'] });
  expect(outcome('4.0', '6.5', '4.2')).toMatchObject({ wornZones: ['INNER', 'OUTER'] });
});

test('une zone non mesurée ne vaut ni zéro ni « régulier »', () => {
  expect(outcome('6.0', null, '6.1')).toEqual({ status: 'INSUFFICIENT_DATA', missing: ['CENTER'] });
  expect(outcome(null, null, null)).toEqual({ status: 'INSUFFICIENT_DATA', missing: ['INNER', 'CENTER', 'OUTER'] });
  // Deux zones suffisent déjà à constater l'écart.
  expect(outcome('4.0', null, '6.1')).toEqual({ status: 'UNEVEN', wornZones: ['INNER'], missing: ['CENTER'] });
});

test("un écart que l'instrument peut confondre demande une nouvelle mesure", () => {
  const coarse = { readingError: '0.5', maximumGap: '0.6' };
  expect(outcome('5.2', '6.0', '6.0', coarse)).toEqual({ status: 'WITHIN_READING_ERROR' });
  expect(outcome('5.0', '6.0', '6.0', coarse)).toEqual({ status: 'WITHIN_READING_ERROR' });
  expect(outcome('4.9', '6.0', '6.0', coarse)).toMatchObject({ status: 'UNEVEN', wornZones: ['INNER'] });
});

test('le résultat garde ses mesures, sa formule et sa version', () => {
  const input = { depths: { INNER: '6', CENTER: '6', OUTER: '6' }, readingError: '0.1', maximumGap: '1.5' };
  expect(unevenWear(input)).toMatchObject({ formula: { id: 'UNEVEN_TIRE_WEAR', version: 1 }, input });
});

test('une valeur mal écrite est refusée', () => {
  expect(() => outcome('', '6.0', '6.0')).toThrow(RangeError);
  expect(() => outcome('5,2', '6.0', '6.0')).toThrow(RangeError);
  expect(() => outcome('5.2', '6.0', '6.0', { readingError: '0' })).toThrow(RangeError);
});
