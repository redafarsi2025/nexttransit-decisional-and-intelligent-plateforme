// Va chercher les positions chez Flespi, les range chez leur client, puis efface ce qui a trop duré. Éteinte pour la
// plateforme, Flespi n'est jamais appelée ; éteinte pour un client, ses boîtiers ne sont pas lus (S-21).
import { callWorkerFunction, withTenant, type Database } from '@nexttransit/database';
import { settings } from '@nexttransit/settings';
import { eraseOldPositions, judgeMessages, receiveFlespiMessages } from '@nexttransit/telemetry';
import type { Flespi, FlespiDevice } from './flespi.js';
import { runTenantJob } from './tenant-job.js';

const minute = 60_000;
const day = 24 * 60 * minute;
const { telemetry } = settings;
export const positionReading = { everyMs: telemetry.readEverySeconds * 1000 } as const;

const nameOf = (error: unknown) => (error instanceof Error ? error.message : 'erreur inconnue');

/** Un passage : lire, juger, et à chaque relecture longue, effacer. Un client en panne n'arrête pas les autres. */
export async function readPositions(database: Database, flespi: Flespi | null, { catchUp, now = new Date() }: { catchUp: boolean; now?: Date }): Promise<void> {
  const failures: string[] = [];
  const attempt = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      failures.push(nameOf(error));
    }
  };
  if (flespi) await attempt(() => readFlespi(database, flespi, { catchUp, now, attempt }));
  for (const { tenant_id: tenantId } of await callWorkerFunction(database, 'telemetry.tenants_with_devices')) {
    await attempt(async () => {
      const { clockToleranceMinutes, pageMessages: limit } = telemetry;
      // Un client suspendu passe aussi : ses messages en attente sont écartés, et ses vieilles positions s'effacent.
      while ((await withTenant(database, tenantId, (transaction) => judgeMessages(transaction, { clockToleranceMinutes, limit }))) === limit);
      if (catchUp) await withTenant(database, tenantId, (transaction) => eraseOldPositions(transaction, telemetry));
    });
  }
  if (failures.length > 0) throw new Error([...new Set(failures)].join(' ; '));
}

/**
 * Un passage après l'autre. La relecture longue se fait au démarrage, puis à son intervalle, même si un boîtier est en
 * panne : la refaire à chaque passage relirait un jour entier de tous les boîtiers toutes les trente secondes. La
 * lecture courte, elle, reprend toujours à la dernière mesure reçue.
 */
export function positionRounds(database: Database, flespi: Flespi | null): (now?: Date) => Promise<void> {
  let caughtUpAt = -Infinity;
  return async (now = new Date()) => {
    const catchUp = now.getTime() - caughtUpAt >= telemetry.catchUpEveryMinutes * minute;
    if (catchUp) caughtUpAt = now.getTime();
    await readPositions(database, flespi, { catchUp, now });
  };
}

async function readFlespi(
  database: Database,
  flespi: Flespi,
  { catchUp, now, attempt }: { catchUp: boolean; now: Date; attempt: (work: () => Promise<void>) => Promise<void> },
): Promise<void> {
  const [platform] = await callWorkerFunction(database, 'telemetry.platform_mode');
  if (platform?.mode !== 'TEST_ONLY') return;
  const seen = Map.groupBy(await flespi.devices(), ({ ident }) => ident);
  // Un numéro que personne n'a se note, sans lire ses messages.
  await callWorkerFunction(database, 'telemetry.note_unknown_devices', [...seen.keys()], telemetry.rawKeepDays);
  for (const known of await callWorkerFunction(database, 'telemetry.flespi_devices')) {
    // Un même numéro peut être déclaré plusieurs fois chez Flespi, pour deux protocoles.
    for (const source of seen.get(known.ident) ?? []) {
      await attempt(async () => {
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
      });
    }
  }
}

/** Lit page après page. Ce qui dépasse le nombre de pages sera lu au passage suivant, à partir de la dernière mesure. */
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
    // Toujours plus loin que la page d'avant, même si une réponse répète la même heure.
    from = new Date(Math.max(Math.floor(last * 1000), from.getTime() + 1));
  }
}
