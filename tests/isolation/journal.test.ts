// Journal d'audit, carnet de la loi 18-07 et tables du journal des événements, à deux clients.
import { randomUUID } from 'node:crypto';
import { openDatabase, withTenant, type Database } from '@nexttransit/database';
import type { TenantId } from '@nexttransit/domain';
import { listInvitations, listMembers } from '@nexttransit/identity';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readDeclaration } from '../../tools/checks/isolation.ts';
import { root } from '../../tools/database.ts';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture, insert, outboxRow } from './fixture.ts';
import { inTenant, tenantLeaks, type Operation } from './two-tenants.ts';

let database: ProductDatabase;
let owner: pg.Client;
/** Prépare des lignes pendant qu'une transaction de `owner` est ouverte. */
let maker: pg.Client;
let admin: pg.Client;
let api: Database;
let make: ReturnType<typeof fixture>;

beforeAll(async () => {
  database = await startProductDatabase();
  [owner, maker, admin] = await Promise.all([
    database.connect('nt_owner'),
    database.connect('nt_owner'),
    database.connect(),
  ]);
  make = fixture(await database.connect('nt_owner'));
  api = openDatabase(database.urlOf('nt_app'), {
    maxConnections: 2,
    onError: (error) => {
      throw error;
    },
  });
});
afterAll(async () => {
  await api.close();
  await (database as ProductDatabase | undefined)?.stop();
});

type Row = Record<string, unknown>;

/** Code d'erreur et règle de PostgreSQL, ou « accepté ». */
async function verdict(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
    return 'accepté';
  } catch (error) {
    if (!(error instanceof pg.DatabaseError)) throw error;
    return [error.code, error.constraint].filter(Boolean).join(' ');
  }
}

/** Un événement validé chez ce client : il est alors dans son journal. */
const newEvent = (tenant: string) =>
  inTenant(maker, tenant, () => insert(maker, 'events.outbox_event', { tenant_id: tenant, ...outboxRow() }));

/** Lignes du journal d'audit d'un objet, lues par le propriétaire. */
const auditOf = async (tenant: TenantId, objectId: string) =>
  (
    await inTenant(owner, tenant, () =>
      owner.query<Row>(
        `SELECT actor_kind, actor_id, action, object_type, before, after FROM ops.audit_log
         WHERE object_id = $1 ORDER BY at, id`,
        [objectId],
      ),
    )
  ).rows;

describe('aucune fuite entre deux clients : journaux', () => {
  interface JournalCase {
    table: string;
    app: Operation[];
    worker: Operation[];
    updatable?: string;
    row: (tenant: string) => Promise<Row>;
    foreign?: { column: string; target: (tenant: string) => Promise<string> };
  }
  const fakeHash = Buffer.alloc(32);
  const cases: JournalCase[] = [
    {
      table: 'ops.audit_log',
      app: [],
      worker: [],
      row: () =>
        Promise.resolve({
          actor_kind: 'PLATFORM',
          action: 'INSERT',
          object_type: 'essai',
          object_id: randomUUID(),
          after: {},
        }),
    },
    {
      table: 'privacy.processing_activity_log',
      app: ['INSERT'],
      worker: ['INSERT'],
      row: () =>
        Promise.resolve({ operation: 'READ', purpose: 'essai', subject_type: 'membership', subject_id: randomUUID() }),
    },
    {
      table: 'events.outbox_event',
      app: ['SELECT', 'INSERT'],
      worker: ['SELECT', 'INSERT'],
      updatable: 'payload', // published_at : essai de la publication, dans events.test.ts
      row: () => Promise.resolve(outboxRow()),
    },
    {
      table: 'events.event_log',
      app: [],
      worker: ['SELECT'],
      row: () =>
        Promise.resolve({
          ...outboxRow(),
          id: randomUUID(),
          tenant_sequence: Math.floor(Math.random() * 1e12) + 1,
          recorded_at: new Date(),
          evidence_ids: [],
          previous_hash: fakeHash,
          payload_hash: fakeHash,
        }),
    },
    {
      table: 'events.event_sequence',
      app: [],
      worker: ['SELECT'],
      row: () => Promise.resolve({}),
    },
    {
      table: 'events.consumer_receipt',
      app: [],
      worker: ['SELECT', 'INSERT'],
      row: async (tenant) => ({ consumer: 'essai', event_id: await newEvent(tenant) }),
      foreign: { column: 'event_id', target: newEvent },
    },
    {
      table: 'events.dead_letter',
      app: [],
      worker: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'version',
      row: async (tenant) => ({ consumer: 'essai', event_id: await newEvent(tenant), error: 'Error', attempts: 1 }),
      foreign: { column: 'event_id', target: newEvent },
    },
  ];

  describe.each(['nt_app', 'nt_worker'] as const)('%s', (role) => {
    it.each(cases)('$table', async ({ table, app, worker, updatable, row, foreign }) => {
      const operations = role === 'nt_app' ? app : worker;
      // Sans droit de lecture, « RETURNING id » serait refusé : le rôle insère sans le demander.
      const add = async (client: pg.Client, tenant: string, more: Row = {}) => {
        const values = { tenant_id: tenant, ...(await row(tenant)), ...more };
        if (client === owner || operations.includes('SELECT')) return insert(client, table, values);
        const columns = Object.keys(values);
        await client.query(
          `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${String(i + 1)}`).join(', ')})`,
          Object.values(values),
        );
        return '';
      };
      const tenants = [await make.tenant(), await make.tenant()] as const;
      const found = await tenantLeaks(owner, await database.connect(role), tenants, {
        table,
        operations,
        ...(updatable && { updatable }),
        insert: (client, tenant) => add(client, tenant),
        ...(foreign && {
          insertParent: (_client, tenant) => foreign.target(tenant),
          insertChild: (client, tenant, parent) => add(client, tenant, { [foreign.column]: parent }),
        }),
      });
      expect(found).toEqual([]);
    });
  });
});

describe("journal d'audit", () => {
  it('inscrit chaque changement d’une donnée sensible avec son acteur : membre, support, ou plateforme', async () => {
    const tenant = await make.tenant();
    const member = await make.member(tenant);
    const author = await make.member(tenant);
    const support = await make.support(tenant, author.id, null);
    const node = await make.node(tenant, 'LEGAL_ENTITY');
    const rename = (name: string, actor?: Parameters<typeof withTenant>[3]) =>
      withTenant(
        api,
        tenant,
        (transaction) =>
          transaction.updateTable('org.org_node').set({ name }).where('id', '=', node.id).execute(),
        actor,
      );
    await rename('Par un membre', member.actor);
    await rename('Par le support', support.actor);
    await rename('Sans acteur');

    const rows = await auditOf(tenant, node.id);
    expect(rows.map(({ action, actor_kind, actor_id }) => [action, actor_kind, actor_id])).toEqual([
      ['INSERT', 'PLATFORM', null],
      ['UPDATE', 'MEMBER', member.id],
      ['UPDATE', 'SUPPORT', support.userId],
      ['UPDATE', 'PLATFORM', null],
    ]);
    expect(rows[1]).toMatchObject({
      object_type: 'org.org_node',
      before: { name: 'Nœud fictif' },
      after: { name: 'Par un membre' },
    });
    // L'accès support lui-même est visible dans le journal du client (§33.4).
    expect(await auditOf(tenant, support.id)).toMatchObject([
      { action: 'INSERT', object_type: 'iam.support_access_grant', after: { reason: 'Essai' } },
    ]);
  });

  it('refuse un acteur que la base ne reconnaît pas chez ce client, au journal comme au carnet', async () => {
    const [tenant, other] = [await make.tenant(), await make.tenant()];
    const author = await make.member(tenant);
    const stranger = await make.member(other);
    const expired = await make.support(tenant, author.id, null, {
      from: -2,
      to: -1,
    });
    const revoked = await make.support(tenant, author.id, null, {
      revoked: true,
    });
    const elsewhere = await make.support(other, stranger.id, null);
    const node = await make.node(tenant, 'LEGAL_ENTITY');
    const app = await database.connect('nt_app');
    const as = (kind: string, id: string, query: string, values: unknown[]) =>
      verdict(() =>
        inTenant(app, tenant, async () => {
          await app.query(`SELECT set_config('app.actor_kind', $1, true), set_config('app.actor_id', $2, true)`, [
            kind,
            id,
          ]);
          await app.query(query, values);
        }),
      );
    const rename = (kind: string, id: string) =>
      as(kind, id, `UPDATE org.org_node SET name = 'Forcé' WHERE id = $1`, [node.id]);
    const note = (kind: string, id: string) =>
      as(
        kind,
        id,
        `INSERT INTO privacy.processing_activity_log (tenant_id, operation, purpose, subject_type, subject_id)
         VALUES ($1, 'READ', 'essai', 'membership', $2)`,
        [tenant, author.id],
      );
    const refused = '23514 known_actor';
    for (const write of [rename, note]) {
      expect(await write('MEMBER', stranger.id)).toBe(refused);
      expect(await write('MEMBER', randomUUID())).toBe(refused);
      expect(await write('SUPPORT', expired.userId)).toBe(refused);
      expect(await write('SUPPORT', revoked.userId)).toBe(refused);
      expect(await write('SUPPORT', elsewhere.userId)).toBe(refused);
      expect(await write('PLATFORM', '')).toBe(refused);
      expect(await write('', author.id)).toBe(refused);
      expect(await write('MEMBER', author.id)).toBe('accepté');
    }
    expect((await auditOf(tenant, node.id)).at(-1)).toMatchObject({
      actor_kind: 'MEMBER',
      actor_id: author.id,
    });
  });

  it("ne copie jamais l'empreinte d'un jeton d'invitation", async () => {
    const tenant = await make.tenant();
    const author = await make.member(tenant);
    const id = await inTenant(owner, tenant, () =>
      insert(owner, 'iam.invitation', {
        tenant_id: tenant,
        email: 'invite@essai.invalid',
        role_code: 'AUDITOR',
        scope: 'TENANT',
        created_by: author.id,
        expires_at: new Date(Date.now() + 3_600_000),
        token_hash: Buffer.alloc(32, 7),
      }),
    );
    const [entry] = await auditOf(tenant, id);
    expect(entry?.after).toMatchObject({ email: 'invite@essai.invalid' });
    expect(entry?.after).not.toHaveProperty('token_hash');
  });

  it("inscrit les décisions d'un import, sans copier le fichier ni le contenu des lignes", async () => {
    const tenant = await make.tenant();
    const { id: recordId } = await make.checkedRecord(tenant);
    const [{ batch_id: batchId } = { batch_id: '' }] = (
      await inTenant(owner, tenant, () =>
        owner.query<{ batch_id: string }>('SELECT batch_id FROM ingest.source_record WHERE id = $1', [recordId]),
      )
    ).rows;
    const batch = await auditOf(tenant, batchId);
    expect(batch.map(({ action, object_type }) => [action, object_type])).toEqual([
      ['INSERT', 'ingest.ingestion_batch'],
      ['UPDATE', 'ingest.ingestion_batch'],
      ['UPDATE', 'ingest.ingestion_batch'],
    ]);
    expect(batch.at(-1)?.after).toMatchObject({ file_name: 'releves.csv', status: 'CHECKED' });
    for (const { before, after } of batch) {
      expect(before ?? {}).not.toHaveProperty('original');
      expect(after ?? {}).not.toHaveProperty('original');
    }
    const record = await auditOf(tenant, recordId);
    expect(record.map(({ action }) => action)).toEqual(['INSERT', 'UPDATE']);
    expect(record[1]?.after).toMatchObject({ status: 'VALID' });
    for (const { before, after } of record) {
      for (const image of [before, after]) {
        expect(image ?? {}).not.toHaveProperty('raw');
        expect(image ?? {}).not.toHaveProperty('normalized');
      }
    }
  });

  it('chaque table d’un client est suivie par le journal, ou dit pourquoi elle ne l’est pas', async () => {
    // Un journal ne se suit pas lui-même ; les événements sont déjà enregistrés et chaînés.
    const notAudited: Record<string, string> = {
      'ops.audit_log': 'le journal lui-même',
      'privacy.processing_activity_log': 'carnet en ajout seul',
      'events.outbox_event': 'copiée dans le journal chaîné des événements',
      'events.event_log': 'journal chaîné, en ajout seul',
      'events.event_sequence': 'compteur technique du journal chaîné',
      'events.consumer_receipt': 'réception technique, en ajout seul',
      'events.dead_letter': "file d'exploitation, sans donnée métier",
      'ops.sync_operation': 'registre des saisies reçues, en ajout seul : dit déjà qui, quand et depuis quel appareil',
      'ops.sync_upload_part': 'octets en transit, jamais rendus, effacés dès que le fichier est joint',
      'kpi.kpi_input_link': 'en ajout seul, écrite avec son résultat, dont le nombre de lignes est au journal',
      'decision.rule_run': "passage du moteur, réécrit toutes les quelques minutes, sans donnée métier",
      'decision.rule_exception': 'recalculée par le moteur ; chaque jugement qui change est gardé dans rule_evaluation',
      'decision.rule_evaluation': 'en ajout seul, écrite par la base',
      'decision.alert_event': "l'historique d'une alerte, en ajout seul, écrit par la base",
      'decision.alert_link': 'en ajout seul, écrit par la base',
      'telemetry.telemetry_inbox': 'message brut reçu, effacé après quelques jours ; le copier au journal le garderait',
      'telemetry.gps_position': "position reçue, jamais modifiée, effacée à la fin de sa durée : le journal ne doit pas en garder de copie. L'effacement et les lectures sont au carnet",
    };
    const { tables } = readDeclaration(root);
    const tenantTables = Object.entries(tables)
      .filter(([, { scope }]) => scope === 'TENANT_SCOPED')
      .map(([name]) => name);
    const { rows } = await admin.query<{ name: string }>(
      `SELECT n.nspname || '.' || c.relname AS name FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_proc p ON p.oid = t.tgfoid
       WHERE p.proname = 'audit_row' AND p.pronamespace = 'ops'::regnamespace
         AND t.tgenabled = 'O' AND (t.tgtype & 28) = 28`, // INSERT, DELETE et UPDATE
    );
    const audited = new Set(rows.map(({ name }) => name));
    const missing = tenantTables.filter((name) => !audited.has(name) && !(name in notAudited));
    expect(missing).toEqual([]);
    for (const name of Object.keys(notAudited)) expect(tenantTables).toContain(name);
  });
});

describe('tables en ajout seul', () => {
  it.each([
    'ops.audit_log',
    'privacy.processing_activity_log',
    'events.event_log',
    'events.consumer_receipt',
    'ops.sync_operation',
  ])('%s refuse modification et suppression, même au propriétaire', async (table) => {
    const tenant = await make.tenant();
    const member = await make.member(tenant);
    const event = await newEvent(tenant);
    await inTenant(owner, tenant, async () => {
      await owner.query(
        `INSERT INTO privacy.processing_activity_log (tenant_id, operation, purpose, subject_type, subject_id)
         VALUES ($1, 'READ', 'essai', 'membership', $2)`,
        [tenant, member.id],
      );
      await owner.query(`INSERT INTO events.consumer_receipt (tenant_id, consumer, event_id) VALUES ($1, 'essai', $2)`, [
        tenant,
        event,
      ]);
      await owner.query(`INSERT INTO ops.sync_operation (tenant_id, id, kind, request_sha256, created_by) VALUES ($1, $2, 'DEFECT', $3, $4)`, [
        tenant,
        randomUUID(),
        '0'.repeat(64),
        member.id,
      ]);
    });
    const change = (sql: string) => verdict(() => inTenant(owner, tenant, () => owner.query(sql)));
    const refused = '23514 append_only';
    expect(await change(`UPDATE ${table} SET tenant_id = tenant_id`)).toBe(refused);
    expect(await change(`DELETE FROM ${table}`)).toBe(refused);
    if (table !== 'events.consumer_receipt') {
      expect(await verdict(() => admin.query(`TRUNCATE ${table} CASCADE`))).toBe(refused);
    }
  });
});

describe('carnet des traitements (loi 18-07, S-04)', () => {
  const readCarnet = async (tenant: TenantId) =>
    (
      await inTenant(owner, tenant, () =>
        owner.query<Row>(
          `SELECT actor_kind, actor_id, operation, purpose, subject_type, subject_id
           FROM privacy.processing_activity_log ORDER BY at, id`,
        ),
      )
    ).rows;

  it('inscrit la consultation des membres et des invitations, avec celui qui consulte', async () => {
    const tenant = await make.tenant();
    const reader = await make.member(tenant);
    await make.role(tenant, reader.id, 'TENANT_ADMIN', null);
    const other = await make.member(tenant);
    await inTenant(owner, tenant, () =>
      insert(owner, 'iam.invitation', {
        tenant_id: tenant,
        email: 'invite@essai.invalid',
        role_code: 'AUDITOR',
        scope: 'TENANT',
        created_by: reader.id,
        expires_at: new Date(Date.now() + 3_600_000),
      }),
    );
    const members = await withTenant(api, tenant, (transaction) => listMembers(transaction, reader.actor), reader.actor);
    const invitations = await withTenant(
      api,
      tenant,
      (transaction) => listInvitations(transaction, reader.actor),
      reader.actor,
    );
    const expected = (subjectType: string, ids: string[]) =>
      ids.map((id) => ({
        actor_kind: 'MEMBER',
        actor_id: reader.id,
        operation: 'READ',
        purpose: 'member_administration',
        subject_type: subjectType,
        subject_id: id,
      }));
    const carnet = await readCarnet(tenant);
    expect(carnet).toHaveLength(members.length + invitations.length);
    expect(carnet).toEqual(
      expect.arrayContaining([
        ...expected('membership', [reader.id, other.id]),
        ...expected('invitation', invitations.map(({ id }) => id)),
      ]),
    );
  });

  it("l'heure et l'acteur ne viennent jamais de l'application", async () => {
    const tenant = await make.tenant();
    const member = await make.member(tenant);
    const app = await database.connect('nt_app');
    const add = (columns: string, values: unknown[]) =>
      verdict(() =>
        inTenant(app, tenant, () =>
          app.query(
            `INSERT INTO privacy.processing_activity_log (tenant_id, operation, purpose, subject_type, subject_id${columns})
             VALUES (${values.map((_, i) => `$${String(i + 1)}`).join(', ')})`,
            values,
          ),
        ),
      );
    const base = [tenant, 'READ', 'essai', 'membership', member.id];
    expect(await add(', actor_kind, actor_id', [...base, 'MEMBER', member.id])).toBe('42501');
    expect(await add(', at', [...base, new Date(0)])).toBe('42501');
    expect(await add('', base)).toBe('accepté');
    expect(await readCarnet(tenant)).toMatchObject([{ actor_kind: 'PLATFORM', actor_id: null }]);
  });
});
