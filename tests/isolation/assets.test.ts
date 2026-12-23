// Registre des actifs et compteurs (mission 2.1) avec la vraie base : saisie sans télématique, import branché sur le
// registre, qualité des relevés posée par la base, droits par nœud, isolation entre clients.
import {
  activateAsset,
  assetImportRegistry,
  createClass,
  listAssets,
  listClasses,
  listReadings,
  readAsset,
  recordReading,
  registerAsset,
  setDailyMaximum,
  type Caller as AssetsCaller,
  type NewAsset,
} from '@nexttransit/assets';
import { openDatabase, withTenant, type Database, type MeterKind, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  RuleViolation,
  type AssetClassId,
  type AssetId,
  type IngestionBatchId,
  type LegalEntityId,
  type MembershipId,
  type OrgNodeId,
  type SourceSystemId,
  type TenantId,
  type UserId,
} from '@nexttransit/domain';
import { authorize } from '@nexttransit/identity';
import {
  checkBatch,
  createSource,
  depositFile,
  excludeRecord,
  listRecords,
  mapColumns,
  publishBatch,
  type Caller as ImportCaller,
  type Mapping,
} from '@nexttransit/ingestion';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture } from './fixture.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let api: Database;
let make: ReturnType<typeof fixture>;
let owner: pg.Client;
let app: pg.Client;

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
});
afterAll(async () => {
  await (api as Database | undefined)?.close();
  await (database as ProductDatabase | undefined)?.stop();
});

interface Member {
  id: MembershipId;
  userId: UserId;
}
interface Organization {
  tenant: TenantId;
  entity: { id: LegalEntityId; nodeId: OrgNodeId };
  site: OrgNodeId;
  otherSite: OrgNodeId;
  admin: Member;
}

/** Un client fictif : une entité juridique, deux dépôts et un administrateur. */
async function organization(): Promise<Organization> {
  const tenant = await make.tenant();
  const entity = await make.legalEntity(tenant);
  const parent = { id: entity.nodeId, type: 'LEGAL_ENTITY' } as const;
  const site = (await make.node(tenant, 'SITE', parent)).id;
  const otherSite = (await make.node(tenant, 'SITE', parent)).id;
  const admin = await make.member(tenant);
  await make.role(tenant, admin.id, 'TENANT_ADMIN', null);
  return { tenant, entity, site, otherSite, admin };
}

async function memberWith(org: Organization, role: string, node: OrgNodeId | null): Promise<Member> {
  const member = await make.member(org.tenant);
  await make.role(org.tenant, member.id, role, node);
  return member;
}

interface Callers {
  assets: AssetsCaller;
  import: ImportCaller;
}

/** Agit comme le fera l'API : client de la session, droits relus en base. */
function as<T>(org: Organization, member: Member, work: (transaction: TenantTransaction, callers: Callers) => Promise<T>) {
  return withTenant(api, org.tenant, (transaction) => {
    const authorization = authorize(transaction, { kind: 'MEMBER', membershipId: member.id });
    return work(transaction, {
      assets: {
        membershipId: member.id,
        userId: member.userId,
        channel: 'web',
        can: (permission, node) => authorization.can(permission, node),
        visibleNodes: (permission) => authorization.visibleNodes(permission),
      },
      import: { membershipId: member.id, can: (permission, node) => authorization.can(permission, node) },
    });
  });
}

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

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

/** Classe à kilomètres et heures moteur. Le maximum quotidien est une donnée du client, posée ici pour l'essai. */
const carrier = (org: Organization, maxDailyKm: string | null = '1000') =>
  as(org, org.admin, (transaction, { assets }) =>
    createClass(transaction, assets, {
      code: 'porteur',
      name: 'Porteur',
      meters: [
        { kind: 'KM', maxDailyUsage: maxDailyKm },
        { kind: 'HOURS', maxDailyUsage: null },
      ],
      requiredIdentifiers: ['REGISTRATION'],
    }),
  );

const newAsset = (org: Organization, classId: AssetClassId, more: Partial<NewAsset> = {}): NewAsset => ({
  siteNodeId: org.site,
  classId,
  internalCode: ` cam  ${String(Math.random()).slice(2, 8)} `,
  identifiers: {},
  readings: [],
  ...more,
});

const register = (org: Organization, asset: NewAsset, member = org.admin) =>
  as(org, member, (transaction, { assets }) => registerAsset(transaction, assets, asset)).then(({ assetId }) => assetId);

const read = (org: Organization, assetId: AssetId, value: string, readAt: Date, member = org.admin, kind: MeterKind = 'KM') =>
  as(org, member, (transaction, { assets }) => recordReading(transaction, assets, { assetId, kind, value, readAt }));

const outbox = (tenant: TenantId, type: string) =>
  inTenant(owner, tenant, async () => {
    const { rows } = await owner.query<{ count: string }>(
      'SELECT count(*) FROM events.outbox_event WHERE event_type = $1',
      [type],
    );
    return Number(rows[0]?.count);
  });

describe('registre saisi à la main, sans télématique', () => {
  it('crée un actif à kilomètres et heures moteur, avec son premier relevé, et montre ce qui manque', async () => {
    const org = await organization();
    const classId = await carrier(org);
    const assetId = await register(
      org,
      newAsset(org, classId, {
        internalCode: '  cam   012 ',
        identifiers: { CHASSIS: ' vf1 abc ' },
        make: 'Marque fictive',
        readings: [
          { kind: 'KM', value: '125000.5', readAt: daysAgo(2) },
          { kind: 'HOURS', value: '4200', readAt: daysAgo(2) },
        ],
      }),
    );
    const asset = await as(org, org.admin, (transaction, { assets }) => readAsset(transaction, assets, assetId));
    expect(asset).toMatchObject({
      internalCode: 'CAM 012',
      classCode: 'PORTEUR',
      lifecycle: 'DRAFT',
      siteNodeId: org.site,
      legalEntityId: org.entity.id,
      make: 'Marque fictive',
      model: null,
      identifiers: [{ kind: 'CHASSIS', value: 'VF1 ABC' }],
      meters: [
        { kind: 'HOURS', unitCode: 'H', lastValue: '4200' },
        { kind: 'KM', unitCode: 'KM', lastValue: '125000.5' },
      ],
      imported: false,
    });
    // Absent n'est pas zéro : le modèle, l'année, la mise en service et l'immatriculation réclamée sont manquants.
    expect(asset.missing).toEqual(['model', 'modelYear', 'commissionedOn', 'REGISTRATION']);
    await as(org, org.admin, (transaction, { assets }) => activateAsset(transaction, assets, assetId));
    expect((await as(org, org.admin, (t, { assets }) => readAsset(t, assets, assetId))).lifecycle).toBe('ACTIVE');
    expect(await refusal(() => as(org, org.admin, (t, { assets }) => activateAsset(t, assets, assetId)))).toBe(
      'assets.lifecycle_transition',
    );
    expect(await outbox(org.tenant, 'AssetCreated')).toBe(1);
    expect(await outbox(org.tenant, 'MeterReadingRecorded')).toBe(2);
    expect(await outbox(org.tenant, 'AssetLifecycleChanged')).toBe(1);
  });

  it('un actif sans relevé n’a aucune valeur de compteur, et une classe peut n’avoir aucun compteur', async () => {
    const org = await organization();
    const classId = await carrier(org);
    const assetId = await register(org, newAsset(org, classId));
    const asset = await as(org, org.admin, (t, { assets }) => readAsset(t, assets, assetId));
    expect(asset.meters.map(({ lastValue, lastReadAt }) => [lastValue, lastReadAt])).toEqual([
      [null, null],
      [null, null],
    ]);
    expect(asset.missing).toContain('reading.KM');
    const trailer = await as(org, org.admin, (t, { assets }) =>
      createClass(t, assets, { code: 'REMORQUE', name: 'Remorque', meters: [], requiredIdentifiers: [] }),
    );
    const bare = await register(org, newAsset(org, trailer));
    expect((await as(org, org.admin, (t, { assets }) => readAsset(t, assets, bare))).meters).toEqual([]);
    expect(await refusal(() => read(org, bare, '10', daysAgo(1)))).toBe('assets.meter_not_in_class');
  });

  it('un relevé en baisse ou en saut au-delà du maximum de la classe reste en quarantaine, gardé et marqué', async () => {
    const org = await organization();
    const classId = await carrier(org, '1000');
    const assetId = await register(org, newAsset(org, classId, { readings: [{ kind: 'KM', value: '10000', readAt: daysAgo(10) }] }));
    expect(await read(org, assetId, '12000', daysAgo(8))).toMatchObject({ quality: 'VALID', qualityReason: null });
    // 2 jours plus tard, 2 500 km de plus : au-delà de 1 000 km par jour.
    expect(await read(org, assetId, '14500', daysAgo(6))).toMatchObject({ quality: 'QUARANTINED', qualityReason: 'JUMP' });
    expect(await read(org, assetId, '11000', daysAgo(5))).toMatchObject({ quality: 'QUARANTINED', qualityReason: 'DECREASE' });
    // Le relevé suivant se compare au dernier relevé valide, pas à ceux en quarantaine.
    expect(await read(org, assetId, '13000', daysAgo(4))).toMatchObject({ quality: 'VALID' });
    // Inséré entre deux relevés valides, plus haut que le suivant : en baisse aussi.
    expect(await read(org, assetId, '13500', daysAgo(7))).toMatchObject({ quality: 'QUARANTINED', qualityReason: 'DECREASE' });
    const asset = await as(org, org.admin, (t, { assets }) => readAsset(t, assets, assetId));
    expect(asset.meters.find(({ kind }) => kind === 'KM')?.lastValue).toBe('13000');
    const history = await as(org, org.admin, (t, { assets }) => listReadings(t, assets, assetId, { limit: 10 }));
    expect(history.map(({ value, quality }) => [value, quality])).toEqual([
      ['13000', 'VALID'],
      ['11000', 'QUARANTINED'],
      ['14500', 'QUARANTINED'],
      ['13500', 'QUARANTINED'],
      ['12000', 'VALID'],
      ['10000', 'VALID'],
    ]);
    // Sans maximum donné par le client, aucun saut n'est jugé ; une baisse l'est toujours.
    const free = await register(org, newAsset(org, classId, { readings: [{ kind: 'HOURS', value: '100', readAt: daysAgo(3) }] }));
    expect(await read(org, free, '900000', daysAgo(2), org.admin, 'HOURS')).toMatchObject({ quality: 'VALID' });
    expect(await read(org, free, '50', daysAgo(1), org.admin, 'HOURS')).toMatchObject({ qualityReason: 'DECREASE' });
    // Le client règle le maximum quand il le connaît : il vaut pour les relevés suivants, sans requalifier les anciens.
    const limit = (kind: MeterKind, maxDailyUsage: string | null, member = org.admin) =>
      refusal(() => as(org, member, (t, { assets }) => setDailyMaximum(t, assets, { classId, kind, maxDailyUsage })));
    expect(await limit('HOURS', '24')).toBe('accepté');
    expect(await read(org, free, '900030', daysAgo(0.5), org.admin, 'HOURS')).toMatchObject({ quality: 'VALID' });
    expect(await read(org, free, '900100', daysAgo(0.25), org.admin, 'HOURS')).toMatchObject({ qualityReason: 'JUMP' });
    expect(await limit('CYCLES', '10')).toBe('assets.meter_not_in_class');
    expect(await limit('HOURS', '0')).toBe('assets.value_invalid');
    expect(await limit('HOURS', '24', await memberWith(org, 'FLEET_MANAGER', org.site))).toBe('refusé');
    const classes = await as(org, org.admin, (t, { assets }) => listClasses(t, assets));
    expect(classes[0]?.meters).toEqual([
      { kind: 'HOURS', maxDailyUsage: '24' },
      { kind: 'KM', maxDailyUsage: '1000' },
    ]);
    expect(await limit('HOURS', null)).toBe('accepté');
  });

  it('refuse ce qui casserait le registre, avec un code clair', async () => {
    const org = await organization();
    const classId = await carrier(org);
    const first = await register(org, newAsset(org, classId, { internalCode: 'A-1', identifiers: { REGISTRATION: '123-45' } }));
    const attempt = (asset: Partial<NewAsset>) => refusal(() => register(org, newAsset(org, classId, asset)));
    expect(await attempt({ internalCode: 'a-1' })).toBe('assets.asset_exists');
    expect(await attempt({ identifiers: { REGISTRATION: ' 123-45 ' } })).toBe('assets.identifier_in_use');
    expect(await attempt({ siteNodeId: org.entity.nodeId })).toBe('assets.not_a_site');
    expect(await attempt({ readings: [{ kind: 'CYCLES', value: '1', readAt: daysAgo(1) }] })).toBe(
      'assets.meter_not_in_class',
    );
    expect(await attempt({ readings: [{ kind: 'KM', value: '-1', readAt: daysAgo(1) }] })).toBe('assets.value_invalid');
    expect(await attempt({ readings: [{ kind: 'KM', value: '1e3', readAt: daysAgo(1) }] })).toBe('assets.value_invalid');
    expect(await attempt({ readings: [{ kind: 'KM', value: '1', readAt: new Date(Date.now() + 3_600_000) }] })).toBe(
      'assets.reading_future',
    );
    expect(await attempt({ modelYear: 1850 })).toBe('assets.year_invalid');
    expect(await attempt({ commissionedOn: '2026-02-30' })).toBe('assets.date_invalid');
    expect(await refusal(() => carrier(org))).toBe('assets.class_exists');
    const at = daysAgo(1);
    await read(org, first, '100', at);
    expect(await refusal(() => read(org, first, '100', at))).toBe('assets.reading_exists');
    expect(await refusal(() => read(org, first, '100,5', daysAgo(0.5)))).toBe('assets.value_invalid');
    expect(await as(org, org.admin, (t, { assets }) => listAssets(t, assets, { limit: 10 }))).toHaveLength(1);
  });
});

// ————— Import —————

const limits = { maxBytes: 1_000_000, maxRows: 1000 };
const encode = (lines: string[]) => new TextEncoder().encode(lines.join('\r\n'));
const registerMapping: Mapping = {
  fields: {
    internal_code: 'Code',
    class_code: 'Classe',
    registration: 'Immatriculation',
    km_value: 'Kilométrage',
    hours_value: 'Heures',
    reading_at: 'Date du relevé',
  },
  dateOrder: 'DMY',
  decimalSeparator: ',',
};
const readingMapping: Mapping = {
  fields: { asset_code: 'Code', read_at: 'Date', km_value: 'Km', hours_value: 'Heures' },
  dateOrder: 'DMY',
  decimalSeparator: ',',
};
/** Minuit à Alger (UTC+1, sans heure d'été) du jour de cette date : ce qu'un fichier sans heure désigne. */
const midnight = (date: Date) => {
  const [day, month, year] = dmy(date).split('/').map(Number);
  return new Date(Date.UTC(year ?? 0, (month ?? 0) - 1, day) - 3_600_000);
};
const dmy = (date: Date) =>
  new Intl.DateTimeFormat('fr-FR', { timeZone: 'Africa/Algiers', day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);

const source = (org: Organization) =>
  as(org, org.admin, (transaction, callers) =>
    createSource(transaction, callers.import, {
      name: `Fichier ${String(Math.random())}`,
      sourceLevel: 'N1',
      ownerId: org.admin.id,
      expectedEvery: null,
    }),
  );

/** Dépose, associe les colonnes et contrôle avec le registre des actifs. */
async function prepared(
  org: Organization,
  sourceId: SourceSystemId,
  kind: 'ASSET_REGISTER' | 'METER_READING',
  lines: string[],
  { member = org.admin, site = org.site }: { member?: Member; site?: OrgNodeId | null } = {},
) {
  return as(org, member, async (transaction, callers) => {
    const deposit = await depositFile(
      transaction,
      callers.import,
      { sourceId, kind, legalEntityId: org.entity.id, siteNodeId: site, fileName: 'fichier.csv', bytes: encode(lines) },
      limits,
    );
    await mapColumns(transaction, callers.import, deposit.batchId, kind === 'ASSET_REGISTER' ? registerMapping : readingMapping);
    const counts = await checkBatch(transaction, callers.import, deposit.batchId, assetImportRegistry(callers.assets));
    const records = await listRecords(transaction, callers.import, deposit.batchId, { limit: 100 });
    return { batchId: deposit.batchId, counts, records };
  });
}

const publish = (org: Organization, batchId: IngestionBatchId, acceptedWarnings = 0, member = org.admin) =>
  as(org, member, (transaction, callers) =>
    publishBatch(transaction, callers.import, batchId, { acceptedWarnings }, assetImportRegistry(callers.assets)),
  );

const issuesOf = (records: { rowNumber: number; issues: unknown }[]) =>
  Object.fromEntries(records.map(({ rowNumber, issues }) => [rowNumber, issues]));

describe("import branché sur le registre", () => {
  it('le registre importé crée les actifs et leurs relevés, une seule fois, et bloque ce que le registre refuse', async () => {
    const org = await organization();
    await carrier(org);
    const sourceId = await source(org);
    const yesterday = dmy(daysAgo(1));
    const header = 'Code;Classe;Immatriculation;Kilométrage;Heures;Date du relevé';
    const lines = [
      header,
      `CAM-1;porteur;111-16;125 000,5;4 200;${yesterday}`,
      `ENG-1;PELLE;;;1 300;${yesterday}`,
      `CAM-2;PORTEUR;111-16;;;`,
    ];
    const first = await prepared(org, sourceId, 'ASSET_REGISTER', lines);
    expect(first.counts).toMatchObject({ WARNING: 1, INVALID: 2 });
    expect(issuesOf(first.records)).toEqual({
      2: [{ code: 'DUPLICATE_IDENTIFIER', severity: 'AMBER', field: 'registration' }],
      3: [{ code: 'UNKNOWN_CLASS', severity: 'RED', field: 'class_code' }],
      // Le même numéro qu'une ligne précédente : le centre d'import le montre, le registre le bloque.
      4: [
        { code: 'DUPLICATE_IDENTIFIER', severity: 'AMBER', field: 'registration' },
        { code: 'IDENTIFIER_IN_USE', severity: 'RED', field: 'registration' },
      ],
    });
    expect(await publish(org, first.batchId)).toMatchObject({ outcome: 'BLOCKED' });
    await as(org, org.admin, async (transaction, callers) => {
      for (const { id, rowNumber } of first.records) {
        if (rowNumber > 2) await excludeRecord(transaction, callers.import, id, 'Classe à créer, numéro à vérifier');
      }
    });
    expect(await publish(org, first.batchId)).toMatchObject({ outcome: 'PUBLISHED', counts: { PUBLISHED: 1 } });
    const [asset] = await as(org, org.admin, (t, { assets }) => listAssets(t, assets, { limit: 10 }));
    expect(asset).toMatchObject({
      internalCode: 'CAM-1',
      imported: true,
      identifiers: [{ kind: 'REGISTRATION', value: '111-16' }],
      meters: [
        { kind: 'HOURS', lastValue: '4200' },
        { kind: 'KM', lastValue: '125000.5' },
      ],
    });
    expect(await outbox(org.tenant, 'AssetImported')).toBe(1);
    expect(await outbox(org.tenant, 'MeterReadingRecorded')).toBe(2);

    // Le même fichier de nouveau : déjà publié par cette source, rien de plus au registre.
    const again = await prepared(org, sourceId, 'ASSET_REGISTER', lines.slice(0, 2));
    expect(again.records[0]?.issues).toEqual([{ code: 'ALREADY_IMPORTED', severity: 'AMBER' }]);
    expect(await publish(org, again.batchId, 1)).toMatchObject({ counts: { DUPLICATE: 1 } });
    // Par une autre source : l'actif existe déjà ; une correction n'est pas un réimport.
    const elsewhere = await prepared(org, await source(org), 'ASSET_REGISTER', lines.slice(0, 2));
    expect(elsewhere.records[0]?.issues).toEqual([
      { code: 'ASSET_EXISTS', severity: 'RED', field: 'internal_code' },
      { code: 'IDENTIFIER_IN_USE', severity: 'RED', field: 'registration' },
    ]);
    expect(await as(org, org.admin, (t, { assets }) => listAssets(t, assets, { limit: 10 }))).toHaveLength(1);
    expect(await outbox(org.tenant, 'AssetImported')).toBe(1);
  });

  it('les relevés importés visent un actif connu du lot, et suivent les règles de la saisie', async () => {
    const org = await organization();
    const classId = await carrier(org, '1000');
    const truck = await register(
      org,
      newAsset(org, classId, { internalCode: 'CAM-1', readings: [{ kind: 'KM', value: '50000', readAt: midnight(daysAgo(5)) }] }),
    );
    await register(org, newAsset(org, classId, { internalCode: 'CAM-9', siteNodeId: org.otherSite }));
    const sourceId = await source(org);
    const [d4, d3, d5] = [dmy(daysAgo(4)), dmy(daysAgo(3)), dmy(daysAgo(5))];
    const header = 'Code;Date;Km;Heures';
    const checked = await prepared(org, sourceId, 'METER_READING', [
      header,
      `CAM-1;${d4};50 400;`, // valide
      `CAM-1;${d3};49 000;`, // en baisse : ambre
      `CAM-1;${d5};50 000;`, // déjà au registre, même valeur : ambre
      `INCONNU;${d4};1;`, // actif inconnu
      `CAM-9;${d4};1;`, // actif d'un autre site que celui du lot : inconnu pour ce lot
    ]);
    expect(issuesOf(checked.records)).toEqual({
      2: [],
      3: [{ code: 'METER_DECREASE', severity: 'AMBER', field: 'km_value' }],
      4: [{ code: 'READING_EXISTS', severity: 'AMBER', field: 'km_value' }],
      5: [{ code: 'UNKNOWN_ASSET', severity: 'RED', field: 'asset_code' }],
      6: [{ code: 'UNKNOWN_ASSET', severity: 'RED', field: 'asset_code' }],
    });
    const conflict = await prepared(org, await source(org), 'METER_READING', [header, `CAM-1;${d5};50 001;`]);
    expect(conflict.records[0]?.issues).toEqual([{ code: 'READING_CONFLICT', severity: 'RED', field: 'km_value' }]);

    await as(org, org.admin, async (transaction, callers) => {
      for (const { id, rowNumber } of checked.records) {
        if (rowNumber >= 5) await excludeRecord(transaction, callers.import, id, 'Actif hors du dépôt');
      }
    });
    expect(await publish(org, checked.batchId, 2)).toMatchObject({ outcome: 'PUBLISHED', counts: { PUBLISHED: 3 } });
    const history = await as(org, org.admin, (t, { assets }) => listReadings(t, assets, truck, { limit: 10 }));
    expect(history.map(({ value, quality, imported, sourceLevel }) => [value, quality, imported, sourceLevel])).toEqual([
      ['49000', 'QUARANTINED', true, 'N1'],
      ['50400', 'VALID', true, 'N1'],
      ['50000', 'VALID', false, 'N0'],
    ]);
  });

  it('un registre se dépose avec un site, et un relevé sans droit de relever vise un actif inconnu', async () => {
    const org = await organization();
    const classId = await carrier(org);
    await register(org, newAsset(org, classId, { internalCode: 'CAM-1' }));
    const sourceId = await source(org);
    expect(
      await refusal(() => prepared(org, sourceId, 'ASSET_REGISTER', ['Code;Classe;Immatriculation;Kilométrage;Heures;Date du relevé'], { site: null })),
    ).toBe('import.site_required');
    // Un rôle d'essai qui gère l'import sans relever aucun compteur.
    await owner.query(`INSERT INTO iam.role VALUES ('ESSAI_IMPORT') ON CONFLICT DO NOTHING`);
    await owner.query(`INSERT INTO iam.role_permission VALUES ('ESSAI_IMPORT', 'import.read'), ('ESSAI_IMPORT', 'import.manage')
      ON CONFLICT DO NOTHING`);
    const importer = await memberWith(org, 'ESSAI_IMPORT', org.site);
    const lines = ['Code;Date;Km;Heures', `CAM-1;${dmy(daysAgo(1))};10;`];
    const { records } = await prepared(org, sourceId, 'METER_READING', lines, { member: importer });
    expect(records[0]?.issues).toEqual([{ code: 'UNKNOWN_ASSET', severity: 'RED', field: 'asset_code' }]);
    expect((await prepared(org, sourceId, 'METER_READING', lines)).records[0]?.issues).toEqual([]);
    // Contrôler un registre dit ce qui existe déjà au registre du client : il faut pouvoir y créer des actifs.
    const registerHeader = 'Code;Classe;Immatriculation;Kilométrage;Heures;Date du relevé';
    expect(await refusal(() => prepared(org, sourceId, 'ASSET_REGISTER', [registerHeader, 'CAM-1;PORTEUR;;;;'], { member: importer }))).toBe(
      'refusé',
    );
  });

  it('une valeur que la saisie refuserait est rouge au contrôle, au lieu de faire échouer la publication', async () => {
    const org = await organization();
    await carrier(org);
    const sourceId = await source(org);
    const header = 'Code;Classe;Immatriculation;Kilométrage;Heures;Date du relevé';
    const { records } = await prepared(org, sourceId, 'ASSET_REGISTER', [
      header,
      `${'C'.repeat(65)};PORTEUR;;;;`,
      `CAM-2;PORTEUR;;1234567890123;;${dmy(daysAgo(1))}`,
    ]);
    expect(issuesOf(records)).toEqual({
      2: [{ code: 'VALUE_REFUSED', severity: 'RED', field: 'internal_code' }],
      3: [{ code: 'VALUE_REFUSED', severity: 'RED', field: 'km_value' }],
    });
    const readings = await prepared(org, sourceId, 'METER_READING', ['Code;Date;Km;Heures', `CAM-2;${dmy(daysAgo(1))};1234567890123;`]);
    expect(readings.records[0]?.issues).toEqual([{ code: 'VALUE_REFUSED', severity: 'RED', field: 'km_value' }]);
  });

  it('si le registre échoue à la publication, rien n’est publié ni écrit', async () => {
    const org = await organization();
    await carrier(org);
    const sourceId = await source(org);
    const { batchId } = await prepared(org, sourceId, 'ASSET_REGISTER', [
      'Code;Classe;Immatriculation;Kilométrage;Heures;Date du relevé',
      `CAM-1;PORTEUR;111-16;100;;${dmy(daysAgo(1))}`,
    ]);
    const failing = await refusal(() =>
      as(org, org.admin, (transaction, callers) => {
        const registry = assetImportRegistry(callers.assets);
        return publishBatch(transaction, callers.import, batchId, { acceptedWarnings: 0 }, {
          review: registry.review,
          standing: registry.standing,
          apply: async (...args) => {
            await registry.apply(...args);
            throw new RuleViolation('essai.panne');
          },
        });
      }),
    );
    expect(failing).toBe('essai.panne');
    expect(await as(org, org.admin, (t, { assets }) => listAssets(t, assets, { limit: 10 }))).toEqual([]);
    expect(await outbox(org.tenant, 'AssetImported')).toBe(0);
    expect(await publish(org, batchId)).toMatchObject({ outcome: 'PUBLISHED', counts: { PUBLISHED: 1 } });
    expect(await as(org, org.admin, (t, { assets }) => listAssets(t, assets, { limit: 10 }))).toHaveLength(1);
  });
});

// ————— Droits et isolation —————

describe('droits et isolation', () => {
  it('suit les rôles et la portée : lire, relever, créer', async () => {
    const org = await organization();
    const classId = await carrier(org);
    const here = await register(org, newAsset(org, classId, { internalCode: 'ICI' }));
    const there = await register(org, newAsset(org, classId, { internalCode: 'LA', siteNodeId: org.otherSite }));
    const operator = await memberWith(org, 'OPERATOR', org.site);
    const auditor = await memberWith(org, 'AUDITOR', null);
    const nobody = await make.member(org.tenant);
    const suspended = await make.member(org.tenant, { status: 'SUSPENDED' });
    await make.role(org.tenant, suspended.id, 'TENANT_ADMIN', null);

    const visible = async (member: Member) =>
      (await as(org, member, (t, { assets }) => listAssets(t, assets, { limit: 10 }))).map(({ internalCode }) => internalCode);
    expect(await visible(operator)).toEqual(['ICI']);
    expect(await visible(auditor)).toEqual(['ICI', 'LA']);
    expect(await visible(nobody)).toEqual([]);
    expect(await visible(suspended)).toEqual([]);
    expect(await refusal(() => as(org, operator, (t, { assets }) => readAsset(t, assets, there)))).toBe('refusé');
    expect(await refusal(() => as(org, nobody, (t, { assets }) => listClasses(t, assets)))).toBe('refusé');
    expect(await as(org, operator, (t, { assets }) => listClasses(t, assets))).toHaveLength(1);

    expect(await refusal(() => read(org, here, '10', daysAgo(1), operator))).toBe('accepté');
    expect(await refusal(() => read(org, there, '10', daysAgo(1), operator))).toBe('refusé');
    expect(await refusal(() => read(org, here, '20', daysAgo(0.5), auditor))).toBe('refusé');
    expect(await refusal(() => read(org, here, '20', daysAgo(0.5), suspended))).toBe('refusé');
    expect(await refusal(() => register(org, newAsset(org, classId), operator))).toBe('refusé');
    expect(await refusal(() => as(org, operator, (t, { assets }) => activateAsset(t, assets, here)))).toBe('refusé');
    expect(
      await refusal(() =>
        as(org, operator, (t, { assets }) =>
          createClass(t, assets, { code: 'AUTRE', name: 'Autre', meters: [], requiredIdentifiers: [] }),
        ),
      ),
    ).toBe('refusé');
    const siteManager = await memberWith(org, 'FLEET_MANAGER', org.site);
    expect(await refusal(() => register(org, newAsset(org, classId), siteManager))).toBe('accepté');
    expect(await refusal(() => register(org, newAsset(org, classId, { siteNodeId: org.otherSite }), siteManager))).toBe('refusé');
  });

  it("un autre client ne lit ni ne touche un actif, une classe ou un site, même avec leur identifiant", async () => {
    const org = await organization();
    const other = await organization();
    const classId = await carrier(org);
    const assetId = await register(org, newAsset(org, classId, { internalCode: 'CAM-1', identifiers: { CHASSIS: 'VF1' } }));
    await read(org, assetId, '10', daysAgo(1));
    const theirs = (work: (t: TenantTransaction, c: AssetsCaller) => Promise<unknown>) =>
      refusal(() => as(other, other.admin, (t, { assets }) => work(t, assets)));
    expect(await theirs((t, c) => readAsset(t, c, assetId))).toBe('refusé');
    expect(await theirs((t, c) => recordReading(t, c, { assetId, kind: 'KM', value: '20', readAt: daysAgo(0.5) }))).toBe('refusé');
    expect(await theirs((t, c) => activateAsset(t, c, assetId))).toBe('refusé');
    expect(await theirs((t, c) => registerAsset(t, c, newAsset(other, classId)))).toBe('refusé');
    expect(await theirs((t, c) => registerAsset(t, c, newAsset(org, classId)))).toBe('refusé');
    expect(await as(other, other.admin, (t, { assets }) => listReadings(t, assets, assetId, { limit: 10 }))).toEqual([]);
    expect(await as(other, other.admin, (t, { assets }) => listAssets(t, assets, { limit: 10 }))).toEqual([]);
    // Les mêmes codes chez l'autre client ne se heurtent à rien.
    const theirClass = await carrier(other);
    await register(other, newAsset(other, theirClass, { internalCode: 'CAM-1', identifiers: { CHASSIS: 'VF1' } }));
    expect(await as(other, other.admin, (t, { assets }) => listAssets(t, assets, { limit: 10 }))).toHaveLength(1);
  });
});

// ————— Règles tenues par la base —————

describe('règles tenues par la base', () => {
  const asApp = async (tenant: TenantId, text: string, values: unknown[]) => {
    try {
      await inTenant(app, tenant, () => app.query(text, values));
      return 'accepté';
    } catch (error) {
      if (!(error instanceof pg.DatabaseError)) throw error;
      return [error.code, error.constraint].filter(Boolean).join(' ');
    }
  };

  it('la qualité vient de la base ; un relevé ne se modifie ni ne s’efface ; un relevé futur est refusé', async () => {
    const org = await organization();
    const { id: meter } = await make.assetMeter(org.tenant);
    const insertReading = (value: string, readAt: Date, more = '') =>
      asApp(
        org.tenant,
        `INSERT INTO assets.meter_reading (tenant_id, asset_meter_id, unit_code, value, read_at, source_level${more ? ', quality' : ''})
         VALUES ($1, $2, 'KM', $3, $4, 'N0'${more ? `, '${more}'` : ''})`,
        [org.tenant, meter, value, readAt],
      );
    expect(await insertReading('100', daysAgo(2))).toBe('accepté');
    expect(await insertReading('50', daysAgo(1), 'VALID')).toBe('42501'); // la qualité ne s'écrit pas
    const yesterday = daysAgo(1);
    expect(await insertReading('50', yesterday)).toBe('accepté');
    expect(await insertReading('60', new Date(Date.now() + 3_600_000))).toBe('23514 meter_reading_future');
    expect(await insertReading('70', yesterday)).toBe('23505 meter_reading_instant_key');
    expect(await insertReading('70', daysAgo(0.5))).toBe('accepté');
    // NaN et Infinity passeraient « >= 0 » : la base les refuse.
    expect(await insertReading('NaN', daysAgo(0.4))).toBe('23514 meter_reading_value_check');
    expect(await insertReading('Infinity', daysAgo(0.4))).toBe('23514 meter_reading_value_check');
    expect(
      await asApp(org.tenant, `UPDATE assets.asset_class_meter SET max_daily_usage = 'NaN'`, []),
    ).toBe('23514 asset_class_meter_max_daily_usage_check');
    // L'unité est celle du compteur : des heures sur un compteur kilométrique sont refusées.
    expect(
      await asApp(
        org.tenant,
        `INSERT INTO assets.meter_reading (tenant_id, asset_meter_id, unit_code, value, read_at, source_level)
         VALUES ($1, $2, 'H', 1, $3, 'N0')`,
        [org.tenant, meter, daysAgo(0.2)],
      ),
    ).toBe('23503 meter_reading_meter_fkey');
    const { rows } = await inTenant(owner, org.tenant, () =>
      owner.query<{ value: string; quality: string }>(
        'SELECT value::text, quality FROM assets.meter_reading WHERE asset_meter_id = $1 ORDER BY read_at',
        [meter],
      ),
    );
    expect(rows.map(({ value, quality }) => [value, quality])).toEqual([
      ['100', 'VALID'],
      ['50', 'QUARANTINED'],
      ['70', 'QUARANTINED'],
    ]);
    expect(await asApp(org.tenant, 'UPDATE assets.meter_reading SET value = 0 WHERE asset_meter_id = $1', [meter])).toBe('42501');
    expect(await asApp(org.tenant, 'DELETE FROM assets.meter_reading WHERE asset_meter_id = $1', [meter])).toBe('42501');
  });

  it('un actif sorti ne reçoit plus de relevé, même écrit directement en SQL', async () => {
    const org = await organization();
    const { id: meter, assetId } = await make.assetMeter(org.tenant);
    const insertReading = (value: string, readAt: Date) =>
      asApp(
        org.tenant,
        `INSERT INTO assets.meter_reading (tenant_id, asset_meter_id, unit_code, value, read_at, source_level)
         VALUES ($1, $2, 'KM', $3, $4, 'N0')`,
        [org.tenant, meter, value, readAt],
      );
    expect(await insertReading('10', daysAgo(3))).toBe('accepté');
    for (const to of ['ACTIVE', 'RETIRED']) {
      expect(await asApp(org.tenant, 'UPDATE assets.asset SET lifecycle = $2 WHERE id = $1', [assetId, to])).toBe('accepté');
    }
    expect(await insertReading('20', daysAgo(2))).toBe('23514 meter_reading_retired');
  });

  it('deux relevés du même compteur au même moment passent l’un après l’autre : le second voit le premier', async () => {
    const org = await organization();
    const { id: meter } = await make.assetMeter(org.tenant);
    const first = await database.connect('nt_app');
    const second = await database.connect('nt_app');
    const insert = (client: pg.Client, value: string, readAt: Date) =>
      client.query<{ quality: string; quality_reason: string | null }>(
        `INSERT INTO assets.meter_reading (tenant_id, asset_meter_id, unit_code, value, read_at, source_level)
         VALUES ($1, $2, 'KM', $3, $4, 'N0') RETURNING quality, quality_reason`,
        [org.tenant, meter, value, readAt],
      );
    try {
      for (const client of [first, second]) {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [org.tenant]);
      }
      await insert(first, '5000', daysAgo(2));
      // Le second attend le verrou du compteur, puis juge sa valeur avec le relevé du premier.
      const waiting = insert(second, '4000', daysAgo(1));
      await new Promise((resolve) => setTimeout(resolve, 300));
      await first.query('COMMIT');
      const { rows } = await waiting;
      await second.query('COMMIT');
      expect(rows[0]).toEqual({ quality: 'QUARANTINED', quality_reason: 'DECREASE' });
    } finally {
      await first.end();
      await second.end();
    }
  });

  it('cycle de vie de l’annexe D, actif sorti figé, actif sur un site seulement, classe du même client', async () => {
    const org = await organization();
    const other = await organization();
    const { id: assetId } = await make.asset(org.tenant);
    const lifecycle = (to: string) =>
      asApp(org.tenant, 'UPDATE assets.asset SET lifecycle = $2 WHERE id = $1', [assetId, to]);
    expect(await lifecycle('RETIRED')).toBe('23514 asset_lifecycle_transition');
    expect(await lifecycle('ACTIVE')).toBe('accepté');
    expect(await lifecycle('IN_TRANSFER')).toBe('accepté');
    expect(await lifecycle('ACTIVE')).toBe('accepté');
    expect(await lifecycle('RETIRED')).toBe('accepté');
    expect(await lifecycle('ACTIVE')).toBe('23514 asset_retired');
    expect(await asApp(org.tenant, 'UPDATE assets.asset SET class_id = class_id WHERE id = $1', [assetId])).toBe('42501');
    expect(await asApp(org.tenant, 'DELETE FROM assets.asset WHERE id = $1', [assetId])).toBe('42501');

    const entityAt = (node: OrgNodeId, type = 'ASSET') =>
      inTenant(owner, org.tenant, async () => {
        const { rows } = await owner.query<{ id: string }>(
          `INSERT INTO org.operational_entity (tenant_id, entity_type, org_node_id, label) VALUES ($1, $2, $3, 'x') RETURNING id`,
          [org.tenant, type, node],
        );
        return rows[0]?.id;
      });
    const assetOn = async (entity: string | undefined, classId: string) =>
      asApp(org.tenant, 'INSERT INTO assets.asset (tenant_id, entity_id, class_id, internal_code) VALUES ($1, $2, $3, $4)', [
        org.tenant,
        entity,
        classId,
        String(Math.random()),
      ]);
    const ownClass = await make.assetClass(org.tenant);
    expect(await assetOn(await entityAt(org.entity.nodeId), ownClass)).toBe('23514 asset_entity_site');
    expect(await assetOn(await entityAt(org.site, 'VEHICLE'), ownClass)).toBe('23514 asset_entity_site');
    expect(await assetOn(await entityAt(org.site), await make.assetClass(other.tenant))).toBe('23503 asset_class_fkey');
    expect(await assetOn(await entityAt(org.site), ownClass)).toBe('accepté');
  });

  it('un identifiant actif est unique par client et par type ; un compteur suit la classe de son actif', async () => {
    const org = await organization();
    const { id: assetId, classId } = await make.asset(org.tenant);
    const { id: second } = await make.asset(org.tenant);
    const identify = (asset: string, kind: string) =>
      asApp(org.tenant, 'INSERT INTO assets.asset_identifier (tenant_id, asset_id, kind, value_normalized) VALUES ($1, $2, $3, $4)', [
        org.tenant,
        asset,
        kind,
        'VF1',
      ]);
    expect(await identify(assetId, 'CHASSIS')).toBe('accepté');
    expect(await identify(second, 'CHASSIS')).toBe('23505 asset_identifier_value_key');
    expect(await identify(second, 'REGISTRATION')).toBe('accepté');
    const meter = (kind: string, klass: string) =>
      asApp(org.tenant, 'INSERT INTO assets.asset_meter (tenant_id, asset_id, class_id, kind) VALUES ($1, $2, $3, $4)', [
        org.tenant,
        assetId,
        klass,
        kind,
      ]);
    expect(await meter('HOURS', classId)).toBe('23503 asset_meter_class_meter_fkey'); // la classe n'a que des km
    expect(await meter('KM', await make.assetClass(org.tenant))).toBe('23503 asset_meter_asset_fkey');
    expect(await meter('KM', classId)).toBe('accepté');
    expect(await meter('KM', classId)).toBe('23505 asset_meter_tenant_id_asset_id_kind_key');
  });
});
