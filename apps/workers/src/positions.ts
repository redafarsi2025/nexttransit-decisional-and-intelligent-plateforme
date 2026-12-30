// Traccar est la source principale ; Flespi n'est lu qu'en secours si Traccar ne répond pas.
// Les deux sources déposent les mêmes messages minimaux et sont jugées par le même pipeline.
import { callWorkerFunction, withTenant, type Database } from '@nexttransit/database';
import { traccarForwardSignal } from '@nexttransit/contracts';
import { settings } from '@nexttransit/settings';
import {
  eraseOldPositions,
  judgeMessages,
  receiveFlespiMessages,
  receiveTraccarMessages,
} from '@nexttransit/telemetry';
import type { Flespi, FlespiDevice } from './flespi.js';
import type { Traccar } from './traccar.js';
import { runTenantJob } from './tenant-job.js';

const minute = 60_000;
const day = 24 * 60 * minute;
const { telemetry } = settings;
export const positionReading = { everyMs: telemetry.readEverySeconds * 1000 } as const;

const nameOf = (error: unknown) => (error instanceof Error ? error.message : 'erreur inconnue');
const traccarWebhookJob = traccarForwardSignal;

const chunksOf = <T>(items: readonly T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += size) chunks.push(items.slice(start, start + size));
  return chunks;
};

/** Un passage : Traccar, Flespi si Traccar est indisponible, jugement commun, puis effacement. */
export async function readPositions(
  database: Database,
  flespi: Flespi | null,
  traccar: Traccar | null,
  { catchUp, now = new Date() }: { catchUp: boolean; now?: Date },
): Promise<void> {
  const failures: string[] = [];
  const [platform] = await callWorkerFunction(database, 'telemetry.platform_mode');
  if (platform?.mode === 'TEST_ONLY') {
    let traccarAvailable = false;
    let traccarFailure: string | null = null;
    if (traccar) {
      try {
        await readTraccar(database, traccar, { catchUp, now });
        traccarAvailable = true;
      } catch (error) {
        traccarFailure = nameOf(error);
      }
    }
    // Ne pas solliciter Flespi quand Traccar est sain : c'est le secours, pas une seconde source concurrente.
    if (flespi && !traccarAvailable) {
      try {
        await readFlespi(database, flespi, { catchUp, now });
      } catch (error) {
        // Le passage n'échoue que si les deux sources échouent ; on conserve leurs motifs sans corps ni secrets.
        if (traccarFailure) failures.push(traccarFailure);
        failures.push(nameOf(error));
      }
    } else if (!traccarAvailable && traccarFailure) {
      failures.push(traccarFailure);
    }
  }

  for (const { tenant_id: tenantId } of await callWorkerFunction(database, 'telemetry.tenants_with_devices')) {
    try {
      const { clockToleranceMinutes: clockTolerance, pageMessages: limit } = telemetry;
      // Un client suspendu passe aussi : ses messages en attente sont écartés, et ses vieilles positions s'effacent.
      while ((await withTenant(database, tenantId, (transaction) => judgeMessages(transaction, { clockToleranceMinutes: clockTolerance, limit }))) === limit);
      if (catchUp) await withTenant(database, tenantId, (transaction) => eraseOldPositions(transaction, telemetry));
    } catch (error) {
      failures.push(nameOf(error));
    }
  }
  if (failures.length > 0) throw new Error([...new Set(failures)].join(' ; '));
}

/**
 * Un passage après l'autre. La réconciliation longue se fait au démarrage, puis à son intervalle ; elle reprend avec
 * recouvrement à partir du dernier message canonique. L'absence de Traccar ne bloque pas le secours Flespi.
 */
export function positionRounds(database: Database, flespi: Flespi | null, traccar: Traccar | null): (now?: Date) => Promise<void> {
  let caughtUpAt = -Infinity;
  return async (now = new Date()) => {
    const catchUp = now.getTime() - caughtUpAt >= telemetry.catchUpEveryMinutes * minute;
    await readPositions(database, flespi, traccar, { catchUp, now });
    // Une panne des deux sources ne doit pas marquer un rattrapage comme terminé.
    if (catchUp) caughtUpAt = now.getTime();
  };
}

async function syncTraccarDevices(database: Database, traccar: Traccar): Promise<void> {
  const seen = await traccar.devices();
  // Une liste incomplète ne doit jamais remplacer une correspondance : le client REST échoue si la pagination plafonne.
  for (const group of chunksOf(seen, 1000)) {
    await callWorkerFunction(database, 'telemetry.sync_traccar_devices', JSON.stringify(group));
    await callWorkerFunction(database, 'telemetry.note_unknown_traccar_devices', group.map(({ id }) => id), telemetry.rawKeepDays);
  }
}

/** Traite le push JSON avec les mêmes contrôles d'identité, de période et de réception que la réconciliation. */
export async function ingestTraccarForward(database: Database, traccar: Traccar | null, value: unknown): Promise<void> {
  const parsed = traccarWebhookJob.safeParse(value);
  if (!parsed.success) throw new Error('Signal de position Traccar invalide');
  const [platform] = await callWorkerFunction(database, 'telemetry.platform_mode');
  if (platform?.mode !== 'TEST_ONLY') return;
  if (!traccar) throw new Error('Traccar non configuré pour la réception');
  const { traccarDeviceId, fixTime } = parsed.data;
  const signalledAt = new Date(fixTime);
  let [signalTarget] = await callWorkerFunction(
    database,
    'telemetry.traccar_target',
    traccarDeviceId,
    signalledAt,
    telemetry.rawKeepDays,
  );
  if (!signalTarget) {
    // Le premier webhook peut arriver avant le premier tour de synchronisation de la liste des boîtiers.
    await syncTraccarDevices(database, traccar);
    [signalTarget] = await callWorkerFunction(
      database,
      'telemetry.traccar_target',
      traccarDeviceId,
      signalledAt,
      telemetry.rawKeepDays,
    );
  }
  if (!signalTarget) {
    await callWorkerFunction(database, 'telemetry.note_unknown_traccar_devices', [traccarDeviceId], telemetry.rawKeepDays);
    return;
  }

  // Le webhook ne stocke que l'heure. Le worker relit le REST, puis résout chaque position à son heure exacte :
  // si le boîtier a changé de client entre deux fixes, aucune position ne suit l'attribution d'une autre seconde.
  const second = Math.floor(signalledAt.getTime() / 1000) * 1000;
  const positions = await traccar.positions(traccarDeviceId, new Date(second - 1_000), new Date(second + 2_000));
  const matched = positions.filter(
    (position) =>
      position.deviceId === traccarDeviceId &&
      Math.floor(new Date(position.fixTime).getTime() / 1000) === Math.floor(second / 1000),
  );
  if (matched.length === 0) throw new Error('Position Traccar pas encore visible via REST');

  for (const position of matched) {
    const measuredAt = new Date(position.fixTime);
    const [target] = await callWorkerFunction(
      database,
      'telemetry.traccar_target',
      traccarDeviceId,
      measuredAt,
      telemetry.rawKeepDays,
    );
    // Un fixe sans attribution valide à son heure exacte n'est jamais rattaché au client voisin.
    if (!target) continue;
    await runTenantJob(database, { tenantId: target.tenant_id }, (transaction) =>
      receiveTraccarMessages(
        transaction,
        { id: target.device_id, ident: target.ident, assignedAt: target.assigned_at },
        [{ position }],
      ),
    );
    await runTenantJob(database, { tenantId: target.tenant_id }, (transaction) =>
      judgeMessages(transaction, { clockToleranceMinutes: telemetry.clockToleranceMinutes, limit: telemetry.pageMessages }),
    );
  }
}

async function readTraccar(
  database: Database,
  traccar: Traccar,
  { catchUp, now }: { catchUp: boolean; now: Date },
): Promise<void> {
  await syncTraccarDevices(database, traccar);
  const known = await callWorkerFunction(database, 'telemetry.traccar_devices', telemetry.rawKeepDays);
  const failures: string[] = [];
  for (const device of known) {
    try {
      const back = catchUp ? telemetry.catchUpHours * 60 : telemetry.overlapMinutes;
      const resume = device.last_measured_at
        ? Math.min(device.last_measured_at.getTime(), now.getTime()) - (catchUp ? 0 : back * minute)
        : 0;
      const from = Math.max(
        device.assigned_at.getTime(),
        now.getTime() - telemetry.rawKeepDays * day,
        catchUp ? Math.min(resume, now.getTime() - back * minute) : resume,
      );
      const until = device.released_at ? Math.min(device.released_at.getTime(), now.getTime()) : now.getTime();
      if (from >= until) continue;
      const positions = await traccar.positions(device.traccar_id, new Date(from), new Date(until));
      // Traccar borne la requête de façon inclusive. NextTransit garde les périodes [assigned_at, released_at) :
      // un point à la date de retrait ne doit jamais être attribué à l'ancien équipement/client.
      const eligible = positions.filter((position) => {
        const measuredAt = Date.parse(position.fixTime);
        return (
          position.deviceId === device.traccar_id &&
          measuredAt >= device.assigned_at.getTime() &&
          (device.released_at === null || measuredAt < device.released_at.getTime())
        );
      });
      if (eligible.length === 0) continue;
      await runTenantJob(database, { tenantId: device.tenant_id }, (transaction) =>
        receiveTraccarMessages(
          transaction,
          { id: device.device_id, ident: device.ident, assignedAt: device.assigned_at },
          eligible.map((position) => ({ position })),
        ),
      );
    } catch (error) {
      failures.push(nameOf(error));
    }
  }
  if (failures.length > 0) throw new Error([...new Set(failures)].join(' ; '));
}

async function readFlespi(
  database: Database,
  flespi: Flespi,
  { catchUp, now }: { catchUp: boolean; now: Date },
): Promise<void> {
  const seen = Map.groupBy(await flespi.devices(), ({ ident }) => ident);
  // Un numéro que personne n'a se note, sans lire ses messages.
  await callWorkerFunction(database, 'telemetry.note_unknown_devices', [...seen.keys()], telemetry.rawKeepDays);
  const failures: string[] = [];
  for (const known of await callWorkerFunction(database, 'telemetry.flespi_devices')) {
    // Un même numéro peut être déclaré plusieurs fois chez Flespi, pour deux protocoles.
    for (const source of seen.get(known.ident) ?? []) {
      try {
        const last = known.last_measured_at;
        const back = catchUp ? telemetry.catchUpHours * 60 : telemetry.overlapMinutes;
        const resume = last ? Math.min(last.getTime(), now.getTime()) - (catchUp ? 0 : back * minute) : 0;
        const from = Math.max(
          known.assigned_at.getTime(),
          now.getTime() - telemetry.rawKeepDays * day,
          catchUp ? Math.min(resume, now.getTime() - back * minute) : resume,
        );
        await readDevice(flespi, source, new Date(from), async (messages) => {
          await runTenantJob(database, { tenantId: known.tenant_id }, (transaction) =>
            receiveFlespiMessages(transaction, { id: known.device_id, ident: known.ident, assignedAt: known.assigned_at }, messages),
          );
        });
      } catch (error) {
        // Une panne sur un boîtier ne doit pas empêcher la lecture des autres clients.
        failures.push(nameOf(error));
      }
    }
  }
  if (failures.length > 0) throw new Error([...new Set(failures)].join(' ; '));
}

/** Lit page après page ; un plafonnement empêche le curseur d'avancer au-delà des messages réellement reçus. */
async function readDevice(
  flespi: Flespi,
  device: FlespiDevice,
  start: Date,
  keep: (messages: Awaited<ReturnType<Flespi['messages']>>) => Promise<void>,
): Promise<void> {
  let from = start;
  for (let page = 0; page < telemetry.maxPages; page += 1) {
    const messages = await flespi.messages(device, from);
    if (messages.length > 0) await keep(messages);
    const last = messages.at(-1)?.['timestamp'];
    if (messages.length < telemetry.pageMessages || typeof last !== 'number') return;
    from = new Date(Math.max(Math.floor(last * 1000), from.getTime() + 1));
  }
}
