export type RouteCategory = 'road' | 'track';
export type ObservationStatus = 'ok' | 'not_calculable' | 'error';

export interface BenchmarkRoute {
  id: string;
  category: RouteCategory;
  from: { lat: number; lon: number };
  to: { lat: number; lon: number };
  reference: {
    distanceKm: number;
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
}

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
    const from = coordinates(row['from'], `Trajet ${id}, départ`);
    const to = coordinates(row['to'], `Trajet ${id}, arrivée`);
    if (!isRecord(row['reference'])) throw new Error(`Trajet ${id} : référence absente.`);
    const reference = row['reference'];
    const distanceKm = positiveNumber(reference['distanceKm'], `Trajet ${id}, distance de référence`);
    const source = nonBlank(reference['source'], `Trajet ${id}, source de référence`);
    const method = nonBlank(reference['method'], `Trajet ${id}, méthode de référence`);
    const measuredOn = validDate(reference['measuredOn'], `Trajet ${id}, date de référence`);

    return { id, category, from, to, reference: { distanceKm, source, method, measuredOn } };
  });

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

  for (const route of routes) {
    const readings = observations.filter((one) => one.routeId === route.id && one.status === 'ok');
    const distances = readings.flatMap((one) => one.distanceKm === null ? [] : [one.distanceKm]);
    const routeDistance = median(distances);
    if (routeDistance === null) {
      const statuses = observations.filter((one) => one.routeId === route.id).map(({ status }) => status);
      if (statuses.includes('error')) failed += 1;
      else notCalculable += 1;
      continue;
    }
    calculated += 1;
    const error = (Math.abs(routeDistance - route.reference.distanceKm) / route.reference.distanceKm) * 100;
    relativeErrors.push(error);
    if (error < 10) withinTenPercent += 1;
  }

  return {
    category,
    requested: routes.length,
    calculated,
    notCalculable,
    failed,
    medianAbsoluteRelativeErrorPercent: median(relativeErrors),
    // Le dénominateur conserve les trajets non calculables : ils ne deviennent jamais des réussites.
    withinTenPercent,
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
