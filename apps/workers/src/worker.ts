import { Redis } from 'ioredis';

export interface Worker {
  stop(): Promise<void>;
}

/** Se connecte à Valkey et échoue tout de suite si le service est absent ou refuse le mot de passe. */
export async function startWorker(valkeyUrl: string): Promise<Worker> {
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
  return {
    stop: async () => {
      await connection.quit();
    },
  };
}
