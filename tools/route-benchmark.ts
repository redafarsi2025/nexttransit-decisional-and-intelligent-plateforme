import { createHash, randomUUID } from 'node:crypto';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import {
  chmodSync,
  createReadStream,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { freemem, loadavg, platform, release, tmpdir, totalmem } from 'node:os';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  accuracySummary,
  edgeCaseSummary,
  timingSummary,
  validateDataset,
  type BenchmarkRoute,
  type RouteObservation,
} from './route-benchmark-core.ts';

interface Options {
  dataDirectory: string;
  configFile: string;
  routesFile: string;
  image: string;
  osmDate: string;
  rounds: number;
  output: string;
}

interface ResourceSample {
  cpuPercent: number;
  memoryBytes: number | null;
}

function optionsOf(args: string[]): Options {
  const values = new Map<string, string>();
  const input = args[0] === '--' ? args.slice(1) : args;
  for (let index = 0; index < input.length; index += 2) {
    const key = input[index];
    const value = input[index + 1];
    if (!key?.startsWith('--') || !value || value.startsWith('--')) {
      throw new Error('Arguments attendus : --data, --config, --routes, --image, --osm-date ; --rounds et --output sont facultatifs.');
    }
    if (!['--data', '--config', '--routes', '--image', '--osm-date', '--rounds', '--output'].includes(key)) {
      throw new Error(`Option inconnue : ${key}`);
    }
    if (values.has(key)) throw new Error(`Argument répété : ${key}`);
    values.set(key, value);
  }
  const required = (name: string) => {
    const value = values.get(name);
    if (!value) throw new Error(`Argument obligatoire absent : ${name}`);
    return value;
  };
  const rounds = Number(values.get('--rounds') ?? '3');
  if (!Number.isSafeInteger(rounds) || rounds < 2 || rounds > 10) {
    throw new Error('--rounds doit être un entier compris entre 2 et 10.');
  }
  const image = required('--image');
  if (!/@sha256:[a-f0-9]{64}$/.test(image)) throw new Error('--image doit être épinglée par digest SHA-256.');
  const osmDate = required('--osm-date');
  const parsedOsmDate = new Date(`${osmDate}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(osmDate) || Number.isNaN(parsedOsmDate.getTime()) || parsedOsmDate.toISOString().slice(0, 10) !== osmDate) {
    throw new Error('--osm-date doit être la date source OSM vérifiée au format AAAA-MM-JJ.');
  }
  const dataDirectory = resolve(required('--data'));
  const configFile = resolve(required('--config'));
  const routesFile = resolve(required('--routes'));
  const output = resolve(values.get('--output') ?? join(process.cwd(), `route-benchmark-${Date.now()}.json`));
  if (!existsSync(dataDirectory) || !statSync(dataDirectory).isDirectory()) throw new Error('--data doit désigner un dossier existant.');
  if (!existsSync(configFile) || !statSync(configFile).isFile()) throw new Error('--config doit désigner un fichier existant.');
  if (!existsSync(routesFile) || !statSync(routesFile).isFile()) throw new Error('--routes doit désigner un fichier existant.');
  if (output === configFile || output === routesFile) throw new Error('--output ne peut remplacer ni la configuration ni le jeu de références.');
  const relativeOutput = relative(dataDirectory, output);
  if (relativeOutput === '' || (!isAbsolute(relativeOutput) && relativeOutput !== '..' && !relativeOutput.startsWith(`..${sep}`))) {
    throw new Error('Le rapport ne doit pas être écrit dans le dossier de données Valhalla monté en lecture seule.');
  }
  return { dataDirectory, configFile, routesFile, image, osmDate, rounds, output };
}

function docker(args: string[], timeout = 30_000): string {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout, windowsHide: true });
  if (result.error) throw new Error(`Docker : ${result.error.message}`);
  if (result.status !== 0) {
    const reason = result.stderr.trim() || result.stdout.trim() || `code ${String(result.status)}`;
    throw new Error(`Docker a refusé l'opération : ${reason.slice(0, 1200)}`);
  }
  return result.stdout.trim();
}

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

function directoryBytes(path: string): number {
  let total = 0;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const fullPath = join(path, entry.name);
    if (entry.isDirectory()) total += directoryBytes(fullPath);
    else if (entry.isFile()) total += statSync(fullPath).size;
  }
  return total;
}

function diskSnapshot(path: string) {
  const fs = statfsSync(path);
  return {
    totalBytes: fs.blocks * fs.bsize,
    usedBytes: (fs.blocks - fs.bfree) * fs.bsize,
    freeBytes: fs.bfree * fs.bsize,
    availableBytes: fs.bavail * fs.bsize,
  };
}

function hostSnapshot() {
  return {
    platform: platform(),
    release: release(),
    loadAverage: loadavg(),
    memoryTotalBytes: totalmem(),
    memoryFreeBytes: freemem(),
  };
}

async function loopbackPort(): Promise<number> {
  const { createServer } = await import('node:net');
  const server = createServer();
  await new Promise<void>((resolveReady, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolveReady());
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Impossible de réserver un port local.');
  }
  const { port } = address;
  await new Promise<void>((resolveClosed, reject) => server.close((error) => error ? reject(error) : resolveClosed()));
  return port;
}

function startResourceSampler(container: string) {
  const samples: ResourceSample[] = [];
  const processStats: ChildProcessWithoutNullStreams = spawn(
    'docker',
    ['stats', '--format', '{{.CPUPerc}}|{{.MemUsage}}', container],
    { windowsHide: true },
  );
  let pending = '';
  processStats.stdout.setEncoding('utf8');
  processStats.stdout.on('data', (chunk: string) => {
    pending += chunk;
    const lines = pending.split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      const [cpu, memory] = line.trim().split('|');
      const cpuPercent = Number.parseFloat(cpu ?? '');
      const memoryBytes = bytesFromUsage(memory ?? '');
      if (Number.isFinite(cpuPercent)) samples.push({ cpuPercent, memoryBytes });
    }
  });
  processStats.stderr.resume();
  let spawnFailure: Error | null = null;
  processStats.once('error', (error) => { spawnFailure = error; });
  return {
    samples,
    stop: async () => {
      if (spawnFailure) return;
      if (processStats.exitCode === null && processStats.signalCode === null) {
        processStats.kill('SIGTERM');
        await new Promise<void>((done) => processStats.once('close', () => done()));
      }
    },
  };
}

function bytesFromUsage(value: string): number | null {
  const match = /^\s*([\d.]+)\s*(B|kB|KB|KiB|MB|MiB|GB|GiB|TB|TiB)/i.exec(value);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2]?.toLowerCase();
  const powers: Record<string, number> = {
    b: 1, kb: 1000, kib: 1024, mb: 1_000_000, mib: 1024 ** 2,
    gb: 1_000_000_000, gib: 1024 ** 3, tb: 1_000_000_000_000, tib: 1024 ** 4,
  };
  return unit && Number.isFinite(amount) ? amount * (powers[unit] ?? 1) : null;
}

async function waitForService(origin: string, container: string): Promise<number> {
  const started = performance.now();
  const deadline = Date.now() + 120_000;
  let lastFailure = 'service non disponible';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${origin}/status`, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return performance.now() - started;
      lastFailure = `HTTP ${response.status}`;
    } catch (error) {
      lastFailure = error instanceof Error ? error.message : String(error);
    }
    await delay(500);
  }
  const logs = spawnSync('docker', ['logs', '--tail', '40', container], { encoding: 'utf8', timeout: 5000 });
  const detail = logs.stdout || logs.stderr || '';
  throw new Error(`Valhalla n'est pas prêt après 120 secondes (${lastFailure}). ${detail.slice(-1800)}`);
}

async function invalidRequestStatus(origin: string): Promise<number> {
  const response = await fetch(`${origin}/route`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"locations":[',
    signal: AbortSignal.timeout(5000),
  });
  return response.status;
}

async function serviceHealthy(origin: string): Promise<boolean> {
  try {
    const response = await fetch(`${origin}/status`, { signal: AbortSignal.timeout(3000) });
    return response.ok;
  } catch {
    return false;
  }
}

async function routeRequest(origin: string, route: BenchmarkRoute, round: number): Promise<RouteObservation> {
  const started = performance.now();
  try {
    const response = await fetch(`${origin}/route`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        locations: [
          { lat: route.from.lat, lon: route.from.lon, type: 'break' },
          { lat: route.to.lat, lon: route.to.lon, type: 'break' },
        ],
        costing: 'auto',
        units: 'kilometers',
      }),
      signal: AbortSignal.timeout(30_000),
    });
    const raw = await response.text();
    let value: unknown;
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return { routeId: route.id, round, status: 'error', distanceKm: null, latencyMs: performance.now() - started, errorCode: `HTTP_${response.status}_NON_JSON` };
    }
    const root = recordOf(value);
    const trip = recordOf(root?.['trip']);
    const summary = recordOf(trip?.['summary']);
    const distance = summary?.['length'];
    const tripStatus = trip?.['status'];
    const tripStatusIsSuccessful = tripStatus === undefined || tripStatus === 0 || tripStatus === '0';
    if (response.ok && tripStatusIsSuccessful && typeof distance === 'number' && Number.isFinite(distance) && distance > 0) {
      return { routeId: route.id, round, status: 'ok', distanceKm: distance, latencyMs: performance.now() - started };
    }
    const message = root?.['error'] ?? root?.['status_message'] ?? trip?.['status_message'] ?? root?.['status'] ?? tripStatus;
    const description = typeof message === 'string' ? message : '';
    const notCalculable = isUnroutable(description);
    return {
      routeId: route.id,
      round,
      status: notCalculable ? 'not_calculable' : 'error',
      distanceKm: null,
      latencyMs: performance.now() - started,
      errorCode: `HTTP_${response.status}${description ? `_${description.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 70)}` : ''}`,
    };
  } catch (error) {
    return {
      routeId: route.id,
      round,
      status: 'error',
      distanceKm: null,
      latencyMs: performance.now() - started,
      errorCode: error instanceof Error ? error.name : 'UNKNOWN',
    };
  }
}

function isUnroutable(message: string): boolean {
  return /no suitable edges near location|no path could be found|no path found|no route found|no matching road/i.test(message);
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

async function main(): Promise<void> {
  if (process.platform !== 'linux') throw new Error('Cet outil doit être exécuté sur le VPS Linux.');
  const options = optionsOf(process.argv.slice(2));
  const dataset = validateDataset(JSON.parse(readFileSync(options.routesFile, 'utf8')) as unknown);
  const config = JSON.parse(readFileSync(options.configFile, 'utf8')) as unknown;
  const httpd = recordOf(recordOf(config)?.['httpd']);
  const service = recordOf(httpd?.['service']);
  if (!service) throw new Error('Configuration Valhalla invalide : httpd.service est absent.');
  const port = await loopbackPort();
  service['listen'] = 'tcp://*:8002';

  const tempDirectory = mkdtempSync(join(tmpdir(), 'nexttransit-valhalla-benchmark-'));
  const tempConfig = join(tempDirectory, 'valhalla.json');
  const suffix = randomUUID().slice(0, 8);
  const container = `nt-valhalla-benchmark-${suffix}`;
  const network = `nt-valhalla-benchmark-${suffix}`;
  const origin = `http://127.0.0.1:${String(port)}`;
  const startedAt = new Date().toISOString();
  const hostBefore = hostSnapshot();
  const diskBefore = diskSnapshot(options.dataDirectory);
  let containerStarted = false;
  let networkCreated = false;
  let sampler: ReturnType<typeof startResourceSampler> | null = null;
  const observations: RouteObservation[] = [];
  const warmup: RouteObservation[] = [];
  let serviceReadyMs: number | null = null;
  let containerImageId = 'non lu';
  let failure: unknown = null;

  try {
    writeFileSync(tempConfig, JSON.stringify(config), { mode: 0o644 });
    containerImageId = docker(['image', 'inspect', '--format', '{{.Id}}', options.image]);
    const configSha256 = await sha256(options.configFile);
    const effectiveConfigSha256 = await sha256(tempConfig);
    const pbfFiles = readdirSync(options.dataDirectory).filter((name) => name.endsWith('.osm.pbf'));
    const archive = join(options.dataDirectory, 'valhalla_tiles.tar');
    if (!existsSync(archive) || !statSync(archive).isFile()) {
      throw new Error('Archive source valhalla_tiles.tar absente : la provenance du graphe doit être vérifiable.');
    }
    const graphArchive = {
      file: basename(archive),
      bytes: statSync(archive).size,
      sha256: await sha256(archive),
    };
    const osm = pbfFiles.length === 1 ? {
      file: pbfFiles[0] ?? '',
      bytes: statSync(join(options.dataDirectory, pbfFiles[0] ?? '')).size,
      sha256: await sha256(join(options.dataDirectory, pbfFiles[0] ?? '')),
    } : null;
    if (pbfFiles.length !== 1) throw new Error('Un seul fichier .osm.pbf source doit être présent dans le dossier de données pour prouver la provenance OSM.');
    const dataDirectoryBytes = directoryBytes(options.dataDirectory);
    const routesFileSha256 = await sha256(options.routesFile);

    docker(['network', 'create', '--driver', 'bridge', '--internal', network]);
    networkCreated = true;
    const internalNetwork = docker(['network', 'inspect', '--format', '{{.Internal}}', network]);
    if (internalNetwork !== 'true') throw new Error('Le réseau Docker du benchmark ne confirme pas Internal=true.');
    docker([
      'run', '--detach', '--pull=never',
      '--name', container,
      '--network', network,
      '--publish', `127.0.0.1:${String(port)}:8002`,
      '--read-only',
      '--tmpfs', '/tmp:rw,nosuid,nodev,size=128m',
      '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges',
      '--pids-limit', '128',
      '--cpus', '2',
      '--memory', '4g',
      '--memory-swap', '4g',
      '--volume', `${options.dataDirectory}:${options.dataDirectory}:ro`,
      '--volume', `${options.dataDirectory}:/data:ro`,
      '--volume', `${options.dataDirectory}:/custom_files:ro`,
      '--volume', `${tempConfig}:/run/valhalla.json:ro`,
      '--entrypoint', 'valhalla_service',
      options.image,
      '/run/valhalla.json',
    ]);
    containerStarted = true;
    const publishedAddress = docker(['port', container, '8002/tcp']);
    if (!publishedAddress.startsWith('127.0.0.1:')) throw new Error('Le port Valhalla n’est pas publié uniquement sur 127.0.0.1.');
    serviceReadyMs = await waitForService(origin, container);
    sampler = startResourceSampler(container);
    const allRoutes = [...dataset.routes, ...dataset.tracks, ...dataset.edgeCases];

    // Une première requête par trajet chauffe les tuiles ; elle est publiée séparément, pas dans les latences mesurées.
    for (const route of allRoutes) warmup.push(await routeRequest(origin, route, 0));
    for (let round = 1; round <= options.rounds; round++) {
      for (const route of allRoutes) observations.push(await routeRequest(origin, route, round));
    }

    const timing = timingSummary(observations);
    const roadAccuracy = accuracySummary(dataset.routes, observations, 'road');
    const trackAccuracy = accuracySummary(dataset.tracks, observations, 'track');
    const edgeCases = edgeCaseSummary(dataset.edgeCases, observations);
    const resourceSamples = sampler.samples;
    await sampler.stop();
    sampler = null;

    const invalidRequestHttpStatus = await invalidRequestStatus(origin);
    const serviceHealthyAfterInvalidRequest = await serviceHealthy(origin);
    docker(['restart', container], 30_000);
    const restartReadyMs = await waitForService(origin, container);
    const firstRoute = dataset.routes[0];
    if (!firstRoute) throw new Error('Le jeu de référence ne contient aucun trajet.');
    const postRestartSample = await routeRequest(origin, firstRoute, options.rounds + 1);
    const report = {
      schemaVersion: 1,
      qualificationOnly: true,
      decision: 'REQUIRES_REDHA_REVIEW_AND_AKRAM_THRESHOLD_CONFIRMATION',
      startedAt,
      finishedAt: new Date().toISOString(),
      environment: {
        host: { before: hostBefore, after: hostSnapshot() },
        disk: { before: diskBefore, after: diskSnapshot(options.dataDirectory) },
        node: process.version,
        dockerImage: options.image,
        dockerImageId: containerImageId,
        resourceLimits: { cpus: 2, memoryBytes: 4 * 1024 ** 3, memorySwapBytes: 4 * 1024 ** 3 },
        configFile: basename(options.configFile),
        configSha256,
        effectiveConfigSha256,
        dataDirectoryBytes,
        osm: osm ? { ...osm, sourceDate: options.osmDate } : null,
        graphArchive,
        routesFile: basename(options.routesFile),
        routesFileSha256,
        downloadDurationMs: null,
        graphBuildDurationMs: null,
        graphBuildPeakMemoryBytes: null,
        serviceReadyMs,
        invalidRequestHttpStatus,
        invalidRequestRejected: invalidRequestHttpStatus >= 400 && invalidRequestHttpStatus < 500,
        serviceHealthyAfterInvalidRequest,
        restartReadyMs,
        postRestartSample,
        listener: publishedAddress,
        dockerNetwork: network,
        networkInternal: internalNetwork === 'true',
      },
      dataset: {
        name: dataset.name,
        createdAt: dataset.createdAt,
        routes: dataset.routes,
        tracks: dataset.tracks,
        edgeCases: dataset.edgeCases,
      },
      warmup,
      rounds: options.rounds,
      timing,
      accuracy: { road: roadAccuracy, track: trackAccuracy },
      edgeCases,
      resources: {
        sampleCount: resourceSamples.length,
        peakCpuPercent: resourceSamples.length ? Math.max(...resourceSamples.map(({ cpuPercent }) => cpuPercent)) : null,
        peakMemoryBytes: Math.max(0, ...resourceSamples.flatMap(({ memoryBytes }) => memoryBytes === null ? [] : [memoryBytes])) || null,
      },
      observations,
      notes: [
        'Port HTTP publié uniquement sur 127.0.0.1 ; réseau Docker temporaire interne sans sortie Internet.',
        'Le dossier de données et la configuration source sont montés en lecture seule.',
        'La distance absente ou non routable reste null ; elle ne devient jamais zéro.',
        'Les trajets de catégorie track sont évalués séparément des routes ordinaires.',
        'Les seuils du dossier 12 restent des propositions ; cet outil ne donne jamais automatiquement GO/NO-GO.',
        'Les durées de téléchargement et de génération du graphe, ainsi que son pic mémoire, restent à extraire des journaux d’origine ; elles sont nulles ici, jamais estimées.',
        'Le statut HTTP de la requête invalide, la santé juste après et le délai de retour après redémarrage sont enregistrés séparément.'
      ],
    };
    writeFileSync(options.output, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
    chmodSync(options.output, 0o600);
    console.log(`Rapport créé : ${options.output}`);
    console.log(`Routes de référence : ${String(dataset.routes.length)} ; pistes : ${String(dataset.tracks.length)} ; cas limites : ${String(dataset.edgeCases.length)} ; requêtes mesurées : ${String(observations.length)}`);
    console.log(`Latence p50/p95/max : ${timing.p50Ms?.toFixed(1) ?? 'n/a'} / ${timing.p95Ms?.toFixed(1) ?? 'n/a'} / ${timing.maxMs?.toFixed(1) ?? 'n/a'} ms`);
    console.log(`Erreur relative médiane (routes) : ${roadAccuracy.medianAbsoluteRelativeErrorPercent?.toFixed(2) ?? 'n/a'} % ; calculables ${String(roadAccuracy.calculated)}/${String(roadAccuracy.requested)}`);
    console.log('Décision : revue technique et métier requise ; aucune intégration applicative autorisée par ce rapport seul.');
  } catch (error) {
    failure = error;
  } finally {
    if (sampler) {
      try {
        await sampler.stop();
      } catch {
        // Une panne du collecteur de ressources ne doit pas empêcher l'arrêt du conteneur et du réseau.
      }
    }
    if (containerStarted) {
      try {
        docker(['stop', '--time', '5', container], 15_000);
        docker(['rm', container], 15_000);
      } catch {
        try {
          docker(['rm', '--force', container], 15_000);
        } catch {
          // Le conteneur peut déjà avoir été supprimé après une erreur de démarrage.
        }
      }
    }
    if (networkCreated) {
      try {
        docker(['network', 'rm', network]);
      } catch {
        // Un réseau inutilisé peut déjà avoir été supprimé.
      }
    }
    rmSync(tempDirectory, { recursive: true, force: true });
  }
  if (failure !== null) throw failure;
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
