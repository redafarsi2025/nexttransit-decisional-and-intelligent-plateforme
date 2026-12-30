import { alertQueueName, alertWatchQueueName, eventQueueName, eventRelayQueueName, mailQueueName, positionQueueName } from '@nexttransit/contracts';
import type { EventConsumer } from '@nexttransit/database';
import { settings } from '@nexttransit/settings';
import { Queue, Worker as QueueWorker } from 'bullmq';
import { Redis } from 'ioredis';
import { alertWatch, runAlertEngine, watchTenants } from './alerts.js';
import { deliverEvent, eventDelivery, relayEvents } from './events.js';
import type { Flespi } from './flespi.js';
import type { Traccar } from './traccar.js';
import { runMailJob, type MailServices } from './mail-job.js';
import { ingestTraccarForward, positionReading, positionRounds } from './positions.js';

export interface Worker {
  stop(): Promise<void>;
}

/** Se connecte à Valkey et échoue tout de suite si le service est absent ou refuse le mot de passe. */
export interface WorkerServices extends MailServices {
  /** Consommateurs d'événements des modules. Aucun avant l'étape 2. */
  consumers?: readonly EventConsumer[];
  /** Absent : aucun jeton sur ce serveur, aucune position n'est cherchée. */
  flespi?: Flespi | null;
  /** Absent : aucune source Traccar configurée ; Flespi reste le secours disponible. */
  traccar?: Traccar | null;
}

export async function startWorker(valkeyUrl: string, services: WorkerServices): Promise<Worker> {
  const connection = new Redis(valkeyUrl, {
    lazyConnect: true,
    connectionName: 'nexttransit-workers',
    // BullMQ exige cette valeur pour ses connexions.
    maxRetriesPerRequest: null,
  });
  // Sans cet abonnement, une coupure arrêterait le processus. Le message nomme la vraie cause.
  connection.on('error', (error: Error) => {
    console.error(`Valkey : ${error.message}`);
  });
  try {
    await connection.connect();
    await connection.ping();
  } catch (error) {
    connection.disconnect();
    throw new Error('Connexion à Valkey impossible', { cause: error });
  }
  const mail = new QueueWorker(mailQueueName, (job) => runMailJob(services, job.data), {
    connection,
    concurrency: settings.mail.concurrency,
  });
  mail.on('error', (error) => {
    console.error(`File des e-mails : ${error.message}`);
  });
  // Ni l'adresse, ni le contenu de la tâche.
  mail.on('failed', (job, error) => {
    console.error(`E-mail « ${job?.name ?? 'inconnu'} », essai ${String(job?.attemptsMade)} : ${error.message}`);
  });
  const eventServices = { jobs: services.jobs, consumers: services.consumers ?? [] };
  const events = new Queue(eventQueueName, { connection });
  const delivery = new QueueWorker(
    eventQueueName,
    (job) =>
      deliverEvent(eventServices, {
        data: job.data,
        attemptsMade: job.attemptsMade,
        attempts: job.opts.attempts ?? 1,
      }),
    { connection, concurrency: settings.events.concurrency },
  );
  const relay = new Queue(eventRelayQueueName, { connection });
  await relay.upsertJobScheduler('relay', { every: eventDelivery.relayEveryMs });
  const relayWorker = new QueueWorker(eventRelayQueueName, () => relayEvents(eventServices, events), {
    connection,
    concurrency: 1,
  });
  const alerts = new Queue(alertQueueName, { connection });
  const alertWorker = new QueueWorker(alertQueueName, (job) => runAlertEngine(services.jobs, job.data), { connection, concurrency: settings.alerts.concurrency });
  const watch = new Queue(alertWatchQueueName, { connection });
  await watch.upsertJobScheduler('watch', { every: alertWatch.everyMs });
  const watchWorker = new QueueWorker(alertWatchQueueName, () => watchTenants(services.jobs, alerts), { connection, concurrency: 1 });
  const positions = new Queue(positionQueueName, { connection });
  await positions.upsertJobScheduler('read', { every: positionReading.everyMs });
  const readNow = positionRounds(services.jobs, services.flespi ?? null, services.traccar ?? null);
  const positionWorker = new QueueWorker(
    positionQueueName,
    (job) => job.name === 'traccar-forward'
      ? ingestTraccarForward(services.jobs, services.traccar ?? null, job.data)
      : readNow(),
    { connection, concurrency: 1 },
  );
  for (const [name, worker] of [
    ['Livraison des événements', delivery],
    ['Publication des événements', relayWorker],
    ["Moteur d'alertes", alertWorker],
    ['Tour des clients', watchWorker],
    ['Lecture des positions', positionWorker],
  ] as const) {
    worker.on('error', (error) => {
      console.error(`${name} : ${error.message}`);
    });
    worker.on('failed', (job, error) => {
      console.error(`${name}, essai ${String(job?.attemptsMade)} : ${error.message}`);
    });
  }
  return {
    stop: async () => {
      await Promise.all([mail.close(), delivery.close(), relayWorker.close(), alertWorker.close(), watchWorker.close(), positionWorker.close()]);
      await Promise.all([events.close(), relay.close(), alerts.close(), watch.close(), positions.close()]);
      await connection.quit();
    },
  };
}
