import { describe, expect, it } from 'vitest';
import {
  accuracySummary,
  percentile,
  timingSummary,
  validateDataset,
  type BenchmarkDataset,
  type RouteObservation,
} from '../tools/route-benchmark-core.ts';

function sampleDataset(): BenchmarkDataset {
  return validateDataset({
    name: 'algeria-public-reference',
    createdAt: '2027-01-01',
    routes: Array.from({ length: 20 }, (_, index) => {
      const isTrack = index === 19;
      const isNoRoute = index === 18;
      const scenario = index === 0
        ? 'urban'
        : index === 2
          ? 'multi_wilaya'
          : isTrack
            ? 'track_access'
            : isNoRoute
              ? 'no_route'
              : 'interurban';
      return {
        id: `route-${String(index + 1).padStart(2, '0')}`,
        category: isTrack ? 'track' : 'road',
        scenario,
        expectedOutcome: isNoRoute ? 'not_calculable' : 'routable',
        from: { lat: 36.7, lon: 3.05 + index / 100 },
        to: { lat: 36.8, lon: 3.15 + index / 100 },
        reference: {
          distanceKm: isNoRoute ? null : 12,
          source: 'measured-public-reference',
          method: 'documented-independent-measurement',
          measuredOn: '2027-01-01',
        },
      };
    }),
  });
}

describe('jeu de référence Valhalla 3.39', () => {
  it('requires twenty routes and the scenario coverage in the fiche 3.39', () => {
    const dataset = sampleDataset();
    expect(dataset.routes).toHaveLength(20);
    const incomplete = {
      name: 'test',
      createdAt: '2027-01-01',
      routes: dataset.routes.slice(0, 19),
    };
    expect(() => validateDataset(incomplete)).toThrow('exactement vingt');
    const missingScenario = structuredClone(dataset);
    const urbana = missingScenario.routes[0];
    if (!urbana) throw new Error('Fixture route absente.');
    urbana.scenario = 'interurban';
    expect(() => validateDataset(missingScenario)).toThrow('scénario urban');
  });

  it('rejects duplicate ids and coordinates outside the geographic range', () => {
    const valid = sampleDataset();
    const duplicate = { ...valid, routes: [...valid.routes.slice(0, 19), valid.routes[0]] };
    expect(() => validateDataset(duplicate)).toThrow('dupliqué');
    const invalidCoordinate = structuredClone(valid);
    const first = invalidCoordinate.routes[0];
    if (!first) throw new Error('Fixture route absente.');
    first.from.lat = 91;
    expect(() => validateDataset(invalidCoordinate)).toThrow('hors limites');
  });

  it('rejects impossible reference dates and missing measurement provenance', () => {
    const invalidDate = structuredClone(sampleDataset());
    const first = invalidDate.routes[0];
    if (!first) throw new Error('Fixture route absente.');
    first.reference.measuredOn = '2027-02-30';
    expect(() => validateDataset(invalidDate)).toThrow('date attendue');
    const missingSource = structuredClone(sampleDataset());
    const another = missingSource.routes[0];
    if (!another) throw new Error('Fixture route absente.');
    another.reference.source = '   ';
    expect(() => validateDataset(missingSource)).toThrow('source de référence');
  });

  it('keeps an expected but uncalculable road route in the accuracy denominator', () => {
    const dataset = sampleDataset();
    const observations: RouteObservation[] = dataset.routes
      .filter(({ category }) => category === 'road')
      .flatMap((route, index) => {
        if (route.expectedOutcome === 'not_calculable' || index === 17) {
          return [{ routeId: route.id, round: 1, status: 'not_calculable', distanceKm: null, latencyMs: 80 }];
        }
        const distance = index === 16 ? 14 : 12.6;
        return [1, 2, 3].map((round) => ({
          routeId: route.id,
          round,
          status: 'ok' as const,
          distanceKm: distance,
          latencyMs: 40 + round,
        }));
      });
    const result = accuracySummary(dataset, observations, 'road');
    expect(result).toMatchObject({
      requested: 18,
      calculated: 17,
      notCalculable: 1,
      failed: 0,
      withinTenPercent: 16,
      specialCasesRequested: 1,
      specialCasesCorrectlyNotCalculable: 1,
      specialCasesUnexpectedlyCalculated: 0,
      specialCasesFailed: 0,
    });
    expect(result.medianAbsoluteRelativeErrorPercent).toBeCloseTo(5, 8);
  });

  it('separates tracks from ordinary roads and checks expected unrouteable cases', () => {
    const dataset = sampleDataset();
    const trackRoute = dataset.routes[19];
    if (!trackRoute) throw new Error('Trajet piste absent.');
    const observation: RouteObservation = {
      routeId: trackRoute.id,
      round: 1,
      status: 'ok',
      distanceKm: 15,
      latencyMs: 60,
    };
    expect(accuracySummary(dataset, [observation], 'road').requested).toBe(18);
    expect(accuracySummary(dataset, [observation], 'track')).toMatchObject({
      requested: 1,
      specialCasesRequested: 0,
      calculated: 1,
    });
  });

  it('computes nearest-rank p50 and p95 without inventing a value for an empty sample', () => {
    expect(percentile([], 0.95)).toBeNull();
    expect(percentile([10, 30, 20, 40], 0.5)).toBe(20);
    const result = timingSummary([
      { routeId: 'a', round: 1, status: 'ok', distanceKm: 1, latencyMs: 10 },
      { routeId: 'b', round: 1, status: 'not_calculable', distanceKm: null, latencyMs: 30 },
      { routeId: 'c', round: 1, status: 'ok', distanceKm: 3, latencyMs: 20 },
    ]);
    expect(result).toEqual({ samples: 3, p50Ms: 20, p95Ms: 30, maxMs: 30 });
  });
});
