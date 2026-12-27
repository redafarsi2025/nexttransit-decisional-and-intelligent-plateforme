// FL-01 et FL-02 : jeux de référence calculés à la main (§16.1). Parc fictif.
import { describe, expect, it } from 'vitest';
import { fleetAvailability, type Stop, type TrackedAsset } from './availability.js';

const hour = 3_600_000;
const day = 24 * hour;
/** Décembre 2026 à l'heure d'Alger (UTC+1), dix jours : du 1er à 00 h au 11 à 00 h. */
const at = (date: number, hours = 0) => new Date(Date.UTC(2026, 11, date, hours - 1)).toISOString();
const period = { from: at(1), to: at(11) };

const breakdown = (startedAt: string, endedAt: string | null): Stop => ({ startedAt, endedAt, plannedEndAt: null });
const slot = (startedAt: string, plannedEndAt: string, endedAt: string | null): Stop => ({ startedAt, plannedEndAt, endedAt });
const asset = (id: string, stops: Stop[] = [], more: Partial<TrackedAsset> = {}): TrackedAsset => ({
  id,
  activatedAt: at(-30),
  retiredAt: null,
  lastInformationAt: at(5),
  stops,
  ...more,
});
const one = (tracked: TrackedAsset, over = period) => {
  const [result] = fleetAvailability({ period: over, assets: [tracked] }).assets;
  if (result?.status !== 'MEASURED') throw new Error(`actif ${String(result?.status)}`);
  return { ...result.totals, stateAtEnd: result.stateAtEnd };
};

describe('un actif', () => {
  it('sans arrêt : disponible toute la période', () => {
    expect(one(asset('A'))).toEqual({
      tracked: 10 * day,
      available: 10 * day,
      planned: 0,
      unplanned: 0,
      unplannedStops: 0,
      rate: '100.0',
      stateAtEnd: 'AVAILABLE',
    });
  });

  it('une journée partielle se compte en heures (ARB-38)', () => {
    // 10 jours = 240 h ; panne de 8 h à 14 h = 6 h ; 234 / 240 = 97,5 %.
    expect(one(asset('A', [breakdown(at(3, 8), at(3, 14))]))).toMatchObject({
      unplanned: 6 * hour,
      available: 234 * hour,
      rate: '97.5',
      unplannedStops: 1,
    });
  });

  it("un arrêt planifié fini à l'heure reste planifié", () => {
    expect(one(asset('A', [slot(at(2), at(4), at(3, 12))]))).toMatchObject({
      planned: 36 * hour,
      unplanned: 0,
      unplannedStops: 0,
      rate: '85.0',
    });
  });

  it('un arrêt planifié qui déborde devient non planifié à partir de sa fin prévue (O-03)', () => {
    // Prévu du 2 au 4, fini le 5 : 2 jours planifiés, 1 non planifié ; 7 / 10.
    expect(one(asset('A', [slot(at(2), at(4), at(5))]))).toMatchObject({
      planned: 2 * day,
      unplanned: day,
      unplannedStops: 1,
      rate: '70.0',
    });
  });

  it("à l'instant exact de la fin prévue, l'arrêt encore ouvert est non planifié, sans durée", () => {
    const result = one(asset('A', [slot(at(9), at(11), null)]));
    expect(result).toMatchObject({ planned: 2 * day, unplanned: 0, unplannedStops: 0, stateAtEnd: 'UNPLANNED' });
    expect(one(asset('A', [slot(at(9), at(12), null)])).stateAtEnd).toBe('PLANNED');
  });

  it('un débordement commencé avant la période compte en entier comme non planifié', () => {
    expect(one(asset('A', [slot(at(-10), at(-5), at(2))]))).toMatchObject({ planned: 0, unplanned: day, unplannedStops: 1 });
  });

  it('une panne ouverte court jusqu’à la fin de la période, celle d’avant s’y coupe', () => {
    const result = one(asset('A', [breakdown(at(-3), at(2)), breakdown(at(10), null)]));
    expect(result).toMatchObject({ unplanned: 2 * day, unplannedStops: 2, stateAtEnd: 'UNPLANNED', rate: '80.0' });
  });

  it('une panne finie avant ou commencée après la période ne compte pas', () => {
    const later = [breakdown(at(-3), at(1)), breakdown(at(11), at(12))];
    // La fin de la période est exclue : la panne du 11 à minuit n'est pas l'état du 10 au soir.
    expect(one(asset('A', later))).toMatchObject({ unplanned: 0, unplannedStops: 0, rate: '100.0', stateAtEnd: 'AVAILABLE' });
  });

  it("rien n'est compté avant l'activation ni après la sortie", () => {
    // Activé le 6, sorti le 9 : 3 jours suivis ; panne du 5 au 7, dont un jour suivi.
    const short = asset('A', [breakdown(at(5), at(7))], { activatedAt: at(6), retiredAt: at(9) });
    expect(one(short)).toMatchObject({ tracked: 3 * day, unplanned: day, rate: '66.6', stateAtEnd: null });
  });

  it("le taux s'arrondit vers le bas : 100,0 veut dire aucun arrêt", () => {
    expect(one(asset('A', [breakdown(at(3), at(3, 0).replace('.000Z', '.001Z'))])).rate).toBe('99.9');
  });
});

describe('ce qui ne se mesure pas', () => {
  const statusOf = (tracked: TrackedAsset) => fleetAvailability({ period, assets: [tracked] }).assets[0]?.status;

  it('sans aucun fait dans la période, un actif est inconnu, pas disponible (§11.6)', () => {
    expect(statusOf(asset('A', [], { lastInformationAt: null }))).toBe('UNKNOWN');
    expect(statusOf(asset('A', [], { lastInformationAt: at(0, 23) }))).toBe('UNKNOWN');
    expect(statusOf(asset('A', [], { lastInformationAt: at(1) }))).toBe('MEASURED');
  });

  it("un fait d'avant l'activation ne dit rien du temps suivi", () => {
    const activated = { activatedAt: at(6), lastInformationAt: at(5) };
    expect(statusOf(asset('A', [], activated))).toBe('UNKNOWN');
    expect(statusOf(asset('A', [breakdown(at(3), at(5))], activated))).toBe('UNKNOWN');
    expect(statusOf(asset('A', [], { ...activated, lastInformationAt: at(6) }))).toBe('MEASURED');
    expect(statusOf(asset('A', [breakdown(at(3), at(7))], activated))).toBe('MEASURED');
  });

  it('un arrêt en cours pendant la période est un fait', () => {
    expect(statusOf(asset('A', [breakdown(at(-20), null)], { lastInformationAt: at(-20) }))).toBe('MEASURED');
    expect(statusOf(asset('A', [breakdown(at(-20), at(1))], { lastInformationAt: null }))).toBe('UNKNOWN');
  });

  it('un brouillon, un actif activé après ou sorti avant la période ne comptent pas', () => {
    expect(statusOf(asset('A', [], { activatedAt: null }))).toBe('NOT_TRACKED');
    expect(statusOf(asset('A', [], { activatedAt: at(11) }))).toBe('NOT_TRACKED');
    expect(statusOf(asset('A', [], { retiredAt: at(1) }))).toBe('NOT_TRACKED');
  });

  it('des arrêts qui se contredisent sont refusés, jamais additionnés', () => {
    expect(() => one(asset('A', [breakdown(at(2), at(5)), breakdown(at(4), at(6))]))).toThrow(RangeError);
    expect(() => one(asset('A', [breakdown(at(2), null), breakdown(at(4), at(6))]))).toThrow(RangeError);
    expect(() => one(asset('A', [breakdown(at(5), at(2))]))).toThrow(RangeError);
    expect(() => fleetAvailability({ period: { from: period.to, to: period.from }, assets: [] })).toThrow(RangeError);
  });
});

describe('le parc', () => {
  it('pondère chaque actif par son temps suivi et laisse les inconnus de côté', () => {
    const result = fleetAvailability({
      period,
      assets: [
        asset('A'),
        asset('B', [breakdown(at(1), at(5))]),
        asset('C', [slot(at(9, 0), at(12), null)], { activatedAt: at(9) }),
        asset('D', [], { lastInformationAt: null }),
        asset('E', [], { activatedAt: null }),
      ],
    });
    // 10 + 10 + 2 = 22 jours suivis ; 4 non planifiés, 2 planifiés ; 16 / 22 = 72,72… %.
    expect(result.fleet).toEqual({
      tracked: 22 * day,
      available: 16 * day,
      planned: 2 * day,
      unplanned: 4 * day,
      unplannedStops: 1,
      rate: '72.7',
    });
    expect(result.unknown).toBe(10 * day);
    expect(result.formula).toEqual({ id: 'FL-01', version: 3 });
  });

  it('sans rien de mesuré, aucun taux : jamais zéro ni cent', () => {
    expect(fleetAvailability({ period, assets: [] }).fleet.rate).toBeNull();
    expect(fleetAvailability({ period, assets: [asset('A', [], { lastInformationAt: null })] }).fleet.rate).toBeNull();
  });
});

it('un actif transféré : un séjour par site, et un arrêt à cheval ne fait qu’un dans le total', () => {
  const stops = [breakdown(at(3), at(6))];
  const { assets, fleet } = fleetAvailability({
    period,
    assets: [asset('A', stops, { retiredAt: at(5) }), asset('A', stops, { activatedAt: at(5) })],
  });
  expect(assets).toMatchObject([
    { totals: { tracked: 4 * day, unplanned: 2 * day, unplannedStops: 1 } },
    { totals: { tracked: 6 * day, unplanned: day, unplannedStops: 1 } },
  ]);
  expect(fleet).toMatchObject({ tracked: 10 * day, unplanned: 3 * day, unplannedStops: 1, rate: '70.0' });
});
