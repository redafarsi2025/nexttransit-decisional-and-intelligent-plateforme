// « pnpm gps » : ce que l'administrateur du SaaS règle pour les positions GPS, sur le serveur, en attendant sa console
// (mission 3.18). Mode d'emploi : infra/gps/README.md
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { receptionModes, type ReceptionMode } from '@nexttransit/contracts';
import pg from 'pg';
import { openFlespi } from '../apps/workers/dist/flespi.js';
import { databaseUrl, root, withClient } from './database.ts';
import { writeEnvValue } from './env-file.ts';
import { assignDevice, findTenants, releaseDevice, setPlatformMode, setTenantMode, telemetryState, type Signed, type TenantName } from './telemetry-settings.ts';

const usage = `Usage :
  pnpm gps status
  pnpm gps token                          saisit le jeton Flespi, sans l'afficher (« pnpm gps token --remove » le retire)
  pnpm gps platform <mode>                --by "nom" --reason "motif"
  pnpm gps tenant <client> <mode>         --by "nom" --reason "motif" [--fictitious]
  pnpm gps assign <client> <numéro>       --by "nom" --reason "preuve que ce boîtier est à ce client"
  pnpm gps release <client> <numéro>      --by "nom" --reason "motif"
Modes : ${receptionModes.join(', ')}. Client : son nom exact, ou son identifiant.`;

class Refused extends Error {}
const stop = (message: string): never => {
  throw new Refused(message);
};

const modeOf = (given: string | undefined): ReceptionMode => receptionModes.find((one) => one === given) ?? stop(usage);

/** Lit une ligne au clavier sans la montrer, ou la première ligne envoyée par une autre commande. */
async function readSecret(question: string): Promise<string> {
  const { stdin, stderr } = process;
  if (!stdin.isTTY) {
    let text = '';
    for await (const chunk of stdin) text += String(chunk);
    return (text.split(/\r?\n/)[0] ?? '').trim();
  }
  stderr.write(question);
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  let secret = '';
  try {
    for await (const chunk of stdin) {
      for (const key of String(chunk)) {
        if (key === '\u0003') stop('Abandonné, rien n’a changé.');
        if (key === '\r' || key === '\n') return secret.trim();
        secret = key === '\u007f' || key === '\b' ? secret.slice(0, -1) : secret + key;
      }
    }
    return secret.trim();
  } finally {
    stdin.setRawMode(false);
    stdin.pause();
    stderr.write('\n');
  }
}

async function setToken(envFile: string, remove: boolean): Promise<void> {
  if (remove) {
    writeEnvValue(envFile, 'FLESPI_TOKEN', null);
    console.log('Jeton retiré. Relancer le worker : Flespi ne sera plus appelée.');
    return;
  }
  const token = (await readSecret('Jeton Flespi (il ne s’affiche pas) : ')).replace(/^FlespiToken\s+/i, '');
  if (!/^[0-9A-Za-z]{20,200}$/.test(token)) stop('Ce n’est pas un jeton Flespi. Rien n’a changé.');
  const url = process.env['FLESPI_URL'];
  const flespi = openFlespi({ url, token }) ?? stop('Jeton absent.');
  // Un jeton qui lit le compte peut tout faire : le nôtre ne doit lire que les boîtiers et leurs messages.
  const account = await fetch(new URL('/platform/customer', url), { headers: { authorization: `FlespiToken ${token}` }, redirect: 'error', signal: AbortSignal.timeout(20_000) });
  await account.body?.cancel();
  if (account.ok) stop('Ce jeton a trop de droits : il lit aussi le compte Flespi. Créer un jeton de type ACL, en lecture des boîtiers et de leurs messages. Rien n’a changé.');
  const devices = await flespi.devices();
  const [first] = devices;
  if (first) await flespi.messages(first, new Date());
  writeEnvValue(envFile, 'FLESPI_TOKEN', token);
  console.log(`Jeton enregistré. Flespi répond : ${String(devices.length)} boîtier(s). Relancer le worker pour s’en servir.`);
}

async function showState(admin: pg.Client): Promise<void> {
  const { platform, tenants, unknown } = await telemetryState(admin);
  const when = (at: Date | null) => (at ? at.toISOString() : 'jamais');
  console.log(`Flespi, pour toute la plateforme : ${platform}`);
  console.log(`Jeton sur ce serveur : ${process.env['FLESPI_TOKEN'] ? 'oui' : 'non'}`);
  if (tenants.length === 0) console.log('Aucun client réglé : tous sont réels, aucune position n’entre.');
  for (const { name, id, fictitious, mode, devices } of tenants) {
    console.log(`\n${name} (${id}) : ${fictitious ? 'client fictif' : 'client réel'}, ${mode}`);
    for (const { ident, lastSignalAt } of devices) console.log(`  boîtier ${ident}, dernier signal ${when(lastSignalAt)}`);
  }
  if (unknown.length > 0) console.log('\nNuméros vus chez Flespi et attribués à personne :');
  for (const { ident, lastSeenAt } of unknown) console.log(`  ${ident}, vu ${when(lastSeenAt)}`);
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { by: { type: 'string' }, reason: { type: 'string' }, fictitious: { type: 'boolean', default: false }, remove: { type: 'boolean', default: false } },
  });
  const [action, first, second] = positionals;
  const envFile = join(root, '.env');
  if (!existsSync(envFile)) stop('.env est absent : lancer d’abord « pnpm db:init ».');
  process.loadEnvFile(envFile);
  if (action === 'token') {
    await setToken(envFile, values.remove);
    return;
  }
  const signed = (): Signed => (values.by?.trim() && values.reason?.trim() ? { by: values.by.trim(), reason: values.reason.trim() } : stop('Il faut --by et --reason : qui, et pourquoi.'));
  await withClient(databaseUrl(process.env['DATABASE_URL_OWNER'] ?? '', 'postgres', process.env['POSTGRES_PASSWORD']), async (admin) => {
    const tenant = async (): Promise<TenantName> => {
      const found = await findTenants(admin, first ?? stop(usage));
      if (found.length > 1) stop(`Plusieurs clients portent ce nom, donner l’identifiant :\n${found.map(({ id }) => id).join('\n')}`);
      return found[0] ?? stop('Client introuvable : son nom exact, ou son identifiant.');
    };
    if (action === 'status') return showState(admin);
    if (action === 'platform') {
      await setPlatformMode(admin, modeOf(first), signed());
    } else if (action === 'tenant') {
      const mode = modeOf(second);
      if (mode !== 'DISABLED' && !values.fictitious) stop('Seul un client fictif reçoit des positions d’essai : ajouter --fictitious s’il n’a ni personne ni véhicule réels.');
      await setTenantMode(admin, (await tenant()).id, { ...signed(), mode, fictitious: values.fictitious });
    } else if (action === 'assign') {
      await assignDevice(admin, (await tenant()).id, second ?? stop(usage), signed());
    } else if (action === 'release') {
      if (!(await releaseDevice(admin, (await tenant()).id, second ?? stop(usage), signed()))) stop('Ce client n’a pas ce boîtier.');
    } else stop(usage);
    await showState(admin);
  });
}

try {
  await main();
} catch (error) {
  const rules: Record<string, string> = {
    device_ident_key: 'Ce boîtier est déjà attribué à un client : le lui retirer d’abord (« pnpm gps release »).',
    device_ident_form: 'Ce numéro n’est pas celui d’un boîtier : 3 à 64 lettres ou chiffres, l’IMEI en général.',
  };
  const known = error instanceof pg.DatabaseError ? rules[error.constraint ?? ''] : undefined;
  console.error(known ?? (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
}
