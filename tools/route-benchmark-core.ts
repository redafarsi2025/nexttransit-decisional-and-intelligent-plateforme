export type RouteCategory = 'road' | 'track';
export type RouteScenario = 'urban' | 'interurban' | 'multi_wilaya' | 'track_access' | 'no_route' | 'imprecise_position';
export type ExpectedOutcome = 'routable' | 'not_calculable';
export type ObservationStatus = 'ok' | 'not_calculable' | 'error';

export interface BenchmarkRoute {
  id: string;
  category: RouteCategory;
  scenario: RouteScenario;
  expectedOutcome: ExpectedOutcome;
  from: { lat: number; lon: number };
  to: { lat: number; lon: number };
  reference: {
    distanceKm: number | null;
    source: string;
    method: string;
    measuredOn: string;
  };
}

export interface BenchmarkDataset {
  name: string;
  createdAt: string;
  routes: BenchmarkRoute[];
}

export interface RouteObservation {
  routeId: string;
  round: number;
  status: ObservationStatus;
  distanceKm: number | null;
  latencyMs: number;
  errorCode?: string;
}

export interface AccuracySummary {
  category: RouteCategory;
  requested: number;
  calculated: number;
  notCalculable: number;
  failed: number;
  medianAbsoluteRelativeErrorPercent: number | null;
  withinTenPercent: number;
  specialCasesRequested: number;
  specialCasesCorrectlyNotCalculable: number;
  specialCasesUnexpectedlyCalculated: number;
  specialCasesFailed: number;
}

const scenarios: readonly RouteScenario[] = [
  'urban',
  'interurban',
  'multi_wilaya',
  'track_access',
  'no_route',
  'imprecise_position',
];

export function validateDataset(value: unknown): BenchmarkDataset {
  if (!isRecord(value)) throw new Error('Le jeu de référence doit être un objet JSON.');
  const name = nonBlank(value['name'], 'name');
  const createdAt = validDate(value['createdAt'], 'createdAt');
  const rows = value['routes'];
  if (!Array.isArray(rows) || rows.length !== 20) {
    throw new Error('Le jeu de référence doit contenir exactement vingt trajets.');
  }

  const ids = new Set<string>();
  const routes = rows.map((row, index): BenchmarkRoute => {
    if (!isRecord(row)) throw new Error(`Trajet ${index + 1} : objet invalide.`);
    const id = nonBlank(row['id'], `routes[${index}].id`);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$/.test(id)) {
      throw new Error(`Trajet ${id} : identifiant neutre invalide.`);
    }
    if (ids.has(id)) throw new Error(`Trajet ${id} : identifiant dupliqué.`);
    ids.add(id);

    const category = row['category'];
    if (category !== 'road' && category !== 'track') {
      throw new Error(`Trajet ${id} : category doit être "road" ou "track".`);
    }
    const scenarioValue = row['scenario'];
    if (typeof scenarioValue !== 'string' || !scenarios.includes(scenarioValue as RouteScenario)) {
      throw new Error(`Trajet ${id} : scénario absent ou inconnu.`);
    }
    const scenario = scenarioValue as RouteScenario;
    if (scenario === 'track_access' && category !== 'track') {
      throw new Error(`Trajet ${id} : un accès chantier doit être classé track.`);
    }
    const expectedOutcome = row['expectedOutcome'];
    if (expectedOutcome !== 'routable' && expectedOutcome !== 'not_calculable') {
      throw new Error(`Trajet ${id} : expectedOutcome invalide.`);
    }
    if (scenario === 'no_route' && expectedOutcome !== 'not_calculable') {
      throw new Error(`Trajet ${id} : le scénario no_route doit attendre not_calculable.`);
    }
    const from = coordinates(row['from'], `Trajet ${id}, départ`);
    const to = coordinates(row['to'], `Trajet ${id}, arrivée`);
    if (!isRecord(row['reference'])) throw new Error(`Trajet ${id} : référence absente.`);
    const reference = row['reference'];
    const distanceKm = expectedOutcome === 'routable'
      ? positiveNumber(reference['distanceKm'], `Trajet ${id}, distance de référence`)
      : null;
    if (expectedOutcome === 'not_calculable' && reference['distanceKm'] !== null) {
      throw new Error(`Trajet ${id} : la référence d'un trajet non calculable doit avoir distanceKm=null.`);
    }
    const source = nonBlank(reference['source'], `Trajet ${id}, source de référence`);
    const method = nonBlank(reference['method'], `Trajet ${id}, méthode de référence`);
    const measuredOn = validDate(reference['measuredOn'], `Trajet ${id}, date de référence`);

    return { id, category, scenario, expectedOutcome, from, to, reference: { distanceKm, source, method, measuredOn } };
  });

  const requiredScenarios: readonly RouteScenario[] = ['urban', 'interurban', 'multi_wilaya', 'track_access'];
  for (const scenario of requiredScenarios) {
    if (!routes.some((route) => route.scenario === scenario)) {
      throw new Error(`Le jeu doit couvrir le scénario ${scenario}.`);
    }
  }
  if (!routes.some((route) => route.scenario === 'no_route' || route.scenario === 'imprecise_position')) {
    throw new Error('Le jeu doit inclure un cas de route absente ou de position imprécise.');
  }
  if (!routes.some(({ category }) => category === 'road')) {
    throw new Error('Au moins un trajet routier ordinaire est requis.');
  }
  return { name, createdAt, routes };
}

export function percentile(values: readonly number[], fraction: number): number | null {
  if (values.length === 0) return null;
  if (fraction < 0 || fraction > 1) throw new Error('Le percentile doit être compris entre 0 et 1.');
  const ordered = [...values].sort((left, right) => left - right);
  const rank = Math.max(1, Math.ceil(fraction * ordered.length));
  return ordered[rank - 1] ?? null;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const ordered = [...values].sort((left, right) => left - right);
  const middle = Math.floor(ordered.length / 2);
  if (ordered.length % 2 === 1) return ordered[middle] ?? null;
  const before = ordered[middle - 1];
  const after = ordered[middle];
  return before === undefined || after === undefined ? null : (before + after) / 2;
}

export function accuracySummary(
  dataset: BenchmarkDataset,
  observations: readonly RouteObservation[],
  category: RouteCategory,
): AccuracySummary {
  const routes = dataset.routes.filter((route) => route.category === category);
  const relativeErrors: number[] = [];
  let calculated = 0;
  let notCalculable = 0;
  let failed = 0;
  let withinTenPercent = 0;
  let specialCasesCorrectlyNotCalculable = 0;
  let specialCasesUnexpectedlyCalculated = 0;
  let specialCasesFailed = 0;

  for (const route of routes) {
    const routeObservations = observations.filter((one) => one.routeId === route.id);
    const readings = routeObservations.filter((one) => one.status === 'ok' && one.distanceKm !== null);
    const distances = readings.flatMap((one) => one.distanceKm === null ? [] : [one.distanceKm]);
    const routeDistance = median(distances);

    if (route.expectedOutcome === 'not_calculable') {
      if (routeDistance !== null) specialCasesUnexpectedlyCalculated += 1;
      else if (routeObservations.length > 0 && routeObservations.every((one) => one.status === 'not_calculable')) specialCasesCorrectlyNotCalculable += 1;
      else specialCasesFailed += 1;
      continue;
    }

    if (routeDistance === null) {
      if (routeObservations.length > 0 && routeObservations.every((one) => one.status === 'not_calculable')) notCalculable += 1;
      else failed += 1;
      continue;
    }
    calculated += 1;
    const referenceDistance = route.reference.distanceKm;
    if (referenceDistance === null) throw new Error(`Trajet ${route.id} sans distance de référence routable.`);
    const error = (Math.abs(routeDistance - referenceDistance) / referenceDistance) * 100;
    relativeErrors.push(error);
    if (error < 10) withinTenPercent += 1;
  }

  return {
    category,
    requested: routes.filter((route) => route.expectedOutcome === 'routable').length,
    calculated,
    notCalculable,
    failed,
    medianAbsoluteRelativeErrorPercent: median(relativeErrors),
    withinTenPercent,
    specialCasesRequested: routes.filter((route) => route.expectedOutcome === 'not_calculable').length,
    specialCasesCorrectlyNotCalculable,
    specialCasesUnexpectedlyCalculated,
    specialCasesFailed,
  };
}

export function timingSummary(observations: readonly RouteObservation[]) {
  const values = observations.map(({ latencyMs }) => latencyMs);
  return {
    samples: values.length,
    p50Ms: percentile(values, 0.5),
    p95Ms: percentile(values, 0.95),
    maxMs: values.length === 0 ? null : Math.max(...values),
  };
}

function coordinates(value: unknown, label: string): { lat: number; lon: number } {
  if (!isRecord(value)) throw new Error(`${label} : coordonnées absentes.`);
  const lat = finiteNumber(value['lat'], `${label}, latitude`);
  const lon = finiteNumber(value['lon'], `${label}, longitude`);
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new Error(`${label} : coordonnées hors limites.`);
  }
  return { lat, lon };
}

function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label} : nombre invalide.`);
  return value;
}

function positiveNumber(value: unknown, label: string): number {
  const number = finiteNumber(value, label);
  if (number <= 0) throw new Error(`${label} : la valeur doit être positive.`);
  return number;
}

function nonBlank(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${label} : texte obligatoire.`);
  return value.trim();
}

function validDate(value: unknown, label: string): string {
  const text = nonBlank(value, label);
  const parsed = new Date(`${text}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) {
    throw new Error(`${label} : date attendue au format AAAA-MM-JJ.`);
  }
  return text;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
