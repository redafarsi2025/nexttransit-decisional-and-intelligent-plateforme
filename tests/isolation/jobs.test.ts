// Tâches réelles avec BullMQ et Valkey : le client d'une tâche ne déborde jamais sur la suivante (E-07).
import { randomBytes, randomUUID } from 'node:crypto';
import { openDatabase, sql, type Database, type TenantTransaction } from '@nexttransit/database';
import type { TenantId } from '@nexttransit/domain';
import { Queue, QueueEvents, Worker, type ConnectionOptions } from 'bullmq';
import type pg from 'pg';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { runTenantJob } from '../../apps/workers/src/tenant-job.ts';
import { imageOf } from '../../tools/database.ts';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture } from './fixture.ts';

interface Seen {
  connection: number;
  tenants: string[];
  notes: string[];
}

let database: ProductDatabase;
let valkey: StartedTestContainer | undefined;
let jobs: Database | undefined;
let queue: Queue<unknown, Seen>;
let events: QueueEvents;
let worker: Worker<unknown, Seen>;
let owner: pg.Client;
let [a, b, suspended]: TenantId[] = [];

/** Écrit une ligne, échoue si on le demande, puis dit ce que la tâche voit et sur quelle connexion. */
async function work(transaction: TenantTransaction, name: string): Promise<Seen> {
  await sql`INSERT INTO ops.essai (tenant_id, note) VALUES (current_setting('app.tenant_id')::uuid, ${name})`.execute(
    transaction,
  );
  if (name === 'échec') throw new Error('Échec voulu au milieu de la tâche');
  const { rows } = await sql<Seen>`
    SELECT pg_backend_pid() AS connection,
      ARRAY(SELECT tenant_id::text FROM iam.tenant) AS tenants,
      ARRAY(SELECT note FROM ops.essai ORDER BY note) AS notes`.execute(transaction);
  if (!rows[0]) throw new Error('Aucune ligne');
  return rows[0];
}

beforeAll(async () => {
  const password = randomBytes(12).toString('hex');
  [database, valkey] = await Promise.all([
    startProductDatabase(),
    new GenericContainer(imageOf('valkey/valkey'))
      .withCommand(['valkey-server', '--requirepass', password])
      .withExposedPorts(6379)
      .withWaitStrategy(Wait.forLogMessage('Ready to accept connections'))
      .start(),
  ]);
  owner = await database.connect('nt_owner');
  const make = fixture(owner);
  [a, b, suspended] = [await make.tenant(), await make.tenant(), await make.tenant('SUSPENDED')];
  // Table d'essai : nt_worker n'écrit encore dans aucune table du produit.
  const expression = "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid";
  await owner.query(`
    CREATE TABLE ops.essai (id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id uuid NOT NULL, note text NOT NULL);
    ALTER TABLE ops.essai ENABLE ROW LEVEL SECURITY;
    ALTER TABLE ops.essai FORCE ROW LEVEL SECURITY;
    CREATE POLICY tenant_isolation ON ops.essai USING (${expression}) WITH CHECK (${expression});
    GRANT SELECT, INSERT ON ops.essai TO nt_worker;`);

  const pool = openDatabase(database.urlOf('nt_worker'), {
    maxConnections: 1, // toutes les tâches passent donc par la même connexion
    onError: (error) => {
      throw error;
    },
  });
  jobs = pool;
  const connection: ConnectionOptions = {
    host: '127.0.0.1',
    port: valkey.getMappedPort(6379),
    password,
    maxRetriesPerRequest: null,
  };
  const name = 'essai-isolation';
  queue = new Queue(name, { connection });
  events = new QueueEvents(name, { connection });
  await events.waitUntilReady();
  worker = new Worker(
    name,
    (job) => runTenantJob(pool, job.data, (transaction) => work(transaction, job.name)),
    { connection },
  );
  await worker.waitUntilReady();
});

afterAll(async () => {
  await (worker as Worker | undefined)?.close();
  await (events as QueueEvents | undefined)?.close();
  await (queue as Queue | undefined)?.close();
  await jobs?.close();
  await valkey?.stop();
  await (database as ProductDatabase | undefined)?.stop();
});

const run = async (name: string, data: unknown, attempts = 1) => {
  const job = await queue.add(name, data, { attempts });
  return { job, result: job.waitUntilFinished(events, 20_000) };
};

it('A puis B sur la même connexion : chacun ne voit que ses lignes', async () => {
  const first = await (await run('ligne de A', { tenantId: a })).result;
  const second = await (await run('ligne de B', { tenantId: b })).result;
  expect(first).toEqual({ connection: first.connection, tenants: [a], notes: ['ligne de A'] });
  expect(second).toEqual({ connection: first.connection, tenants: [b], notes: ['ligne de B'] });
});

it("un échec au milieu de A n'écrit rien et ne laisse rien à B", async () => {
  await expect((await run('échec', { tenantId: a })).result).rejects.toThrow('Échec voulu');
  const next = await (await run('après échec', { tenantId: b })).result;
  expect(next.tenants).toEqual([b]);
  const after = await (await run('relecture', { tenantId: a })).result;
  expect(after.notes).not.toContain('échec');
  expect(after.connection).toBe(next.connection);
});

it('une tâche aux données d’un autre client en plus du sien reste dans le sien', async () => {
  const seen = await (await run('champ en trop', { tenantId: b, tenant_id: a, tenants: [a] })).result;
  expect(seen.tenants).toEqual([b]);
});

it.each<[string, () => unknown, string]>([
  ['client suspendu', () => ({ tenantId: suspended }), 'Client indisponible'],
  ['client inconnu, même réponse', () => ({ tenantId: randomUUID() }), 'Client indisponible'],
  ["identifiant qui n'en est pas un", () => ({ tenantId: "' OR true --" }), 'Tâche sans client valide'],
  ['deux clients dans une tâche', () => ({ tenantId: [a, b] }), 'Tâche sans client valide'],
  ['aucun client', () => ({}), 'Tâche sans client valide'],
])('refuse sans relance ni écriture : %s', async (title, data, message) => {
  const { job, result } = await run(title, data(), 3);
  await expect(result).rejects.toThrow(message);
  expect((await queue.getJob(job.id ?? ''))?.attemptsMade).toBe(1);
  const admin = await database.connect();
  expect((await admin.query('SELECT FROM ops.essai WHERE note = $1', [title])).rowCount).toBe(0);
});
