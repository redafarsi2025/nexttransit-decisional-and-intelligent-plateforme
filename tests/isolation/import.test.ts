// Import de fichiers (mission 1.6) avec la vraie base : 500 lignes importées deux fois sans doublon,
// isolation entre clients, droits par nœud, publication bloquée par un contrôle rouge, règles tenues par la base.
import { openDatabase, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  RuleViolation,
  type IngestionBatchId,
  type LegalEntityId,
  type MembershipId,
  type OrgNodeId,
  type SourceRecordId,
  type SourceSystemId,
  type TenantId,
} from '@nexttransit/domain';
import { authorize } from '@nexttransit/identity';
import {
  checkBatch,
  createSource,
  depositFile,
  excludeRecord,
  listBatches,
  listRecords,
  mapColumns,
  publishBatch,
  readBatch,
  rejectBatch,
  type Caller,
  type Mapping,
  type NewFile,
  type Registry,
} from '@nexttransit/ingestion';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture } from './fixture.ts';
import { race } from './race.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let api: Database;
let make: ReturnType<typeof fixture>;
let owner: pg.Client;
let app: pg.Client;
let observer: pg.Client;

beforeAll(async () => {
  database = await startProductDatabase();
  api = openDatabase(database.urlOf('nt_app'), {
    maxConnections: 4,
    onError: (error) => {
      throw error;
    },
  });
  make = fixture(await database.connect('nt_owner'));
  owner = await database.connect('nt_owner');
  app = await database.connect('nt_app');
  observer = await database.connect();
});
afterAll(async () => {
  await (api as Database | undefined)?.close();
  await (database as ProductDatabase | undefined)?.stop();
});

const limits = { maxBytes: 1_000_000, maxRows: 1000 };
/** Le centre d'import seul, sans registre : ce que le registre des actifs ajoute est essayé dans assets.test.ts. */
const withoutRegistry: Registry = {
  review: () => Promise.resolve(new Map()),
  standing: (_transaction, _kind, records) => Promise.resolve(new Set(records)),
  apply: () => Promise.resolve(),
};
const header = 'Code engin;Date du relevé;Kilométrage;Heures moteur';
const mapping: Mapping = {
  fields: { asset_code: 'Code engin', read_at: 'Date du relevé', km_value: 'Kilométrage', hours_value: 'Heures moteur' },
  dateOrder: 'DMY',
  decimalSeparator: ',',
};
const csv = (...lines: string[]) => new TextEncoder().encode([header, ...lines].join('\r\n'));
/** 500 relevés : camions en km, engins en heures moteur, avec la virgule décimale d'un export Excel en français. */
const fiveHundred = () =>
  csv(
    ...Array.from({ length: 500 }, (_, index) =>
      index % 2 === 0
        ? `CAM-${String(index)};19/12/2026 08:00;${String(100_000 + index)},5;`
        : `ENG-${String(index)};19/12/2026;;${String(4_000 + index)},25`,
    ),
  );

interface Organization {
  tenant: TenantId;
  entity: { id: LegalEntityId; nodeId: OrgNodeId };
  site: OrgNodeId;
  admin: MembershipId;
  source: SourceSystemId;
}

/** Un client fictif : une entité juridique, un dépôt, un administrateur et une source de fichiers. */
async function organization(): Promise<Organization> {
  const tenant = await make.tenant();
  const entity = await make.legalEntity(tenant);
  const site = await make.node(tenant, 'SITE', { id: entity.nodeId, type: 'LEGAL_ENTITY' });
  const admin = (await make.member(tenant)).id;
  await make.role(tenant, admin, 'TENANT_ADMIN', null);
  const source = await as(tenant, admin, (transaction, caller) =>
    createSource(transaction, caller, { name: 'Relevés du dépôt', sourceLevel: 'N0', ownerId: admin, expectedEvery: '7 days' }),
  );
  return { tenant, entity, site: site.id, admin, source };
}

const callerOf = (transaction: TenantTransaction, membershipId: MembershipId): Caller => {
  const authorization = authorize(transaction, { kind: 'MEMBER', membershipId });
  return { membershipId, can: (permission, node) => authorization.can(permission, node) };
};

/** Agit comme le fera l'API : client de la session, droits relus en base. */
function as<T>(
  tenant: TenantId,
  member: MembershipId,
  work: (transaction: TenantTransaction, caller: Caller) => Promise<T>,
): Promise<T> {
  return withTenant(api, tenant, (transaction) => work(transaction, callerOf(transaction, member)));
}

const fileOf = (org: Organization, bytes: Uint8Array, more: Partial<NewFile> = {}): NewFile => ({
  sourceId: org.source,
  kind: 'METER_READING',
  legalEntityId: org.entity.id,
  siteNodeId: null,
  fileName: 'releves-decembre.csv',
  bytes,
  ...more,
});

/** Dépose, fait la correspondance et contrôle. */
async function prepared(org: Organization, bytes: Uint8Array, member = org.admin, more: Partial<NewFile> = {}) {
  return as(org.tenant, member, async (transaction, caller) => {
    const deposit = await depositFile(transaction, caller, fileOf(org, bytes, more), limits);
    await mapColumns(transaction, caller, deposit.batchId, mapping);
    const counts = await checkBatch(transaction, caller, deposit.batchId, withoutRegistry);
    return { ...deposit, counts };
  });
}

/** Publie en acceptant `acceptedWarnings` lignes ambre : le nombre que la personne a vu au dernier contrôle. */
const publish = (org: Organization, batchId: IngestionBatchId, member = org.admin, acceptedWarnings = 0) =>
  as(org.tenant, member, (transaction, caller) => publishBatch(transaction, caller, batchId, { acceptedWarnings }, withoutRegistry));

async function refusal(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
    return 'accepté';
  } catch (error) {
    if (error instanceof AccessDenied) return 'refusé';
    if (error instanceof RuleViolation) return error.rule;
    if (error instanceof pg.DatabaseError) return [error.code, error.constraint].filter(Boolean).join(' ');
    throw error;
  }
}

const ledgerSize = async (tenant: TenantId) =>
  inTenant(owner, tenant, async () => {
    const { rows } = await owner.query<{ count: string }>('SELECT count(*) FROM ingest.idempotency_ledger');
    return Number(rows[0]?.count);
  });

describe('500 lignes importées deux fois sans doublon', () => {
  it('le second lot reconnaît chaque ligne et ne publie rien de plus', async () => {
    const org = await organization();
    const first = await prepared(org, fiveHundred());
    expect(first.rowCount).toBe(500);
    expect(first.proposedMapping).toBeNull();
    expect(first.counts).toMatchObject({ VALID: 500, INVALID: 0 });
    const published = await publish(org, first.batchId);
    expect(published.outcome).toBe('PUBLISHED');
    expect(published.counts).toMatchObject({ PUBLISHED: 500, DUPLICATE: 0 });
    if (published.outcome === 'PUBLISHED') expect(published.published).toHaveLength(500);

    // Même fichier, octet pour octet : nouveau lot, correspondance proposée, rien de publié deux fois.
    const second = await prepared(org, fiveHundred());
    expect(second.batchId).not.toBe(first.batchId);
    expect(second.proposedMapping).toEqual({ ...mapping, fields: Object.fromEntries(Object.entries(mapping.fields).sort()) });
    expect(second.counts).toMatchObject({ WARNING: 500, VALID: 0 });
    // 500 lignes ambre (« déjà publiée ») : rien ne part tant que la personne ne les a pas acceptées.
    expect(await publish(org, second.batchId)).toMatchObject({ outcome: 'NEEDS_ACCEPTANCE', counts: { WARNING: 500 } });
    const again = await publish(org, second.batchId, org.admin, 500);
    expect(again).toMatchObject({ outcome: 'PUBLISHED', published: [], counts: { PUBLISHED: 0, DUPLICATE: 500 } });
    expect(await ledgerSize(org.tenant)).toBe(500);

    const [a, b] = await as(org.tenant, org.admin, (transaction, caller) =>
      Promise.all([readBatch(transaction, caller, first.batchId), readBatch(transaction, caller, second.batchId)]),
    );
    expect(a.fileHash).toHaveLength(64);
    expect(a.fileHash).toBe(b.fileHash);
    expect(a.mappingVersion).toBe(1);
    expect(b.mappingVersion).toBe(1); // même correspondance : même version, pas de copie
    expect(a).toMatchObject({ status: 'PUBLISHED', createdBy: org.admin, decidedBy: org.admin, acceptedWarnings: 0 });
    expect(b).toMatchObject({ acceptedWarnings: 500 });
    expect(a.decidedAt).toBeInstanceOf(Date);
    const [row] = await as(org.tenant, org.admin, (transaction, caller) =>
      listRecords(transaction, caller, first.batchId, { limit: 1 }),
    );
    expect(row).toMatchObject({
      rowNumber: 2,
      raw: ['CAM-0', '19/12/2026 08:00', '100000,5', ''],
      status: 'PUBLISHED',
      normalized: { asset_code: 'CAM-0', read_at: '2026-12-19T07:00:00.000Z', km_value: '100000.5' },
    });
  });

  it('deux lots des mêmes lignes publiés au même moment ne les publient qu’une fois', async () => {
    const org = await organization();
    const one = await prepared(org, fiveHundred());
    const two = await prepared(org, fiveHundred());
    const results: unknown[] = [];
    const second = await race(
      observer,
      (hold) =>
        as(org.tenant, org.admin, async (transaction, caller) => {
          results.push(await publishBatch(transaction, caller, one.batchId, { acceptedWarnings: 0 }, withoutRegistry));
          await hold();
        }),
      () => publish(org, two.batchId),
    );
    expect(results[0]).toMatchObject({ outcome: 'PUBLISHED', counts: { PUBLISHED: 500 } });
    // Le second voit les lignes du premier : elles deviennent ambre, à accepter, et ne sont jamais publiées deux fois.
    expect(second).toMatchObject({ outcome: 'NEEDS_ACCEPTANCE', counts: { WARNING: 500 } });
    expect(await publish(org, two.batchId, org.admin, 500)).toMatchObject({ counts: { PUBLISHED: 0, DUPLICATE: 500 } });
    expect(await ledgerSize(org.tenant)).toBe(500);
  });

  it('deux lots qui se contredisent, publiés au même moment : le second est bloqué, pas compté comme doublon', async () => {
    const org = await organization();
    const one = await prepared(org, csv('CAM-1;19/12/2026;1200;'));
    const two = await prepared(org, csv('CAM-1;19/12/2026;1300;'));
    expect(two.counts).toMatchObject({ VALID: 1 }); // contrôlé avant la publication du premier
    const second = await race(
      observer,
      (hold) =>
        as(org.tenant, org.admin, async (transaction, caller) => {
          await publishBatch(transaction, caller, one.batchId, { acceptedWarnings: 0 }, withoutRegistry);
          await hold();
        }),
      () => publish(org, two.batchId),
    );
    expect(second).toMatchObject({ outcome: 'BLOCKED', counts: { INVALID: 1 } });
  });

  it('le même fichier chez un autre client est publié chez lui, sans voir le premier', async () => {
    const first = await organization();
    const other = await organization();
    await publish(first, (await prepared(first, fiveHundred())).batchId);
    const theirs = await prepared(other, fiveHundred());
    expect(theirs.counts).toMatchObject({ VALID: 500 });
    expect(theirs.proposedMapping).toBeNull();
    expect(await publish(other, theirs.batchId)).toMatchObject({ counts: { PUBLISHED: 500 } });
  });
});

describe('contrôle, exclusion et publication', () => {
  it('une ligne rouge bloque tout ; exclue avec son motif, le reste est publié', async () => {
    const org = await organization();
    const batch = await prepared(org, csv('CAM-1;19/12/2026;1200;', 'CAM-2;19/12/2026;-5;', 'CAM-3;19/12/2026;;'));
    expect(batch.counts).toMatchObject({ VALID: 1, INVALID: 2 });
    expect(await publish(org, batch.batchId)).toMatchObject({ outcome: 'BLOCKED', counts: { INVALID: 2 } });
    expect(await ledgerSize(org.tenant)).toBe(0);
    expect((await as(org.tenant, org.admin, (t, c) => readBatch(t, c, batch.batchId))).status).toBe('CHECKED');

    const invalid = await as(org.tenant, org.admin, (transaction, caller) =>
      listRecords(transaction, caller, batch.batchId, { statuses: ['INVALID'], limit: 10 }),
    );
    expect(invalid.map(({ rowNumber, issues }) => [rowNumber, issues])).toEqual([
      [3, [{ code: 'NEGATIVE', severity: 'RED', field: 'km_value' }]],
      [4, [{ code: 'NO_READING', severity: 'RED' }]],
    ]);
    for (const { id } of invalid) {
      await as(org.tenant, org.admin, (transaction, caller) => excludeRecord(transaction, caller, id, 'Relevé à refaire'));
    }
    expect(await publish(org, batch.batchId)).toMatchObject({
      outcome: 'PUBLISHED',
      counts: { PUBLISHED: 1, EXCLUDED: 2, INVALID: 0 },
    });
    const excluded = await as(org.tenant, org.admin, (transaction, caller) =>
      listRecords(transaction, caller, batch.batchId, { statuses: ['EXCLUDED'], limit: 10 }),
    );
    expect(excluded).toHaveLength(2);
    expect(excluded[0]).toMatchObject({ excludedBy: org.admin, exclusionReason: 'Relevé à refaire' });
    expect(excluded[0]?.excludedAt).toBeInstanceOf(Date);
  });

  it('une ligne ambre se publie seulement quand la personne a accepté exactement ce qu’elle a vu', async () => {
    const org = await organization();
    const batch = await prepared(org, csv('CAM-1;19/12/2026;1200;', 'CAM-1;19/12/2026;1200;', 'CAM-2;19/12/2026;5;'));
    expect(batch.counts).toMatchObject({ VALID: 2, WARNING: 1 }); // doublon dans le fichier
    expect(await publish(org, batch.batchId, org.admin, 0)).toMatchObject({ outcome: 'NEEDS_ACCEPTANCE' });
    expect(await publish(org, batch.batchId, org.admin, 2)).toMatchObject({ outcome: 'NEEDS_ACCEPTANCE' });
    expect(await ledgerSize(org.tenant)).toBe(0);
    expect(await publish(org, batch.batchId, org.admin, 1)).toMatchObject({
      outcome: 'PUBLISHED',
      counts: { PUBLISHED: 2, DUPLICATE: 1 },
    });
    const summary = await as(org.tenant, org.admin, (t, c) => readBatch(t, c, batch.batchId));
    expect(summary).toMatchObject({ acceptedWarnings: 1, decidedBy: org.admin });
  });

  it("un réimport qui contredit une valeur publiée est bloqué : une correction n'est pas un réimport", async () => {
    const org = await organization();
    await publish(org, (await prepared(org, csv('CAM-1;19/12/2026;1200;'))).batchId);
    const changed = await prepared(org, csv('CAM-1;19/12/2026;1300;'));
    expect(changed.counts).toMatchObject({ INVALID: 1 });
    const [row] = await as(org.tenant, org.admin, (t, c) => listRecords(t, c, changed.batchId, { limit: 1 }));
    expect(row?.issues).toEqual([{ code: 'CONFLICT_WITH_IMPORTED', severity: 'RED' }]);
  });

  it("montre un châssis déjà publié pour un autre actif, chez ce client seulement", async () => {
    const org = await organization();
    const other = await organization();
    const assets: Mapping = {
      fields: { internal_code: 'Code', class_code: 'Classe', chassis: 'Châssis' },
      dateOrder: 'DMY',
      decimalSeparator: ',',
    };
    const register = (target: Organization, line: string) =>
      as(target.tenant, target.admin, async (transaction, caller) => {
        const bytes = new TextEncoder().encode(`Code;Classe;Châssis\n${line}\n`);
        const { batchId } = await depositFile(transaction, caller, { ...fileOf(target, bytes), kind: 'ASSET_REGISTER', siteNodeId: target.site }, limits);
        await mapColumns(transaction, caller, batchId, assets);
        await checkBatch(transaction, caller, batchId, withoutRegistry);
        const [row] = await listRecords(transaction, caller, batchId, { limit: 1 });
        return { batchId, row };
      });
    await publish(org, (await register(org, 'A1;CAM;VF1234')).batchId);
    const { row } = await register(org, 'A2;CAM;vf1234');
    expect(row).toMatchObject({ status: 'WARNING', issues: [{ code: 'DUPLICATE_IDENTIFIER', severity: 'AMBER', field: 'chassis' }] });
    expect((await register(org, 'A1;CAM;VF1234')).row?.issues).toEqual([{ code: 'ALREADY_IMPORTED', severity: 'AMBER' }]);
    expect((await register(other, 'B1;CAM;VF1234')).row).toMatchObject({ status: 'VALID', issues: [] });
  });

  it('suit les états du lot : publier exige un contrôle, un lot clos ne change plus', async () => {
    const org = await organization();
    const { batchId } = await as(org.tenant, org.admin, (transaction, caller) =>
      depositFile(transaction, caller, fileOf(org, csv('CAM-1;19/12/2026;1;')), limits),
    );
    const step = <T>(work: (transaction: TenantTransaction, caller: Caller) => Promise<T>) =>
      refusal(() => as(org.tenant, org.admin, work));
    expect(await step((t, c) => checkBatch(t, c, batchId, withoutRegistry))).toBe('import.batch_received');
    // La base exige une correspondance pour un lot rejeté : le refus est dit avant elle.
    expect(await step((t, c) => rejectBatch(t, c, batchId, 'Trop tôt'))).toBe('import.batch_received');
    expect(await step((t, c) => mapColumns(t, c, batchId, mapping))).toBe('accepté');
    expect(await step((t, c) => publishBatch(t, c, batchId, { acceptedWarnings: 0 }, withoutRegistry))).toBe('import.batch_mapped');
    expect(await step((t, c) => rejectBatch(t, c, batchId, ' '))).toBe('import.reason_required');
    expect(await step((t, c) => rejectBatch(t, c, batchId, 'Mauvais fichier'))).toBe('accepté');
    expect(await step((t, c) => mapColumns(t, c, batchId, mapping))).toBe('import.batch_rejected');
    expect(await step((t, c) => publishBatch(t, c, batchId, { acceptedWarnings: 0 }, withoutRegistry))).toBe('import.batch_rejected');
    expect(await step((t, c) => readBatch(t, c, batchId))).toBe('accepté');
  });

  it('garde une nouvelle version quand la correspondance change ; le lot précédent garde la sienne', async () => {
    const org = await organization();
    const first = await prepared(org, csv('CAM-1;19/12/2026;1;'));
    const second = await prepared(org, csv('CAM-1;19/12/2026;1;'));
    await as(org.tenant, org.admin, (transaction, caller) =>
      mapColumns(transaction, caller, second.batchId, { ...mapping, decimalSeparator: '.' }),
    );
    const versions = await as(org.tenant, org.admin, async (transaction, caller) => [
      (await readBatch(transaction, caller, first.batchId)).mappingVersion,
      (await readBatch(transaction, caller, second.batchId)).mappingVersion,
    ]);
    expect(versions).toEqual([1, 2]);
  });

  it('refuse un fichier illisible sans rien écrire', async () => {
    const org = await organization();
    const bytes = new Uint8Array([...new TextEncoder().encode(`${header}\r\nR`), 0xe9]);
    expect(await refusal(() => prepared(org, bytes))).toBe('import.not_utf8');
    expect(await inTenant(owner, org.tenant, async () => (await owner.query('SELECT FROM ingest.ingestion_batch')).rowCount)).toBe(0);
  });
});

describe('droits et isolation', () => {
  it("un autre client ne lit ni ne touche un lot, même avec son identifiant", async () => {
    const org = await organization();
    const other = await organization();
    const batch = await prepared(org, csv('CAM-1;19/12/2026;1;'));
    const [record] = await as(org.tenant, org.admin, (t, c) => listRecords(t, c, batch.batchId, { limit: 1 }));
    const recordId = record?.id as SourceRecordId;
    const attempts: [string, (transaction: TenantTransaction, caller: Caller) => Promise<unknown>][] = [
      ['lire', (t, c) => readBatch(t, c, batch.batchId)],
      ['lister les lignes', (t, c) => listRecords(t, c, batch.batchId, { limit: 10 })],
      ['faire la correspondance', (t, c) => mapColumns(t, c, batch.batchId, mapping)],
      ['contrôler', (t, c) => checkBatch(t, c, batch.batchId, withoutRegistry)],
      ['publier', (t, c) => publishBatch(t, c, batch.batchId, { acceptedWarnings: 0 }, withoutRegistry)],
      ['rejeter', (t, c) => rejectBatch(t, c, batch.batchId, 'non')],
      ['exclure une ligne', (t, c) => excludeRecord(t, c, recordId, 'non')],
      ['déposer dans sa source', (t, c) => depositFile(t, c, { ...fileOf(org, csv('X;19/12/2026;1;')), legalEntityId: other.entity.id }, limits)],
      ['déposer pour son entité', (t, c) => depositFile(t, c, { ...fileOf(other, csv('X;19/12/2026;1;')), legalEntityId: org.entity.id }, limits)],
      ['nommer un de ses membres propriétaire', (t, c) => createSource(t, c, { name: 'x', sourceLevel: 'N0', ownerId: org.admin, expectedEvery: null })],
    ];
    for (const [label, work] of attempts) {
      expect(`${label} : ${await refusal(() => as(other.tenant, other.admin, work))}`).toBe(`${label} : refusé`);
    }
    const seen = await withTenant(api, other.tenant, (transaction) =>
      listBatches(transaction, authorize(transaction, { kind: 'MEMBER', membershipId: other.admin }).visibleNodes('import.read'), authorize(transaction, { kind: 'MEMBER', membershipId: other.admin }).visibleNodes('expense.read')),
    );
    expect(seen).toEqual([]);
  });

  it('suit les rôles et la portée : lecture seule, dépôt limité au site, sans rôle ou suspendu', async () => {
    const org = await organization();
    const otherSite = await make.node(org.tenant, 'SITE', { id: org.entity.nodeId, type: 'LEGAL_ENTITY' });
    const auditor = (await make.member(org.tenant)).id;
    await make.role(org.tenant, auditor, 'AUDITOR', null);
    const siteManager = (await make.member(org.tenant)).id;
    await make.role(org.tenant, siteManager, 'FLEET_MANAGER', org.site);
    const nobody = (await make.member(org.tenant)).id;
    const suspended = (await make.member(org.tenant, { status: 'SUSPENDED' })).id;
    await make.role(org.tenant, suspended, 'TENANT_ADMIN', null);
    const bytes = csv('CAM-1;19/12/2026;1;');

    const atEntity = await prepared(org, bytes);
    const deposit = (member: MembershipId, site: OrgNodeId | null) =>
      refusal(() => prepared(org, bytes, member, { siteNodeId: site }));
    expect(await deposit(auditor, null)).toBe('refusé');
    expect(await deposit(nobody, org.site)).toBe('refusé');
    expect(await deposit(suspended, null)).toBe('refusé');
    expect(await deposit(siteManager, null)).toBe('refusé');
    expect(await deposit(siteManager, otherSite.id)).toBe('refusé');
    expect(await deposit(siteManager, org.site)).toBe('accepté');

    expect(await refusal(() => as(org.tenant, auditor, (t, c) => readBatch(t, c, atEntity.batchId)))).toBe('accepté');
    expect(await refusal(() => publish(org, atEntity.batchId, auditor))).toBe('refusé');
    expect(await refusal(() => publish(org, atEntity.batchId, siteManager))).toBe('refusé');
    expect(await refusal(() => as(org.tenant, nobody, (t, c) => readBatch(t, c, atEntity.batchId)))).toBe('refusé');
    expect(
      await refusal(() =>
        as(org.tenant, siteManager, (t, c) => createSource(t, c, { name: 'x', sourceLevel: 'N0', ownerId: siteManager, expectedEvery: null })),
      ),
    ).toBe('refusé');

    const visible = (member: MembershipId) =>
      withTenant(api, org.tenant, async (transaction) =>
        (await listBatches(transaction, authorize(transaction, { kind: 'MEMBER', membershipId: member }).visibleNodes('import.read'), authorize(transaction, { kind: 'MEMBER', membershipId: member }).visibleNodes('expense.read'))).length,
      );
    expect(await visible(org.admin)).toBe(2);
    expect(await visible(auditor)).toBe(2);
    expect(await visible(siteManager)).toBe(1); // son dépôt seulement
    expect(await visible(nobody)).toBe(0);
  });

  it("refuse un site qui n'appartient pas à l'entité juridique, et un propriétaire suspendu", async () => {
    const org = await organization();
    const elsewhere = await make.legalEntity(org.tenant);
    const foreignSite = await make.node(org.tenant, 'SITE', { id: elsewhere.nodeId, type: 'LEGAL_ENTITY' });
    expect(await refusal(() => prepared(org, csv('CAM-1;19/12/2026;1;'), org.admin, { siteNodeId: foreignSite.id }))).toBe(
      'import.site_outside_entity',
    );
    const suspended = (await make.member(org.tenant, { status: 'SUSPENDED' })).id;
    expect(
      await refusal(() =>
        as(org.tenant, org.admin, (t, c) => createSource(t, c, { name: 'y', sourceLevel: 'N1', ownerId: suspended, expectedEvery: null })),
      ),
    ).toBe('import.owner_inactive');
  });
});

describe('règles tenues par la base', () => {
  const asApp = (tenant: TenantId, sql: string, values: unknown[]) =>
    refusal(() => inTenant(app, tenant, () => app.query(sql, values)));

  it("l'original, les cellules lues et la date de décision ne se modifient pas ; rien ne s'efface", async () => {
    const org = await organization();
    const batch = await prepared(org, csv('CAM-1;19/12/2026;1;'));
    await publish(org, batch.batchId);
    const id = batch.batchId;
    expect(await asApp(org.tenant, 'UPDATE ingest.ingestion_batch SET original = $2 WHERE id = $1', [id, Buffer.from('x')])).toBe('42501');
    expect(await asApp(org.tenant, 'UPDATE ingest.ingestion_batch SET decided_at = now() WHERE id = $1', [id])).toBe('42501');
    expect(await asApp(org.tenant, "UPDATE ingest.source_record SET raw = '[]' WHERE batch_id = $1", [id])).toBe('42501');
    expect(await asApp(org.tenant, 'DELETE FROM ingest.source_record WHERE batch_id = $1', [id])).toBe('42501');
    expect(await asApp(org.tenant, 'DELETE FROM ingest.idempotency_ledger', [])).toBe('42501');
    expect(await asApp(org.tenant, 'UPDATE ingest.idempotency_ledger SET key = key', [])).toBe('42501');
    expect(await asApp(org.tenant, "UPDATE ingest.column_mapping SET mapping = '{}'", [])).toBe('42501');
    // Un lot publié et ses lignes restent tels quels, même pour une colonne permise.
    expect(await asApp(org.tenant, "UPDATE ingest.ingestion_batch SET status = 'CHECKED' WHERE id = $1", [id])).toBe(
      '23514 ingestion_batch_closed',
    );
    expect(await asApp(org.tenant, "UPDATE ingest.source_record SET status = 'VALID' WHERE batch_id = $1", [id])).toBe(
      '23514 source_record_closed',
    );
  });

  it("le chemin du lot est tenu par la base, même sans passer par le module", async () => {
    const org = await organization();
    const batch = await prepared(org, csv('CAM-1;19/12/2026;1;'));
    const id = batch.batchId;
    const [record] = await as(org.tenant, org.admin, (t, c) => listRecords(t, c, id, { limit: 1 }));
    const recordId = record?.id;
    expect(await asApp(org.tenant, "UPDATE ingest.ingestion_batch SET status = 'PUBLISHED', decided_by = $2 WHERE id = $1", [id, org.admin])).toBe(
      '23514 ingestion_batch_unfinished',
    );
    expect(await asApp(org.tenant, "UPDATE ingest.source_record SET status = 'PUBLISHED' WHERE id = $1", [recordId])).toBe(
      '23514 source_record_ledger',
    );
    expect(await asApp(org.tenant, "UPDATE ingest.source_record SET status = 'DUPLICATE' WHERE id = $1", [recordId])).toBe(
      '23514 source_record_ledger',
    );
    expect(await asApp(org.tenant, "INSERT INTO ingest.source_record (tenant_id, batch_id, row_number, raw) VALUES ($1, $2, 9, '[]')", [org.tenant, id])).toBe(
      '23514 source_record_batch_closed',
    );
    const received = await as(org.tenant, org.admin, (transaction, caller) =>
      depositFile(transaction, caller, fileOf(org, csv('CAM-2;19/12/2026;1;')), limits),
    );
    expect(await asApp(org.tenant, "UPDATE ingest.ingestion_batch SET status = 'CHECKED' WHERE id = $1", [received.batchId])).toBe(
      '23514 ingestion_batch_transition',
    );
    // Toutes les lignes traitées : il manque encore l'auteur de la décision.
    await as(org.tenant, org.admin, (transaction, caller) => excludeRecord(transaction, caller, recordId as SourceRecordId, 'Essai'));
    expect(await asApp(org.tenant, "UPDATE ingest.ingestion_batch SET status = 'PUBLISHED', decided_by = $2 WHERE id = $1", [id, org.admin])).toBe(
      '23514 ingestion_batch_warnings',
    );
    expect(await asApp(org.tenant, "UPDATE ingest.ingestion_batch SET status = 'PUBLISHED', decided_by = $2, accepted_warnings = 3 WHERE id = $1", [id, org.admin])).toBe(
      '23514 ingestion_batch_warnings',
    );
    expect(await asApp(org.tenant, "UPDATE ingest.ingestion_batch SET status = 'PUBLISHED', accepted_warnings = 0 WHERE id = $1", [id])).toBe(
      '23514 ingestion_batch_decided_by_check',
    );
  });

  it("une ligne d'un lot rejeté ne change plus, et ne s'exclut plus", async () => {
    const org = await organization();
    const batch = await prepared(org, csv('CAM-1;19/12/2026;1;'));
    const [record] = await as(org.tenant, org.admin, (t, c) => listRecords(t, c, batch.batchId, { limit: 1 }));
    await as(org.tenant, org.admin, (t, c) => rejectBatch(t, c, batch.batchId, 'Mauvais fichier'));
    expect(await asApp(org.tenant, "UPDATE ingest.source_record SET status = 'INVALID' WHERE id = $1", [record?.id])).toBe(
      '23514 source_record_batch_closed',
    );
    expect(
      await refusal(() => as(org.tenant, org.admin, (t, c) => excludeRecord(t, c, record?.id as SourceRecordId, 'non'))),
    ).toBe('import.batch_rejected');
  });

  it("une entrée du registre vise une ligne contrôlée de sa source, avec sa clé", async () => {
    const org = await organization();
    const otherSource = await make.source(org.tenant);
    const batch = await prepared(org, csv('CAM-1;19/12/2026;1;'));
    const [record] = await as(org.tenant, org.admin, (t, c) => listRecords(t, c, batch.batchId, { limit: 1 }));
    const { rows } = await inTenant(owner, org.tenant, () =>
      owner.query<{ idempotency_key: Buffer }>('SELECT idempotency_key FROM ingest.source_record WHERE id = $1', [record?.id]),
    );
    const key = rows[0]?.idempotency_key;
    const entry = 'INSERT INTO ingest.idempotency_ledger (tenant_id, source_id, key, result_ref) VALUES ($1, $2, $3, $4)';
    expect(await asApp(org.tenant, entry, [org.tenant, otherSource, key, record?.id])).toBe('23514 idempotency_ledger_result_check');
    expect(await asApp(org.tenant, entry, [org.tenant, org.source, Buffer.alloc(32), record?.id])).toBe(
      '23514 idempotency_ledger_result_check',
    );
    expect(await asApp(org.tenant, entry, [org.tenant, org.source, key, record?.id])).toBe('accepté');
  });

  it('une clé ne se publie qu’une fois par source, même écrite à la main', async () => {
    const org = await organization();
    await publish(org, (await prepared(org, csv('CAM-1;19/12/2026;1;'))).batchId);
    const again = await prepared(org, csv('CAM-1;19/12/2026;1;')); // ligne contrôlée, même clé
    const { rows } = await inTenant(owner, org.tenant, () =>
      owner.query<{ id: string; idempotency_key: Buffer }>(
        'SELECT id, idempotency_key FROM ingest.source_record WHERE batch_id = $1',
        [again.batchId],
      ),
    );
    const [row] = rows;
    expect(
      await asApp(org.tenant, 'INSERT INTO ingest.idempotency_ledger (tenant_id, source_id, key, result_ref) VALUES ($1, $2, $3, $4)', [
        org.tenant,
        org.source,
        row?.idempotency_key,
        row?.id,
      ]),
    ).toBe('23505 idempotency_ledger_tenant_id_source_id_key_key');
  });
});
