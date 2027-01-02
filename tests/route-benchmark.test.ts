import { describe, expect, it } from 'vitest';
import {
  accuracySummary,
  edgeCaseSummary,
  isValhallaNoRoute,
  internalValhallaOrigin,
  percentile,
  timingSummary,
  validateDataset,
  type BenchmarkDataset,
  type RouteObservation,
} from '../tools/route-benchmark-core.ts';

function sampleDataset(): BenchmarkDataset {
  const routes = validateDataset({
    name: 'algeria-public-reference',
    createdAt: '2027-01-01',
    routes: Array.from({ length: 20 }, (_, index) => ({
      id: `road-${String(index + 1).padStart(2, '0')}`,
      category: 'road',
      scenario: index === 0 ? 'urban' : index === 2 ? 'multi_wilaya' : 'interurban',
      expectedOutcome: 'routable',
      from: { lat: 36.7, lon: 3.05 + index / 100 },
      to: { lat: 36.8, lon: 3.15 + index / 100 },
      reference: {
        distanceKm: 12,
        source: 'measured-public-reference',
        method: 'documented-independent-measurement',
        measuredOn: '2027-01-01',
      },
    })),
    tracks: [{
      id: 'track-01',
      category: 'track',
      scenario: 'track_access',
      expectedOutcome: 'routable',
      from: { lat: 36.7, lon: 3.05 },
      to: { lat: 36.8, lon: 3.15 },
      reference: {
        distanceKm: 4.5,
        source: 'measured-public-reference',
        method: 'documented-independent-measurement',
        measuredOn: '2027-01-01',
      },
    }],
    edgeCases: [{
      id: 'edge-no-route-01',
      category: 'road',
      scenario: 'no_route',
      expectedOutcome: 'not_calculable',
      from: { lat: 36.7, lon: 3.05 },
      to: { lat: 36.8, lon: 3.15 },
      reference: {
        distanceKm: null,
        source: 'documented-absence-of-public-road-access',
        method: 'independent-map-and-field-review',
        measuredOn: '2027-01-01',
      },
    }],
  });
  return routes;
}

describe('accès au conteneur Valhalla sur le réseau interne', () => {
  it('construit une origine HTTP depuis une IPv4 privée du conteneur', () => {
    expect(internalValhallaOrigin('172.22.0.2')).toBe('http://172.22.0.2:8002');
  });

  it('refuse une adresse absente ou invalide', () => {
    expect(() => internalValhallaOrigin('')).toThrow('IPv4 interne');
    expect(() => internalValhallaOrigin('not-an-ip')).toThrow('IPv4 interne');
    expect(() => internalValhallaOrigin('2001:db8::1')).toThrow('IPv4 interne');
  });
});

describe('classification des réponses Valhalla', () => {
  it('recognizes no-route codes 170 and 171 and their messages', () => {
    expect(isValhallaNoRoute({ errorCode: 170 })).toBe(true);
    expect(isValhallaNoRoute({ errorCode: 171 })).toBe(true);
    expect(isValhallaNoRoute({ tripStatus: 171 })).toBe(true);
    expect(isValhallaNoRoute({ message: 'No suitable edges near location' })).toBe(true);
    expect(isValhallaNoRoute({ message: 'Locations are in unconnected regions' })).toBe(true);
  });

  it('does not classify malformed input or internal failures as missing roads', () => {
    expect(isValhallaNoRoute({ errorCode: 400, message: 'Failed to parse json request' })).toBe(false);
    expect(isValhallaNoRoute({ errorCode: 199, message: 'Unknown graph error' })).toBe(false);
    expect(isValhallaNoRoute({ message: 'No costing method found for auto' })).toBe(false);
  });
});

describe('jeu de référence Valhalla 3.39', () => {
  it('requires exactly twenty ordinary roads and the three road scenarios', () => {
    const dataset = sampleDataset();
    expect(dataset.routes).toHaveLength(20);
    const incomplete = {
      name: 'test',
      createdAt: '2027-01-01',
      routes: dataset.routes.slice(0, 19),
      tracks: dataset.tracks,
      edgeCases: dataset.edgeCases,
    };
    expect(() => validateDataset(incomplete)).toThrow('exactement vingt');
    const missingScenario = structuredClone(dataset);
    const urbana = missingScenario.routes[0];
    if (!urbana) throw new Error('Fixture route absente.');
    urbana.scenario = 'interurban';
    expect(() => validateDataset(missingScenario)).toThrow('scénario urban');
  });

  it('requires tracks and non-routable edge cases in separate groups', () => {
    const dataset = sampleDataset();
    expect(dataset.tracks).toHaveLength(1);
    expect(dataset.edgeCases).toHaveLength(1);
    const noTracks = { ...dataset, tracks: [] };
    expect(() => validateDataset(noTracks)).toThrow('piste');
    const noEdgeCases = { ...dataset, edgeCases: [] };
    expect(() => validateDataset(noEdgeCases)).toThrow('cas limite');
  });

  it('rejects duplicate ids and coordinates outside the geographic range', () => {
    const valid = sampleDataset();
    const duplicate = structuredClone(valid);
    const first = duplicate.routes[0];
    const second = duplicate.routes[1];
    if (!first || !second) throw new Error('Fixtures routiers absents.');
    first.id = second.id;
    expect(() => validateDataset(duplicate)).toThrow('dupliqué');
    const invalidCoordinate = structuredClone(valid);
    const route = invalidCoordinate.routes[0];
    if (!route) throw new Error('Fixture route absente.');
    route.from.lat = 91;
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

  it('preserves the full 20-road denominator when one reference route is not calculated', () => {
    const dataset = sampleDataset();
    const observations: RouteObservation[] = dataset.routes.flatMap<RouteObservation>((route, index) => {
      if (index === 17) {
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
    const result = accuracySummary(dataset.routes, observations, 'road');
    expect(result).toMatchObject({
      requested: 20,
      calculated: 19,
      notCalculable: 1,
      failed: 0,
      withinTenPercent: 18,
    });
    expect(result.medianAbsoluteRelativeErrorPercent).toBeCloseTo(5, 8);
  });

  it('evaluates tracks separately and checks edge-case behavior without mixing denominators', () => {
    const dataset = sampleDataset();
    const track = dataset.tracks[0];
    const edgeCase = dataset.edgeCases[0];
    if (!track || !edgeCase) throw new Error('Fixtures de piste ou de cas limite absents.');
    const trackObservation: RouteObservation = {
      routeId: track.id,
      round: 1,
      status: 'ok',
      distanceKm: 5,
      latencyMs: 60,
    };
    const edgeObservation: RouteObservation = {
      routeId: edgeCase.id,
      round: 1,
      status: 'not_calculable',
      distanceKm: null,
      latencyMs: 55,
    };
    expect(accuracySummary(dataset.routes, [trackObservation], 'road').requested).toBe(20);
    expect(accuracySummary(dataset.tracks, [trackObservation], 'track')).toMatchObject({
      requested: 1,
      calculated: 1,
      failed: 0,
    });
    expect(edgeCaseSummary(dataset.edgeCases, [edgeObservation])).toEqual({
      requested: 1,
      correctlyNotCalculable: 1,
      unexpectedlyCalculated: 0,
      failed: 0,
    });
    expect(edgeCaseSummary(dataset.edgeCases, [{ ...edgeObservation, status: 'ok', distanceKm: 2 }]).unexpectedlyCalculated).toBe(1);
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
