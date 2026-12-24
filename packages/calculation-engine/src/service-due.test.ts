import { describe, expect, it } from 'vitest';
import { serviceDue, type ServiceCriterion, type ServiceDueInput } from './service-due.js';

const km: ServiceCriterion = { kind: 'KM', interval: '20000', notice: '2000', tolerance: '1000' };
const hours: ServiceCriterion = { kind: 'HOURS', interval: '250', notice: '25', tolerance: '25' };
const days: ServiceCriterion = { kind: 'DAYS', interval: '365', notice: '7', tolerance: '7' };

const input = (more: Partial<ServiceDueInput>): ServiceDueInput => ({
  today: '2026-06-30',
  criteria: [km],
  baseline: { doneOn: '2026-01-01', meters: { KM: { on: '2026-01-01', value: '100000' } } },
  meters: { KM: { last: { on: '2026-06-30', value: '110000' }, since: { on: '2026-04-01', value: '101000' } } },
  ...more,
});
const lastKm = (value: string, on = '2026-06-30') =>
  input({ meters: { KM: { last: { on, value }, since: { on: '2026-04-01', value: '101000' } } } });

describe('échéance d’un entretien (CAE-01)', () => {
  it('additionne l’intervalle au compteur du dernier entretien, et projette la date depuis l’usage moyen', () => {
    // 9 000 km en 90 jours : 100 km par jour ; il reste 10 000 km, donc 100 jours.
    expect(serviceDue(input({}))).toMatchObject({
      formula: { id: 'CAE-01', version: 1 },
      state: 'UPCOMING',
      deciding: 'KM',
      dueOn: '2026-10-08',
      projected: true,
      likelyReached: false,
      criteria: [{ dueValue: '120000', remaining: '10000', usage: { perDay: '100', from: '2026-04-01', to: '2026-06-30' } }],
    });
  });

  it.each([
    ['117999.9', 'UPCOMING'],
    ['118000', 'SOON'],
    ['119999.9', 'SOON'],
    ['120000', 'DUE'],
    ['121000', 'DUE'],
    ['121000.1', 'OVERDUE'],
  ])('compteur à %s : %s, à la limite exacte', (value, state) => {
    expect(serviceDue(lastKm(value)).state).toBe(state);
  });

  it.each([
    ['2025-07-08', 'UPCOMING', '8'],
    ['2025-07-07', 'SOON', '7'],
    ['2025-06-30', 'DUE', '0'],
    ['2025-06-23', 'DUE', '-7'],
    ['2025-06-22', 'OVERDUE', '-8'],
  ])('calendrier, entretien fait le %s : %s', (doneOn, state, remaining) => {
    const due = serviceDue(input({ criteria: [days], baseline: { doneOn, meters: {} }, meters: {} }));
    expect(due).toMatchObject({ state, projected: false, criteria: [{ remaining, dueValue: null }] });
  });

  it('le premier seuil atteint compte : les heures d’un engin avant son année', () => {
    const due = serviceDue({
      today: '2026-06-30',
      criteria: [hours, days],
      baseline: { doneOn: '2026-02-01', meters: { HOURS: { on: '2026-02-01', value: '4000' } } },
      meters: { HOURS: { last: { on: '2026-06-29', value: '4260.5' }, since: { on: '2026-05-30', value: '4110.5' } } },
    });
    // 150 h en 30 jours : 5 h par jour ; 10,5 h de trop, soit deux jours pleins plus tôt.
    expect(due).toMatchObject({ state: 'DUE', deciding: 'HOURS', dueOn: '2026-06-27', projected: true });
    expect(due.criteria.map(({ state }) => state)).toEqual(['DUE', 'UPCOMING']);
  });

  it('le premier seuil décide de la date, même si un autre critère est déjà dans son préavis', () => {
    // 1 900 km à 20 km par jour : 95 jours. Le calendrier tombe dans 20 jours, hors de son préavis de 7.
    const due = serviceDue({
      today: '2026-06-30',
      criteria: [km, days],
      baseline: { doneOn: '2025-07-20', meters: { KM: { on: '2025-07-20', value: '100000' } } },
      meters: { KM: { last: { on: '2026-06-30', value: '118100' }, since: { on: '2026-06-20', value: '117900' } } },
    });
    expect(due).toMatchObject({ state: 'SOON', deciding: 'DAYS', dueOn: '2026-07-20', projected: false });
    expect(due.criteria).toMatchObject([{ state: 'SOON', dueOn: '2026-10-03', projected: true }, { state: 'UPCOMING' }]);
  });

  it('un seuil atteint passe avant une date à venir ; deux atteints : le premier, avec l’état le plus grave', () => {
    const both = (doneOn: string, value: string) =>
      serviceDue(input({ criteria: [km, days], baseline: { doneOn, meters: { KM: { on: doneOn, value: '100000' } } },
        meters: { KM: { last: { on: '2026-06-30', value }, since: { on: '2026-06-20', value: '100000' } } } }));
    expect(both('2026-06-01', '125000')).toMatchObject({ state: 'OVERDUE', deciding: 'KM', dueOn: '2026-06-28' });
    // Le calendrier est atteint depuis cinq jours, dans sa tolérance ; les kilomètres depuis deux, au-delà de la leur.
    expect(both('2025-06-25', '125000')).toMatchObject({ state: 'OVERDUE', deciding: 'DAYS', dueOn: '2026-06-25', likelyReached: false });
  });

  it('à état égal, la date la plus proche décide ; sans date, un critère passe après', () => {
    const both = serviceDue(input({ criteria: [days, km] }));
    expect(both).toMatchObject({ state: 'UPCOMING', deciding: 'KM', dueOn: '2026-10-08' });
    // Un compteur immobile ne donne aucune date.
    const still = serviceDue(
      input({
        criteria: [km, days],
        meters: { KM: { last: { on: '2026-06-30', value: '100000' }, since: { on: '2026-04-01', value: '100000' } } },
      }),
    );
    expect(still).toMatchObject({ state: 'UPCOMING', deciding: 'DAYS', dueOn: '2027-01-01', projected: false });
    expect(still.criteria[0]).toMatchObject({ state: 'UPCOMING', dueOn: null, projected: false, usage: null });
  });

  it('sans dernier entretien connu, aucune échéance : jamais un calcul depuis zéro (S-15)', () => {
    const due = serviceDue(input({ criteria: [km, days], baseline: null }));
    expect(due).toMatchObject({ state: 'UNKNOWN', deciding: null, dueOn: null });
    expect(due.criteria.map(({ missing, dueValue }) => [missing, dueValue])).toEqual([
      ['NO_BASELINE', null],
      ['NO_BASELINE', null],
    ]);
  });

  it('un critère qui manque empêche de dire « à venir », mais pas de dire « en retard »', () => {
    const at = (doneOn: string) => serviceDue(input({ criteria: [km, days], baseline: { doneOn, meters: {} } }));
    expect(at('2026-01-01')).toMatchObject({ state: 'UNKNOWN', deciding: 'DAYS', dueOn: '2027-01-01' });
    expect(at('2026-01-01').criteria[0]).toMatchObject({ missing: 'NO_BASELINE_METER' });
    expect(at('2025-01-01')).toMatchObject({ state: 'OVERDUE', deciding: 'DAYS' });
  });

  it('sans aucun relevé depuis l’entretien : l’échéance se dit, pas l’état ; le jour même, il est connu', () => {
    expect(serviceDue(input({ meters: {} }))).toMatchObject({
      state: 'UNKNOWN',
      criteria: [{ missing: 'NO_READING', dueValue: '120000', remaining: null }],
    });
    expect(serviceDue(input({ meters: {}, today: '2026-01-01' }))).toMatchObject({ state: 'UPCOMING' });
    // Des relevés d'avant l'entretien donnent un usage : l'estimation repart du compteur de l'entretien.
    const estimated = serviceDue(
      input({ meters: { KM: { last: { on: '2025-12-31', value: '99900' }, since: { on: '2025-12-01', value: '90900' } } } }),
    );
    expect(estimated).toMatchObject({ state: 'UPCOMING', dueOn: '2026-03-09', likelyReached: true, criteria: [{ unread: true }] });
    expect(serviceDue(input({})).criteria[0]?.unread).toBe(false);
    expect(serviceDue(input({ meters: {}, today: '2026-01-01' })).criteria[0]?.unread).toBe(false);
  });

  it('un relevé ancien : l’usage dit que le seuil est sans doute atteint, l’état reste celui du relevé', () => {
    expect(serviceDue(lastKm('119000', '2026-06-01'))).toMatchObject({ state: 'SOON', likelyReached: true });
    expect(serviceDue(lastKm('119000')).likelyReached).toBe(false);
  });

  it('un relevé postérieur plus petit que le compteur de l’entretien : aucun état annoncé', () => {
    expect(serviceDue(lastKm('99000'))).toMatchObject({ state: 'UNKNOWN', criteria: [{ missing: 'METER_BEHIND' }] });
  });

  it('un relevé d’avant l’entretien, plus grand que son compteur : aucun état annoncé non plus', () => {
    const meters = (last: string, on: string, since: string) => ({ KM: { last: { on, value: last }, since: { on: '2025-12-01', value: since } } });
    expect(serviceDue(input({ meters: meters('170000', '2025-12-31', '160000') }))).toMatchObject({ state: 'UNKNOWN', criteria: [{ missing: 'METER_BEHIND' }] });
    expect(serviceDue(input({ meters: meters('110000', '2026-06-30', '160000') }))).toMatchObject({ criteria: [{ missing: 'METER_BEHIND', current: { value: '160000' } }] });
  });

  it('déjà atteinte par un critère, l’échéance ne se dit pas « sans doute » atteinte', () => {
    const due = serviceDue(input({ ...lastKm('119000', '2026-06-01'), criteria: [km, days], baseline: { doneOn: '2025-06-01', meters: { KM: { on: '2025-06-01', value: '100000' } } } }));
    expect(due).toMatchObject({ state: 'OVERDUE', deciding: 'DAYS', likelyReached: false });
    expect(due.criteria[0]?.likelyReached).toBe(true);
  });

  it('avec un seul relevé après l’entretien, l’usage se mesure depuis l’entretien', () => {
    const due = serviceDue(input({ meters: { KM: { last: { on: '2026-04-11', value: '105000' }, since: null } } }));
    expect(due.criteria[0]).toMatchObject({ usage: { perDay: '50', from: '2026-01-01' }, dueOn: '2027-02-05' });
  });

  it('le jour de l’entretien, le plus grand des deux compteurs compte', () => {
    const due = serviceDue(input({ today: '2026-01-01', meters: { KM: { last: { on: '2026-01-01', value: '100120' }, since: null } } }));
    expect(due.criteria[0]).toMatchObject({ remaining: '19880', current: { value: '100120' } });
  });

  it('garde les décimales exactes et une projection trop lointaine ne donne pas de date', () => {
    const slow = serviceDue(
      input({ meters: { KM: { last: { on: '2026-06-30', value: '100000.3' }, since: { on: '2026-04-01', value: '100000.1' } } } }),
    );
    expect(slow.criteria[0]).toMatchObject({ remaining: '19999.7', dueOn: null, projected: false, usage: { perDay: '0' } });
  });

  it('refuse une valeur illisible au lieu de la lire comme zéro', () => {
    expect(() => serviceDue(input({ criteria: [{ ...km, interval: '0' }] }))).toThrow(RangeError);
    expect(() => serviceDue(input({ criteria: [{ ...km, notice: '' }] }))).toThrow(RangeError);
    expect(() => serviceDue(input({ today: '2026-02-30' }))).toThrow(RangeError);
  });

  it('sans critère, rien n’est annoncé', () => {
    expect(serviceDue(input({ criteria: [] }))).toMatchObject({ state: 'UNKNOWN', deciding: null });
  });
});
