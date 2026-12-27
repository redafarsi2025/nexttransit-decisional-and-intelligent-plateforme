import { describe, expect, it } from 'vitest';
import { downtimeCost, type CostedStop, type StopStep, type StopTrack } from './downtime-cost.js';

const hour = 3_600_000;
const day = 24 * hour;
/** Octobre 2026, en UTC : le jour, puis l'heure. */
const at = (date: number, hours = 0) => new Date(Date.UTC(2026, 9, date, hours)).toISOString();
const october = { from: at(1), to: at(32) };
const dzd = (amount: string, from = at(-60)) => ({ from, cost: { amount, currency: 'DZD' } });

const stop = (more: Partial<CostedStop>): CostedStop => ({
  id: 'arret',
  startedAt: at(1),
  endedAt: at(11),
  plannedEndAt: null,
  trackedFrom: at(-60),
  trackedTo: null,
  tracks: [],
  ownCosts: [],
  classCosts: [],
  ...more,
});
const track = (main: boolean, ...marks: [at: string, step: StopTrack['marks'][number]['step']][]): StopTrack => ({
  main,
  marks: marks.map(([when, step]) => ({ at: when, step })),
});
const one = (more: Partial<CostedStop>, period = october) => downtimeCost({ period, stops: [stop(more)] });
/** Étape → jours, tous arrêts confondus. */
const days = (result: ReturnType<typeof one>) =>
  Object.fromEntries(result.steps.map(({ step, planned, unplanned }) => [step, (planned + unplanned) / day])) as Partial<Record<StopStep, number>>;

describe('les étapes', () => {
  it('un arrêt complet : chaque étape a son temps et son coût, et leur somme est l’arrêt', () => {
    const result = one({
      classCosts: [dzd('12000')],
      tracks: [
        track(
          true,
          [at(1), 'TRIAGE'],
          [at(1, 12), 'ORDER'],
          [at(2), 'APPROVE'],
          [at(3), 'START'],
          [at(3, 6), 'REPAIR'],
          [at(4), 'PARTS'],
          [at(9), 'REPAIR'],
          [at(10), 'VERIFY'],
          [at(11), null],
        ),
      ],
    });
    expect(result.formula).toEqual({ id: 'FL-20', version: 2 });
    expect(result.steps.map(({ step, unplanned, costs }) => [step, unplanned / day, costs[0]?.amount])).toEqual([
      ['TRIAGE', 0.5, '6000.00'],
      ['ORDER', 0.5, '6000.00'],
      ['APPROVE', 1, '12000.00'],
      ['START', 0.25, '3000.00'],
      ['PARTS', 5, '60000.00'],
      ['REPAIR', 1.75, '21000.00'],
      ['VERIFY', 1, '12000.00'],
    ]);
    expect(result.total).toEqual({ planned: 0, unplanned: 10 * day, uncosted: 0, costs: [{ currency: 'DZD', amount: '120000.00' }] });
    expect(result.stops[0]?.total).toEqual(result.total);
  });

  it('sans rien d’enregistré, l’arrêt attend un signalement ; une fois tout clos, une remise en service', () => {
    expect(days(one({}))).toEqual({ REPORT: 10 });
    expect(days(one({ tracks: [track(false, [at(3), 'TRIAGE'], [at(4), null])] }))).toEqual({ REPORT: 2, TRIAGE: 1, RELEASE: 7 });
    // Un ordre clos avant l'arrêt ne dit rien de lui.
    expect(days(one({ tracks: [track(false, [at(-9), 'REPAIR'], [at(-8), null])] }))).toEqual({ REPORT: 10 });
    // Clos à l'instant où l'arrêt commence : il en fait partie.
    expect(days(one({ tracks: [track(false, [at(-9), 'REPAIR'], [at(1), null])] }))).toEqual({ RELEASE: 10 });
  });

  it('l’anomalie qui a causé l’arrêt compte seule tant qu’elle est ouverte ; ensuite, ce qui reste', () => {
    const cause = track(true, [at(1), 'TRIAGE'], [at(3), 'PARTS'], [at(6), null]);
    const other = track(false, [at(-5), 'REPAIR'], [at(8), null]);
    expect(days(one({ tracks: [other, cause] }))).toEqual({ TRIAGE: 2, PARTS: 3, REPAIR: 2, RELEASE: 3 });
  });

  it('entre plusieurs dossiers ouverts, dans cet ordre : réparer, pièce, démarrer, approuver, vérifier, puis sans ordre', () => {
    const order = ['REPAIR', 'PARTS', 'START', 'APPROVE', 'VERIFY', 'ORDER', 'TRIAGE'] as const;
    for (const [index, ahead] of order.entries()) {
      const tracks = order.slice(index).map((step) => track(false, [at(-1), step]));
      expect(days(one({ tracks })), ahead).toEqual({ [ahead]: 10 });
      expect(days(one({ tracks: tracks.toReversed() })), ahead).toEqual({ [ahead]: 10 });
    }
  });

  it('deux changements au même instant : le dernier écrit l’emporte, sans durée perdue', () => {
    expect(days(one({ tracks: [track(true, [at(1), 'TRIAGE'], [at(2), 'ORDER'], [at(2), 'APPROVE'])] }))).toEqual({ TRIAGE: 1, APPROVE: 9 });
  });
});

describe('ce qui compte', () => {
  it('la période, le suivi de l’actif et l’arrêt en cours bornent le temps ; un arrêt hors d’eux disparaît', () => {
    expect(one({ startedAt: at(-3), endedAt: at(3) }).total.unplanned).toBe(2 * day);
    expect(one({ startedAt: at(30), endedAt: null }).total.unplanned).toBe(2 * day);
    expect(one({ trackedFrom: at(4), trackedTo: at(6) }).total.unplanned).toBe(2 * day);
    for (const outside of [
      { startedAt: at(-3), endedAt: at(1) },
      { startedAt: at(32), endedAt: null },
      { trackedFrom: at(11) },
      { trackedTo: at(1) },
      { endedAt: at(1) },
    ]) {
      expect(one(outside)).toMatchObject({ steps: [], stops: [], total: { planned: 0, unplanned: 0, costs: [] } });
    }
  });

  it('la remise en service se cherche depuis le vrai début de l’arrêt, même avant la période', () => {
    const tracks = [track(true, [at(-3), 'REPAIR'], [at(-1), null])];
    expect(days(one({ startedAt: at(-3), endedAt: at(2), tracks }))).toEqual({ RELEASE: 1 });
  });

  it('O-03 : un arrêt planifié ne coûte qu’à partir de sa fin prévue dépassée', () => {
    const result = one({ plannedEndAt: at(4), classCosts: [dzd('1000')], tracks: [track(false, [at(-1), 'REPAIR'])] });
    expect(result.steps).toEqual([
      { step: 'REPAIR', stops: 1, planned: 3 * day, unplanned: 7 * day, uncosted: 0, costs: [{ currency: 'DZD', amount: '7000.00' }] },
    ]);
    expect(one({ plannedEndAt: at(20), classCosts: [dzd('1000')] }).total).toEqual({ planned: 10 * day, unplanned: 0, uncosted: 0, costs: [] });
  });

  it('plusieurs arrêts s’additionnent, et chaque étape compte ses arrêts', () => {
    const tracks = [track(true, [at(1), 'TRIAGE'], [at(2), 'PARTS'], [at(3), 'REPAIR'], [at(4), 'PARTS'])];
    const { steps, stops } = downtimeCost({ period: october, stops: [stop({ id: 'a', tracks }), stop({ id: 'b' })] });
    expect(steps.map(({ step, stops: count, unplanned }) => [step, count, unplanned / day])).toEqual([
      ['REPORT', 1, 10],
      ['TRIAGE', 1, 1],
      ['PARTS', 1, 8],
      ['REPAIR', 1, 1],
    ]);
    expect(stops.map(({ id }) => id)).toEqual(['a', 'b']);
  });
});

describe('le coût d’une journée d’arrêt', () => {
  it('sans coût donné, rien n’est chiffré : le temps est compté à part, jamais à zéro', () => {
    expect(one({}).total).toEqual({ planned: 0, unplanned: 10 * day, uncosted: 10 * day, costs: [] });
    // Donné à partir du 8 : les sept premiers jours restent non chiffrés.
    expect(one({ classCosts: [dzd('1000', at(8))] }).total).toMatchObject({ uncosted: 7 * day, costs: [{ amount: '3000.00' }] });
  });

  it('celui de l’actif l’emporte sur sa classe ; retiré, sa classe reprend', () => {
    const ownCosts = [dzd('5000', at(3)), { from: at(6), cost: null }];
    // 2 j × 1 000 + 3 j × 5 000 + 5 j × 1 000
    expect(one({ ownCosts, classCosts: [dzd('1000')] }).total.costs).toEqual([{ currency: 'DZD', amount: '22000.00' }]);
    expect(one({ ownCosts }).total).toMatchObject({ uncosted: 7 * day, costs: [{ amount: '15000.00' }] });
  });

  it('un changement de coût vaut à partir de son jour, dans n’importe quel ordre ; deux devises ne s’additionnent pas', () => {
    const later = { from: at(6), cost: { amount: '10', currency: 'EUR' } };
    expect(one({ classCosts: [later, dzd('1000')] }).total.costs).toEqual([
      { currency: 'DZD', amount: '5000.00' },
      { currency: 'EUR', amount: '50.00' },
    ]);
  });

  it('arrondit seulement le résultat, au centième le plus proche', () => {
    const minute = (count: number) => new Date(Date.parse(at(1)) + count * 60_000).toISOString();
    // 100 / 3 par arrêt de 8 h : 33,333… chacun ; trois ensemble font 100, pas 99,99.
    const thirds = [0, 8, 16].map((from) => stop({ id: String(from), startedAt: at(1, from), endedAt: at(1, from + 8), classCosts: [dzd('100')] }));
    const result = downtimeCost({ period: october, stops: thirds });
    expect(result.stops.map(({ total }) => total.costs[0]?.amount)).toEqual(['33.33', '33.33', '33.33']);
    expect(result.total.costs[0]?.amount).toBe('100.00');
    // 7,2 par jour : une minute vaut exactement 0,005.
    expect(one({ endedAt: minute(1), classCosts: [dzd('7.2')] }).total.costs[0]?.amount).toBe('0.01');
    expect(one({ endedAt: minute(1), classCosts: [dzd('7.199999')] }).total.costs[0]?.amount).toBe('0.00');
    expect(one({ endedAt: at(2), classCosts: [dzd('999999999999.999999')] }).total.costs[0]?.amount).toBe('1000000000000.00');
  });

  it('refuse une valeur mal écrite, nulle, ou une fin avant le début', () => {
    expect(() => one({ classCosts: [dzd('0')] })).toThrow(RangeError);
    expect(() => one({ classCosts: [dzd('1,5')] })).toThrow(RangeError);
    expect(() => one({ startedAt: '2026-10-01' })).toThrow(RangeError);
    expect(() => one({ startedAt: at(5), endedAt: at(4) })).toThrow(RangeError);
    expect(() => one({}, { from: at(2), to: at(1) })).toThrow(RangeError);
  });
});

it('un arrêt partagé entre deux séjours : deux parts, un seul arrêt par étape, et les deux coûts font le total', () => {
  const shared = { id: 'S', startedAt: at(3), endedAt: at(6), classCosts: [dzd('10000')] };
  const { total, steps, stops } = downtimeCost({ period: october, stops: [stop({ ...shared, trackedTo: at(5) }), stop({ ...shared, trackedFrom: at(5) })] });
  expect(stops.map(({ id, index, total: { costs } }) => [id, index, costs[0]?.amount])).toEqual([['S', 0, '20000.00'], ['S', 1, '10000.00']]);
  expect(steps).toMatchObject([{ stops: 1, unplanned: 3 * day }]);
  expect(total.costs).toEqual([{ currency: 'DZD', amount: '30000.00' }]);
});
