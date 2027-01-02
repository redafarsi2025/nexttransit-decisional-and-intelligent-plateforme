import { isIP } from 'node:net';

export type RouteCategory = 'road' | 'track';
export type RouteScenario = 'urban' | 'interurban' | 'multi_wilaya' | 'track_access' | 'no_route' | 'imprecise_position';
export type ExpectedOutcome = 'routable' | 'not_calculable';
export type ObservationStatus = 'ok' | 'not_calculable' | 'error';

/** Build an HTTP origin for a host process reaching Valhalla through an internal Docker bridge. */
export function internalValhallaOrigin(value: string): string {
  const address = value.trim();
  if (isIP(address) !== 4) {
    throw new Error('L’adresse IPv4 interne du conteneur Valhalla est absente ou invalide.');
  }
  return `http://${address}:8002`;
}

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
  /** Vingt trajets routiers ordinaires : dénominateur du seuil proposé 18/20. */
  routes: BenchmarkRoute[];
  /** Pistes et accès chantier : mesurés et rapportés séparément. */
  tracks: BenchmarkRoute[];
  /** Routes absentes ou positions imprécises : essais de comportement, hors seuil de précision. */
  edgeCases: BenchmarkRoute[];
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
}

export interface EdgeCaseSummary {
  requested: number;
  correctlyNotCalculable: number;
  unexpectedlyCalculated: number;
  failed: number;
}

const roadScenarios: readonly RouteScenario[] = ['urban', 'interurban', 'multi_wilaya'];

export function validateDataset(value: unknown): BenchmarkDataset {
  if (!isRecord(value)) throw new Error('Le jeu de référence doit être un objet JSON.');
  const name = nonBlank(value['name'], 'name');
  const createdAt = validDate(value['createdAt'], 'createdAt');
  const rows = value['routes'];
  if (!Array.isArray(rows) || rows.length !== 20) {
    throw new Error('Le jeu de référence doit contenir exactement vingt trajets routiers ordinaires.');
  }
  const trackRows = value['tracks'];
  if (!Array.isArray(trackRows) || trackRows.length === 0) {
    throw new Error('Au moins une piste doit être décrite séparément.');
  }
  const edgeCaseRows = value['edgeCases'];
  if (!Array.isArray(edgeCaseRows) || edgeCaseRows.length === 0) {
    throw new Error('Au moins un cas limite de route absente ou de position imprécise est requis.');
  }

  const ids = new Set<string>();
  const routes = rows.map((row, index) => readRoute(row, index, ids, 'road', roadScenarios, 'routable'));
  for (const scenario of roadScenarios) {
    if (!routes.some((route) => route.scenario === scenario)) {
      throw new Error(`Les vingt routes doivent couvrir le scénario ${scenario}.`);
    }
  }
  const tracks = trackRows.map((row, index) =>
    readRoute(row, index, ids, 'track', ['track_access'], 'routable'),
  );
  const edgeCases = edgeCaseRows.map((row, index) => {
    if (!isRecord(row)) throw new Error(`Cas limite ${String(index + 1)} : objet invalide.`);
    const category = row['category'];
    if (category !== 'road' && category !== 'track') {
      throw new Error(`Cas limite ${String(index + 1)} : category doit être road ou track.`);
    }
    return readRoute(row, index, ids, category, ['no_route', 'imprecise_position'], 'not_calculable');
  });

  return { name, createdAt, routes, tracks, edgeCases };
}

function readRoute(
  value: unknown,
  index: number,
  ids: Set<string>,
  expectedCategory: RouteCategory,
  allowedScenarios: readonly RouteScenario[],
  expectedOutcome: ExpectedOutcome,
): BenchmarkRoute {
  if (!isRecord(value)) throw new Error(`Trajet ${String(index + 1)} : objet invalide.`);
  const id = nonBlank(value['id'], `routes[${String(index)}].id`);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$/.test(id)) {
    throw new Error(`Trajet ${id} : identifiant neutre invalide.`);
  }
  if (ids.has(id)) throw new Error(`Trajet ${id} : identifiant dupliqué.`);
  ids.add(id);

  const category = value['category'];
  if (category !== expectedCategory) {
    throw new Error(`Trajet ${id} : catégorie attendue ${expectedCategory}.`);
  }
  const scenarioValue = value['scenario'];
  if (typeof scenarioValue !== 'string' || !allowedScenarios.includes(scenarioValue as RouteScenario)) {
    throw new Error(`Trajet ${id} : scénario absent ou incompatible avec sa catégorie.`);
  }
  const scenario = scenarioValue as RouteScenario;
  if (value['expectedOutcome'] !== expectedOutcome) {
    throw new Error(`Trajet ${id} : expectedOutcome doit être ${expectedOutcome} dans ce groupe.`);
  }
  const from = coordinates(value['from'], `Trajet ${id}, départ`);
  const to = coordinates(value['to'], `Trajet ${id}, arrivée`);
  if (!isRecord(value['reference'])) throw new Error(`Trajet ${id} : référence absente.`);
  const reference = value['reference'];
  const distanceKm = expectedOutcome === 'routable'
    ? positiveNumber(reference['distanceKm'], `Trajet ${id}, distance de référence`)
    : null;
  if (expectedOutcome === 'not_calculable' && reference['distanceKm'] !== null) {
    throw new Error(`Trajet ${id} : la référence d'un cas limite doit avoir distanceKm=null.`);
  }
  const source = nonBlank(reference['source'], `Trajet ${id}, source de référence`);
  const method = nonBlank(reference['method'], `Trajet ${id}, méthode de référence`);
  const measuredOn = validDate(reference['measuredOn'], `Trajet ${id}, date de référence`);
  return { id, category: expectedCategory, scenario, expectedOutcome, from, to, reference: { distanceKm, source, method, measuredOn } };
}

export function isValhallaNoRoute(value: {
  errorCode?: unknown;
  tripStatus?: unknown;
  message?: string;
}): boolean {
  const isNoRouteCode = (code: unknown): boolean =>
    code === 170 || code === 171 || code === '170' || code === '171';
  if (isNoRouteCode(value.errorCode) || isNoRouteCode(value.tripStatus)) return true;
  return /no suitable edges near location|no path could be found|no path found|no route found|no matching road|locations are in unconnected regions/i.test(value.message ?? '');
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
  routes: readonly BenchmarkRoute[],
  observations: readonly RouteObservation[],
  category: RouteCategory,
): AccuracySummary {
  const selected = routes.filter((route) => route.category === category && route.expectedOutcome === 'routable');
  const relativeErrors: number[] = [];
  let calculated = 0;
  let notCalculable = 0;
  let failed = 0;
  let withinTenPercent = 0;

  for (const route of selected) {
    const routeObservations = observations.filter((one) => one.routeId === route.id);
    const distances = routeObservations.flatMap((one) =>
      one.status === 'ok' && one.distanceKm !== null ? [one.distanceKm] : [],
    );
    const routeDistance = median(distances);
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
    requested: selected.length,
    calculated,
    notCalculable,
    failed,
    medianAbsoluteRelativeErrorPercent: median(relativeErrors),
    withinTenPercent,
  };
}

export function edgeCaseSummary(
  routes: readonly BenchmarkRoute[],
  observations: readonly RouteObservation[],
): EdgeCaseSummary {
  let correctlyNotCalculable = 0;
  let unexpectedlyCalculated = 0;
  let failed = 0;
  for (const route of routes) {
    const routeObservations = observations.filter((one) => one.routeId === route.id);
    const calculated = routeObservations.some((one) => one.status === 'ok' && one.distanceKm !== null);
    if (calculated) unexpectedlyCalculated += 1;
    else if (routeObservations.length > 0 && routeObservations.every((one) => one.status === 'not_calculable')) correctlyNotCalculable += 1;
    else failed += 1;
  }
  return { requested: routes.length, correctlyNotCalculable, unexpectedlyCalculated, failed };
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
