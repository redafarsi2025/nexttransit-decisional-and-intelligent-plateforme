// Journal des événements : écrit avec la commande, chaîné, publié et consommé sans perte ni doublon,
// même avec une coupure à chaque étape (S-02, S-23, §33.8).
import { randomUUID } from 'node:crypto';
import { eventQueueName, type NewEvent } from '@nexttransit/contracts';
import {
  openDatabase,
  recordEvent,
  recordProcessing,
  sql,
  withTenant,
  type Database,
  type EventConsumer,
} from '@nexttransit/database';
import { RuleViolation, type TenantId } from '@nexttransit/domain';
import { Queue, UnrecoverableError } from 'bullmq';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deliverEvent, relayEvents, type EventQueue } from '../../apps/workers/dist/events.js';
import { startWorker } from '../../apps/workers/dist/worker.js';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture } from './fixture.ts';
import { eventually, startValkey } from './product.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let valkey: Awaited<ReturnType<typeof startValkey>>;
let owner: pg.Client;
let admin: pg.Client;
let api: Database;
let jobs: Database;
let make: ReturnType<typeof fixture>;
let queue: Queue;

const open = (role: 'nt_app' | 'nt_worker' | 'nt_auth', maxConnections = 4) =>
  openDatabase(database.urlOf(role), {
    maxConnections,
    onError: () => {
      // Une connexion coupée par un essai : l'essai vérifie lui-même la suite.
    },
  });

beforeAll(async () => {
  [database, valkey] = await Promise.all([startProductDatabase(), startValkey()]);
  [owner, admin] = await Promise.all([database.connect('nt_owner'), database.connect()]);
  make = fixture(await database.connect('nt_owner'));
  api = open('nt_app', 10);
  jobs = open('nt_worker');
  const { hostname, port, password } = new URL(valkey.url);
  queue = new Queue(eventQueueName, { connection: { host: hostname, port: Number(port), password } });
});
afterAll(async () => {
  await queue.close();
  await Promise.all([api.close(), jobs.close()]);
  await valkey.container.stop();
  await (database as ProductDatabase | undefined)?.stop();
});

const reading = (more: Partial<NewEvent> = {}): NewEvent => ({
  event_type: 'MeterReadingRecorded',
  schema_version: 1,
  idempotency_key: randomUUID(),
  occurred_at: new Date().toISOString(),
  legal_entity_id: null,
  org_scope: null,
  source_module: 'assets',
  aggregate_type: 'meter_reading',
  aggregate_id: randomUUID(),
  aggregate_version: 1,
  actor_id: null,
  system_actor: 'essai',
  actor_role: null,
  source_channel: 'job',
  correlation_id: randomUUID(),
  causation_id: null,
  workflow_id: null,
  source_record_id: null,
  source_level: 'N0',
  ingestion_batch_id: null,
  evidence_ids: [],
  quality_status: null,
  payload: {
    assetId: randomUUID(),
    assetMeterId: randomUUID(),
    value: '1000.5',
    unitCode: 'KM',
    readAt: new Date().toISOString(),
    correctsId: null,
  },
  ...more,
});

const count = async (tenant: TenantId, sql: string, values: unknown[] = []) => {
  const { rows } = await inTenant(owner, tenant, () => owner.query<{ n: string }>(sql, values));
  return Number(rows[0]?.n);
};
const chainFaults = async (tenant: TenantId) => {
  const worker = await database.connect('nt_worker');
  const { rows } = await inTenant(worker, tenant, () => worker.query('SELECT * FROM events.chain_faults()'));
  await worker.end();
  return rows as { tenant_sequence: string; fault: string }[];
};
const newEntity = async (tenant: TenantId) => {
  const node = await make.node(tenant, 'LEGAL_ENTITY');
  return { node: node.id, label: randomUUID() };
};

describe("l'événement et sa commande, ensemble ou pas du tout (S-02)", () => {
  /** `end` reçoit le processus de la transaction, et de quoi la garder occupée pendant une coupure. */
  type End = (pid: number, busy: () => Promise<unknown>) => Promise<unknown>;
  const write = async (tenant: TenantId, end: End) => {
    const { node, label } = await newEntity(tenant);
    const event = reading();
    const outcome = await withTenant(api, tenant, async (transaction) => {
      await transaction
        .insertInto('org.operational_entity')
        .values({ tenant_id: tenant, entity_type: 'VEHICLE', org_node_id: node, label })
        .execute();
      await recordEvent(transaction, event);
      const { rows } = await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(transaction);
      await end(Number(rows[0]?.pid), () => sql`SELECT pg_sleep(30)`.execute(transaction));
    }).then(
      () => 'validée',
      () => 'annulée',
    );
    const entities = await count(tenant, 'SELECT count(*) AS n FROM org.operational_entity WHERE label = $1', [label]);
    const events = await count(tenant, 'SELECT count(*) AS n FROM events.event_log WHERE idempotency_key = $1', [
      event.idempotency_key,
    ]);
    return { outcome, entities, events };
  };

  it('validée : la ligne et son événement, numéroté dans le journal', async () => {
    const tenant = await make.tenant();
    expect(await write(tenant, () => Promise.resolve())).toEqual({ outcome: 'validée', entities: 1, events: 1 });
    expect(await count(tenant, 'SELECT max(tenant_sequence) AS n FROM events.event_log')).toBe(1);
  });

  it('erreur dans la commande : ni la ligne, ni l’événement', async () => {
    const tenant = await make.tenant();
    const failing = () => Promise.reject(new Error('panne'));
    expect(await write(tenant, failing)).toEqual({ outcome: 'annulée', entities: 0, events: 0 });
  });

  it('connexion coupée avant la validation : ni la ligne, ni l’événement', async () => {
    const tenant = await make.tenant();
    // Coupée pendant une requête, comme une panne réelle : la transaction attend, la connexion tombe.
    const cut: End = (pid, busy) =>
      Promise.all([
        busy(),
        new Promise((resolve) => setTimeout(resolve, 200)).then(() =>
          admin.query('SELECT pg_terminate_backend($1)', [pid]),
        ),
      ]);
    expect(await write(tenant, cut)).toEqual({ outcome: 'annulée', entities: 0, events: 0 });
    expect(await chainFaults(tenant)).toEqual([]);
  });

  it('refuse un événement hors contrat, et une commande rejouée avec la même clé', async () => {
    const tenant = await make.tenant();
    const record = (event: NewEvent) =>
      withTenant(api, tenant, (transaction) => recordEvent(transaction, event)).then(
        () => 'accepté',
        (error: unknown) => (error instanceof RuleViolation ? error.rule : (error as Error).name),
      );
    expect(await record(reading({ source_module: 'maintenance' }))).toBe('ZodError');
    const once = reading();
    expect(await record(once)).toBe('accepté');
    expect(await record({ ...once, aggregate_id: randomUUID() })).toBe('outbox_event_idempotency_key');
  });
});

describe('journal chaîné (S-23, §33.8)', () => {
  it('écritures simultanées : numéros sans trou ni doublon, chaîne intacte, deux clients séparés', async () => {
    const [a, b] = [await make.tenant(), await make.tenant()];
    const writes = Array.from({ length: 40 }, (_, index) =>
      withTenant(api, index % 4 === 0 ? b : a, (transaction) => recordEvent(transaction, reading())),
    );
    await Promise.all(writes);
    for (const [tenant, expected] of [
      [a, 30],
      [b, 10],
    ] as const) {
      const { rows } = await inTenant(owner, tenant, () =>
        owner.query<{ s: string }>('SELECT tenant_sequence AS s FROM events.event_log ORDER BY 1'),
      );
      expect(rows.map(({ s }) => Number(s))).toEqual(Array.from({ length: expected }, (_, i) => i + 1));
      expect(await chainFaults(tenant)).toEqual([]);
    }
  });

  it('débit mesuré chez un seul client, le cas le plus serré (sans seuil : SD-05 reste une HYPOTHÈSE)', async () => {
    const tenant = await make.tenant();
    const total = 200;
    const started = performance.now();
    await Promise.all(
      Array.from({ length: total }, () =>
        withTenant(api, tenant, (transaction) => recordEvent(transaction, reading())),
      ),
    );
    const seconds = (performance.now() - started) / 1000;
    // Mesure d'information pour le compte rendu, sur le conteneur d'essai avec 4 connexions : pas une garantie.
    console.info(
      `Chaînage S-23 : ${String(total)} événements en ${seconds.toFixed(2)} s, ${(total / seconds).toFixed(0)}/s`,
    );
    expect(await count(tenant, 'SELECT count(*) AS n FROM events.event_log', [])).toBe(total);
    expect(await chainFaults(tenant)).toEqual([]);
  });

  it('une modification d’un octet, une suppression ou une fin de chaîne réécrite se voient', async () => {
    const tenant = await make.tenant();
    for (let i = 0; i < 5; i += 1) await withTenant(api, tenant, (transaction) => recordEvent(transaction, reading()));
    expect(await chainFaults(tenant)).toEqual([]);
    // Un superutilisateur contourne l'ajout seul : la chaîne le montre quand même.
    const tamper = async (sql: string) => {
      await admin.query('ALTER TABLE events.event_log DISABLE TRIGGER event_log_append_only');
      try {
        await admin.query(sql, [tenant]);
      } finally {
        await admin.query('ALTER TABLE events.event_log ENABLE TRIGGER event_log_append_only');
      }
    };
    await tamper(
      `UPDATE events.event_log SET payload = jsonb_set(payload, '{value}', '"1000.6"')
       WHERE tenant_id = $1 AND tenant_sequence = 2`,
    );
    expect(await chainFaults(tenant)).toEqual([{ tenant_sequence: '2', fault: 'content' }]);
    await tamper('DELETE FROM events.event_log WHERE tenant_id = $1 AND tenant_sequence = 4');
    expect((await chainFaults(tenant)).map(({ fault }) => fault)).toEqual(['content', 'gap', 'link']);
    await tamper('DELETE FROM events.event_log WHERE tenant_id = $1 AND tenant_sequence = 5');
    expect((await chainFaults(tenant)).map(({ fault }) => fault)).toContain('head');
  });

  it('refuse modification et suppression du journal, même au propriétaire', async () => {
    const tenant = await make.tenant();
    await withTenant(api, tenant, (transaction) => recordEvent(transaction, reading()));
    for (const sql of ['UPDATE events.event_log SET payload = payload', 'DELETE FROM events.event_log']) {
      await expect(inTenant(owner, tenant, () => owner.query(sql))).rejects.toMatchObject({
        constraint: 'append_only',
      });
    }
  });
});

describe('publication et consommation, avec coupures', () => {
  /** L'effet du consommateur : une ligne du carnet par événement, dans la transaction de sa réception. */
  const effects = (tenant: TenantId, eventId: string) =>
    count(tenant, "SELECT count(*) AS n FROM privacy.processing_activity_log WHERE purpose = 'essai_effet' AND subject_id = $1", [
      eventId,
    ]);
  const letters = async (tenant: TenantId, eventId: string) =>
    (
      await inTenant(owner, tenant, () =>
        owner.query<Record<string, unknown>>(
          'SELECT consumer, error, attempts FROM events.dead_letter WHERE event_id = $1 ORDER BY consumer',
          [eventId],
        ),
      )
    ).rows;
  const consumerWith = (failFirst: Set<string>, alwaysFail = new Set<string>()): EventConsumer => ({
    name: 'essai.compteur',
    accepts: ['MeterReadingRecorded'],
    handle: async (transaction, event) => {
      await recordProcessing(transaction, {
        operation: 'READ',
        purpose: 'essai_effet',
        subjectType: 'event',
        subjectIds: [event.event_id],
      });
      // L'effet est écrit, puis tout s'arrête avant la validation.
      if (alwaysFail.has(event.event_id) || failFirst.delete(event.event_id)) throw new Error('panne');
    },
  });

  it('coupure entre la file et l’outbox, livraison double et consommateur en panne : un seul effet', async () => {
    const [a, b] = [await make.tenant(), await make.tenant()];
    const ids: { tenant: TenantId; id: string }[] = [];
    for (let i = 0; i < 24; i += 1) {
      const tenant = i % 3 === 0 ? b : a;
      ids.push({ tenant, id: await withTenant(api, tenant, (transaction) => recordEvent(transaction, reading())) });
    }
    // Première publication : la file reçoit 10 tâches, puis la transaction de l'outbox est perdue.
    let added = 0;
    const crashing: EventQueue = {
      add: async (name, data, options) => {
        if (added === 10) throw new Error('coupure');
        added += 1;
        return queue.add(name, data, options);
      },
    };
    const services = { jobs, consumers: [consumerWith(new Set(ids.slice(0, 4).map(({ id }) => id)))] };
    await expect(relayEvents(services, crashing)).rejects.toThrow('coupure');
    // Les événements des essais précédents partent aussi.
    expect(await relayEvents(services, queue)).toBeGreaterThanOrEqual(24);
    expect(await relayEvents(services, queue)).toBe(0);
    const waiting = await queue.getJobs(['waiting']);
    const ours = waiting.filter((job) => ids.some(({ id }) => id === job.id));
    expect(ours).toHaveLength(24); // une tâche par événement, malgré le double envoi

    // Chaque tâche est livrée deux fois ; quatre consommateurs tombent au premier essai.
    for (const job of [...ours, ...ours]) {
      const attempt = { data: job.data as unknown, attemptsMade: 0, attempts: 5 };
      await deliverEvent(services, attempt).catch(() => deliverEvent(services, { ...attempt, attemptsMade: 1 }));
    }
    for (const { tenant, id } of ids) {
      expect(await effects(tenant, id), id).toBe(1);
      expect(
        await count(tenant, 'SELECT count(*) AS n FROM events.consumer_receipt WHERE event_id = $1', [id]),
      ).toBe(1);
    }
    expect(await count(a, 'SELECT count(*) AS n FROM events.outbox_event WHERE published_at IS NULL')).toBe(0);
    await queue.obliterate({ force: true });
  });

  it('après le dernier essai, une lettre morte et aucun effet ; un autre client ne voit rien', async () => {
    const [tenant, other] = [await make.tenant(), await make.tenant()];
    const id = await withTenant(api, tenant, (transaction) => recordEvent(transaction, reading()));
    const services = { jobs, consumers: [consumerWith(new Set(), new Set([id]))] };
    const data = { tenantId: tenant, eventId: id };
    await expect(deliverEvent(services, { data, attemptsMade: 0, attempts: 2 })).rejects.toThrow('essai.compteur');
    await deliverEvent(services, { data, attemptsMade: 1, attempts: 2 });
    expect(await effects(tenant, id)).toBe(0);
    const letters = await inTenant(owner, tenant, () =>
      owner.query('SELECT consumer, error, attempts, resolved_at FROM events.dead_letter WHERE event_id = $1', [id]),
    );
    expect(letters.rows).toEqual([{ consumer: 'essai.compteur', error: 'Error', attempts: 2, resolved_at: null }]);
    // La tâche altérée qui vise l'événement depuis un autre client ne trouve rien.
    await expect(
      deliverEvent(services, { data: { tenantId: other, eventId: id }, attemptsMade: 0, attempts: 2 }),
    ).rejects.toThrow('Événement absent');
  });

  it('un consommateur en échec définitif n’empêche pas les autres, et finit en lettre morte', async () => {
    const tenant = await make.tenant();
    const id = await withTenant(api, tenant, (transaction) => recordEvent(transaction, reading()));
    const broken: EventConsumer = {
      name: 'essai.casse',
      accepts: ['MeterReadingRecorded'],
      handle: () => Promise.reject(new UnrecoverableError('cassé')),
    };
    const services = { jobs, consumers: [broken, consumerWith(new Set())] };
    const data = { tenantId: tenant, eventId: id };
    await expect(deliverEvent(services, { data, attemptsMade: 0, attempts: 2 })).rejects.toThrow('essai.casse');
    expect(await effects(tenant, id)).toBe(1);
    await deliverEvent(services, { data, attemptsMade: 1, attempts: 2 });
    expect(await effects(tenant, id)).toBe(1);
    expect(await letters(tenant, id)).toEqual([{ consumer: 'essai.casse', error: 'UnrecoverableError', attempts: 2 }]);
  });

  it('un client suspendu ne reçoit rien, mais garde la lettre morte de ce qui l’attendait', async () => {
    const tenant = await make.tenant();
    const id = await withTenant(api, tenant, (transaction) => recordEvent(transaction, reading()));
    await inTenant(owner, tenant, () => owner.query("UPDATE iam.tenant SET status = 'SUSPENDED'"));
    const elsewhere: EventConsumer = {
      name: 'essai.ailleurs',
      accepts: ['AssetCreated'],
      handle: () => Promise.resolve(),
    };
    const services = { jobs, consumers: [consumerWith(new Set()), elsewhere] };
    const data = { tenantId: tenant, eventId: id };
    await expect(deliverEvent(services, { data, attemptsMade: 0, attempts: 2 })).rejects.toThrow('essai.compteur');
    await deliverEvent(services, { data, attemptsMade: 1, attempts: 2 });
    expect(await effects(tenant, id)).toBe(0);
    expect(await letters(tenant, id)).toEqual([
      { consumer: 'essai.compteur', error: 'UnrecoverableError', attempts: 2 },
    ]);
  });

  it('le worker réel publie et livre tout seul', async () => {
    const tenant = await make.tenant();
    const auth = open('nt_auth', 1);
    const worker = await startWorker(valkey.url, {
      jobs,
      auth,
      sender: null,
      webOrigin: 'http://127.0.0.1:3100',
      consumers: [consumerWith(new Set())],
    });
    try {
      const id = await withTenant(api, tenant, (transaction) => recordEvent(transaction, reading()));
      await eventually('effet du consommateur', async () => ((await effects(tenant, id)) === 1 ? true : undefined));
    } finally {
      await worker.stop();
      await auth.close();
    }
  });
});
