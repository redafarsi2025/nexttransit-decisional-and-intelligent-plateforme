// « pnpm demo:load », « demo:remove », « demo:reset » : trois clients fictifs pour montrer les écrans, sur ce poste
// seulement. Les vrais clients de la base ne sont ni lus ni modifiés. Voir docs/missions/donnees-de-demonstration.md.
import { randomInt } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { readConfig } from '../apps/api/dist/config.js';
import { databaseUrl, root, withClient } from './database.ts';
import { sectors } from './demo/sectors.ts';
import { emailOf, loadDemo, persons, removeDemo, targetFaults, type LoadedTenant } from './demo/tenants.ts';
import { setPlatformMode } from './telemetry-settings.ts';

const envFile = join(root, '.env');
const accountsFile = join(root, 'comptes-demo.txt');
const [action] = process.argv.slice(2);

/** Lisible à voix haute et sans caractère ambigu, car on le tape devant un prospect. */
function newPassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  const group = () => Array.from({ length: 4 }, () => letters[randomInt(letters.length)]).join('');
  return [group(), group(), group(), group()].join('-');
}

function demoPassword(): string {
  const known = parseEnv(readFileSync(envFile, 'utf8'))['DEMO_PASSWORD'];
  if (known) return known;
  const password = newPassword();
  appendFileSync(envFile, `\n# Mot de passe commun des comptes de démonstration de ce poste.\nDEMO_PASSWORD=${password}\n`);
  return password;
}

function accounts(tenants: readonly LoadedTenant[], password: string): string {
  return [
    `Comptes de démonstration, chargés le ${new Date().toLocaleString('fr-FR')}. Données fictives.`,
    `Site : ${process.env['WEB_ORIGIN'] ?? ''}`,
    `Mot de passe de tous les comptes : ${password}`,
    ...tenants.flatMap(({ sector, secondFactor }) => [
      '',
      sector.tenantName,
      ...persons.map((person) => `  ${emailOf(sector, person)}`),
      `  Pour admin@ seulement, clé de l’application d’authentification : ${secondFactor.secret}`,
      `  ou un code de secours, chacun une fois : ${secondFactor.recoveryCodes.join('  ')}`,
    ]),
    '',
  ].join('\n');
}

async function main(): Promise<void> {
  if (action !== 'load' && action !== 'remove' && action !== 'reset') throw new Error('Usage : pnpm demo:load, demo:remove ou demo:reset');
  if (!existsSync(envFile)) throw new Error('.env absent : lancer « pnpm db:init »');
  process.loadEnvFile(envFile);
  const faults = targetFaults(process.env);
  if (faults.length > 0) throw new Error(`Rien n’a été modifié, cette base n’est pas celle d’un poste.\n${faults.join('\n')}`);
  const worker = process.env['DATABASE_URL_WORKER'] ?? '';
  const api = readConfig(process.env);
  const adminDatabaseUrl = databaseUrl(worker, 'postgres', process.env['POSTGRES_PASSWORD']);

  if (action !== 'load') {
    const count = await removeDemo({ api, adminDatabaseUrl });
    rmSync(accountsFile, { force: true });
    console.log(count === 0 ? 'Aucune démonstration à retirer.' : `Démonstration retirée : ${String(count)} clients fictifs.`);
  }
  if (action === 'remove') return;
  // Jamais réglée, la réception des positions s'ouvre en essai : seuls les clients déclarés fictifs en reçoivent.
  const opened = await withClient(adminDatabaseUrl, async (client) => {
    if ((await client.query('SELECT FROM telemetry.platform_setting LIMIT 1')).rowCount !== 0) return false;
    await setPlatformMode(client, 'TEST_ONLY', { by: 'Chargement de la démonstration', reason: 'Positions fictives de la démonstration' });
    return true;
  });
  if (opened) console.log('Réception des positions GPS ouverte en essai (pnpm gps status).');
  const password = demoPassword();
  const tenants = await loadDemo({ api, workerDatabaseUrl: worker, adminDatabaseUrl }, password, {
    onTenant: ({ tenantName }) => {
      console.log(`Chargement de « ${tenantName} »…`);
    },
  });
  const text = accounts(tenants, password);
  writeFileSync(accountsFile, text, { mode: 0o600 });
  // Sur le serveur d'essai, la commande passe par une connexion à distance : les mots de passe restent dans le fichier.
  const shown = process.env['TRIAL_SITE_ORIGIN'] ? '' : `\n${text}\n`;
  console.log(`${shown}${String(sectors.length)} clients chargés. Comptes et mots de passe : ${accountsFile}, ignoré par Git.`);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
