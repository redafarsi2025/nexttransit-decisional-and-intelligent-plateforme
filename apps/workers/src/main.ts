import { startWorker } from './worker.js';

const url = process.env['VALKEY_URL'];
if (!url) throw new Error('VALKEY_URL est absente : lancer « pnpm db:init »');

const worker = await startWorker(url);
console.log('Worker prêt : connecté à Valkey');

let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await worker.stop();
  console.log('Worker arrêté proprement');
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void stop();
  });
}
