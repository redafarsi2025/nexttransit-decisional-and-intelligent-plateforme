// Gasoil sans boîtier (mission 3.4) avec la vraie base : consommation entre pleins complets, plein plus grand que le
// réservoir, cumul des écarts depuis la référence du client, égalité avec le registre des indicateurs, règles tenues par
// la base en SQL direct, droits par lieu et isolation entre clients.
import {
  activateAsset,
  cancelExpense,
  createClass,
  createExpenseCategories,
  recordExpense,
  recordReading,
  registerAsset,
  retireAsset,
  listFuel,
  readAssetFuel,
  setFuelSetting,
  type NewExpense,
} from '@nexttransit/assets';
import {
  assetFuelResponse,
  fuelResponse,
  indicatorResponse,
  type AssetFuelResponse,
  type FuelResponse,
  type FuelSettingRequest,
} from '@nexttransit/contracts';
import { openDatabase, sql, withTenant, type Database, type MeterKind, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  RuleViolation,
  type AssetClassId,
  type AssetId,
  type ExpenseCategoryId,
  type ExpenseId,
  type MembershipId,
  type OrgNodeId,
  type TenantId,
  type UserId,
} from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import { freezeReading, presentReading, readResult } from '@nexttransit/kpi';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readers, writers } from '../../apps/api/dist/callers.js';
import { computeIndicator } from '../../apps/api/dist/indicator-sources.js';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture } from './fixture.ts';
import { race } from './race.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let api: Database;
let make: ReturnType<typeof fixture>;
let app: pg.Client;
let second: pg.Client;
let admin: pg.Client;

beforeAll(async () => {
  database = await startProductDatabase();
  api = openDatabase(database.urlOf('nt_app'), {
    maxConnections: 2,
    onError: (error) => {
      throw error;
    },
  });
  make = fixture(await database.connect('nt_owner'));
  app = await database.connect('nt_app');
  second = await database.connect('nt_app');
  admin = await database.connect();
});
afterAll(async () => {
  await (api as Database | undefined)?.close();
  await (database as ProductDatabase | undefined)?.stop();
});

// ————— Un client fictif —————

interface Member {
  id: MembershipId;
  userId: UserId;
}
interface Company {
  tenant: TenantId;
  site: OrgNodeId;
  otherSite: OrgNodeId;
  admin: Member;
  fuel: ExpenseCategoryId;
  parts: ExpenseCategoryId;
  classId: AssetClassId;
}
interface Truck {
  id: AssetId;
  code: string;
}
type Readers = ReturnType<typeof readers>;
type Writers = ReturnType<typeof writers>;

const october = { firstDay: '2026-10-01', lastDay: '2026-10-31' };
const day = (number: number, month = 10) => `2026-${String(month).padStart(2, '0')}-${String(number).padStart(2, '0')}`;

/** Agit comme l'API : client et acteur de la session, droits relus en base. */
function as<T>({ tenant }: { tenant: TenantId }, member: Member, work: (t: TenantTransaction, read: Readers, write: Writers) => Promise<T>) {
  const actor = { kind: 'MEMBER', membershipId: member.id } as const;
  return withTenant(api, tenant, (t) => work(t, readers(t, actor), writers(t, actor, { userId: member.userId } as Session)), actor);
}

async function memberWith({ tenant }: { tenant: TenantId }, role: string, node: OrgNodeId | null = null): Promise<Member> {
  const member = await make.member(tenant);
  await make.role(tenant, member.id, role, node);
  return member;
}

async function company(meters: { kind: MeterKind; maxDailyUsage: string | null }[] = [{ kind: 'KM', maxDailyUsage: '1000' }]): Promise<Company> {
  const tenant = await make.tenant();
  const { nodeId } = await make.legalEntity(tenant);
  const parent = { id: nodeId, type: 'LEGAL_ENTITY' } as const;
  const [site, otherSite] = [await make.node(tenant, 'SITE', parent), await make.node(tenant, 'SITE', parent)];
  const member = await memberWith({ tenant }, 'TENANT_ADMIN');
  return as({ tenant }, member, async (t, _, write) => {
    const [fuel, parts] = await createExpenseCategories(t, write.assets, [
      { nature: 'FUEL', name: 'Gasoil' },
      { nature: 'PARTS', name: 'Pièces' },
    ]);
    if (!fuel || !parts) throw new Error('postes absents');
    const classId = await createClass(t, write.assets, { code: 'PORTEUR', name: 'Porteur', meters, requiredIdentifiers: [] });
    return { tenant, site: site.id, otherSite: otherSite.id, admin: member, fuel, parts, classId };
  });
}

const truck = (org: Company, code: string, site = org.site): Promise<Truck> =>
  as(org, org.admin, async (t, _, write) => {
    const { assetId } = await registerAsset(t, write.assets, { siteNodeId: site, classId: org.classId, internalCode: code, identifiers: {}, commissionedOn: '2026-01-01', readings: [] });
    await activateAsset(t, write.assets, assetId);
    return { id: assetId, code };
  });

const blank = {
  currency: null, nodeId: null, contractCode: null, litres: null, fullTank: null, quantity: null, kmValue: null, hoursValue: null, supplier: null, invoiceNumber: null, periodic: null, acceptedIssues: [],
};
const record = (org: Company, { code }: Truck, spentOn: string, more: Partial<NewExpense> = {}) =>
  as(org, org.admin, (t, _, write) => recordExpense(t, write.assets, { ...blank, spentOn, categoryId: org.fuel, amount: '3000', assetCode: code, ...more }));
/** Un plein complet de 100 litres à 30 dinars, sauf ce que l'essai change. */
async function fill(org: Company, asset: Truck, spentOn: string, kmValue: string | null, more: Partial<NewExpense> = {}): Promise<ExpenseId> {
  const outcome = await record(org, asset, spentOn, { litres: '100', fullTank: true, kmValue, ...more });
  if (outcome.outcome !== 'RECORDED') throw new Error(JSON.stringify(outcome));
  return outcome.expenseId;
}
const unset = { tankLitres: null, reference: null, marginPercent: null, limitLitres: null };
const set = (org: Company, { id }: Truck, setting: Partial<FuelSettingRequest>, member = org.admin) =>
  as(org, member, (t, _, write) => setFuelSetting(t, write.assets, id, { ...unset, validFrom: day(1), ...setting }));
const km = (value: string) => ({ meter: 'KM', value }) as const;

const read = (org: Company, { id }: Truck, period = october, member = org.admin): Promise<AssetFuelResponse> =>
  as(org, member, async (t, reader) => assetFuelResponse.parse(await readAssetFuel(t, reader.assets, id, period)));
const list = (org: Company, member = org.admin, limit = 50, period = october): Promise<FuelResponse> =>
  as(org, member, async (t, reader) => fuelResponse.parse(await listFuel(t, reader.assets, period, { limit })));
const panel = (org: Company, { id }: Truck, part: 'counted' | 'excluded' = 'counted', { member = org.admin, meter = null }: { member?: Member; meter?: 'KM' | 'HOURS' | null } = {}) =>
  as(org, member, async (t, reader) => {
    const { checked, label } = await computeIndicator(t, reader, 'FL-10', { asset: id, days: { from: october.firstDay, to: october.lastDay }, currency: null, meter });
    return indicatorResponse.parse(presentReading(checked, { label, part, page: 1, size: 200 }));
  });

async function refusal(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
    return 'accepté';
  } catch (error) {
    if (error instanceof AccessDenied) return 'refusé';
    if (error instanceof RuleViolation) return error.rule;
    if (error instanceof pg.DatabaseError) return error.constraint ?? error.code ?? 'erreur';
    throw error;
  }
}

// ————— Consommation —————

describe('consommation entre deux pleins complets', () => {
  it('compte les pleins partiels, jamais les litres du premier plein, et égale le registre ligne à ligne', async () => {
    const org = await company();
    const asset = await truck(org, 'CAM-01');
    const first = await fill(org, asset, day(2), '1000', { litres: '400' });
    const partial = await fill(org, asset, day(5), '1300', { litres: '50', fullTank: false });
    const closing = await fill(org, asset, day(9), '1800', { litres: '200' });
    const after = await fill(org, asset, day(12), '2000', { fullTank: false });
    const cancelled = await fill(org, asset, day(13), '2100');
    await as(org, org.admin, (t, _, write) => cancelExpense(t, write.assets, cancelled, 'Doublon'));
    await record(org, asset, day(14), { categoryId: org.parts, kmValue: '2200' });

    const seen = await read(org, asset);
    expect(seen).toMatchObject({
      meter: 'KM', fills: 4, litres: '750', withoutLitres: 0, notSaid: 0,
      consumption: { status: 'COMPUTED', value: '31.25', litres: '250', usage: '800' },
      intervals: [{ from: { day: day(2), meter: '1000' }, to: { day: day(9), meter: '1800' }, fills: 2, litres: '250', value: '31.25', gap: null }],
    });
    const counted = await panel(org, asset);
    expect(counted).toMatchObject({ unit: 'LITRES_PER_USE', meter: 'KM', currency: null, gaps: [], outcome: { value: '31.25', numerator: '250', denominator: '800' } });
    expect(counted.lines.map(({ recordId, quantity, unit, base, reason }) => [recordId, quantity, unit, base, reason])).toEqual([
      [closing, '200', 'LITRES', '800', 'FUEL_USED'],
      [partial, '50', 'LITRES', null, 'FUEL_USED'],
    ]);
    expect((await panel(org, asset, 'excluded')).lines.map(({ recordId, reason }) => [recordId, reason])).toEqual([
      [cancelled, 'CANCELLED'],
      [after, 'AFTER_FULL_TANK'],
      [first, 'BEFORE_FULL_TANK'],
    ]);
  });

  it('ne dit rien avec un seul plein complet, et nomme ce qui manque', async () => {
    const org = await company();
    const asset = await truck(org, 'CAM-01');
    expect(await read(org, asset)).toMatchObject({ fills: 0, litres: null, consumption: { missing: 'TWO_FULL_TANKS' }, intervals: [] });
    await fill(org, asset, day(2), '1000');
    await fill(org, asset, day(4), '1200', { fullTank: null });
    expect(await read(org, asset)).toMatchObject({ notSaid: 1, consumption: { status: 'INSUFFICIENT_DATA', missing: 'TWO_FULL_TANKS' } });
    expect(await panel(org, asset)).toMatchObject({ outcome: { missing: 'TWO_FULL_TANKS' }, counts: { counted: 0, excluded: 2 }, gaps: [{ code: 'FULL_TANK_NOT_SAID', count: 1 }] });
    const reasons = async () => (await panel(org, asset, 'excluded')).lines.map(({ reason }) => reason);
    // Un plein écrit après la seule borne vient après elle, même sans intervalle.
    expect(await reasons()).toEqual(['AFTER_FULL_TANK', 'BEFORE_FULL_TANK']);
    await fill(org, asset, day(6), '1400', { litres: null });
    expect(await read(org, asset)).toMatchObject({ withoutLitres: 1, consumption: { missing: 'LITRES' }, intervals: [{ litres: null, value: null, usage: '400' }] });
    expect(await reasons()).toEqual(['NOT_MEASURED', 'NOT_MEASURED', 'BEFORE_FULL_TANK']);
  });

  it('ne prend pas un compteur écarté ou contredit pour une borne ; ses litres comptent', async () => {
    const org = await company();
    const asset = await truck(org, 'CAM-01');
    await fill(org, asset, day(2), '1000');
    const lower = await fill(org, asset, day(4), '900', { acceptedIssues: ['METER_DECREASE'] });
    const none = await fill(org, asset, day(5), null);
    const contradicted = await fill(org, asset, day(6), '1500');
    // Un relevé arrivé après la dépense la contredit : le jour voisin est plus haut.
    await as(org, org.admin, (t, _, write) => recordReading(t, write.assets, { assetId: asset.id, kind: 'KM', value: '1200', readAt: new Date('2026-10-08T10:00:00Z') }));
    await admin.query("UPDATE assets.meter_reading SET quality = 'VALID' WHERE tenant_id = $1", [org.tenant]);
    await fill(org, asset, day(20), '2000');
    const seen = await read(org, asset);
    expect(seen.unusedFullTanks).toEqual([
      { expenseId: contradicted, day: day(6), reason: 'CONTRADICTED' },
      { expenseId: none, day: day(5), reason: 'NO_METER' },
      { expenseId: lower, day: day(4), reason: 'SET_ASIDE' },
    ]);
    expect(seen.intervals).toMatchObject([{ fills: 4, litres: '400', usage: '1000' }]);
    expect((await panel(org, asset)).gaps).toEqual([{ code: 'FULL_TANK_WITHOUT_METER', count: 1 }, { code: 'SET_ASIDE_METERS', count: 2 }]);
  });

  it('écarte un saut que seul un relevé tardif révèle', async () => {
    const org = await company();
    const asset = await truck(org, 'CAM-01');
    const first = await fill(org, asset, day(2), '1000');
    await fill(org, asset, day(20), '15000');
    expect((await read(org, asset)).intervals).toHaveLength(1);
    // Relevé du 19 : 14 000 km dans la nuit, au-delà de l'usage quotidien maximal de la classe.
    await as(org, org.admin, (t, _, write) => recordReading(t, write.assets, { assetId: asset.id, kind: 'KM', value: '1100', readAt: new Date('2026-10-19T10:00:00Z') }));
    await admin.query("UPDATE assets.meter_reading SET quality = 'VALID' WHERE tenant_id = $1", [org.tenant]);
    const seen = await read(org, asset);
    expect(seen.intervals).toEqual([]);
    expect(seen.unusedFullTanks).toMatchObject([{ reason: 'CONTRADICTED' }]);
    expect(seen.unusedFullTanks[0]?.expenseId).not.toBe(first);
  });

  it('écarte une borne qu’un relevé tardif de la veille contredit, en baisse comme en saut', async () => {
    for (const [value, before] of [['1500', '1800'], ['9000', '1100']] as const) {
      const org = await company();
      const asset = await truck(org, 'CAM-01');
      await fill(org, asset, day(2), '1000');
      const last = await fill(org, asset, day(20), value);
      expect((await read(org, asset)).intervals).toHaveLength(1);
      await as(org, org.admin, (t, _, write) => recordReading(t, write.assets, { assetId: asset.id, kind: 'KM', value: before, readAt: new Date('2026-10-19T10:00:00Z') }));
      await admin.query("UPDATE assets.meter_reading SET quality = 'VALID' WHERE tenant_id = $1", [org.tenant]);
      expect(await read(org, asset), value).toMatchObject({ intervals: [], unusedFullTanks: [{ expenseId: last, reason: 'CONTRADICTED' }] });
    }
  });

  it('écarte une borne quand le jour suivant saute trop loin', async () => {
    const org = await company();
    const asset = await truck(org, 'CAM-01');
    await fill(org, asset, day(2), '1000');
    const last = await fill(org, asset, day(6), '1500');
    await as(org, org.admin, (t, _, write) => recordReading(t, write.assets, { assetId: asset.id, kind: 'KM', value: '9000', readAt: new Date('2026-10-07T10:00:00Z') }));
    await admin.query("UPDATE assets.meter_reading SET quality = 'VALID' WHERE tenant_id = $1", [org.tenant]);
    expect((await read(org, asset)).unusedFullTanks).toMatchObject([{ expenseId: last, reason: 'CONTRADICTED' }]);
  });

  it('compte un engin en heures, et ne mélange jamais les deux compteurs', async () => {
    const org = await company([{ kind: 'HOURS', maxDailyUsage: '24' }]);
    const engine = await truck(org, 'ENG-01');
    await fill(org, engine, day(2), null, { hoursValue: '100' });
    await fill(org, engine, day(9), null, { hoursValue: '110', litres: '125' });
    expect(await read(org, engine)).toMatchObject({ meter: 'HOURS', meters: ['HOURS'], consumption: { value: '12.5', usage: '10' } });
    expect(await panel(org, engine)).toMatchObject({ meter: 'HOURS', outcome: { value: '12.5' } });

    const both = await company([{ kind: 'KM', maxDailyUsage: null }, { kind: 'HOURS', maxDailyUsage: null }]);
    const mixer = await truck(both, 'TOU-01');
    await fill(both, mixer, day(2), '1000', { hoursValue: '100' });
    await fill(both, mixer, day(9), '1500', { hoursValue: '120' });
    expect(await read(both, mixer)).toMatchObject({ meter: 'KM', consumption: { value: '20' } });
    // La référence du client choisit le compteur, à l'écran comme au registre.
    await set(both, mixer, { reference: { meter: 'HOURS', value: '4' } });
    expect(await read(both, mixer)).toMatchObject({ meter: 'HOURS', consumption: { value: '5' }, intervals: [{ gap: { expected: '80', litres: '20' } }] });
    expect(await panel(both, mixer)).toMatchObject({ meter: 'HOURS', outcome: { value: '5' } });
    expect(await panel(both, mixer, 'counted', { meter: 'KM' })).toMatchObject({ meter: 'KM', outcome: { value: '20' } });
  });

  it('se fige comme preuve avec ses litres, et se relit à l’identique', async () => {
    const org = await company();
    const asset = await truck(org, 'CAM-01');
    await fill(org, asset, day(2), '1000');
    await fill(org, asset, day(9), '1500');
    const live = await panel(org, asset);
    const again = await as(org, org.admin, async (t, reader, write) => {
      const { checked } = await computeIndicator(t, reader, 'FL-10', { asset: asset.id, days: { from: october.firstDay, to: october.lastDay }, currency: null, meter: null });
      const { rows } = await sql<{ id: string }>`SELECT entity_id AS id FROM assets.asset WHERE id = ${asset.id}`.execute(t);
      const id = await freezeReading(t, write.indicators, checked, { entityId: rows[0]?.id as never, nodeId: org.site });
      return indicatorResponse.parse(await readResult(t, reader.indicators, id, { part: 'counted', page: 1, size: 200 }));
    });
    expect(again).toMatchObject({ outcome: live.outcome, meter: 'KM', lines: live.lines });
  });
});

// ————— Réservoir —————

describe('plein plus grand que le réservoir', () => {
  it('dit combien de pleins ont été comparés au réservoir : rien à comparer n’est pas « aucun »', async () => {
    const org = await company();
    const asset = await truck(org, 'CAM-01');
    await fill(org, asset, day(2), '1000', { litres: '900' });
    expect(await read(org, asset)).toMatchObject({ fills: 1, overTank: 0, tankCompared: 0, missingSettings: expect.arrayContaining(['TANK']) as unknown });
    await set(org, asset, { tankLitres: '300', validFrom: day(5) });
    expect((await list(org)).assets).toMatchObject([{ fills: 1, overTank: 0, tankCompared: 0 }]); // avant la contenance dite
    await fill(org, asset, day(6), '1200', { litres: null });
    expect(await read(org, asset)).toMatchObject({ fills: 2, overTank: 0, tankCompared: 0 });
    await fill(org, asset, day(8), '1400');
    expect(await read(org, asset)).toMatchObject({ fills: 3, overTank: 0, tankCompared: 1 });
  });

  it('prévient à la saisie, au-dessus de la contenance seulement, et garde l’accord de la personne', async () => {
    const org = await company();
    const asset = await truck(org, 'CAM-01');
    await set(org, asset, { tankLitres: '300', validFrom: day(5) });
    const over = { litres: '300.5', fullTank: true };
    expect(await record(org, asset, day(4), over)).toMatchObject({ outcome: 'RECORDED' }); // réservoir pas encore dit
    expect(await record(org, asset, day(5), { litres: '300' })).toMatchObject({ outcome: 'RECORDED' });
    expect(await record(org, asset, day(6), { ...over, categoryId: org.parts })).toMatchObject({ outcome: 'RECORDED' });
    expect(await record(org, asset, day(6), over)).toEqual({
      outcome: 'NEEDS_ACCEPTANCE',
      issues: [{ code: 'FUEL_OVER_TANK', severity: 'AMBER', field: 'litres', details: { tank: '300' } }],
    });
    const kept = await fill(org, asset, day(6), null, { ...over, acceptedIssues: ['FUEL_OVER_TANK'] });
    const seen = await read(org, asset);
    expect(seen).toMatchObject({ overTank: 1, largeFills: [{ expenseId: kept, day: day(6), litres: '300.5', tankLitres: '300' }] });
    // La contenance corrigée le même jour l'emporte ; une contenance retirée ne juge plus rien.
    await set(org, asset, { tankLitres: '400', validFrom: day(5) });
    expect((await read(org, asset)).largeFills).toEqual([]);
    await set(org, asset, { validFrom: day(5) });
    expect(await record(org, asset, day(7), { litres: '9000' })).toMatchObject({ outcome: 'RECORDED' });
  });
});

// ————— Cumul —————

describe('cumul des écarts', () => {
  /** 1 000 km par intervalle : 30 litres attendus aux 100 km, 330 versés. */
  async function drifting() {
    const org = await company();
    const asset = await truck(org, 'CAM-01');
    for (const [index, on] of [2, 6, 10, 14].entries()) await fill(org, asset, day(on), String(1000 * (index + 1)), { litres: '330', amount: '9900' });
    return { org, asset };
  }

  it('attend chaque réglage du client, sans jamais en proposer', async () => {
    const { org, asset } = await drifting();
    expect(await read(org, asset)).toMatchObject({ missingSettings: ['TANK', 'REFERENCE', 'MARGIN', 'LIMIT'], drift: null, settings: [] });
    await set(org, asset, { reference: km('30') });
    expect(await read(org, asset)).toMatchObject({
      missingSettings: ['TANK', 'MARGIN', 'LIMIT'],
      drift: { since: day(1), total: null, over: null, compared: 3, notCompared: 0, worth: null },
      intervals: [{ gap: { expected: '300', litres: '30', total: null, over: null } }, {}, {}],
    });
    await set(org, asset, { reference: km('30'), marginPercent: '5' });
    expect(await read(org, asset)).toMatchObject({ drift: { total: '45', over: null, worth: { amount: '1350', currency: 'DZD' } } });
    await set(org, asset, { tankLitres: '500', reference: km('30'), marginPercent: '5', limitLitres: '44' });
    const seen = await read(org, asset);
    expect(seen).toMatchObject({ missingSettings: [], drift: { total: '45', over: true } });
    // Du plus récent au plus ancien.
    expect(seen.intervals.map(({ gap }) => [gap?.total, gap?.over])).toEqual([['45', true], ['30', false], ['15', false]]);
    expect(seen.settings).toMatchObject([{ validFrom: day(1), tankLitres: '500', reference: km('30'), marginPercent: '5', limitLitres: '44', current: true }]);
  });

  it('repart de zéro avec une nouvelle référence ; le réservoir et la limite ne l’effacent pas', async () => {
    const { org, asset } = await drifting();
    const base = { reference: km('30'), marginPercent: '5' };
    await set(org, asset, base);
    await set(org, asset, { ...base, tankLitres: '500', limitLitres: '40', validFrom: day(8) });
    expect(await read(org, asset)).toMatchObject({ drift: { since: day(1), total: '45', over: true, compared: 3 } });
    await set(org, asset, { ...base, reference: km('31'), validFrom: day(8) });
    // Seul l'intervalle parti le 10 est après le nouveau réglage.
    expect(await read(org, asset)).toMatchObject({ drift: { since: day(8), total: '4.5', compared: 1 } });
    // Un réglage à venir ne vaut pas encore ; un réglage vidé arrête la comparaison.
    await set(org, asset, { validFrom: '2998-01-01' });
    const seen = await read(org, asset);
    expect(seen.drift?.since).toBe(day(8));
    expect(seen.settings.map(({ validFrom, current }) => [validFrom, current])).toEqual([['2998-01-01', false], [day(8), true], [day(1), false]]);
    await set(org, asset, { validFrom: day(20) });
    expect((await read(org, asset)).drift).toBeNull();
  });

  it('repart de zéro avec un autre écart admis, ou un autre compteur', async () => {
    const { org, asset } = await drifting();
    await set(org, asset, { reference: km('30'), marginPercent: '5' });
    await set(org, asset, { reference: km('30'), marginPercent: '4', validFrom: day(8) });
    expect(await read(org, asset)).toMatchObject({ drift: { since: day(8), total: '18', compared: 1 } });

    const both = await company([{ kind: 'KM', maxDailyUsage: null }, { kind: 'HOURS', maxDailyUsage: null }]);
    const mixer = await truck(both, 'TOU-01');
    for (const [index, on] of [2, 6, 10, 14].entries()) await fill(both, mixer, day(on), String(1000 * (index + 1)), { hoursValue: String(10 * (index + 1)) });
    await set(both, mixer, { reference: km('5'), marginPercent: '0' });
    await set(both, mixer, { reference: { meter: 'HOURS', value: '5' }, marginPercent: '0', validFrom: day(8) });
    expect(await read(both, mixer)).toMatchObject({ meter: 'HOURS', drift: { since: day(8), total: '50', compared: 1 } });
  });

  it('chiffre au prix des seuls pleins comparés', async () => {
    const { org, asset } = await drifting();
    // Le premier plein, et celui qui suit la dernière borne, n'ont servi à aucun intervalle comparé.
    await fill(org, asset, day(1), '500', { litres: '10', amount: '90000' });
    await fill(org, asset, day(16), null, { litres: '10', amount: '90000', fullTank: false });
    await set(org, asset, { reference: km('30'), marginPercent: '5', validFrom: day(2) });
    expect(await read(org, asset)).toMatchObject({ drift: { total: '45', worth: { amount: '1350', currency: 'DZD' } } });
  });

  it('suit la référence au-delà de la période regardée', async () => {
    const { org, asset } = await drifting();
    await set(org, asset, { reference: km('30'), marginPercent: '5' });
    const seen = await read(org, asset, { firstDay: day(12), lastDay: day(31) });
    expect(seen).toMatchObject({ fills: 1, consumption: { missing: 'TWO_FULL_TANKS' }, drift: { total: '45', compared: 3 } });
    expect(seen.intervals.map(({ inPeriod }) => inPeriod)).toEqual([false, false, false]);
  });

  it('ne chiffre jamais entre deux devises', async () => {
    const { org, asset } = await drifting();
    await set(org, asset, { reference: km('30'), marginPercent: '5' });
    await fill(org, asset, day(18), '5000', { litres: '330', currency: 'EUR' });
    expect(await read(org, asset)).toMatchObject({ drift: { total: '60', worth: null } });
  });

  it('met d’abord ce qui demande un regard, et compte les équipements sans plein', async () => {
    const { org, asset } = await drifting();
    const [calm, large, silent] = [await truck(org, 'AAA-01'), await truck(org, 'BBB-01'), await truck(org, 'CCC-01')];
    await fill(org, calm, day(3), '10');
    await fill(org, large, day(3), '10', { litres: '700' });
    await set(org, large, { tankLitres: '600' });
    await set(org, asset, { reference: km('30'), marginPercent: '5', limitLitres: '10' });
    const seen = await list(org);
    expect(seen.assets.map(({ code }) => code)).toEqual(['CAM-01', 'BBB-01', 'AAA-01']);
    expect(seen).toMatchObject({ withoutFuel: 1, partial: false, truncated: false, formula: { id: 'FL-10', version: 1 } });
    expect(await list(org, org.admin, 2)).toMatchObject({ truncated: true, assets: [{}, {}], withoutFuel: 1 });
    // Sorti ou pas encore en service, un équipement ne manque pas ; un plein annulé ne compte plus.
    const gone = await truck(org, 'DDD-01');
    expect((await list(org)).withoutFuel).toBe(2);
    await as(org, org.admin, (t, _, write) => retireAsset(t, write.assets, gone.id, day(20)));
    await as(org, org.admin, (t, _, write) => registerAsset(t, write.assets, { siteNodeId: org.site, classId: org.classId, internalCode: 'EEE-01', identifiers: {}, commissionedOn: '2026-01-01', readings: [] }));
    expect((await list(org)).withoutFuel).toBe(1);
    const cancelled = await truck(org, 'FFF-01');
    const mistake = await fill(org, cancelled, day(3), '10');
    await as(org, org.admin, (t, _, write) => cancelExpense(t, write.assets, mistake, 'erreur de saisie'));
    const after = await list(org);
    expect(after.assets.map(({ code }) => code)).not.toContain('FFF-01');
    expect(after.withoutFuel).toBe(2);
    // Un équipement réglé se montre même sans plein.
    await set(org, silent, { tankLitres: '600' });
    expect(await list(org)).toMatchObject({ withoutFuel: 2, assets: [{}, {}, {}, { code: 'CCC-01', fills: 0, litres: null }] });
  });
});

// ————— Droits et réglages —————

describe('droits et isolation', () => {
  it('se lit avec son droit, se règle avec les dépenses, sur le lieu de l’équipement', async () => {
    const org = await company();
    const [here, there] = [await truck(org, 'CAM-01'), await truck(org, 'CAM-02', org.otherSite)];
    await fill(org, here, day(2), '1000');
    await fill(org, there, day(2), '1000');
    const reader = await memberWith(org, 'FLEET_MANAGER', org.site);
    const workshop = await memberWith(org, 'WORKSHOP_MANAGER');
    const auditor = await memberWith(org, 'AUDITOR');
    expect(await list(org, reader)).toMatchObject({ assets: [{ code: 'CAM-01' }], withoutFuel: 0, partial: true });
    expect(await refusal(() => read(org, there, october, reader))).toBe('refusé');
    expect((await panel(org, here, 'counted', { member: reader })).gaps).toContainEqual({ code: 'READABLE_PLACES_ONLY' });
    const technician = await memberWith(org, 'TECHNICIAN');
    expect(await refusal(() => read(org, here, october, technician))).toBe('refusé');
    expect(await list(org, technician)).toMatchObject({ assets: [], withoutFuel: 0 });
    expect(await list(org, workshop)).toMatchObject({ assets: [{ code: 'CAM-01' }, { code: 'CAM-02' }], partial: false });
    expect((await read(org, here, october, workshop)).canManage).toBe(false);
    expect(await refusal(() => set(org, here, { tankLitres: '1' }, workshop))).toBe('refusé');
    expect((await read(org, here, october, auditor)).canManage).toBe(false);
    expect(await refusal(() => set(org, here, { tankLitres: '1' }, auditor))).toBe('refusé');
    expect((await read(org, here)).canManage).toBe(true);
  });

  it('montre à l’atelier les litres et la consommation, jamais un montant, et le dit', async () => {
    const org = await company();
    const asset = await truck(org, 'CAM-01');
    await set(org, asset, { reference: km('5'), marginPercent: '0', limitLitres: '10' });
    await fill(org, asset, day(2), '1000', { amount: '4321' });
    await fill(org, asset, day(6), '2000', { amount: '4321' });
    const workshop = await memberWith(org, 'WORKSHOP_MANAGER');
    const seen = await read(org, asset, october, workshop);
    expect(seen).toMatchObject({ litres: '200', consumption: { value: '10' }, drift: { total: '50', over: true, worth: null, worthHidden: true } });
    expect((await list(org, workshop)).assets).toMatchObject([{ drift: { total: '50', worth: null, worthHidden: true } }]);
    const figure = await panel(org, asset, 'counted', { member: workshop });
    expect(figure).toMatchObject({ outcome: { value: '10' }, gaps: [] });
    expect(JSON.stringify([seen, figure])).not.toMatch(/43\.21|4321|DZD/);
    // La même page, pour qui lit les dépenses.
    expect(await read(org, asset)).toMatchObject({ drift: { worth: { amount: '2160.5', currency: 'DZD' }, worthHidden: false } });
    // Un plein payé dans un lieu où la personne ne lit que les litres cache la valeur entière, jamais une partie.
    await make.role(org.tenant, workshop.id, 'FLEET_MANAGER', org.site);
    expect(await read(org, asset, october, workshop)).toMatchObject({ drift: { worthHidden: false } });
    await admin.query('UPDATE assets.expense SET org_node_id = $1 WHERE tenant_id = $2 AND spent_on = $3', [org.otherSite, org.tenant, day(6)]);
    expect(await read(org, asset, october, workshop)).toMatchObject({ litres: '200', drift: { worth: null, worthHidden: true } });
  });

  it('ne compte jamais un plein écrit dans un lieu que la personne ne lit pas', async () => {
    const org = await company();
    const asset = await truck(org, 'CAM-01');
    await fill(org, asset, day(2), '1000');
    const hiddenFill = await fill(org, asset, day(4), '1500', { litres: '111', fullTank: false });
    await fill(org, asset, day(6), '2000');
    await admin.query('UPDATE assets.expense SET org_node_id = $1 WHERE tenant_id = $2 AND spent_on = $3', [org.otherSite, org.tenant, day(4)]);
    const reader = await memberWith(org, 'FLEET_MANAGER', org.site);
    expect(await read(org, asset)).toMatchObject({ fills: 3, litres: '311', intervals: [{ litres: '211' }], partial: false });
    expect(await read(org, asset, october, reader)).toMatchObject({ fills: 2, litres: '200', intervals: [{ fills: 1, litres: '100' }], partial: true });
    expect((await list(org, reader)).assets).toMatchObject([{ fills: 2, litres: '200' }]);
    const seen = await panel(org, asset, 'counted', { member: reader });
    expect(seen).toMatchObject({ counts: { counted: 1, excluded: 1 }, outcome: { value: '10' } });
    // Vérifier les champs métier, pas une sous-chaîne qui peut aussi exister dans un UUID autorisé.
    expect(JSON.stringify(seen)).not.toContain(hiddenFill);
    expect(seen.lines.map(({ quantity }) => quantity)).not.toContain('111');
  });

  it('refuse un réglage qui ne peut rien comparer', async () => {
    const org = await company();
    const asset = await truck(org, 'CAM-01');
    expect(await refusal(() => set(org, asset, { marginPercent: '5' }))).toBe('assets.fuel_setting_incomplete');
    expect(await refusal(() => set(org, asset, { reference: km('30'), limitLitres: '5' }))).toBe('assets.fuel_setting_incomplete');
    expect(await refusal(() => set(org, asset, { reference: { meter: 'HOURS', value: '5' } }))).toBe('assets.fuel_meter_absent');
    expect(await refusal(() => set(org, asset, { tankLitres: '0' }))).toBe('assets.value_invalid');
    expect(await refusal(() => set(org, asset, { reference: km('30'), marginPercent: '101' }))).toBe('assets.expense_percent_invalid');
    expect(await refusal(() => set(org, asset, { tankLitres: '5', validFrom: '0226-01-01' }))).toBe('assets.date_invalid');
    expect((await read(org, asset)).settings).toEqual([]);
  });

  it('ne lit ni ne règle rien chez un autre client', async () => {
    const [org, other] = [await company(), await company()];
    const theirs = await truck(other, 'CAM-01');
    await fill(other, theirs, day(2), '1000');
    await set(other, theirs, { tankLitres: '777' });
    expect(await list(org)).toMatchObject({ assets: [], withoutFuel: 0 });
    expect(await refusal(() => read(org, theirs))).toBe('refusé');
    expect(await refusal(() => set(org, theirs, { tankLitres: '1' }))).toBe('refusé');
    // Son réservoir ne juge pas non plus un équipement de même code.
    const mine = await truck(org, 'CAM-01');
    expect(await record(org, mine, day(3), { litres: '900' })).toMatchObject({ outcome: 'RECORDED' });
    expect((await read(other, theirs)).settings).toMatchObject([{ tankLitres: '777' }]);
  });
});

describe('règles tenues par la base, en SQL direct', () => {
  const insertSetting = 'INSERT INTO assets.fuel_setting';
  it('réglages liés, bornes, compteur de l’équipement, auteur, support, ajout seul', async () => {
    const org = await company();
    const asset = await truck(org, 'CAM-01');
    const abroad = await truck(await company(), 'CAM-01');
    const someone = await make.member(org.tenant);
    const put = (row: Record<string, unknown>, kind?: string) =>
      refusal(() =>
        inTenant(app, org.tenant, async () => {
          if (kind) await app.query("SELECT set_config('app.actor_kind', $1, true), set_config('app.actor_id', $2, true)", [kind, org.admin.id]);
          const given = {
            tenant_id: org.tenant, asset_id: asset.id, valid_from: '2026-01-01', tank_litres: '300', meter_kind: 'KM', reference: '30', margin_percent: '5', limit_litres: '40', created_by: org.admin.id, ...row,
          };
          const names = Object.keys(given);
          await app.query(`${insertSetting} (${names.join(', ')}) VALUES (${names.map((_, i) => `$${String(i + 1)}`).join(', ')})`, Object.values(given));
        }),
      );
    expect(await put({})).toBe('accepté');
    expect(await put({ tank_litres: null, meter_kind: null, reference: null, margin_percent: null, limit_litres: null })).toBe('accepté');
    expect(await put({ margin_percent: '0' })).toBe('accepté');
    expect(await put({ meter_kind: null })).toBe('fuel_setting_reference_with_meter');
    expect(await put({ reference: null, margin_percent: null, limit_litres: null })).toBe('fuel_setting_reference_with_meter');
    expect(await put({ meter_kind: null, reference: null })).toBe('fuel_setting_margin_with_reference');
    expect(await put({ margin_percent: null })).toBe('fuel_setting_limit_with_margin');
    expect(await put({ meter_kind: 'CYCLES' })).toBe('fuel_setting_meter_kind_check');
    expect(await put({ meter_kind: 'HOURS' })).toBe('fuel_setting_meter_fkey');
    expect(await put({ asset_id: abroad.id, meter_kind: null, reference: null, margin_percent: null, limit_litres: null })).toBe('fuel_setting_asset_fkey');
    for (const [column, values] of [
      ['tank_litres', ['0', '-5', 'NaN', 'Infinity', '1000000000000', '0.0000001']],
      ['reference', ['0', '-5', 'NaN', 'Infinity', '1000000000000', '0.0000001']],
      ['limit_litres', ['0', '-5', 'NaN', 'Infinity', '1000000000000', '0.0000001']],
      ['margin_percent', ['-1', '100.1', 'NaN', '0.0000001']],
      ['valid_from', ['1899-12-31', '3000-01-01', 'infinity']],
    ] as const) {
      for (const value of values) expect(await put({ [column]: value }), `${column} ${value}`).toBe(`fuel_setting_${column}_check`);
    }
    expect(await put({}, 'MEMBER')).toBe('accepté');
    expect(await put({ created_by: someone.id }, 'MEMBER')).toBe('fuel_setting_actor');
    expect(await put({}, 'SUPPORT')).toBe('fuel_setting_support');
    expect(await put({ created_at: '2020-01-01' })).toBe('42501');
    for (const change of ['UPDATE assets.fuel_setting SET tank_litres = 1', 'DELETE FROM assets.fuel_setting']) {
      expect(await refusal(() => inTenant(app, org.tenant, () => app.query(change)))).toBe('42501');
    }
    const { rows } = await admin.query<{ count: string }>("SELECT count(*) FROM ops.audit_log WHERE tenant_id = $1 AND object_type LIKE '%fuel_setting'", [org.tenant]);
    expect(Number(rows[0]?.count)).toBe(4);
  });

  it('deux réglages du même jour s’attendent, et l’heure est celle de chaque ligne', async () => {
    const org = await company();
    const asset = await truck(org, 'CAM-01');
    const put = (on: pg.Client, tank: string) =>
      on.query(`${insertSetting} (tenant_id, asset_id, valid_from, tank_litres, created_by) VALUES ($1, $2, '2026-10-01', $3, $4)`, [org.tenant, asset.id, tank, org.admin.id]);
    await race(
      admin,
      (hold) =>
        inTenant(app, org.tenant, async () => {
          await put(app, '1');
          await hold();
        }),
      () => inTenant(second, org.tenant, () => put(second, '2')),
    );
    expect((await read(org, asset)).settings).toMatchObject([{ tankLitres: '2' }]);
    await inTenant(app, org.tenant, () =>
      app.query(
        `WITH written AS (${insertSetting} (tenant_id, asset_id, valid_from, tank_litres, created_by)
           SELECT $1::uuid, $2::uuid, '2026-10-01', tank, $3::uuid FROM generate_series(1, 50) tank RETURNING 1) SELECT count(*) FROM written`,
        [org.tenant, asset.id, org.admin.id],
      ),
    );
    expect((await read(org, asset)).settings).toMatchObject([{ tankLitres: '50' }]);
  });
});

it('reste lisible avec beaucoup de pleins', async () => {
  const org = await company();
  const asset = await truck(org, 'CAM-001');
  await set(org, asset, { reference: km('30'), marginPercent: '5', validFrom: '2026-01-01' });
  // 200 équipements, 150 pleins chacun : écrits sans déclencheur, seule la lecture se mesure.
  await admin.query('BEGIN');
  await admin.query('SET LOCAL session_replication_role = replica');
  await admin.query(
    `WITH entity AS (
       INSERT INTO org.operational_entity (tenant_id, entity_type, org_node_id, label)
       SELECT $1, 'ASSET', $2, 'Fictif ' || n FROM generate_series(1, 200) n RETURNING id, label),
     fleet AS (
       INSERT INTO assets.asset (tenant_id, entity_id, class_id, internal_code, lifecycle, activated_at)
       SELECT $1, e.id, $3, 'LOT-' || e.label, 'ACTIVE', now() FROM entity e RETURNING id),
     metered AS (INSERT INTO assets.asset_meter (tenant_id, asset_id, class_id, kind) SELECT $1, f.id, $3, 'KM' FROM fleet f)
     INSERT INTO assets.expense (tenant_id, spent_on, category_id, org_node_id, asset_id, amount, currency, litres, full_tank, km_value, source_level, created_by)
     SELECT $1, date '2026-01-01' + n, $4, $2, f.id, 3000, 'DZD', 100, true, n * 300, 'N0', $5 FROM fleet f, generate_series(1, 150) n`,
    [org.tenant, org.site, org.classId, org.fuel, org.admin.id],
  );
  await admin.query('COMMIT');
  for (const analyzed of [false, true]) {
    if (analyzed) await admin.query('ANALYZE');
    const start = performance.now();
    const seen = await list(org, org.admin, 50, { firstDay: '2026-01-01', lastDay: '2026-12-31' });
    expect(performance.now() - start).toBeLessThan(5000);
    expect(seen).toMatchObject({ truncated: true });
    expect(seen.assets[1]).toMatchObject({ fills: 150, consumption: { value: '33.33' } });
  }
});
