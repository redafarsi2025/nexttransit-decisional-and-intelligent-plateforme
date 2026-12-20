import { mailQueueName } from '@nexttransit/contracts';
import { Worker as QueueWorker } from 'bullmq';
import { Redis } from 'ioredis';
import { runMailJob, type MailServices } from './mail-job.js';

export interface Worker {
  stop(): Promise<void>;
}

/** Se connecte à Valkey et échoue tout de suite si le service est absent ou refuse le mot de passe. */
export async function startWorker(valkeyUrl: string, services: MailServices): Promise<Worker> {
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
    concurrency: 5,
  });
  mail.on('error', (error) => {
    console.error(`File des e-mails : ${error.message}`);
  });
  // Ni l'adresse, ni le contenu de la tâche.
  mail.on('failed', (job, error) => {
    console.error(`E-mail « ${job?.name ?? 'inconnu'} », essai ${String(job?.attemptsMade)} : ${error.message}`);
  });
  return {
    stop: async () => {
      await mail.close();
      await connection.quit();
    },
  };
}
