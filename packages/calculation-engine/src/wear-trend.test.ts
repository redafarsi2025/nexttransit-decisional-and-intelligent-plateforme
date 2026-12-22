import { describe, expect, test } from 'vitest';
import type { Fitting } from './part-usage.js';
import { wearTrend, type WearMeasurement, type WearTrend, type WearTrendInput } from './wear-trend.js';

// Valeurs d'essai, sans portée métier : les vraies viennent du client ou de son pack.
const settings = { minimumMeasurements: 3, minimumUsage: '5000', minimumPaceDays: 30, confidence: 0.9 };
const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString();

/** `[jour, compteur, mesure]`, sur le compteur du camion A. L'identifiant est « m » suivi du rang. */
const measures = (...rows: [day: number, meter: number | null, value: string][]): WearMeasurement[] =>
  rows.map(([n, meter, value], index) => ({
    id: `m${String(index + 1)}`,
    at: day(n),
    value,
    readingError: '0.1',
    reading: meter === null ? null : { meterId: 'A', value: String(meter) },
  }));
const fitting = (
  meterId: string,
  mounted: [day: number, reading: string | null],
  dismounted?: [day: number, reading: string | null],
): Fitting => ({
  meterId,
  unit: 'KM',
  mounted: { at: day(mounted[0]), reading: mounted[1] },
  dismounted: dismounted ? { at: day(dismounted[0]), reading: dismounted[1] } : null,
});
const trend = (measurements: WearMeasurement[], change: Partial<WearTrendInput> = {}): WearTrend =>
  wearTrend({
    direction: 'DECREASING',
    usageUnit: 'KM',
    rateBasis: '1000',
    measurements,
    fittings: [fitting('A', [0, '10000'])],
    renewedAt: [],
    limit: '3.5',
    settings,
    ...change,
  });
function established({ outcome }: WearTrend) {
  if (outcome.status !== 'TREND') throw new Error(`tendance attendue, ${outcome.status} rendu`);
  return outcome;
}
function expected(result: WearTrend) {
  const { projection } = established(result);
  if (projection.status !== 'EXPECTED') throw new Error(`projection attendue, ${projection.reason} rendu`);
  return projection;
}

/** L'exemple du porteur : 0,7 mm pour 10 000 km, limite 3,5 mm vers 77 000 km. */
const example = measures([100, 20000, '7.5'], [200, 30000, '6.8'], [300, 40000, '6.1'], [400, 50000, '5.4']);

// Les valeurs attendues viennent d'un calcul séparé, par recherche numérique, sans la formule du code.
describe('cas de référence', () => {
  test("l'exemple du porteur garde une fourchette, bien que ses mesures soient parfaitement alignées", () => {
    const result = trend(example);
    const { rate } = established(result);
    const { remainingUsage, dailyUsage, period } = expected(result);
    expect(rate.estimate).toBeCloseTo(0.07, 9);
    expect(rate.low).toBeCloseTo(0.0624606, 6);
    expect(rate.high).toBeCloseTo(0.0775394, 6);
    // De 72 888 à 82 387 km au compteur, autour des 77 143 km de l'exemple.
    expect(remainingUsage.low).toBeCloseTo(22888.142, 2);
    expect(remainingUsage.high).toBeCloseTo(32386.798, 2);
    expect(dailyUsage).toEqual({ low: 100, high: 100 });
    expect(period?.from.slice(0, 10)).toBe(day(400 + 228).slice(0, 10));
    expect(period?.to?.slice(0, 10)).toBe(day(400 + 323).slice(0, 10));
  });

  test('des mesures dispersées élargissent la fourchette', () => {
    const result = trend(
      measures([0, 10000, '8.0'], [90, 19000, '7.1'], [210, 31000, '6.6'], [300, 40000, '5.5'], [420, 52000, '5.0']),
      { limit: '3.0', settings: { ...settings, confidence: 0.95 } },
    );
    const { rate } = established(result);
    expect(rate.estimate).toBeCloseTo(0.0718241, 6);
    expect(rate.low).toBeCloseTo(0.0503756, 5);
    expect(rate.high).toBeCloseTo(0.0932726, 5);
    const { remainingUsage } = expected(result);
    expect(remainingUsage.low / 14606.5495).toBeCloseTo(1, 4);
    expect(remainingUsage.high / 47361.5815).toBeCloseTo(1, 4);
  });

  test("un jeu qui augmente se suit de la même façon, en heures", () => {
    const result = trend(measures([0, 0, '1.0'], [50, 250, '1.4'], [100, 480, '1.6'], [150, 700, '2.1']), {
      direction: 'INCREASING',
      usageUnit: 'HOURS',
      rateBasis: '100',
      fittings: [{ ...fitting('A', [0, '0']), unit: 'HOURS' }],
      limit: '4',
      settings: { ...settings, minimumUsage: '100' },
    });
    expect(established(result).rate.estimate).toBeCloseTo(0.1499034, 6);
    const { remainingUsage } = expected(result);
    expect(remainingUsage.low).toBeCloseTo(878.243, 2);
    expect(remainingUsage.high).toBeCloseTo(2184.255, 2);
  });
});

describe('données insuffisantes', () => {
  test('trop peu de mesures, ou aucune', () => {
    expect(trend([])).toMatchObject({
      reference: null,
      limitReached: null,
      outcome: { status: 'INSUFFICIENT_DATA', missing: 'MEASUREMENTS' },
    });
    expect(trend(example.slice(0, 2)).outcome).toEqual({ status: 'INSUFFICIENT_DATA', missing: 'MEASUREMENTS' });
    const five = { ...settings, minimumMeasurements: 5 };
    expect(trend(example, { settings: five }).outcome).toEqual({ status: 'INSUFFICIENT_DATA', missing: 'MEASUREMENTS' });
  });

  test('des lectures répétées au même usage comptent pour une seule', () => {
    const twice = measures([100, 20000, '7.5'], [100, 20000, '7.5'], [400, 50000, '5.4'], [400, 50000, '5.4']);
    expect(trend(twice).outcome).toEqual({ status: 'INSUFFICIENT_DATA', missing: 'MEASUREMENTS' });
    const doubled = [...example, ...example.map((row) => ({ ...row, id: `${row.id}-bis` }))];
    expect(trend(doubled).outcome).toEqual(trend(example).outcome);
    // Deux lectures proches : leur moyenne.
    const spread = measures([100, 20000, '7.55'], [100, 20000, '7.45'], [200, 30000, '6.8'], [300, 40000, '6.1']);
    expect(established(trend(spread)).rate.estimate).toBeCloseTo(0.07, 9);
  });

  test("s'user sans servir est une contradiction, pas une moyenne", () => {
    const rows = (last: number, meter: number | null) =>
      measures([0, 10000, '8.0'], [100, 20000, '7.3'], [200, 30000, '6.6'], [300, 40000, '6.6'], [last, meter, '5.2']);
    const stored = [fitting('A', [0, '10000'], [300, '40000'])];
    for (const result of [trend(rows(300, 40000)), trend(rows(330, null), { fittings: stored })]) {
      expect(result.excluded).toEqual([{ measurementId: 'm4', reason: 'WORN_WITHOUT_USE', against: 'm5' }]);
      expect(result.outcome).toEqual({ status: 'TO_VERIFY' });
    }
    const close = measures([0, 10000, '8.0'], [100, 20000, '7.3'], [100, 20000, '7.1'], [200, 30000, '6.6']);
    expect(trend(close).excluded).toEqual([]);
  });

  test('usage trop court entre la première et la dernière mesure', () => {
    const exact = { ...settings, minimumUsage: '30000' };
    expect(trend(example, { settings: exact }).outcome.status).toBe('TREND');
    const longer = { ...settings, minimumUsage: '30000.1' };
    expect(trend(example, { settings: longer }).outcome).toEqual({ status: 'INSUFFICIENT_DATA', missing: 'USAGE' });
  });

  test("une baisse que l'erreur de lecture explique n'est pas une usure", () => {
    const { outcome } = trend(measures([100, 20000, '7.5'], [200, 30000, '7.45'], [300, 40000, '7.4']));
    if (outcome.status !== 'NO_MEASURABLE_WEAR') throw new Error(outcome.status);
    expect(outcome.rate.low).toBeLessThan(0);
    expect(outcome.rate.high).toBeGreaterThan(0);
  });

  test("observation trop courte pour une date : l'usage restant s'affiche seul", () => {
    const exact = { ...settings, minimumPaceDays: 300 };
    expect(expected(trend(example, { settings: exact })).dailyUsage).toEqual({ low: 100, high: 100 });
    const projection = expected(trend(example, { settings: { ...settings, minimumPaceDays: 301 } }));
    expect(projection.remainingUsage.low).toBeGreaterThan(0);
    expect(projection).toMatchObject({ dailyUsage: null, period: null });
  });
});

describe('limite du client', () => {
  test("sans limite, la vitesse d'usure s'affiche seule", () => {
    const result = trend(example, { limit: null });
    expect(result.limitReached).toBeNull();
    expect(established(result)).toMatchObject({ projection: { status: 'NONE', reason: 'NO_LIMIT' } });
  });

  test("atteinte exactement, elle se constate sur la dernière mesure, même quand la tendance ne se calcule pas", () => {
    expect(established(trend(example, { limit: '5.4' })).projection).toEqual({ status: 'NONE', reason: 'LIMIT_REACHED' });
    expect(trend(example, { limit: '5.399999' }).limitReached).toBe(false);
    expect(trend(measures([10, null, '3.5']))).toMatchObject({
      limitReached: true,
      outcome: { status: 'INSUFFICIENT_DATA' },
    });
  });

  test('peut-être déjà atteinte : la fourchette commence à zéro et garde une borne haute', () => {
    const { remainingUsage, period } = expected(trend(example, { limit: '5.39' }));
    expect(remainingUsage.low).toBe(0);
    expect(remainingUsage.high).toBeGreaterThan(1000);
    expect(period?.from).toBe(day(400));
  });

  test("une limite atteinte le reste si la mesure suivante remonte", () => {
    expect(trend(measures([0, 10000, '3.4'], [10, 11000, '3.7']))).toMatchObject({
      limitReached: true,
      outcome: { status: 'TO_VERIFY' },
    });
  });

  test("sans l'usage de la dernière mesure, pas de projection : elle pourrait la contredire", () => {
    const rows = measures(
      [0, 10000, '8.0'],
      [100, 20000, '7.3'],
      [200, 30000, '6.6'],
      [300, 40000, '5.9'],
      [400, null, '3.6'],
    );
    const result = trend(rows);
    expect(result.reference?.measurementId).toBe('m4');
    expect(established(result).projection).toEqual({ status: 'NONE', reason: 'LATEST_USAGE_UNKNOWN' });
  });

  test("l'instrument le moins précis fixe la largeur minimale de la fourchette", () => {
    const coarse = example.map((row, i) => (i === 0 ? { ...row, readingError: '0.2' } : row));
    const width = (rows: WearMeasurement[]) => {
      const { rate } = established(trend(rows));
      return rate.high - rate.low;
    };
    expect(width(coarse) / width(example)).toBeCloseTo(2, 9);
  });

  test("une droite qui contredit la dernière mesure ne donne aucune projection", () => {
    // L'usure s'est arrêtée : la droite passe sous la limite, la pièce non.
    const flat = measures(
      ...Array.from({ length: 20 }, (_, i): [number, number, string] => [
        i * 30,
        10000 + i * 5000,
        String(Math.max(8 - i / 2, 4)),
      ]),
    );
    expect(established(trend(flat, { limit: '3.9' })).projection).toEqual({
      status: 'NONE',
      reason: 'TREND_DISAGREES_WITH_LATEST',
    });
  });
});

describe('remplacement et mesures à vérifier', () => {
  test('un rechapage enregistré ouvre une nouvelle série', () => {
    const rows = measures(
      [0, 10000, '4.5'],
      [50, 20000, '3.6'],
      [100, 30000, '12.0'],
      [150, 40000, '11.2'],
      [200, 50000, '10.4'],
    );
    const result = trend(rows, { renewedAt: [day(100), day(20)] });
    expect(result.kept.map(({ measurementId }) => measurementId)).toEqual(['m3', 'm4', 'm5']);
    expect(result.excluded).toEqual([
      { measurementId: 'm1', reason: 'BEFORE_RENEWAL', against: null },
      { measurementId: 'm2', reason: 'BEFORE_RENEWAL', against: null },
    ]);
    expect(established(result).rate.estimate).toBeCloseTo(0.08, 9);
  });

  test("une limite atteinte avant le remplacement ne compte plus", () => {
    const result = trend(measures([0, 10000, '3.0'], [50, 20000, '12.0']), { renewedAt: [day(50)] });
    expect(result.limitReached).toBe(false);
    expect(trend(measures([0, 10000, '3.0']), { renewedAt: [day(50)] }).limitReached).toBeNull();
  });

  test('une seule mesure qui remonte arrête le calcul : une fois écartée par une personne, il reprend', () => {
    const rows = measures(
      [100, 20000, '7.5'],
      [150, 25000, '9.9'],
      [200, 30000, '6.8'],
      [300, 40000, '6.1'],
      [400, 50000, '5.4'],
    );
    const result = trend(rows);
    expect(result.excluded).toEqual([{ measurementId: 'm2', reason: 'REVERSED', against: 'm1' }]);
    expect(result.outcome).toEqual({ status: 'TO_VERIFY' });
    const corrected = trend(rows.filter(({ id }) => id !== 'm2'));
    expect(established(corrected).rate.estimate).toBeCloseTo(0.07, 9);
  });

  test('si la dernière mesure remonte, aucune tendance : la pièce a peut-être été changée', () => {
    const rows = [...example, { ...example[0], id: 'm5', at: day(450), value: '9.0', reading: null } as WearMeasurement];
    const result = trend(rows);
    expect(result.outcome).toEqual({ status: 'TO_VERIFY' });
    expect(result.excluded).toEqual([{ measurementId: 'm5', reason: 'REVERSED', against: 'm4' }]);
  });

  test("un remplacement non enregistré ne mélange pas deux pièces, même quand la nouvelle s'use plus que l'ancienne", () => {
    const rows = measures(
      [0, 10000, '7'],
      [60, 20000, '6'],
      [120, 30000, '5'],
      [180, 40000, '14'],
      [240, 55000, '11'],
      [300, 70000, '8'],
      [366, 86500, '4.7'],
      [370, 87500, '4.5'],
      [380, 90000, '4.0'],
    );
    expect(trend(rows, { limit: '3' }).outcome).toEqual({ status: 'TO_VERIFY' });
    // Une seule mesure de la pièce neuve au-dessus de l'ancienne suffit.
    const single = measures(
      [0, 10000, '7'],
      [60, 20000, '6'],
      [120, 30000, '5'],
      [180, 40000, '14'],
      [300, 70000, '4.9'],
      [310, 72000, '4.4'],
    );
    expect(trend(single, { limit: '3' }).outcome).toEqual({ status: 'TO_VERIFY' });
    const recorded = trend(rows, { limit: '3', renewedAt: [day(150)] });
    expect(established(recorded).rate.estimate).toBeCloseTo(0.2, 9);
  });

  test('une valeur basse par erreur de saisie arrête la tendance au lieu de la fausser', () => {
    const rows = measures([100, 20000, '7.5'], [200, 30000, '0.68'], [300, 40000, '6.1'], [400, 50000, '5.4']);
    expect(trend(rows).outcome).toEqual({ status: 'TO_VERIFY' });
  });

  test('une remontée se juge aux erreurs des deux lectures près', () => {
    const rows = (value: string) => measures([100, 20000, '7.5'], [200, 30000, '6.8'], [300, 40000, value]);
    expect(trend(rows('7.0')).excluded).toEqual([]);
    expect(trend(rows('7.000001')).outcome).toEqual({ status: 'TO_VERIFY' });
    // De petites remontées successives ne passent pas : la comparaison se fait à la plus usée.
    const creeping = measures([1, 20000, '6.0'], [2, 30000, '6.1'], [3, 40000, '6.2'], [4, 50000, '6.3']);
    expect(trend(creeping).excluded).toEqual([{ measurementId: 'm4', reason: 'REVERSED', against: 'm1' }]);
  });
});

describe("usage de la pièce", () => {
  const onMeter = (rows: WearMeasurement[], ...meters: string[]) =>
    rows.map((row, i) => ({ ...row, reading: row.reading && { ...row.reading, meterId: meters[i] ?? 'A' } }));

  test("un pneu qui change de véhicule ne compte que ses propres kilomètres, stock compris pour zéro", () => {
    // Camion A de 10 000 à 30 000 km, 100 jours en stock, puis camion B entré à 500 000 km.
    const rows = onMeter(
      measures([0, 10000, '8.0'], [100, 20000, '7.3'], [250, null, '6.6'], [400, 510000, '5.9']),
      'A',
      'A',
      'A',
      'B',
    );
    const result = trend(rows, {
      fittings: [fitting('B', [300, '500000']), fitting('A', [0, '10000'], [200, '30000'])],
    });
    expect(result.excluded).toEqual([]);
    expect(result.kept.map(({ usage }) => usage)).toEqual([0, 10000, 20000, 30000]);
    expect(established(result).rate.estimate).toBeCloseTo(0.07, 9);
  });

  test('une permutation sur le même véhicule ne change rien', () => {
    const fittings = [fitting('A', [0, '10000'], [200, '30000']), fitting('A', [200, '30000'])];
    expect(trend(example, { fittings }).outcome).toEqual(trend(example).outcome);
  });

  test('mesurée le jour de la dépose sans relevé, la pièce en est au relevé de dépose', () => {
    const rows = measures([0, 10000, '8.0'], [100, 20000, '7.3'], [200, null, '6.6']);
    const result = trend(rows, {
      fittings: [fitting('A', [0, '10000'], [200, '30000']), fitting('B', [200, '500000'])],
    });
    expect(result.kept.map(({ usage }) => usage)).toEqual([0, 10000, 20000]);
  });

  test('le jour de la permutation, deux lectures ont le même usage', () => {
    // Deux lectures au même instant, l'une rattachée au camion B, l'autre sans relevé : même usage, aucune remontée.
    const rows = [
      ...measures([0, 10000, '8.0'], [100, 20000, '7.3']),
      { id: 'm3', at: day(200), value: '6.5', readingError: '0.1', reading: null },
      { id: 'm4', at: day(200), value: '6.6', readingError: '0.1', reading: { meterId: 'B', value: '500000' } },
    ];
    const result = trend(rows, {
      fittings: [fitting('A', [0, '10000'], [200, '30000']), fitting('B', [200, '500000'])],
    });
    expect(result.excluded).toEqual([]);
    expect(result.kept.map(({ usage }) => usage)).toEqual([0, 10000, 20000, 20000]);
    expect(result.reference?.measurementId).toBe('m3');
  });

  test('une pose dont le compteur recule ne donne aucun usage', () => {
    const rows = onMeter(measures([100, 20000, '8.0'], [500, 500000, '7.3']), 'A', 'C');
    const fittings = [
      fitting('A', [0, '10000'], [200, '30000']),
      fitting('B', [200, '90000'], [300, '80000']),
      fitting('C', [300, '490000']),
    ];
    expect(trend(rows, { fittings }).excluded).toEqual([
      { measurementId: 'm1', reason: 'USAGE_INCONSISTENT', against: null },
    ]);
  });

  test("un relevé manquant à la dépose écarte les mesures d'avant, sans leur donner un usage nul", () => {
    const rows = onMeter(
      measures([0, 10000, '9.0'], [100, 20000, '8.0'], [300, 500000, '7.5'], [400, 510000, '6.8'], [500, 520000, '6.1']),
      'A',
      'A',
      'B',
      'B',
      'B',
    );
    const result = trend(rows, { fittings: [fitting('A', [0, '10000'], [200, null]), fitting('B', [300, '500000'])] });
    expect(result.excluded).toEqual([
      { measurementId: 'm2', reason: 'USAGE_UNKNOWN', against: null },
      { measurementId: 'm1', reason: 'USAGE_UNKNOWN', against: null },
    ]);
    expect(established(result).rate.estimate).toBeCloseTo(0.07, 9);
  });

  test('compteur non noté, compteur qui recule, compteur d’un autre véhicule, relevé hors de la pose', () => {
    const rows = [
      ...measures([100, 20000, '7.5'], [150, null, '7.1'], [200, 90000, '6.8'], [300, 40000, '6.1'], [400, 50000, '5.4']),
    ];
    expect(trend(rows).excluded).toEqual([
      { measurementId: 'm3', reason: 'USAGE_INCONSISTENT', against: 'm4' },
      { measurementId: 'm2', reason: 'USAGE_UNKNOWN', against: null },
    ]);
    expect(trend(rows).outcome).toEqual({ status: 'TO_VERIFY' });
    expect(trend(onMeter(example, 'A', 'Z')).excluded).toEqual([
      { measurementId: 'm2', reason: 'USAGE_INCONSISTENT', against: null },
    ]);
    const closed = [fitting('A', [150, '25000'], [500, '45000'])];
    expect(trend(measures([200, 24999, '7.5'], [400, 45001, '7']), { fittings: closed }).excluded).toHaveLength(2);
    expect(trend(example, { fittings: [] }).excluded).toHaveLength(4);
  });

  test('les heures et les kilomètres ne se mélangent pas', () => {
    const hours: Fitting = { ...fitting('H', [0, '100'], [150, '900']), unit: 'HOURS' };
    const rows = onMeter(
      measures([50, 400, '9.0'], [200, 20000, '7.5'], [300, 30000, '6.8'], [400, 40000, '6.1'], [500, 50000, '5.4']),
      'H',
    );
    const result = trend(rows, { fittings: [hours, fitting('A', [150, '15000'])] });
    expect(result.excluded).toEqual([{ measurementId: 'm1', reason: 'USAGE_UNKNOWN', against: null }]);
    expect(established(result).rate.estimate).toBeCloseTo(0.07, 9);
    // Toutes les mesures sur l'engin compté en heures : aucune vitesse par kilomètre.
    const inHours = trend(example, { fittings: [{ ...fitting('A', [0, '10000']), unit: 'HOURS' }] });
    expect(inHours.excluded.map(({ reason }) => reason)).toEqual(example.map(() => 'USAGE_UNKNOWN'));
  });

  test("une pose terminée avant le rechapage ne bloque rien, même contradictoire", () => {
    const old = [fitting('X', [0, '1'], [60, '2']), fitting('Y', [50, '1'], [80, '2'])];
    const fittings = [...old, fitting('A', [90, '10000'])];
    expect(trend(example, { fittings, renewedAt: [day(90)] }).outcome).toEqual(trend(example).outcome);
    expect(() => trend(example, { fittings })).toThrow('compteur Y');
  });

  test("mesurée avant sa première pose, la pièce part de son relevé de pose", () => {
    const rows = measures([0, null, '8.0'], [200, 30000, '7.3'], [300, 40000, '6.6']);
    const result = trend(rows, { fittings: [fitting('A', [100, '20000'])] });
    expect(result.kept.map(({ usage }) => usage)).toEqual([0, 10000, 20000]);
  });

  test("un relevé hors de toute pose révèle une pose non enregistrée : son usage n'est pas nul", () => {
    const rows = measures([0, 10000, '8.0'], [200, 30000, '6.6'], [400, 50000, '5.2'], [500, 60000, '4.5']);
    const forgotten = trend(rows, { fittings: [fitting('A', [0, '10000'], [400, '50000'])] });
    expect(forgotten.excluded).toEqual([{ measurementId: 'm4', reason: 'USAGE_INCONSISTENT', against: null }]);
    expect(forgotten.outcome).toEqual({ status: 'TO_VERIFY' });
    const late = trend(rows, { fittings: [fitting('A', [450, '55000'])] });
    expect(late.excluded.map(({ measurementId }) => measurementId)).toEqual(['m3', 'm2', 'm1']);
    // Le relevé de la dépose, répété en stock, ne contredit rien ; celui d'un autre véhicule, si.
    const stored = [fitting('A', [0, '10000'], [450, '60000'])];
    expect(trend(rows, { fittings: stored }).excluded).toEqual([]);
    expect(trend(onMeter(rows, 'A', 'A', 'A', 'B'), { fittings: stored }).excluded).toHaveLength(1);
  });

  test('entre une dépose et la pose suivante, le relevé de l’une ou de l’autre convient', () => {
    const fittings = [fitting('A', [0, '10000'], [200, '30000']), fitting('B', [210, '500000'])];
    const rows = onMeter(measures([0, 10000, '8.0'], [100, 20000, '7.3'], [205, 500000, '6.6']), 'A', 'A', 'B');
    expect(trend(rows, { fittings }).kept.map(({ usage }) => usage)).toEqual([0, 10000, 20000]);
    const other = onMeter(measures([0, 10000, '8.0'], [205, 500001, '6.6']), 'A', 'B');
    expect(trend(other, { fittings }).excluded).toHaveLength(1);
  });

  test('au rechapage, la mesure part de la pose suivante, avec ou sans le relevé de l’ancien véhicule', () => {
    const fittings = [fitting('Z', [0, '1000'], [100, null]), fitting('A', [120, '20000'])];
    for (const reading of [null, { meterId: 'Z', value: '9000' }]) {
      const [first, ...rest] = measures([100, null, '12.0'], [200, 30000, '11.2'], [300, 40000, '10.4']);
      if (!first) throw new Error('série vide');
      const result = trend([{ ...first, reading }, ...rest], { fittings, renewedAt: [day(100)] });
      expect(result.kept.map(({ usage }) => usage)).toEqual([0, 10000, 20000]);
    }
  });

  test("des heures passées sur un engin ne s'ajoutent pas aux kilomètres", () => {
    const fittings = [
      fitting('A', [0, '10000'], [100, '20000']),
      { ...fitting('H', [100, '0'], [200, '500']), unit: 'HOURS' as const },
      fitting('A', [200, '20000']),
    ];
    const rows = measures([50, 15000, '9.0'], [250, 30000, '7.5'], [300, 40000, '6.8'], [400, 50000, '6.1']);
    expect(trend(rows, { fittings }).excluded).toEqual([
      { measurementId: 'm1', reason: 'USAGE_UNKNOWN', against: null },
    ]);
  });

  test('une dépose mal datée est refusée, même datée avant le remplacement', () => {
    const fittings = [fitting('A', [100, '10000'], [200, '30000']), fitting('B', [200, '0'], [20, '40000'])];
    expect(() => trend(example, { fittings, renewedAt: [day(50)] })).toThrow('dépose avant');
  });

  test('deux poses ne se chevauchent pas', () => {
    expect(() => trend(example, { fittings: [fitting('A', [0, '1']), fitting('B', [10, '1'])] })).toThrow('deux poses');
    expect(() => trend(example, { fittings: [fitting('A', [10, '1'], [5, '2'])] })).toThrow('dépose avant');
  });
});

describe('dates', () => {
  test('la période va du rythme le plus rapide au plus lent', () => {
    // 200 km par jour au début, 50 km par jour à la fin.
    const rows = measures([0, 10000, '8.0'], [100, 30000, '6.6'], [300, 40000, '5.9']);
    const { remainingUsage, dailyUsage, period } = expected(trend(rows, { limit: '3' }));
    expect(dailyUsage).toEqual({ low: 50, high: 200 });
    expect(period).toEqual({
      from: day(300 + remainingUsage.low / 200),
      to: day(300 + remainingUsage.high / 50),
    });
  });

  test("un arrêt terminé ne supprime pas la date au plus tard", () => {
    const rows = measures([0, 10000, '8.0'], [100, 20000, '7.3'], [200, 20000, '7.3'], [300, 30000, '6.6']);
    // 100 jours d'arrêt au milieu : le rythme le plus lent jusqu'à la fin en tient compte, sans tomber à zéro.
    expect(expected(trend(rows)).dailyUsage).toEqual({ low: 50, high: 100 });
  });

  test("une pièce qui a cessé de servir n'a pas de date au plus tard", () => {
    const rows = [
      ...example,
      ...measures([500, 50000, '5.4']).map((row) => ({ ...row, id: 'm5' })),
    ];
    const { dailyUsage, period } = expected(trend(rows));
    // L'arrêt ne ralentit pas le rythme le plus rapide : la pièce peut repartir comme avant.
    expect(dailyUsage).toEqual({ low: 0, high: 100 });
    expect(period?.to).toBeNull();
    expect(period?.from).toMatch(/^202\d-/);
  });
});

describe('résultat', () => {
  test('il garde ses mesures, sa formule et sa version, et se range tel quel', () => {
    const result = trend(example);
    expect(result.formula).toEqual({ id: 'WEAR_TREND', version: 1 });
    expect(result.input.measurements).toEqual(example);
    expect(result.reference).toEqual({ measurementId: 'm4', at: day(400) });
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });

  test("l'ordre d'arrivée des mesures ne change rien", () => {
    const { kept, outcome } = trend(example);
    expect(trend(example.toReversed())).toMatchObject({ kept, outcome });
  });

  test('une entrée mal formée est refusée, jamais lue comme zéro', () => {
    const [first] = example;
    if (!first) throw new Error('exemple vide');
    const change = (part: Partial<WearMeasurement>) => () => trend([{ ...first, ...part }]);
    for (const value of ['', ' ', '7,5', '-1', '1e3', 'NaN']) expect(change({ value })).toThrow(RangeError);
    expect(change({ readingError: '0' })).toThrow(RangeError);
    expect(change({ reading: { meterId: 'A', value: '' } })).toThrow(RangeError);
    // Sans décalage, l'instant dépendrait du fuseau du serveur.
    expect(change({ at: '2026-01-01T10:00' })).toThrow(RangeError);
    expect(change({ at: '2026-13-01T10:00Z' })).toThrow(RangeError);
    expect(change({ at: '2026-02-30T10:00Z' })).toThrow(RangeError);
    expect(() => trend([first, first])).toThrow('double');
    for (const bad of [
      { minimumMeasurements: 2 },
      { minimumMeasurements: 3.5 },
      { minimumUsage: '0' },
      { minimumPaceDays: 0 },
      { confidence: 1 },
      { confidence: Number.NaN },
    ]) {
      expect(() => trend(example, { settings: { ...settings, ...bad } })).toThrow(RangeError);
    }
  });
});

test("sur 4 000 pièces simulées à l'usure peu dispersée, la fourchette tient la confiance annoncée", () => {
  let seed = 20261222;
  const random = () => {
    // Générateur de Park et Miller : le même tirage à chaque exécution.
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const gaussian = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
  const counts = { projected: 0, contained: 0 };
  for (let run = 0; run < 4000; run += 1) {
    const count = 3 + (run % 5);
    // Une pièce sur deux n'a que l'erreur de l'instrument ; l'autre s'use aussi irrégulièrement.
    const noise = run % 2 === 0 ? 0 : 0.15;
    const wear = 0.05 + 0.05 * random();
    const rows = Array.from({ length: count }, (_, i): [number, number, string] => {
      const depth = 10 - wear * 8 * i + 0.1 * (2 * random() - 1) + noise * gaussian();
      return [i * 60, 10000 + i * 8000, depth.toFixed(3)];
    });
    const truth = (10 - 3) / wear - (count - 1) * 8;
    const { outcome } = trend(measures(...rows), { limit: '3' });
    if (outcome.status !== 'TREND' || outcome.projection.status !== 'EXPECTED') continue;
    const { low, high } = outcome.projection.remainingUsage;
    counts.projected += 1;
    if (low <= truth * 1000 && truth * 1000 <= high) counts.contained += 1;
  }
  expect(counts.projected).toBeGreaterThan(2500);
  expect(counts.contained / counts.projected).toBeGreaterThanOrEqual(0.9);
});
