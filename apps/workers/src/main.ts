import { openDatabase } from '@nexttransit/database';
import { settings, settingsFile } from '@nexttransit/settings';
import { openFlespi } from './flespi.js';
import { openTraccar } from './traccar.js';
import { smtpSender } from './mail-sender.js';
import { startWorker } from './worker.js';

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} est absente : lancer « pnpm db:init »`);
  return value;
};
const open = (name: string) =>
  openDatabase(required(name), {
    maxConnections: settings.worker.databaseConnections,
    onError: (error) => {
      console.error(`Base : ${error.message}`);
    },
  });

const services = {
  jobs: open('DATABASE_URL_WORKER'),
  auth: open('DATABASE_URL_AUTH'),
  sender: smtpSender(process.env),
  webOrigin: new URL(required('WEB_ORIGIN')).origin,
  flespi: openFlespi({ url: process.env['FLESPI_URL'], token: process.env['FLESPI_TOKEN'] }),
  traccar: openTraccar({ url: process.env['TRACCAR_URL'], token: process.env['TRACCAR_TOKEN'] }),
};
const worker = await startWorker(required('VALKEY_URL'), services);
if (!services.sender) console.error("Aucun envoi d'e-mails n'est réglé : chaque e-mail échouera");
if (!services.traccar) console.log('Traccar : aucune source principale configurée');
if (!services.flespi) console.log("Flespi : aucun jeton sur ce serveur, aucune source de secours configurée");
console.log(`Réglages de la plateforme : ${settingsFile}`);
console.log('Worker prêt : connecté à Valkey');

let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await worker.stop();
  await Promise.all([services.jobs.close(), services.auth.close()]);
  console.log('Worker arrêté proprement');
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void stop();
  });
}
