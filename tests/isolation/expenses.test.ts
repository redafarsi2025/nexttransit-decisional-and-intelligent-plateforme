// Fichier de dépenses (mission 3.2) avec la vraie base : import et saisie, règles 7 à 9, règles tenues par la base,
// coûts et leurs preuves, droits par nœud, isolation entre clients.
import {
  activateAsset,
  assetImportRegistry,
  cancelExpense,
  closeExpenseCategory,
  createClass,
  createExpenseCategories,
  listExpenseCategories,
  listExpenses,
  readAsset,
  readCosts,
  readExpenseSettings,
  recordExpense,
  recordReading,
  registerAsset,
  setFuelSetting,
  retireAsset,
  setExpenseSettings,
  setReferencePrice,
  type Caller as AssetsCaller,
  type ExpenseFilter,
  type NewExpense,
} from '@nexttransit/assets';
import { openDatabase, withTenant, type Database, type ExpenseNature, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  RuleViolation,
  type AssetId,
  type ExpenseCategoryId,
  type ExpenseId,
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
  listBatches,
  listRecords,
  mapColumns,
  publishBatch,
  readBatch,
  type Caller as ImportCaller,
} from '@nexttransit/ingestion';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture, insert } from './fixture.ts';
import { race } from './race.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let api: Database;
let make: ReturnType<typeof fixture>;
let owner: pg.Client;
let second: pg.Client;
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
  second = await database.connect('nt_owner');
  observer = await database.connect();
});
afterAll(async () => {
  await (api as Database | undefined)?.close();
  await (database as ProductDatabase | undefined)?.stop();
});

interface Member {
  id: MembershipId;
  userId: UserId;
}
interface Company {
  tenant: TenantId;
  entity: { id: LegalEntityId; nodeId: OrgNodeId };
  site: OrgNodeId;
  siteCode: string;
  otherSite: OrgNodeId;
  otherCode: string;
  admin: Member;
  categories: Record<'fuel' | 'parts' | 'wages', ExpenseCategoryId>;
  sourceId: SourceSystemId;
}
interface Callers {
  assets: AssetsCaller;
  import: ImportCaller;
}

/** Agit comme le fait l'API : client de la session, acteur dans la transaction, droits relus en base. */
function as<T>(
  { tenant }: { tenant: TenantId },
  member: Member,
  work: (transaction: TenantTransaction, callers: Callers) => Promise<T>,
) {
  return withTenant(
    api,
    tenant,
    (transaction) => {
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
    },
    { kind: 'MEMBER', membershipId: member.id },
  );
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

async function memberWith({ tenant }: { tenant: TenantId }, role: string, node: OrgNodeId | null): Promise<Member> {
  const member = await make.member(tenant);
  await make.role(tenant, member.id, role, node);
  return member;
}

/** Une entreprise fictive : une entité juridique, deux sites, trois postes et une source de fichiers. */
async function company(): Promise<Company> {
  const tenant = await make.tenant();
  const entity = await make.legalEntity(tenant);
  const parent = { id: entity.nodeId, type: 'LEGAL_ENTITY' } as const;
  const site = (await make.node(tenant, 'SITE', parent)).id;
  const otherSite = (await make.node(tenant, 'SITE', parent)).id;
  const admin = await memberWith({ tenant }, 'TENANT_ADMIN', null);
  const { rows } = await inTenant(owner, tenant, () =>
    owner.query<{ id: OrgNodeId; code: string }>('SELECT id, code FROM org.org_node'),
  );
  const codeOf = (node: OrgNodeId) => rows.find(({ id }) => id === node)?.code ?? '';
  return as({ tenant }, admin, async (transaction, callers) => {
    const created = await createExpenseCategories(transaction, callers.assets, [
      { nature: 'FUEL', name: 'Gasoil' },
      { nature: 'PARTS', name: 'Pièces détachées' },
      { nature: 'PAYROLL', name: 'Salaires' },
    ]);
    const [fuel, parts, wages] = created as [ExpenseCategoryId, ExpenseCategoryId, ExpenseCategoryId];
    const sourceId = await createSource(transaction, callers.import, {
      name: 'Tableur fictif',
      sourceLevel: 'N1',
      ownerId: admin.id,
      expectedEvery: null,
    });
    return {
      tenant,
      entity,
      site,
      siteCode: codeOf(site),
      otherSite,
      otherCode: codeOf(otherSite),
      admin,
      categories: { fuel, parts, wages },
      sourceId,
    };
  });
}

/** Un actif en service, avec compteurs en km (1000 par jour au plus) et en heures. */
async function truck(org: Company, code: string, more: { site?: OrgNodeId; commissionedOn?: string } = {}): Promise<AssetId> {
  return as(org, org.admin, async (transaction, { assets }) => {
    const { rows } = await inTenant(owner, org.tenant, () =>
      owner.query<{ id: string }>('SELECT id FROM assets.asset_class LIMIT 1'),
    );
    const classId =
      rows[0]?.id ??
      (await createClass(transaction, assets, {
        code: 'PORTEUR',
        name: 'Porteur',
        meters: [
          { kind: 'KM', maxDailyUsage: '1000' },
          { kind: 'HOURS', maxDailyUsage: null },
        ],
        requiredIdentifiers: [],
      }));
    const { assetId } = await registerAsset(transaction, assets, {
      siteNodeId: more.site ?? org.site,
      classId: classId as never,
      internalCode: code,
      identifiers: {},
      commissionedOn: more.commissionedOn ?? null,
      readings: [],
    });
    await activateAsset(transaction, assets, assetId);
    return assetId;
  });
}

/** La fiche d'un contrat ou d'un chantier (mission 3.24) : sans elle, le code se signale. */
const contractNamed = (org: Company, code: string) =>
  inTenant(owner, org.tenant, async () =>
    insert(owner, 'commercial.contract', {
      tenant_id: org.tenant,
      entity_id: await insert(owner, 'org.operational_entity', {
        tenant_id: org.tenant,
        entity_type: 'CONTRACT',
        org_node_id: org.site,
        label: code,
      }),
      kind: 'WORKSITE',
      code,
      title: 'Chantier fictif',
      created_by: org.admin.id,
    }),
  );

const blank = {
  currency: null,
  assetCode: null,
  nodeId: null,
  contractCode: null,
  litres: null,
  fullTank: null,
  quantity: null,
  kmValue: null,
  hoursValue: null,
  supplier: null,
  invoiceNumber: null,
  periodic: null,
  acceptedIssues: [],
};
type Entry = Partial<NewExpense> & Pick<NewExpense, 'spentOn' | 'amount'>;
const record = (org: Company, entry: Entry, member = org.admin) =>
  as(org, member, (transaction, { assets }) =>
    recordExpense(transaction, assets, {
      ...blank,
      categoryId: org.categories.parts,
      ...(entry.assetCode ? {} : { nodeId: org.site }),
      ...entry,
    }),
  );
async function recorded(org: Company, entry: Entry, member = org.admin): Promise<ExpenseId> {
  const outcome = await record(org, entry, member);
  if (outcome.outcome !== 'RECORDED') throw new Error(JSON.stringify(outcome));
  return outcome.expenseId;
}
const list = (org: Company, filter: ExpenseFilter = {}, member = org.admin, limit = 50) =>
  as(org, member, (transaction, { assets }) => listExpenses(transaction, assets, filter, { limit }));
const costs = (org: Company, from: string, to: string, member = org.admin) =>
  as(org, member, (transaction, { assets }) => readCosts(transaction, assets, { from, to, assetLimit: 50 }));
const settings = (org: Company, duplicateWindowDays: number | null) =>
  as(org, org.admin, (transaction, { assets }) => setExpenseSettings(transaction, assets, { duplicateWindowDays }));
const price = (org: Company, unitPrice: string, tolerancePercent: string, validFrom = '2026-01-01', currency = 'DZD') =>
  as(org, org.admin, (transaction, { assets }) =>
    setReferencePrice(transaction, assets, { categoryId: org.categories.fuel, currency, unitPrice, tolerancePercent, validFrom }),
  );
const retire = (org: Company, assetId: AssetId, exitedOn: string | null, member = org.admin) =>
  as(org, member, (transaction, { assets }) => retireAsset(transaction, assets, assetId, exitedOn));

// ————— Import —————

const limits = { maxBytes: 2_000_000, maxRows: 6000 };
const columns = {
  spent_on: 'Date',
  category: 'Poste',
  amount: 'Montant',
  currency: 'Devise',
  asset_code: 'Engin',
  site_code: 'Site',
  contract_code: 'Chantier',
  litres: 'Litres',
  full_tank: 'Plein',
  quantity: 'Quantité',
  km_value: 'Km',
  hours_value: 'Heures',
  supplier: 'Fournisseur',
  invoice_number: 'Facture',
  periodic: 'Périodique',
};
type Cells = Partial<Record<keyof typeof columns, string>>;

/** Dépose un fichier français (JJ/MM/AAAA, virgule), associe les colonnes et contrôle. */
async function prepared(
  org: Company,
  rows: Cells[],
  { member = org.admin, site = org.site, sourceId = org.sourceId }: { member?: Member; site?: OrgNodeId | null; sourceId?: SourceSystemId } = {},
) {
  const names = Object.keys(columns) as (keyof typeof columns)[];
  const text = [Object.values(columns).join(';'), ...rows.map((row) => names.map((name) => row[name] ?? '').join(';'))].join('\r\n');
  return as(org, member, async (transaction, callers) => {
    const { batchId } = await depositFile(
      transaction,
      callers.import,
      {
        sourceId,
        kind: 'EXPENSE',
        legalEntityId: org.entity.id,
        siteNodeId: site,
        fileName: 'depenses.csv',
        bytes: new TextEncoder().encode(text),
      },
      limits,
    );
    await mapColumns(transaction, callers.import, batchId, { fields: columns, dateOrder: 'DMY', decimalSeparator: ',' });
    const counts = await checkBatch(transaction, callers.import, batchId, assetImportRegistry(callers.assets));
    const records = await listRecords(transaction, callers.import, batchId, { limit: 100 });
    return { batchId, counts, records, codes: records.map(({ issues }) => issues.map(({ code }) => code)) };
  });
}
const publish = (org: Company, batchId: IngestionBatchId, acceptedWarnings = 0, member = org.admin) =>
  as(org, member, (transaction, callers) =>
    publishBatch(transaction, callers.import, batchId, { acceptedWarnings }, assetImportRegistry(callers.assets)),
  );
const newSource = (org: Company) =>
  as(org, org.admin, (transaction, callers) =>
    createSource(transaction, callers.import, { name: 'Autre tableur', sourceLevel: 'N0', ownerId: org.admin.id, expectedEvery: null }),
  );

describe('un seul fichier pour toutes les dépenses de l’entreprise', () => {
  it('importe gasoil, pièces et salaires, rattachés à ce que le client sait, avec leur origine', async () => {
    const org = await company();
    const assetId = await truck(org, 'CAM-01');
    const contractId = await contractNamed(org, 'CH-12');
    const { batchId, counts } = await prepared(
      org,
      [
        { spent_on: '05/01/2026', category: 'gasoil', amount: '5 802,00', asset_code: 'cam-01', litres: '200', full_tank: 'oui', km_value: '12 500', supplier: 'Station A', invoice_number: 'f-1' },
        { spent_on: '06/01/2026', category: 'PIECES  DETACHEES', amount: '1200,5', currency: 'eur', asset_code: 'CAM-01', quantity: '4', contract_code: 'ch-12' },
        { spent_on: '31/01/2026', category: 'Salaires', amount: '900000', site_code: org.otherCode.toLowerCase(), contract_code: 'CH-12', periodic: 'نعم' },
        { spent_on: '31/01/2026', category: 'Pièces détachées', amount: '10' },
      ],
      { site: null },
    );
    expect(counts).toMatchObject({ VALID: 4, INVALID: 0, WARNING: 0 });
    expect(await publish(org, batchId)).toMatchObject({ outcome: 'PUBLISHED', counts: { PUBLISHED: 4 } });
    const { expenses, totals } = await list(org);
    const bySpent = Object.fromEntries(expenses.map((one) => [one.amount, one]));
    expect(bySpent['5802']).toMatchObject({
      spentOn: '2026-01-05',
      nature: 'FUEL',
      assetId,
      assetCode: 'CAM-01',
      nodeId: org.site,
      currency: 'DZD',
      litres: '200',
      fullTank: true,
      periodic: null, // non dit, jamais « non »
      kmValue: '12500',
      kmIssue: null,
      supplier: 'Station A',
      invoiceNumber: 'F-1',
      origin: { batchId, fileName: 'depenses.csv', rowNumber: 2 },
      cancelledAt: null,
    });
    expect(bySpent['1200.5']).toMatchObject({ categoryName: 'Pièces détachées', currency: 'EUR', contractCode: 'CH-12', contractId, quantity: '4' });
    expect(bySpent['900000']).toMatchObject({ nature: 'PAYROLL', nodeId: org.otherSite, assetId: null, periodic: true });
    // Ni actif ni site : la dépense reste à l'entité juridique du fichier.
    expect(bySpent['10']).toMatchObject({ nodeId: org.entity.nodeId, assetId: null });
    // Deux devises ne s'additionnent jamais.
    expect(totals).toEqual([
      { currency: 'DZD', amount: '905812', count: 3 },
      { currency: 'EUR', amount: '1200.5', count: 1 },
    ]);
  });

  it('bloque une ligne qui ne se rattache à rien de connu, et n’écrit alors aucune dépense', async () => {
    const org = await company();
    await truck(org, 'CAM-01');
    await truck(org, 'CAM-02', { site: org.otherSite });
    const day = '05/01/2026';
    const { batchId, counts, records } = await prepared(org, [
      { spent_on: day, category: 'Poste inconnu', amount: '10' },
      { spent_on: day, category: 'Gasoil', amount: '11', asset_code: 'CAM-99' },
      { spent_on: day, category: 'Gasoil', amount: '12', asset_code: 'CAM-02' }, // hors du site du lot
      { spent_on: day, category: 'Gasoil', amount: '13', site_code: 'NULLE-PART' },
      { spent_on: day, category: 'Gasoil', amount: '0' },
      { spent_on: day, category: 'Gasoil', amount: '-14' },
      { spent_on: day, category: 'Gasoil', amount: '15', currency: 'DINAR' },
      { spent_on: day, category: 'Gasoil', amount: '16', full_tank: 'peut-être' },
      { spent_on: day, category: 'Gasoil', amount: '17', km_value: '100' },
      { spent_on: day, category: 'Salaires', amount: '18', supplier: 'Une personne' },
      { spent_on: day, category: 'Salaires', amount: '19', asset_code: 'CAM-01' },
      { spent_on: '01/01/2099', category: 'Gasoil', amount: '20' },
      { spent_on: day, category: '', amount: '' },
      { spent_on: day, category: 'Gasoil', amount: '21', litres: '0' },
    ]);
    expect(counts).toMatchObject({ INVALID: 14, VALID: 0 });
    expect(records.map(({ issues }) => issues.map(({ code, field }) => `${code} ${field ?? ''}`).join(', '))).toEqual([
      'UNKNOWN_CATEGORY category',
      'UNKNOWN_ASSET asset_code',
      'UNKNOWN_ASSET asset_code',
      'UNKNOWN_SITE site_code',
      'VALUE_REFUSED amount',
      'NEGATIVE amount',
      'VALUE_REFUSED currency',
      'NOT_A_BOOLEAN full_tank',
      'REQUIRED asset_code',
      'PAYROLL_NOT_GLOBAL supplier',
      'PAYROLL_NOT_GLOBAL asset_code',
      'FUTURE_DATE spent_on',
      'REQUIRED category, REQUIRED amount',
      'VALUE_REFUSED litres',
    ]);
    expect(await publish(org, batchId)).toMatchObject({ outcome: 'BLOCKED' });
    expect((await list(org)).expenses).toEqual([]);
    const { records: mismatch } = await prepared(
      org,
      [{ spent_on: day, category: 'Gasoil', amount: '22', asset_code: 'CAM-01', site_code: org.otherCode }],
      { site: null },
    );
    expect(mismatch[0]?.issues).toEqual([{ code: 'SITE_MISMATCH', severity: 'RED', field: 'site_code' }]);
  });

  it('le même fichier redéposé ne compte rien deux fois', async () => {
    const org = await company();
    const rows = [{ spent_on: '05/01/2026', category: 'Gasoil', amount: '10' }];
    await publish(org, (await prepared(org, rows)).batchId);
    const again = await prepared(org, rows);
    expect(again.codes).toEqual([['ALREADY_IMPORTED']]);
    expect(await publish(org, again.batchId, 1)).toMatchObject({ counts: { PUBLISHED: 0, DUPLICATE: 1 } });
    expect((await list(org)).totals).toEqual([{ currency: 'DZD', amount: '10', count: 1 }]);
    // Par une autre source, une dépense identique est montrée ; elle ne se compte que si la personne l'accepte.
    const elsewhere = await prepared(org, rows, { sourceId: await newSource(org) });
    expect(elsewhere.records[0]?.issues).toEqual([
      { code: 'EXPENSE_EXISTS', severity: 'AMBER', field: 'amount', details: { date: '2026-01-05' } },
    ]);
    expect(await publish(org, elsewhere.batchId)).toMatchObject({ outcome: 'NEEDS_ACCEPTANCE' });
  });

  it('la même dépense pour deux sites compte deux fois : le lieu du lot fait partie de la ligne', async () => {
    const org = await company();
    const rent = [{ spent_on: '05/01/2026', category: 'Pièces détachées', amount: '50000' }];
    const mine = await prepared(org, rent);
    await publish(org, mine.batchId);
    const theirs = await prepared(org, rent, { site: org.otherSite });
    expect(theirs.codes).toEqual([[]]);
    expect(await publish(org, theirs.batchId)).toMatchObject({ counts: { PUBLISHED: 1, DUPLICATE: 0 } });
    expect((await list(org)).totals).toEqual([{ currency: 'DZD', amount: '100000', count: 2 }]);
  });

  it('garde deux pleins du même montant le même jour, et deux lignes identiques si la personne l’accepte', async () => {
    const org = await company();
    await truck(org, 'CAM-01');
    const fill = (km_value: string) => ({ spent_on: '05/01/2026', category: 'Gasoil', amount: '5000', asset_code: 'CAM-01', km_value });
    const rows = [fill('1000'), fill('1400'), { spent_on: '05/01/2026', category: 'Gasoil', amount: '200' }, { spent_on: '05/01/2026', category: 'gasoil', amount: '200', currency: 'DZD' }];
    const { batchId, records } = await prepared(org, rows);
    // Signalé sans aucun réglage, devise écrite ou non.
    expect(records.map(({ issues }) => issues.map(({ code, details }) => [code, details]))).toEqual([
      [],
      [['EXPENSE_SAME_IN_FILE', { row: '2' }]],
      [],
      [['EXPENSE_SAME_IN_FILE', { row: '4' }]],
    ]);
    expect(await publish(org, batchId, 2)).toMatchObject({ outcome: 'PUBLISHED', counts: { PUBLISHED: 4 } });
    expect((await list(org)).totals).toEqual([{ currency: 'DZD', amount: '10400', count: 4 }]);
    const again = await prepared(org, [...rows].reverse());
    expect(again.codes).toEqual([['ALREADY_IMPORTED'], ['ALREADY_IMPORTED'], ['ALREADY_IMPORTED'], ['ALREADY_IMPORTED']]);
    expect(await publish(org, again.batchId, 4)).toMatchObject({ counts: { PUBLISHED: 0, DUPLICATE: 4 } });
  });

  it('une dépense annulée se réimporte, corrigée ou non', async () => {
    const org = await company();
    const row = { spent_on: '05/01/2026', category: 'Gasoil', amount: '10', litres: '5' };
    const cancelAll = async () => {
      for (const { id, cancelledAt } of (await list(org)).expenses) {
        if (cancelledAt === null) await as(org, org.admin, (t, { assets }) => cancelExpense(t, assets, id, 'Erreur'));
      }
    };
    await publish(org, (await prepared(org, [row])).batchId);
    await cancelAll();
    const corrected = await prepared(org, [{ ...row, litres: '6' }]);
    expect(corrected.codes).toEqual([[]]);
    await publish(org, corrected.batchId);
    await cancelAll();
    const same = await prepared(org, [row]);
    expect(same.codes).toEqual([[]]);
    expect(await publish(org, same.batchId)).toMatchObject({ counts: { PUBLISHED: 1 } });
    expect((await prepared(org, [row])).codes).toEqual([['ALREADY_IMPORTED']]);
    expect(await list(org)).toMatchObject({ totals: [{ amount: '10', count: 1 }], cancelledCount: 2 });
  });

  it('refuse sur sa ligne une année mal écrite, au contrôle et à la saisie', async () => {
    const org = await company();
    const { records } = await prepared(org, [{ spent_on: '31/01/0226', category: 'Gasoil', amount: '10' }]);
    expect(records[0]?.issues).toMatchObject([{ code: 'VALUE_REFUSED', severity: 'RED', field: 'spent_on' }]);
    expect(await record(org, { spentOn: '1899-12-31', amount: '10' })).toMatchObject({ outcome: 'REFUSED', issues: [{ field: 'spent_on' }] });
    expect(await record(org, { spentOn: '1900-01-01', amount: '10' })).toMatchObject({ outcome: 'RECORDED' });
  });

  it('publie un fichier de 5 000 lignes d’un même fournisseur en un temps raisonnable', async () => {
    const org = await company();
    await settings(org, 3);
    await price(org, '29', '5');
    await truck(org, 'CAM-01');
    const rows = Array.from({ length: 5000 }, (_, index) => ({
      spent_on: `${String((index % 28) + 1).padStart(2, '0')}/01/2026`,
      category: 'Gasoil',
      amount: String(1000 + index),
      asset_code: 'CAM-01',
      litres: '50',
      supplier: 'Station A',
    }));
    const { batchId, counts } = await prepared(org, rows);
    expect(counts.INVALID).toBe(0);
    expect(await publish(org, batchId, counts.WARNING)).toMatchObject({ outcome: 'PUBLISHED', counts: { PUBLISHED: 5000 } });
  }, 60_000);
});

describe('règle 7 : dépense peut-être saisie deux fois', () => {
  const day = (value: string) => ({ spent_on: value, category: 'Gasoil', amount: '5000', supplier: 'Station  A' });

  it('signale la seconde seulement : même fournisseur, même montant, dates proches', async () => {
    const org = await company();
    await settings(org, 3);
    await recorded(org, { spentOn: '2026-01-10', amount: '5000', supplier: 'STATION À' });
    const { records } = await prepared(org, [day('13/01/2026'), day('14/01/2026'), day('15/01/2026'), day('30/01/2026')]);
    const details = records.map(({ issues }) => issues.map(({ code, details: more }) => [code, more]));
    expect(details).toEqual([
      [['EXPENSE_TWICE', { date: '2026-01-10' }]],
      [['EXPENSE_TWICE_IN_FILE', { row: '2' }]], // le 10 est à quatre jours : hors du délai
      [['EXPENSE_TWICE_IN_FILE', { row: '3' }]],
      [],
    ]);
  });

  it('se tait sans réglage, et le dit : la règle est en attente', async () => {
    const org = await company();
    await recorded(org, { spentOn: '2026-01-10', amount: '5000', supplier: 'Station A' });
    expect((await prepared(org, [day('11/01/2026'), day('12/01/2026')])).codes).toEqual([[], []]);
    expect(await as(org, org.admin, (t, { assets }) => readExpenseSettings(t, assets))).toEqual({ duplicateWindowDays: null });
    // Zéro jour est un réglage : le même jour seulement.
    await settings(org, 0);
    expect((await prepared(org, [day('10/01/2026'), day('11/01/2026')])).codes).toEqual([['EXPENSE_TWICE'], []]);
    await settings(org, null);
    expect((await prepared(org, [day('10/01/2026')])).codes).toEqual([[]]);
  });

  it('se tait si les factures diffèrent, si l’une est périodique, sans fournisseur, ou dans une autre devise', async () => {
    const org = await company();
    await settings(org, 5);
    const known = { spentOn: '2026-01-10', amount: '5000', supplier: 'Station A' };
    await recorded(org, { ...known, invoiceNumber: 'F-1' });
    const on = day('11/01/2026');
    expect((await prepared(org, [{ ...on, invoice_number: 'F-2' }])).codes).toEqual([[]]);
    expect((await prepared(org, [{ ...on, invoice_number: 'f-1' }])).codes).toEqual([['EXPENSE_TWICE']]);
    expect((await prepared(org, [on])).codes).toEqual([['EXPENSE_TWICE']]); // une seule facture connue : à vérifier
    expect((await prepared(org, [{ ...on, periodic: 'oui' }])).codes).toEqual([[]]);
    expect((await prepared(org, [{ ...on, periodic: 'non' }])).codes).toEqual([['EXPENSE_TWICE']]);
    expect((await prepared(org, [{ ...on, supplier: '' }])).codes).toEqual([[]]);
    expect((await prepared(org, [{ ...on, currency: 'EUR' }])).codes).toEqual([[]]);
    expect((await prepared(org, [{ ...on, amount: '5000,01' }])).codes).toEqual([[]]);
  });

  it('oublie une dépense annulée', async () => {
    const org = await company();
    await settings(org, 5);
    const id = await recorded(org, { spentOn: '2026-01-10', amount: '5000', supplier: 'Station A' });
    await as(org, org.admin, (t, { assets }) => cancelExpense(t, assets, id, 'Erreur'));
    expect((await prepared(org, [day('10/01/2026')])).codes).toEqual([[]]);
  });

  it('ne dit rien d’une dépense que la personne ne peut pas lire', async () => {
    const org = await company();
    await settings(org, 5);
    await recorded(org, { spentOn: '2026-01-10', amount: '5000', supplier: 'Station A', nodeId: org.otherSite });
    const local = await memberWith(org, 'FLEET_MANAGER', org.site);
    expect((await prepared(org, [day('10/01/2026')], { member: local })).codes).toEqual([[]]);
    // Qui lit les deux lieux est prévenu, et sait que l'autre dépense est ailleurs.
    const { batchId, records } = await prepared(org, [day('10/01/2026')]);
    const details = { date: '2026-01-10', place: org.otherSite };
    expect(records[0]?.issues).toEqual([{ code: 'EXPENSE_TWICE_ELSEWHERE', severity: 'AMBER', field: 'amount', details }]);
    // Le même lot, relu par la personne du site : ni la date, ni le lieu, ni le motif.
    const seen = await as(org, local, (t, c) => listRecords(t, c.import, batchId, { limit: 10 }));
    expect(seen[0]?.issues).toEqual([{ code: 'RESTRICTED', severity: 'AMBER' }]);
    await publish(org, batchId, 1);
    expect((await list(org, { nodeId: org.site })).expenses[0]?.acceptedIssues).toEqual(['EXPENSE_TWICE_ELSEWHERE']);
    expect((await list(org, {}, local)).expenses[0]?.acceptedIssues).toEqual([]);
  });

  it('une dépense importée ailleurs par la même source ne se devine pas', async () => {
    const org = await company();
    await truck(org, 'CAM-02', { site: org.otherSite });
    const row = { spent_on: '10/01/2026', category: 'Gasoil', amount: '5000', asset_code: 'CAM-02' };
    await publish(org, (await prepared(org, [row], { site: null })).batchId);
    const local = await memberWith(org, 'FLEET_MANAGER', org.site);
    const unknown = { ...row, amount: '4999' };
    expect((await prepared(org, [row, unknown], { member: local })).codes).toEqual([['UNKNOWN_ASSET'], ['UNKNOWN_ASSET']]);
  });

  it('deux fichiers publiés au même moment ne s’ignorent pas', async () => {
    const org = await company();
    await settings(org, 5);
    const other = await newSource(org);
    const [a, b] = [await prepared(org, [day('10/01/2026')]), await prepared(org, [day('11/01/2026')], { sourceId: other })];
    expect([a.codes, b.codes]).toEqual([[[]], [[]]]);
    const second = await race(
      observer,
      (hold) =>
        as(org, org.admin, async (transaction, callers) => {
          await publishBatch(transaction, callers.import, a.batchId, { acceptedWarnings: 0 }, assetImportRegistry(callers.assets));
          await hold();
        }),
      () => publish(org, b.batchId),
    );
    expect(second).toMatchObject({ outcome: 'NEEDS_ACCEPTANCE' });
    expect((await list(org)).totals).toMatchObject([{ count: 1 }]);
  });
});

describe('règle 8 : dépense sur un actif sorti du parc', () => {
  const fuel = (spent_on: string) => ({ spent_on, category: 'Gasoil', amount: '100', asset_code: 'CAM-01' });

  it('signale une dépense d’après la sortie, pas celle du jour même ni d’avant', async () => {
    const org = await company();
    await retire(org, await truck(org, 'CAM-01'), '2026-02-10');
    const { records } = await prepared(org, [fuel('09/02/2026'), fuel('10/02/2026'), fuel('11/02/2026')]);
    expect(records.map(({ issues }) => issues)).toEqual([
      [],
      [],
      [{ code: 'EXPENSE_AFTER_EXIT', severity: 'AMBER', field: 'asset_code', details: { date: '2026-02-10' } }],
    ]);
  });

  it('date de sortie inconnue : à vérifier seulement ; actif présent : rien', async () => {
    const org = await company();
    const assetId = await truck(org, 'CAM-01');
    expect((await prepared(org, [fuel('09/02/2026')])).codes).toEqual([[]]);
    await retire(org, assetId, null);
    const { codes, batchId } = await prepared(org, [fuel('09/02/2026')]);
    expect(codes).toEqual([['EXPENSE_EXIT_UNKNOWN']]);
    // Acceptée par la personne, elle est écrite, et garde l'avertissement accepté.
    expect(await publish(org, batchId, 1)).toMatchObject({ outcome: 'PUBLISHED' });
    expect((await list(org)).expenses[0]).toMatchObject({ acceptedIssues: ['EXPENSE_EXIT_UNKNOWN'], assetId });
  });
});

describe('règle 9 : prix au litre anormal', () => {
  const fill = (amount: string, litres: string, more: Cells = {}) => ({ spent_on: '05/03/2026', category: 'Gasoil', amount, litres, ...more });

  it('compare au prix du client, avec son écart permis, bornes comprises', async () => {
    const org = await company();
    await price(org, '30', '10');
    const { records } = await prepared(org, [
      fill('3300', '100'), // + 10 % juste : permis
      fill('3300,01', '100'),
      fill('2700', '100'),
      fill('2699,99', '100'),
      { spent_on: '05/03/2026', category: 'Gasoil', amount: '99999' }, // litres absents : aucune comparaison
    ]);
    expect(records.map(({ issues }) => issues.map(({ code, details }) => [code, details]))).toEqual([
      [],
      [['LITRE_PRICE_UNUSUAL', { price: '33.0001', reference: '30', tolerance: '10' }]],
      [],
      [['LITRE_PRICE_UNUSUAL', { price: '26.9999', reference: '30', tolerance: '10' }]],
      [],
    ]);
  });

  it('se tait sans prix, avant le premier prix ou dans une autre devise, et suit le prix en vigueur ce jour-là', async () => {
    const org = await company();
    expect((await prepared(org, [fill('99999', '1')])).codes).toEqual([[]]);
    await price(org, '30', '0', '2026-03-01');
    await price(org, '40', '0', '2026-04-01');
    const { codes } = await prepared(org, [
      fill('3000', '100', { spent_on: '28/02/2026' }),
      fill('4000', '100', { spent_on: '28/02/2026' }),
      fill('3001', '100', { spent_on: '31/03/2026' }),
      fill('3000', '100', { spent_on: '01/04/2026' }),
      fill('4000', '100', { spent_on: '02/04/2026' }),
      fill('1', '100', { currency: 'EUR' }),
    ]);
    expect(codes).toEqual([[], [], ['LITRE_PRICE_UNUSUAL'], ['LITRE_PRICE_UNUSUAL'], [], []]);
    // Le même jour, le nouveau prix remplace l'ancien.
    await price(org, '30.01', '0', '2026-03-01');
    expect((await prepared(org, [fill('3001', '100')])).codes).toEqual([[]]);
  });

  it('un prix au litre n’a de sens que pour un poste payé au litre', async () => {
    const org = await company();
    const set = (categoryId: ExpenseCategoryId, more: object = {}) =>
      refusal(() =>
        as(org, org.admin, (t, { assets }) =>
          setReferencePrice(t, assets, { categoryId, currency: 'DZD', unitPrice: '30', tolerancePercent: '5', validFrom: '2026-01-01', ...more }),
        ),
      );
    expect(await set(org.categories.parts)).toBe('assets.expense_price_nature');
    expect(await set(org.categories.fuel, { tolerancePercent: '101' })).toBe('assets.expense_percent_invalid');
    expect(await set(org.categories.fuel, { unitPrice: '0' })).toBe('assets.value_invalid');
    expect(await set(org.categories.fuel, { validFrom: '2026-02-30' })).toBe('assets.date_invalid');
    expect(await set(org.categories.fuel)).toBe('accepté');
  });
});

describe('plein plus grand que le réservoir', () => {
  it('se signale aussi dans un fichier, au-dessus de la contenance dite ce jour-là', async () => {
    const org = await company();
    const assetId = await truck(org, 'CAM-01');
    await as(org, org.admin, (t, { assets }) =>
      setFuelSetting(t, assets, assetId, { tankLitres: '300', reference: null, marginPercent: null, limitLitres: null, validFrom: '2026-03-01' }),
    );
    const fill = (spent_on: string, litres: string, amount: string) => ({ spent_on, category: 'Gasoil', amount, litres, asset_code: 'CAM-01' });
    const { records } = await prepared(org, [fill('28/02/2026', '900', '27000'), fill('05/03/2026', '300', '9000'), fill('12/03/2026', '300,5', '9015')]);
    expect(records.map(({ issues }) => issues.map(({ code, details }) => [code, details]))).toEqual([[], [], [['FUEL_OVER_TANK', { tank: '300' }]]]);
  });
});

describe('saisie à la main', () => {
  it('fait les mêmes contrôles, et n’écrit qu’avec l’accord exact de la personne', async () => {
    const org = await company();
    await settings(org, 3);
    await price(org, '30', '10');
    const entry = { spentOn: '2026-01-10', amount: '5000', supplier: 'Station A', categoryId: org.categories.fuel, litres: '100' };
    const first = await record(org, entry);
    expect(first).toMatchObject({ outcome: 'NEEDS_ACCEPTANCE', issues: [{ code: 'LITRE_PRICE_UNUSUAL' }] });
    expect((await list(org)).expenses).toEqual([]);
    expect(await record(org, { ...entry, acceptedIssues: ['EXPENSE_TWICE'] })).toMatchObject({ outcome: 'NEEDS_ACCEPTANCE' });
    expect(await record(org, { ...entry, acceptedIssues: ['LITRE_PRICE_UNUSUAL'] })).toMatchObject({ outcome: 'RECORDED' });
    // Un nouvel avertissement, apparu depuis, redemande l'accord.
    expect(await record(org, { ...entry, spentOn: '2026-01-11', acceptedIssues: ['LITRE_PRICE_UNUSUAL'] })).toMatchObject({
      outcome: 'NEEDS_ACCEPTANCE',
    });
    expect((await list(org)).expenses).toMatchObject([{ origin: null, acceptedIssues: ['LITRE_PRICE_UNUSUAL'], currency: 'DZD' }]);
    const { expenses } = await list(org);
    expect(expenses[0]?.createdBy).toBeTruthy();
  });

  it('refuse ce qui est impossible, sur le bon champ', async () => {
    const org = await company();
    await truck(org, 'CAM-01');
    const faults = async (entry: Partial<NewExpense>) => {
      const outcome = await record(org, { spentOn: '2026-01-10', amount: '10', ...entry });
      return outcome.outcome === 'REFUSED' ? outcome.issues.map(({ code, field }) => `${code} ${field ?? ''}`) : outcome.outcome;
    };
    expect(await faults({ spentOn: '2099-01-01' })).toEqual(['VALUE_REFUSED spent_on']);
    expect(await refusal(() => record(org, { spentOn: '2026-02-30', amount: '10' }))).toBe('assets.date_invalid');
    expect(await faults({ kmValue: '10' })).toEqual(['UNKNOWN_ASSET asset_code']);
    expect(await faults({ assetCode: 'cam-01', nodeId: org.otherSite })).toEqual(['SITE_MISMATCH site_code']);
    expect(await faults({ assetCode: 'cam-01', nodeId: null })).toBe('RECORDED');
    expect(await faults({ categoryId: org.categories.wages, supplier: 'Une personne' })).toEqual(['PAYROLL_NOT_GLOBAL supplier']);
    expect(await refusal(() => record(org, { spentOn: '2026-01-10', amount: '10', nodeId: null }))).toBe('assets.expense_place_required');
  });

  it('une erreur s’annule avec son motif : l’ancienne valeur reste lisible et ne compte plus', async () => {
    const org = await company();
    const id = await recorded(org, { spentOn: '2026-01-10', amount: '5000' });
    await recorded(org, { spentOn: '2026-01-10', amount: '500' });
    const cancel = (reason: string) => refusal(() => as(org, org.admin, (t, { assets }) => cancelExpense(t, assets, id, reason)));
    expect(await cancel('  ')).toBe('assets.expense_reason_required');
    expect(await cancel(' Zéro de trop ')).toBe('accepté');
    expect(await cancel('Encore')).toBe('assets.expense_cancelled');
    const { expenses, totals, cancelledCount } = await list(org);
    expect(expenses.find((one) => one.id === id)).toMatchObject({ amount: '5000', cancelReason: 'Zéro de trop' });
    expect(expenses.find((one) => one.id === id)?.cancelledAt).toBeInstanceOf(Date);
    expect([totals, cancelledCount]).toEqual([[{ currency: 'DZD', amount: '500', count: 1 }], 1]);
    expect((await costs(org, '2026-01-01', '2026-01-31')).currencies).toMatchObject([{ amount: '500', count: 1 }]);
  });
});

describe('coûts, part renseignée et preuves', () => {
  it('chaque montant s’ouvre sur les dépenses exactes qu’il compte', async () => {
    const org = await company();
    const [a, b] = [await truck(org, 'CAM-01'), await truck(org, 'CAM-02', { site: org.otherSite })];
    const { fuel, parts, wages } = org.categories;
    const contractId = await contractNamed(org, 'CH 1');
    await recorded(org, { spentOn: '2026-01-10', amount: '100.10', categoryId: fuel, assetCode: 'CAM-01', contractCode: 'ch 1' });
    await recorded(org, { spentOn: '2026-03-10', amount: '200.20', categoryId: fuel, assetCode: 'CAM-02' });
    await recorded(org, { spentOn: '2026-03-31', amount: '99.70', categoryId: parts, assetCode: 'CAM-01' });
    await recorded(org, { spentOn: '2026-01-31', amount: '600', categoryId: wages, contractCode: 'CH 1' });
    await recorded(org, { spentOn: '2026-01-31', amount: '7', categoryId: parts, currency: 'EUR', assetCode: 'CAM-01' });
    await recorded(org, { spentOn: '2025-12-31', amount: '4444' }); // hors de la période
    const from = '2026-01-01';
    const to = '2026-03-31';
    const summary = await costs(org, from, to);
    expect(summary.currencies.map(({ currency, amount, count }) => [currency, amount, count])).toEqual([
      ['DZD', '1000', 4],
      ['EUR', '7', 1],
    ]);
    const [dinars] = summary.currencies;
    if (!dinars) throw new Error('devise absente');
    expect(dinars.categories.map(({ name, amount, share }) => [name, amount, share])).toEqual([
      ['Salaires', '600', '60.0'],
      ['Gasoil', '300.3', '30.0'],
      ['Pièces détachées', '99.7', '10.0'],
    ]);
    // Un mois sans dépense renseignée n'est pas un mois à zéro.
    expect(dinars.months).toEqual([
      { month: '2026-01', amount: '700.1', count: 2 },
      { month: '2026-02', amount: null, count: 0 },
      { month: '2026-03', amount: '299.9', count: 2 },
    ]);
    expect(dinars.contracts).toEqual([
      { contractCode: 'CH 1', contractId, title: 'Chantier fictif', amount: '700.1', count: 2, monthsFilled: 1 },
      { contractCode: null, contractId: null, title: null, amount: '299.9', count: 2, monthsFilled: 1 },
    ]);
    expect(dinars.nodes.map(({ nodeId, monthsFilled }) => [nodeId, monthsFilled])).toEqual([[org.site, 2], [org.otherSite, 1]]);
    expect(dinars.withoutAsset).toEqual({ amount: '600', count: 1 });
    expect(dinars.assets.map(({ assetId, amount, months }) => [assetId, amount, months])).toEqual([
      [b, '200.2', 1],
      [a, '199.8', 2],
    ]);
    expect(summary.coverage).toMatchObject({ months: 3, monthsWithExpense: 2, assets: 2, assetsWithExpense: 2 });
    const currency = 'DZD';
    const opened: [ExpenseFilter, { amount: string; count: number }][] = [
      [{}, dinars],
      ...dinars.categories.map((one): [ExpenseFilter, typeof one] => [{ categoryId: one.categoryId }, one]),
      ...dinars.nodes.map((one): [ExpenseFilter, typeof one] => [{ nodeId: one.nodeId }, one]),
      ...dinars.contracts.map((one): [ExpenseFilter, typeof one] => [{ contractCode: one.contractCode }, one]),
      ...dinars.assets.map((one): [ExpenseFilter, typeof one] => [{ asset: one.assetId }, one]),
      [{ asset: 'none' }, dinars.withoutAsset ?? { amount: '', count: 0 }],
    ];
    for (const [filter, { amount, count }] of opened) {
      const found = await list(org, { from, to, currency, ...filter });
      expect(found.totals, JSON.stringify(filter)).toEqual([{ currency, amount, count }]);
      expect(found.expenses).toHaveLength(count);
    }
  });

  it('coût par km et par heure, entre deux compteurs connus, relevés et dépenses ensemble', async () => {
    const org = await company();
    const assetId = await truck(org, 'CAM-01');
    const reading = (kind: 'KM' | 'HOURS', value: string, day: string) =>
      as(org, org.admin, (t, { assets }) => recordReading(t, assets, { assetId, kind, value, readAt: new Date(`${day}T10:00:00Z`) }));
    const spend = (spentOn: string, amount: string, more: Partial<NewExpense> = {}) => recorded(org, { spentOn, amount, assetCode: 'CAM-01', ...more });
    await spend('2026-01-05', '1000', { kmValue: '10000' }); // jour du premier compteur : son usage est d'avant
    await reading('KM', '10500', '2026-01-10');
    await spend('2026-01-20', '3000');
    await spend('2026-01-25', '1500', { kmValue: '13000' });
    await spend('2026-01-30', '9999'); // après le dernier compteur : usage pas encore mesuré
    await reading('HOURS', '50', '2026-01-10');
    const [cost] = (await costs(org, '2026-01-01', '2026-01-31')).currencies[0]?.assets ?? [];
    const hours = { day: '2026-01-10', value: '50', origin: 'READING' };
    const categoryId = org.categories.parts;
    expect(cost?.perUse).toEqual([
      { kind: 'HOURS', from: null, to: null, first: hours, last: hours, conflict: null, result: { status: 'INSUFFICIENT_DATA', missing: 'TWO_READINGS' }, categories: [] },
      {
        kind: 'KM',
        from: '2026-01-06',
        to: '2026-01-25',
        first: { day: '2026-01-05', value: '10000', origin: 'EXPENSE' },
        last: { day: '2026-01-25', value: '13000', origin: 'EXPENSE' },
        conflict: null,
        result: { status: 'COMPUTED', usage: '3000', cost: '1.5' },
        categories: [{ categoryId, name: 'Pièces détachées', amount: '4500', cost: '1.5', litres: null, litresCount: 0 }],
      },
    ]);
    // Les dates rendues ouvrent les dépenses comptées, et elles seules.
    const proof = await list(org, { asset: assetId, from: '2026-01-06', to: '2026-01-25' });
    expect(proof.totals).toEqual([{ currency: 'DZD', amount: '4500', count: 2 }]);
  });

  it('donne le coût par km et les litres de chaque poste, qui s’ouvrent sur leurs dépenses', async () => {
    const org = await company();
    const assetId = await truck(org, 'CAM-01');
    const { fuel, parts } = org.categories;
    const spend = (spentOn: string, amount: string, categoryId: ExpenseCategoryId, more: Partial<NewExpense> = {}) =>
      recorded(org, { spentOn, amount, categoryId, assetCode: 'CAM-01', ...more });
    await spend('2026-01-05', '100', fuel, { kmValue: '10000', litres: '4' });
    await spend('2026-01-10', '2900', fuel, { litres: '100.5' });
    await spend('2026-01-15', '100', fuel);
    await spend('2026-01-20', '1000', parts, { kmValue: '12000' });
    const [dinars] = (await costs(org, '2026-01-01', '2026-01-31')).currencies;
    expect(dinars?.assets[0]?.perUse.find(({ kind }) => kind === 'KM')).toMatchObject({
      result: { status: 'COMPUTED', usage: '2000', cost: '2' },
      categories: [
        { categoryId: fuel, amount: '3000', cost: '1.5', litres: '100.5', litresCount: 1 },
        { categoryId: parts, amount: '1000', cost: '0.5', litres: null, litresCount: 0 },
      ],
    });
    const proof = await list(org, { asset: assetId, categoryId: fuel, from: '2026-01-06', to: '2026-01-20' });
    expect(proof.totals).toEqual([{ currency: 'DZD', amount: '3000', count: 2 }]);
    expect(dinars?.categories.map(({ litres, litresCount }) => [litres, litresCount])).toEqual([['104.5', 2], [null, 0]]);
  });

  it('n’annonce aucun usage quand un relevé et une dépense se contredisent, et montre les deux', async () => {
    const org = await company();
    const assetId = await truck(org, 'CAM-01');
    const spend = (spentOn: string, kmValue: string) => recorded(org, { spentOn, amount: '10', assetCode: 'CAM-01', kmValue });
    await spend('2026-01-05', '10000');
    await spend('2026-01-20', '14000');
    const use = async () =>
      (await costs(org, '2026-01-01', '2026-01-31')).currencies[0]?.assets[0]?.perUse.find(({ kind }) => kind === 'KM');
    expect(await use()).toMatchObject({ conflict: null, result: { usage: '4000' } });
    // Un relevé ne se juge que parmi les relevés : celui-ci est valide, mais saute de 76 000 km en un jour.
    await as(org, org.admin, (t, { assets }) =>
      recordReading(t, assets, { assetId, kind: 'KM', value: '90000', readAt: new Date('2026-01-21T10:00:00Z') }),
    );
    expect(await use()).toMatchObject({
      from: null,
      to: null,
      conflict: {
        before: { day: '2026-01-20', value: '14000', origin: 'EXPENSE' },
        after: { day: '2026-01-21', value: '90000', origin: 'READING' },
      },
      result: { status: 'INSUFFICIENT_DATA', missing: 'CONSISTENT_READINGS' },
      categories: [],
    });
  });

  it('l’usage ne vient ni d’une dépense annulée, ni d’un relevé en quarantaine, et suit le jour du client', async () => {
    const org = await company();
    const assetId = await truck(org, 'CAM-01');
    const reading = (value: string, readAt: string) =>
      as(org, org.admin, (t, { assets }) => recordReading(t, assets, { assetId, kind: 'KM', value, readAt: new Date(readAt) }));
    // 23:30 UTC le 9 : déjà le 10 à Alger.
    await reading('1000', '2026-01-09T23:30:00Z');
    await reading('500', '2026-01-12T10:00:00Z'); // en baisse : quarantaine
    const cancelled = await recorded(org, { spentOn: '2026-01-20', amount: '10', assetCode: 'CAM-01', kmValue: '3000' });
    await recorded(org, { spentOn: '2026-01-15', amount: '10', assetCode: 'CAM-01', kmValue: '2000' });
    await as(org, org.admin, (t, { assets }) => cancelExpense(t, assets, cancelled, 'Erreur'));
    const use = (await costs(org, '2026-01-01', '2026-01-31')).currencies[0]?.assets[0]?.perUse.find(({ kind }) => kind === 'KM');
    expect(use).toMatchObject({ first: { day: '2026-01-10', value: '1000' }, last: { day: '2026-01-15', value: '2000' }, conflict: null });
  });

  it('dit quand la liste des équipements est coupée', async () => {
    const org = await company();
    for (const code of ['CAM-01', 'CAM-02']) {
      await truck(org, code);
      await recorded(org, { spentOn: '2026-01-10', amount: code === 'CAM-01' ? '1' : '2', assetCode: code });
    }
    const read = (assetLimit: number) =>
      as(org, org.admin, (t, { assets }) => readCosts(t, assets, { from: '2026-01-01', to: '2026-01-31', assetLimit }));
    expect((await read(1)).currencies[0]).toMatchObject({ assetsTruncated: true, assets: [{ assetCode: 'CAM-02' }] });
    expect((await read(2)).currencies[0]?.assetsTruncated).toBe(false);
  });

  it('écarte de l’usage un compteur en baisse ou en saut, garde la dépense et le montre', async () => {
    const org = await company();
    await truck(org, 'CAM-01');
    const at = (spentOn: string, kmValue: string, more: Partial<NewExpense> = {}) =>
      record(org, { spentOn, amount: '10', assetCode: 'CAM-01', kmValue, ...more });
    expect((await at('2026-01-01', '10000')).outcome).toBe('RECORDED');
    expect(await at('2026-01-05', '9000')).toMatchObject({ outcome: 'NEEDS_ACCEPTANCE', issues: [{ code: 'METER_DECREASE', field: 'km_value' }] });
    // Cinq jours à 1000 km au plus, les deux jours entiers compris.
    expect((await at('2026-01-05', '15000')).outcome).toBe('RECORDED');
    expect(await at('2026-01-06', '17001')).toMatchObject({ issues: [{ code: 'METER_JUMP' }] });
    expect((await at('2026-01-06', '17001', { acceptedIssues: ['METER_JUMP'] })).outcome).toBe('RECORDED');
    const { expenses } = await list(org);
    expect(expenses.map(({ kmValue, kmIssue }) => [kmValue, kmIssue])).toEqual([['17001', 'JUMP'], ['15000', null], ['10000', null]]);
    const summary = await costs(org, '2026-01-01', '2026-01-31');
    expect(summary.coverage.setAsideMeters).toBe(1);
    expect((await list(org, { setAside: true })).expenses.map(({ kmValue }) => kmValue)).toEqual(['17001']);
    expect(summary.currencies[0]?.assets[0]?.perUse).toMatchObject([{ kind: 'HOURS' }, { kind: 'KM', result: { usage: '5000', cost: '0.002' } }]);
    expect(expenses).toHaveLength(3);
  });

  it('les lignes d’un même fichier se jugent entre elles à la publication', async () => {
    const org = await company();
    await truck(org, 'CAM-01');
    const row = (spent_on: string, km_value: string) => ({ spent_on, category: 'Gasoil', amount: '10', asset_code: 'CAM-01', km_value });
    const { batchId } = await prepared(org, [row('10/01/2026', '1000'), row('01/01/2026', '2000')]);
    await publish(org, batchId);
    expect((await list(org)).expenses.map(({ kmValue, kmIssue }) => [kmValue, kmIssue])).toEqual([['1000', 'DECREASE'], ['2000', null]]);
  });

  it('compte les actifs sans dépense et ceux sortis avant la période', async () => {
    const org = await company();
    await truck(org, 'CAM-01');
    await truck(org, 'CAM-02');
    await retire(org, await truck(org, 'CAM-03'), '2025-06-01');
    await retire(org, await truck(org, 'CAM-04'), '2026-01-15');
    await truck(org, 'CAM-05', { commissionedOn: '2026-02-01' }); // mis en service après la période
    await recorded(org, { spentOn: '2026-01-10', amount: '10', assetCode: 'CAM-01' });
    expect((await costs(org, '2026-01-01', '2026-01-31')).coverage).toMatchObject({ assets: 3, assetsWithExpense: 1 });
    expect((await costs(org, '2024-01-01', '2024-01-31')).currencies).toEqual([]);
    expect(await refusal(() => costs(org, '2026-02-01', '2026-01-01'))).toBe('assets.date_invalid');
  });

  it('pagine sans rien sauter ni répéter', async () => {
    const org = await company();
    for (const amount of ['1', '2', '3', '4', '5']) await recorded(org, { spentOn: '2026-01-10', amount });
    const seen: string[] = [];
    let after: ExpenseId | undefined;
    for (let round = 0; round < 3; round += 1) {
      const { expenses } = await as(org, org.admin, (t, { assets }) => listExpenses(t, assets, {}, { limit: 2, after }));
      seen.push(...expenses.map(({ amount }) => amount));
      after = expenses.at(-1)?.id;
    }
    expect(seen.sort()).toEqual(['1', '2', '3', '4', '5']);
  });
});

describe('postes du client', () => {
  it('un nom ne sert qu’une fois tant que son poste est ouvert, accents et majuscules compris', async () => {
    const org = await company();
    const create = (name: string, nature: ExpenseNature = 'PARTS') =>
      refusal(() => as(org, org.admin, (t, { assets }) => createExpenseCategories(t, assets, [{ nature, name }])));
    expect(await create('  pieces   DÉTACHÉES ')).toBe('assets.expense_category_exists');
    const close = () => refusal(() => as(org, org.admin, (t, { assets }) => closeExpenseCategory(t, assets, org.categories.parts)));
    await recorded(org, { spentOn: '2026-01-10', amount: '10' });
    expect(await close()).toBe('accepté');
    expect(await close()).toBe('assets.expense_category_closed');
    expect(await refusal(() => record(org, { spentOn: '2026-01-10', amount: '10' }))).toBe('assets.expense_category_closed');
    expect((await list(org)).expenses).toHaveLength(1); // ses dépenses restent
    expect(await create('Pièces détachées')).toBe('accepté');
    const names = await as(org, org.admin, (t, { assets }) => listExpenseCategories(t, assets));
    expect(names.map(({ name, closed }) => [name, closed])).toEqual([
      ['Gasoil', false],
      ['Pièces détachées', false],
      ['Salaires', false],
      ['Pièces détachées', true],
    ]);
  });

  it('reconnaît un poste écrit en arabe, avec ou sans signes de vocalisation', async () => {
    const org = await company();
    await as(org, org.admin, (t, { assets }) => createExpenseCategories(t, assets, [{ nature: 'FUEL', name: 'وَقُود' }]));
    expect((await prepared(org, [{ spent_on: '05/01/2026', category: 'وقود', amount: '10' }])).counts).toMatchObject({ VALID: 1 });
  });
});

describe('sortie d’un actif', () => {
  it('garde la date dite par le client, distincte de la saisie, et se refuse si des travaux sont en cours', async () => {
    const org = await company();
    const assetId = await truck(org, 'CAM-01', { commissionedOn: '2020-05-01' });
    expect(await refusal(() => retire(org, assetId, '2020-04-30'))).toBe('assets.exit_before_commissioning');
    expect(await refusal(() => retire(org, assetId, '2099-01-01'))).toBe('assets.exit_future');
    expect(await refusal(() => retire(org, assetId, '0226-12-10'))).toBe('assets.date_invalid');
    const downtime = await inTenant(owner, org.tenant, () =>
      insert(owner, 'maintenance.downtime_event', {
        tenant_id: org.tenant,
        asset_id: assetId,
        cause: 'BREAKDOWN',
        started_at: new Date(Date.now() - 7_200_000),
        note: 'Panne',
        declared_by: org.admin.id,
      }),
    );
    expect(await refusal(() => retire(org, assetId, null))).toBe('assets.exit_unfinished');
    await inTenant(owner, org.tenant, () =>
      owner.query('UPDATE maintenance.downtime_event SET ended_at = $2, ended_by = $3 WHERE id = $1', [
        downtime,
        new Date(Date.now() - 3_600_000),
        org.admin.id,
      ]),
    );
    const order = await inTenant(owner, org.tenant, () =>
      insert(owner, 'maintenance.work_order', {
        tenant_id: org.tenant,
        asset_id: assetId,
        kind: 'CORRECTIVE',
        description: 'Ordre fictif',
        proposed_by: org.admin.id,
      }),
    );
    expect(await refusal(() => retire(org, assetId, null))).toBe('assets.exit_unfinished');
    await inTenant(owner, org.tenant, () =>
      owner.query("UPDATE maintenance.work_order SET status = 'CANCELLED', status_by = $2, status_reason = 'Fin' WHERE id = $1", [order, org.admin.id]),
    );
    await retire(org, assetId, '2026-02-10');
    const asset = await as(org, org.admin, (t, { assets }) => readAsset(t, assets, assetId));
    expect(asset).toMatchObject({ lifecycle: 'RETIRED', exitedOn: '2026-02-10' });
    expect(await refusal(() => retire(org, assetId, null))).toBe('assets.asset_retired');
  });

  it('une immobilisation ouverte au même moment est vue par la sortie', async () => {
    const org = await company();
    const assetId = await truck(org, 'CAM-01');
    const result = await race(
      observer,
      (hold) =>
        inTenant(owner, org.tenant, async () => {
          await insert(owner, 'maintenance.downtime_event', {
            tenant_id: org.tenant,
            asset_id: assetId,
            cause: 'BREAKDOWN',
            started_at: new Date(Date.now() - 7_200_000),
            note: 'Panne',
            declared_by: org.admin.id,
          });
          await hold();
        }),
      () => refusal(() => retire(org, assetId, null)),
    );
    expect(result).toBe('assets.exit_unfinished');
  });
});

describe('règles tenues par la base seule', () => {
  const attempt = async (org: Company, more: Record<string, unknown>, client = owner) =>
    refusal(() =>
      inTenant(client, org.tenant, () =>
        insert(client, 'assets.expense', {
          tenant_id: org.tenant,
          spent_on: '2026-01-10',
          category_id: org.categories.parts,
          org_node_id: org.site,
          amount: '10',
          currency: 'DZD',
          source_level: 'N0',
          created_by: org.admin.id,
          ...more,
        }),
      ),
    );

  it('refuse une dépense impossible, même écrite sans passer par le module', async () => {
    const org = await company();
    const assetId = await truck(org, 'CAM-01');
    const team = (await make.node(org.tenant, 'TEAM', { id: org.site, type: 'SITE' })).id;
    expect(await attempt(org, {})).toBe('accepté');
    expect(await attempt(org, { spent_on: '2099-01-01' })).toBe('23514 expense_future');
    expect(await attempt(org, { amount: '0' })).toContain('23514');
    expect(await attempt(org, { amount: 'NaN' })).toContain('23514');
    expect(await attempt(org, { amount: '0.0000001' })).toContain('23514');
    expect(await attempt(org, { currency: 'dzd' })).toContain('23514');
    expect(await attempt(org, { org_node_id: team })).toBe('23514 expense_place');
    expect(await attempt(org, { asset_id: assetId, org_node_id: org.otherSite })).toBe('23514 expense_asset_place');
    expect(await attempt(org, { category_id: org.categories.wages, supplier: 'Une personne' })).toBe('23514 expense_payroll_global');
    expect(await attempt(org, { category_id: org.categories.wages, asset_id: assetId })).toBe('23514 expense_payroll_global');
    expect(await attempt(org, { category_id: org.categories.wages })).toBe('accepté');
    expect(await attempt(org, { km_value: '10' })).toBe('23514 expense_meter_asset_check');
    // Une annulée à la naissance, ou un motif posé par l'appelant, n'existe pas.
    expect(await attempt(org, { cancel_reason: 'X' })).toBe('23514 expense_cancelled_check');
  });

  it('une saisie ne se dit pas importée, et un import vient d’une ligne publiée de sa source', async () => {
    const org = await company();
    expect(await attempt(org, { source_level: 'N3' })).toBe('23514 expense_entry_level_check');
    const { records } = await prepared(org, [{ spent_on: '05/01/2026', category: 'Gasoil', amount: '10' }]);
    const from = { source_id: org.sourceId, source_record_id: records[0]?.id };
    expect(await attempt(org, { ...from, source_level: 'N1' })).toBe('23514 expense_source_record');
  });

  it('un prix au litre se refuse sur un poste non payé au litre', async () => {
    const org = await company();
    const given = (category_id: ExpenseCategoryId) =>
      refusal(() =>
        inTenant(owner, org.tenant, () =>
          insert(owner, 'assets.expense_reference_price', {
            tenant_id: org.tenant,
            category_id,
            currency: 'DZD',
            valid_from: '2026-01-01',
            unit_price: '29',
            tolerance_percent: '5',
          }),
        ),
      );
    expect(await given(org.categories.parts)).toBe('23514 expense_reference_price_nature');
    expect(await given(org.categories.fuel)).toBe('accepté');
  });

  it('un compteur que l’actif n’a pas est refusé', async () => {
    const org = await company();
    const bare = await as(org, org.admin, async (t, { assets }) => {
      const classId = await createClass(t, assets, { code: 'REMORQUE', name: 'Remorque', meters: [], requiredIdentifiers: [] });
      return registerAsset(t, assets, { siteNodeId: org.site, classId, internalCode: 'REM-1', identifiers: {}, readings: [] });
    });
    expect(await attempt(org, { asset_id: bare.assetId, km_value: '10' })).toBe('23514 expense_meter_kind');
    expect(await attempt(org, { asset_id: bare.assetId, hours_value: '10' })).toBe('23514 expense_meter_kind');
  });

  it('deux compteurs simultanés d’un même actif ne s’ignorent pas', async () => {
    const org = await company();
    const assetId = await truck(org, 'CAM-01');
    const row = (spent_on: string, km_value: string) => ({ asset_id: assetId, spent_on, km_value });
    await race(
      observer,
      (hold) =>
        inTenant(owner, org.tenant, async () => {
          await insert(owner, 'assets.expense', {
            tenant_id: org.tenant,
            category_id: org.categories.parts,
            org_node_id: org.site,
            amount: '10',
            currency: 'DZD',
            source_level: 'N0',
            created_by: org.admin.id,
            ...row('2026-01-10', '5000'),
          });
          await hold();
        }),
      () => attempt(org, row('2026-01-11', '4000'), second),
    );
    expect((await list(org)).expenses.map(({ kmValue, kmIssue }) => [kmValue, kmIssue])).toEqual([['4000', 'DECREASE'], ['5000', null]]);
  });

  it('un poste fermé au même moment ne reçoit plus de dépense', async () => {
    const org = await company();
    const result = await race(
      observer,
      (hold) =>
        inTenant(owner, org.tenant, async () => {
          await owner.query('UPDATE assets.expense_category SET closed_by = $2 WHERE id = $1', [org.categories.parts, org.admin.id]);
          await hold();
        }),
      () => attempt(org, {}, second),
    );
    expect(result).toBe('23514 expense_category_open');
  });

  it('l’auteur est la personne qui agit, à l’écriture comme à l’annulation', async () => {
    const org = await company();
    const other = await make.member(org.tenant);
    const id = await recorded(org, { spentOn: '2026-01-10', amount: '10' });
    const posing = (sql: string, values: unknown[]) =>
      refusal(() =>
        inTenant(owner, org.tenant, async () => {
          await owner.query("SELECT set_config('app.actor_kind', 'MEMBER', true), set_config('app.actor_id', $1, true)", [org.admin.id]);
          await owner.query(sql, values);
        }),
      );
    const cancel = "UPDATE assets.expense SET cancelled_by = $2, cancel_reason = 'Essai' WHERE id = $1";
    expect(await posing(cancel, [id, other.id])).toBe('23514 expense_actor');
    expect(
      await posing(
        `INSERT INTO assets.expense (tenant_id, spent_on, category_id, org_node_id, amount, currency, source_level, created_by)
         VALUES ($1, '2026-01-10', $2, $3, 10, 'DZD', 'N0', $4)`,
        [org.tenant, org.categories.parts, org.site, other.id],
      ),
    ).toBe('23514 expense_actor');
    expect(await posing(cancel, [id, org.admin.id])).toBe('accepté');
  });

  it('l’application ne peut ni modifier un montant ni effacer une dépense', async () => {
    const org = await company();
    const id = await recorded(org, { spentOn: '2026-01-10', amount: '10' });
    const app = await database.connect('nt_app');
    const run = (sql: string) => refusal(() => inTenant(app, org.tenant, () => app.query(sql, [id])));
    expect(await run('UPDATE assets.expense SET amount = 1 WHERE id = $1')).toBe('42501');
    expect(await run('UPDATE assets.expense SET cancelled_at = now() WHERE id = $1')).toBe('42501');
    expect(await run('DELETE FROM assets.expense WHERE id = $1')).toBe('42501');
  });

  it('le journal d’audit garde l’écriture sans le nom du fournisseur', async () => {
    const org = await company();
    await recorded(org, { spentOn: '2026-01-10', amount: '10', supplier: 'Fournisseur Secret' });
    const { rows } = await inTenant(owner, org.tenant, () =>
      owner.query<{ line: string }>("SELECT row_to_json(a)::text AS line FROM ops.audit_log a WHERE row_to_json(a)::text LIKE '%expense%'"),
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const { line } of rows) expect(line.toLowerCase()).not.toContain('fournisseur secret');
  });
});

describe('droits et isolation', () => {
  it('suit les rôles : gérer, lire, ou rien', async () => {
    const org = await company();
    await recorded(org, { spentOn: '2026-01-10', amount: '10' });
    const verdicts: Record<string, string[]> = {};
    for (const role of ['FINANCE_EXECUTIVE', 'FLEET_MANAGER', 'EXECUTIVE', 'CONTROLLER', 'AUDITOR', 'WORKSHOP_MANAGER', 'TECHNICIAN', 'OPERATOR']) {
      const member = await memberWith(org, role, null);
      verdicts[role] = [
        String((await list(org, {}, member)).expenses.length),
        await refusal(() => as(org, member, (t, { assets }) => listExpenseCategories(t, assets))),
        await refusal(() => record(org, { spentOn: '2026-01-10', amount: '11' }, member)).then((found) => found),
        await refusal(() => as(org, member, (t, { assets }) => setExpenseSettings(t, assets, { duplicateWindowDays: 1 }))),
      ];
      if (verdicts[role][2] === 'accepté') await inTenant(owner, org.tenant, () => owner.query('DELETE FROM assets.expense WHERE amount = 11'));
    }
    const manages = ['1', 'accepté', 'accepté', 'accepté'];
    const reads = ['1', 'accepté', 'refusé', 'refusé'];
    const nothing = ['0', 'refusé', 'refusé', 'refusé'];
    expect(verdicts).toEqual({
      FINANCE_EXECUTIVE: manages,
      FLEET_MANAGER: manages,
      EXECUTIVE: reads,
      CONTROLLER: reads,
      AUDITOR: reads,
      WORKSHOP_MANAGER: nothing,
      TECHNICIAN: nothing,
      OPERATOR: nothing,
    });
  });

  it('un droit sur un site ne montre ni ne touche les dépenses des autres', async () => {
    const org = await company();
    await truck(org, 'CAM-02', { site: org.otherSite });
    await recorded(org, { spentOn: '2026-01-10', amount: '10' });
    const hidden = await recorded(org, { spentOn: '2026-01-10', amount: '20', nodeId: org.otherSite });
    const local = await memberWith(org, 'FLEET_MANAGER', org.site);
    expect((await list(org, {}, local)).totals).toEqual([{ currency: 'DZD', amount: '10', count: 1 }]);
    expect((await costs(org, '2026-01-01', '2026-01-31', local)).currencies).toMatchObject([{ amount: '10' }]);
    expect((await costs(org, '2026-01-01', '2026-01-31', local)).coverage.assets).toBe(0);
    expect(await refusal(() => as(org, local, (t, { assets }) => cancelExpense(t, assets, hidden, 'X')))).toBe('refusé');
    expect(await refusal(() => record(org, { spentOn: '2026-01-10', amount: '1', nodeId: org.otherSite }, local))).toBe('refusé');
    expect(await record(org, { spentOn: '2026-01-10', amount: '1', assetCode: 'CAM-02' }, local)).toMatchObject({
      outcome: 'REFUSED',
      issues: [{ code: 'UNKNOWN_ASSET' }],
    });
    expect(await refusal(() => prepared(org, [], { member: local, site: org.otherSite }))).toBe('refusé');
  });

  it('importer ne suffit pas pour voir ou toucher un fichier de dépenses', async () => {
    const org = await company();
    await owner.query("INSERT INTO iam.role VALUES ('ESSAI_IMPORT') ON CONFLICT DO NOTHING");
    await owner.query(
      "INSERT INTO iam.role_permission VALUES ('ESSAI_IMPORT', 'import.read'), ('ESSAI_IMPORT', 'import.manage') ON CONFLICT DO NOTHING",
    );
    const importer = await memberWith(org, 'ESSAI_IMPORT', null);
    const { batchId, records } = await prepared(org, [{ spent_on: '05/01/2026', category: 'Gasoil', amount: '10' }]);
    const record = records[0]?.id;
    if (!record) throw new Error('ligne absente');
    const by = <T>(work: (t: TenantTransaction, callers: Callers) => Promise<T>) => refusal(() => as(org, importer, work));
    expect(await by((t, c) => readBatch(t, c.import, batchId))).toBe('refusé');
    expect(await by((t, c) => listRecords(t, c.import, batchId, { limit: 10 }))).toBe('refusé');
    expect(await by((t, c) => excludeRecord(t, c.import, record, 'X'))).toBe('refusé');
    expect(await by((t, c) => checkBatch(t, c.import, batchId, assetImportRegistry(c.assets)))).toBe('refusé');
    expect(await refusal(() => publish(org, batchId, 0, importer))).toBe('refusé');
    expect(await refusal(() => prepared(org, [], { member: importer }))).toBe('refusé');
    const seen = (member: Member) =>
      as(org, member, (t) => listBatches(t, authorize(t, { kind: 'MEMBER', membershipId: member.id }).visibleNodes));
    expect([(await seen(importer)).length, (await seen(org.admin)).length]).toEqual([0, 1]);
  });

  it('un autre client ne voit, ne vise et n’annule rien', async () => {
    const [mine, theirs] = [await company(), await company()];
    await truck(mine, 'CAM-01');
    const id = await recorded(mine, { spentOn: '2026-01-10', amount: '10', supplier: 'Station A', assetCode: 'CAM-01' });
    await settings(theirs, 30);
    expect((await list(theirs)).expenses).toEqual([]);
    expect((await costs(theirs, '2026-01-01', '2026-01-31')).currencies).toEqual([]);
    expect(await refusal(() => as(theirs, theirs.admin, (t, { assets }) => cancelExpense(t, assets, id, 'X')))).toBe('refusé');
    expect(await refusal(() => record(theirs, { spentOn: '2026-01-10', amount: '10', categoryId: mine.categories.parts }))).toBe('refusé');
    expect(await refusal(() => record(theirs, { spentOn: '2026-01-10', amount: '10', nodeId: mine.site }))).toBe('refusé');
    const { codes } = await prepared(theirs, [
      { spent_on: '10/01/2026', category: 'Gasoil', amount: '10', supplier: 'Station A' },
      { spent_on: '10/01/2026', category: 'Gasoil', amount: '10', asset_code: 'CAM-01' },
    ]);
    expect(codes).toEqual([[], ['UNKNOWN_ASSET']]);
  });
});
