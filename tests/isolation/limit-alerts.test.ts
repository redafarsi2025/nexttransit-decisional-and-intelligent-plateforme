// Les alertes de limite atteinte (mission 3.22, première partie), avec la vraie base et le vrai passage du worker : une
// mesure d'inspection à la limite du client (P0-INS-02 à 04), des litres à expliquer au-delà de la sienne (P0-FUL-01) et un
// plein plus grand que le réservoir (P0-FUL-02). Chaque règle a ses cas de référence (§33.2) : conforme, non conforme, en
// attente de réglage, donnée insuffisante et cas limite, plus un second client qui ne voit et ne provoque rien.
import { setFuelSetting } from '@nexttransit/assets';
import {
  exceptionsResponse,
  type EngineRuleCode,
  type ExceptionsResponse,
  type FuelSettingRequest,
} from '@nexttransit/contracts';
import { openDatabase, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import { listAlerts, listExceptions, listRules, setAlertPolicy, setRule, treatAlert, type RuleChoice } from '@nexttransit/decision';
import {
  type AssetClassId,
  type AssetId,
  type MeasurementPointId,
  type MembershipId,
  type OrgNodeId,
  type TenantId,
  type UserId,
} from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import {
  createMeasurementPoint,
  discardMeasurement,
  listMeasurementPoints,
  recordInspection,
  retireMeasurementPoint,
  setInspectionLimit,
  type LimitSettings,
} from '@nexttransit/maintenance';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readers, writers } from '../../apps/api/dist/callers.js';
import { runAlertEngine } from '../../apps/workers/dist/alerts.js';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture } from './fixture.ts';
import { rulesOnly, testPolicy } from './policy.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let api: Database;
let jobs: Database;
let make: ReturnType<typeof fixture>;
let app: pg.Client;
let admin: pg.Client;

beforeAll(async () => {
  database = await startProductDatabase();
  const open = (role: 'nt_app' | 'nt_worker') =>
    openDatabase(database.urlOf(role), {
      maxConnections: 2,
      onError: (error) => {
        throw error;
      },
    });
  [api, jobs] = [open('nt_app'), open('nt_worker')];
  make = fixture(await database.connect('nt_owner'));
  app = await database.connect('nt_app');
  admin = await database.connect();
});
afterAll(async () => {
  await (api as Database | undefined)?.close();
  await (jobs as Database | undefined)?.close();
  await (database as ProductDatabase | undefined)?.stop();
});

// ————— Un client fictif —————

interface Member {
  id: MembershipId;
  userId: UserId;
}
interface Company {
  tenant: TenantId;
  entity: OrgNodeId;
  site: OrgNodeId;
  otherSite: OrgNodeId;
  admin: Member;
  fuel: string;
}

const hour = 3_600_000;
const local = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(date);
const day = (ago: number) => local(new Date(Date.now() - ago * 24 * hour));
/** Une heure de ce jour-là, à Alger (UTC+1). */
const at = (ago: number, time = '09:00') => new Date(`${day(ago)}T${time}:00+01:00`);

/** Écrit l'histoire que la base refuse de recevoir après coup : superutilisateur, sans déclencheur. */
async function history(text: string, values: unknown[]): Promise<string> {
  await admin.query('BEGIN');
  try {
    await admin.query('SET LOCAL session_replication_role = replica');
    const { rows } = await admin.query<{ id: string }>(`${text} RETURNING id`, values);
    await admin.query('COMMIT');
    return rows[0]?.id ?? '';
  } catch (error) {
    await admin.query('ROLLBACK');
    throw error;
  }
}

async function company(): Promise<Company> {
  const tenant = await make.tenant();
  const { nodeId: entity } = await make.legalEntity(tenant);
  const site = await make.node(tenant, 'SITE', { id: entity, type: 'LEGAL_ENTITY' });
  const otherSite = await make.node(tenant, 'SITE', { id: entity, type: 'LEGAL_ENTITY' });
  const member = await make.member(tenant);
  await make.role(tenant, member.id, 'TENANT_ADMIN', null);
  const fuel = await history(`INSERT INTO assets.expense_category (tenant_id, nature, name, created_by) VALUES ($1, 'FUEL', 'Gasoil', $2)`, [tenant, member.id]);
  return { tenant, entity, site: site.id, otherSite: otherSite.id, admin: member, fuel };
}
async function memberWith({ tenant }: Company, role: string, node: OrgNodeId | null = null): Promise<Member> {
  const member = await make.member(tenant);
  await make.role(tenant, member.id, role, node);
  return member;
}

interface Truck {
  id: AssetId;
  classId: AssetClassId;
}
/** Un équipement en service depuis trois cents jours sur ce site ; `like` : de la même classe. */
async function truck(org: Company, code: string, { like, site = org.site }: { like?: Truck; site?: OrgNodeId } = {}): Promise<Truck> {
  const { id } = await make.asset(org.tenant);
  const classId = like?.classId ?? (await make.assetClass(org.tenant, ['KM']));
  await history('UPDATE org.operational_entity SET org_node_id = $2 WHERE id = (SELECT entity_id FROM assets.asset WHERE id = $1)', [id, site]);
  await history(`UPDATE assets.asset SET lifecycle = 'ACTIVE', activated_at = $2, internal_code = $3, class_id = $4 WHERE id = $1`, [id, at(300), code, classId]);
  await history(`INSERT INTO assets.asset_meter (tenant_id, asset_id, class_id, kind) VALUES ($1, $2, $3, 'KM')`, [org.tenant, id, classId]);
  return { id, classId };
}
interface Filled {
  on: number;
  litres?: number | null;
  km?: number | null;
  site?: OrgNodeId;
}
/** Un plein complet, payé 7777 dinars à un fournisseur : ni l'un ni l'autre ne doit sortir. */
const fill = (org: Company, { id }: Truck, { on, litres = 100, km = null, site = org.site }: Filled) =>
  history(
    `INSERT INTO assets.expense (tenant_id, spent_on, category_id, org_node_id, asset_id, amount, currency, km_value, litres, full_tank, supplier,
       source_level, created_by)
     VALUES ($1, $2, $3, $4, $5, 7777, 'DZD', $6, $7, true, 'Station de M. Untel', 'N0', $8)`,
    [org.tenant, day(on), org.fuel, site, id, km, litres, org.admin.id],
  );
const cancel = (expense: string) =>
  history(`UPDATE assets.expense SET cancelled_at = now(), cancelled_by = created_by, cancel_reason = 'Erreur' WHERE id = $1`, [expense]);
const nothing = { tankLitres: null, reference: null, marginPercent: null, limitLitres: null };
const fuelSetting = (org: Company, { id }: Truck, ago: number, given: Partial<FuelSettingRequest>) =>
  as(org, org.admin, (t, _, write) => setFuelSetting(t, write.assets, id, { ...nothing, validFrom: day(ago), ...given }));

type Readers = ReturnType<typeof readers>;
type Writers = ReturnType<typeof writers>;
/** Agit comme l'API : client et acteur de la session, droits relus en base. */
function as<T>({ tenant }: Company, member: Member, work: (t: TenantTransaction, read: Readers, write: Writers) => Promise<T>) {
  const actor = { kind: 'MEMBER', membershipId: member.id } as const;
  return withTenant(api, tenant, (t) => work(t, readers(t, actor), writers(t, actor, { userId: member.userId } as Session)), actor);
}
const sent = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

const observing: RuleChoice = { mode: 'OBSERVATION', severity: null, waitDays: 0, responsibleId: null, escalationId: null, parameters: {} };
/** Le client confirme ses délais, puis active la règle. */
async function activate(org: Company, code: EngineRuleCode) {
  await as(org, org.admin, (t, _, write) => setAlertPolicy(t, write.decisions, testPolicy));
  await as(org, org.admin, (t, _, write) => setRule(t, write.decisions, code, { ...observing, mode: 'ACTIVE', severity: 'HIGH', responsibleId: org.admin.id }));
}
const register = (org: Company, state: 'open' | 'ended' = 'open', member = org.admin) =>
  as(org, member, async (t, read) => exceptionsResponse.parse(sent(await listExceptions(t, read.decisions, { state, page: 1, size: 50 }))));
const alerts = (org: Company, member = org.admin) =>
  as(org, member, (t, read) => listAlerts(t, read.decisions, { scope: 'all', state: 'open', page: 1, size: 50 }));

/** Un passage complet, puis ce que le registre dit de cette règle. */
async function judged(org: Company, code: EngineRuleCode) {
  expect(await runAlertEngine(jobs, { tenantId: org.tenant })).toEqual([]);
  const { items, checks } = await register(org);
  const { awaiting, insufficient } = checks.find(({ ruleCode }) => ruleCode === code) as ExceptionsResponse['checks'][number];
  return { found: items.filter(({ ruleCode }) => ruleCode === code), awaiting, insufficient };
}

const ended = async (org: Company) => (await register(org, 'ended')).items.map(({ record, endReason }) => `${record.label} ${endReason ?? ''}`).sort();
const close = async (org: Company) => {
  const { items } = await alerts(org);
  for (const { id } of items) {
    await as(org, org.admin, (t, _, write) => treatAlert(t, write.decisions, id, { action: 'CLOSE', outcome: 'ACTION_DONE', verdict: 'CONFIRMED', note: null }));
  }
};

// ————— Une mesure à la limite du client —————

const noLimit: LimitSettings = { lowLimit: null, lowWarning: null, highWarning: null, highLimit: null, readingError: null, validityDays: null };
const point = (org: Company, { classId }: Truck, given: Partial<LimitSettings> = {}, systemCode: string | null = 'BRAKES', name = 'Garniture') =>
  as(org, org.admin, (t, _, write) =>
    createMeasurementPoint(t, write.maintenance, {
      classId, systemCode, name, position: 'Avant gauche', method: 'Pied à coulisse', conditions: null, unitCode: 'MILLIMETRE', ...noLimit, ...given,
    }),
  );
/** Une mesure faite il y a `ago` jours, à neuf heures. */
const measure = async (org: Company, { id }: Truck, pointId: MeasurementPointId, value: string, ago = 1) => {
  const { measurements } = await as(org, org.admin, (t, _, write) =>
    recordInspection(t, write.maintenance, { assetId: id, inspectedAt: at(ago), note: null, measurements: [{ pointId, value }] }),
  );
  return measurements[0]?.id as NonNullable<(typeof measurements)[number]>['id'];
};
const discard = (org: Company, measurementId: Awaited<ReturnType<typeof measure>>) =>
  as(org, org.admin, (t, _, write) => discardMeasurement(t, write.maintenance, { measurementId, reason: 'Mauvaise lecture', value: null }));
const limits = async (org: Company, pointId: MeasurementPointId, given: Partial<LimitSettings>) =>
  as(org, org.admin, async (t, _, write) => {
    const { items } = await listMeasurementPoints(t, write.maintenance);
    const seenId = items.find(({ id }) => id === pointId)?.limits?.id ?? null;
    return setInspectionLimit(t, write.maintenance, { pointId, assetId: null, seenId, ...noLimit, ...given });
  });

describe('P0-INS, une mesure encore valable atteint la limite du client', () => {
  const code = 'P0-INS-02';

  it('signale la valeur égale à la limite, avec la mesure et la limite, et se tait au-dessus', async () => {
    const org = await company();
    const worn = await truck(org, 'USE');
    const fine = await truck(org, 'BON', { like: worn });
    const brake = await point(org, worn, { lowLimit: '3', lowWarning: '5', validityDays: 30 });
    const reached = await measure(org, worn, brake, '3', 2);
    // Au seuil d'alerte du client, l'écran des inspections le dit ; la limite, elle, n'est pas atteinte.
    await measure(org, fine, brake, '3.001', 2);
    const { found, awaiting, insufficient } = await judged(org, code);
    expect({ awaiting, insufficient }).toEqual({ awaiting: false, insufficient: 0 });
    expect(found).toMatchObject([
      {
        domain: 'EQUIPMENT',
        subject: { kind: 'ASSET', id: worn.id, label: 'USE' },
        record: { type: 'ASSET', id: worn.id, label: 'USE' },
        facts: {
          kind: 'MEASUREMENT_AT_LIMIT', measurementId: reached, point: 'Garniture', position: 'Avant gauche', unitCode: 'MILLIMETRE',
          value: '3', measuredOn: day(2), lowLimit: '3', highLimit: null, validUntil: day(-28),
        },
        window: { from: day(2), to: null },
        alert: null,
      },
    ]);
  });

  it('range chaque point dans sa règle : freins, roues et pneus, puis tout le reste, même sans système', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    for (const system of ['BRAKES', 'WHEELS_TYRES', 'ENGINE', null]) await measure(org, one, await point(org, one, { highLimit: '8' }, system, system ?? 'Autre'), '9');
    expect((await judged(org, 'P0-INS-02')).found).toHaveLength(1);
    const { items } = await register(org);
    expect(items.map(({ ruleCode }) => ruleCode).sort()).toEqual(['P0-INS-02', 'P0-INS-03', 'P0-INS-04', 'P0-INS-04']);
  });

  it('attend la limite du client, puis compte ce qu’elle ne peut pas juger', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    const other = await truck(org, 'TR-2', { like: one });
    const free = await point(org, one);
    await measure(org, one, free, '0');
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: true });
    // L'écran des réglages le dit aussi, et la règle reste activable : sa limite se règle dans les inspections.
    const rules = await as(org, org.admin, async (t, read) => rulesOnly.parse(sent(await listRules(t, read.decisions))));
    expect(rules.rules.find((rule) => rule.code === code)).toMatchObject({ awaiting: true, parameters: [], mode: 'OBSERVATION' });
    await limits(org, free, { lowLimit: '3', validityDays: 10 });
    expect(await judged(org, code)).toMatchObject({ found: [{ record: { label: 'TR-1' } }], awaiting: false, insufficient: 1 });
    // Une mesure trop ancienne ne se juge pas, bonne ou mauvaise.
    await measure(org, other, free, '2', 20);
    expect(await judged(org, code)).toMatchObject({ found: [{ record: { label: 'TR-1' } }], insufficient: 1 });
  });

  it('ne juge que la dernière mesure : refaite et bonne, le fait a cessé', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    const brake = await point(org, one, { lowLimit: '3' });
    await measure(org, one, brake, '2', 5);
    expect((await judged(org, code)).found).toHaveLength(1);
    await measure(org, one, brake, '9', 1);
    expect(await judged(org, code)).toMatchObject({ found: [], insufficient: 0 });
    expect(await ended(org)).toEqual(['TR-1 PASS']);
  });

  it('une mesure écartée, une limite changée, un point retiré ou un équipement sorti ne disent jamais « corrigé »', async () => {
    const org = await company();
    const wrong = await truck(org, 'ECARTEE');
    const [before, relaxed, retired, gone] = [
      await truck(org, 'AVANT', { like: wrong }), await truck(org, 'LIMITE'), await truck(org, 'RETIRE'), await truck(org, 'SORTI'),
    ];
    const shared = await point(org, wrong, { lowLimit: '3' });
    const [own, old, last] = [await point(org, relaxed, { lowLimit: '3' }), await point(org, retired, { lowLimit: '3' }), await point(org, gone, { lowLimit: '3' })];
    const alone = await measure(org, wrong, shared, '2');
    // Une bonne mesure la précède : elle redevient la dernière, sans que rien n'ait été réparé.
    await measure(org, before, shared, '9', 5);
    const mistaken = await measure(org, before, shared, '1', 2);
    await measure(org, relaxed, own, '2');
    await measure(org, retired, old, '2');
    await measure(org, gone, last, '2');
    expect((await judged(org, code)).found).toHaveLength(5);
    await discard(org, alone);
    await discard(org, mistaken);
    await limits(org, own, { lowLimit: '1' });
    await as(org, org.admin, (t, _, write) => retireMeasurementPoint(t, write.maintenance, old));
    await history(`UPDATE assets.asset SET lifecycle = 'RETIRED', retired_at = now() WHERE id = $1`, [gone.id]);
    expect((await judged(org, code)).found).toEqual([]);
    expect(await ended(org)).toEqual(['AVANT', 'ECARTEE', 'LIMITE', 'RETIRE', 'SORTI'].map((label) => `${label} NO_LONGER_CHECKED`));
  });

  it('une mesure devenue trop ancienne ne referme pas le constat, et une limite retirée ne le corrige pas', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    const brake = await point(org, one, { lowLimit: '3', validityDays: 10 });
    const taken = await measure(org, one, brake, '2', 3);
    expect(await judged(org, code)).toMatchObject({ found: [{}], insufficient: 0 });
    // Le temps passe : la même mesure a maintenant vingt jours.
    await history('UPDATE maintenance.inspection_measurement SET measured_at = $2 WHERE id = $1', [taken, at(20)]);
    expect(await judged(org, code)).toMatchObject({ found: [{ record: { label: 'TR-1' } }], insufficient: 1 });
    await limits(org, brake, { validityDays: 10 });
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: true });
    expect(await ended(org)).toEqual(['TR-1 NO_LONGER_CHECKED']);
  });

  it('alerte une fois par point ; close, elle ne revient que sur une nouvelle mesure', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    const [left, right] = [await point(org, one, { lowLimit: '3' }), await point(org, one, { lowLimit: '3' }, 'BRAKES', 'Disque')];
    await measure(org, one, left, '2', 5);
    await measure(org, one, right, '2', 5);
    await activate(org, code);
    await judged(org, code);
    await judged(org, code);
    expect((await alerts(org)).items).toHaveLength(2);
    // Une mesure refaite pendant que l'alerte est ouverte ne la double pas : ses faits changent.
    await measure(org, one, left, '1.5', 4);
    await judged(org, code);
    expect((await alerts(org)).items).toHaveLength(2);
    await close(org);
    await judged(org, code);
    expect((await alerts(org)).items).toEqual([]);
    // Personne n'a réparé, et la nouvelle mesure atteint encore la limite : l'alerte close ne la cache pas.
    const again = await measure(org, one, left, '1', 1);
    await judged(org, code);
    await judged(org, code);
    expect((await alerts(org)).items).toMatchObject([{ status: 'RAISED', facts: { measurementId: again, value: '1' } }]);
    expect((await register(org)).items).toHaveLength(2);
    // Le constat précédent laisse sa place : rien n'a été réparé, il ne se dit pas corrigé.
    expect(await ended(org)).toEqual(['TR-1 NO_LONGER_CHECKED']);
  });

  it('close, elle ne revient jamais sur une mesure déjà vue, même quand elle redevient la dernière', async () => {
    const org = await company();
    const [worse, better, limited] = [await truck(org, 'PIRE'), await truck(org, 'BONNE'), await truck(org, 'LIMITE')];
    const points = new Map<Truck, MeasurementPointId>();
    for (const one of [worse, better, limited]) {
      const own = await point(org, one, { lowLimit: '3' });
      points.set(one, own);
      await measure(org, one, own, '2', 5);
    }
    const [first, second, third] = [points.get(worse), points.get(better), points.get(limited)] as [MeasurementPointId, MeasurementPointId, MeasurementPointId];
    await activate(org, code);
    await judged(org, code);
    await close(org);
    // Une pire mesure, close à son tour ; une bonne mesure ; une limite baissée.
    const more = await measure(org, worse, first, '1', 3);
    const good = await measure(org, better, second, '9', 3);
    await limits(org, third, { lowLimit: '1' });
    await judged(org, code);
    expect((await alerts(org)).items).toMatchObject([{ subject: { label: 'PIRE' }, facts: { value: '1' } }]);
    await close(org);
    await discard(org, more);
    await discard(org, good);
    await limits(org, third, { lowLimit: '3' });
    // Le registre montre les trois faits ; personne n'est alerté une seconde fois pour eux.
    expect((await judged(org, code)).found).toHaveLength(3);
    await judged(org, code);
    expect((await alerts(org)).items).toEqual([]);
    const fresh = await measure(org, better, second, '1', 1);
    await judged(org, code);
    expect((await alerts(org)).items).toMatchObject([{ facts: { measurementId: fresh } }]);
  });

  it('une mesure écartée puis refaite avant le passage suivant ne se dit pas corrigée', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    const brake = await point(org, one, { lowLimit: '3' });
    const mistaken = await measure(org, one, brake, '2', 5);
    expect((await judged(org, code)).found).toHaveLength(1);
    await discard(org, mistaken);
    await measure(org, one, brake, '9', 1);
    expect((await judged(org, code)).found).toEqual([]);
    expect(await ended(org)).toEqual(['TR-1 NO_LONGER_CHECKED']);
  });
});

// ————— Un plein plus grand que le réservoir —————

describe('P0-FUL-02, un plein plus grand que le réservoir', () => {
  const code = 'P0-FUL-02';

  it('compare chaque plein au réservoir de ce jour-là, sans marge, et ne dit jamais son prix', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    await fuelSetting(org, one, 20, { tankLitres: '300' });
    await fuelSetting(org, one, 10, { tankLitres: '400' });
    // Avant le premier réglage, puis à la limite exacte : rien.
    await fill(org, one, { on: 25, litres: 900 });
    await fill(org, one, { on: 15, litres: 300 });
    const over = await fill(org, one, { on: 14, litres: 300.5 });
    await fill(org, one, { on: 5, litres: 390 });
    const { found, awaiting, insufficient } = await judged(org, code);
    expect({ awaiting, insufficient }).toEqual({ awaiting: false, insufficient: 0 });
    expect(found).toMatchObject([
      {
        domain: 'SPENDING',
        subject: { kind: 'ASSET', id: one.id },
        record: { type: 'EXPENSE', id: over, label: 'TR-1' },
        facts: { kind: 'FILL_OVER_TANK', assetId: one.id, asset: 'TR-1', spentOn: day(14), litres: '300.5', tankLitres: '300' },
        window: { from: day(14), to: day(14) },
      },
    ]);
    expect(JSON.stringify(found)).not.toMatch(/7777|Untel/);
  });

  it('attend une contenance, compte les pleins sans litres, et une contenance retirée ne corrige rien', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    await fill(org, one, { on: 5, litres: 900 });
    await fuelSetting(org, one, 20, { reference: { meter: 'KM', value: '30' } });
    // Un réservoir prévu pour plus tard ne vaut pas encore.
    await fuelSetting(org, one, -3, { tankLitres: '300' });
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: true });
    await fuelSetting(org, one, 10, { tankLitres: '300' });
    await fill(org, one, { on: 4, litres: null });
    expect(await judged(org, code)).toMatchObject({ found: [{}], awaiting: false, insufficient: 1 });
    await fuelSetting(org, one, 10, {});
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: true });
    expect(await ended(org)).toEqual(['TR-1 NO_LONGER_CHECKED']);
  });

  it('cesse quand le plein est annulé ; un réservoir corrigé n’est pas un plein corrigé', async () => {
    const org = await company();
    const [wrong, tank] = [await truck(org, 'PLEIN'), await truck(org, 'CUVE')];
    for (const one of [wrong, tank]) await fuelSetting(org, one, 20, { tankLitres: '300' });
    const mistaken = await fill(org, wrong, { on: 5, litres: 900 });
    await fill(org, tank, { on: 5, litres: 500 });
    expect((await judged(org, code)).found).toHaveLength(2);
    await cancel(mistaken);
    await fuelSetting(org, tank, 20, { tankLitres: '600' });
    expect((await judged(org, code)).found).toEqual([]);
    expect(await ended(org)).toEqual(['CUVE NO_LONGER_CHECKED', 'PLEIN PASS']);
  });

  it('vise le lieu du plein quand il est payé ailleurs, et nomme quand même l’équipement', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    await fuelSetting(org, one, 20, { tankLitres: '300' });
    await fill(org, one, { on: 5, litres: 500, site: org.otherSite });
    expect((await judged(org, code)).found).toMatchObject([{ subject: { kind: 'NODE', nodeId: org.otherSite }, facts: { asset: 'TR-1' } }]);
  });
});

// ————— Des litres à expliquer —————

describe('P0-FUL-01, des litres à expliquer au-delà de la limite', () => {
  const code = 'P0-FUL-01';
  const wanted = { reference: { meter: 'KM', value: '20' }, marginPercent: '10', limitLitres: '30' } as const;
  /** Trois pleins complets, mille kilomètres entre deux : 200 litres attendus et 20 admis à chaque fois. */
  async function driving(org: Company, asset: Truck, litres: (number | null)[]) {
    const fills = [await fill(org, asset, { on: 20, km: 1000 })];
    for (const [index, one] of litres.entries()) fills.push(await fill(org, asset, { on: 15 - index * 5, km: 2000 + index * 1000, litres: one }));
    return fills;
  }

  it('signale le cumul au-delà de la limite, avec le même calcul que l’écran, et se tait à la limite exacte', async () => {
    const org = await company();
    const [over, exact, thrifty] = [await truck(org, 'AU-DELA'), await truck(org, 'LIMITE'), await truck(org, 'ECONOME')];
    for (const one of [over, exact, thrifty]) await fuelSetting(org, one, 30, wanted);
    await driving(org, over, [240, 231]);
    await driving(org, exact, [240, 230]);
    await driving(org, thrifty, [260, 100]);
    const { found, awaiting, insufficient } = await judged(org, code);
    expect({ awaiting, insufficient }).toEqual({ awaiting: false, insufficient: 0 });
    expect(found).toMatchObject([
      {
        domain: 'SPENDING',
        record: { type: 'ASSET', id: over.id, label: 'AU-DELA' },
        facts: {
          kind: 'FUEL_TO_EXPLAIN', since: day(30), litres: '31', limitLitres: '30', meter: 'KM', reference: '20', marginPercent: '10', compared: 2, notCompared: 0,
        },
        window: { from: day(30), to: null },
      },
    ]);
    expect(JSON.stringify(found)).not.toMatch(/7777|Untel/);
  });

  it('attend la limite, et ne conclut rien sans deux pleins ou sans litres', async () => {
    const org = await company();
    const [one, few, blank] = [await truck(org, 'TR-1'), await truck(org, 'UN-PLEIN'), await truck(org, 'SANS-LITRES')];
    await fuelSetting(org, one, 30, { reference: wanted.reference, marginPercent: '10' });
    await driving(org, one, [300, 300]);
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: true });
    await fuelSetting(org, few, 30, wanted);
    await fill(org, few, { on: 5, km: 1000 });
    await fuelSetting(org, blank, 30, wanted);
    await driving(org, blank, [null, 200]);
    // Le premier n'a pas de limite, le deuxième aucun intervalle, le troisième un intervalle sans litres.
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: false, insufficient: 3 });
  });

  it('cesse quand un plein économe ramène le cumul, pas quand la limite monte ni quand des litres manquent', async () => {
    const org = await company();
    const [back, raised, lost, out] = [await truck(org, 'REVENU'), await truck(org, 'LIMITE'), await truck(org, 'PERDU'), await truck(org, 'SORTI')];
    const fills = new Map<Truck, string[]>();
    for (const one of [back, raised, lost, out]) {
      await fuelSetting(org, one, 30, wanted);
      fills.set(one, await driving(org, one, [300, 220]));
    }
    expect((await judged(org, code)).found).toHaveLength(4);
    await fill(org, back, { on: 5, km: 4000, litres: 100 });
    await fuelSetting(org, raised, 30, { ...wanted, limitLitres: '500' });
    // Le plein qui portait l'écart est réécrit sans ses litres : l'intervalle n'est plus jugé, rien n'est rentré dans l'ordre.
    await cancel(fills.get(lost)?.[1] ?? '');
    await fill(org, lost, { on: 15, km: 2000, litres: null });
    await history(`UPDATE assets.asset SET lifecycle = 'RETIRED', retired_at = now() WHERE id = $1`, [out.id]);
    expect((await judged(org, code)).found).toEqual([]);
    expect(await ended(org)).toEqual(['LIMITE NO_LONGER_CHECKED', 'PERDU NO_LONGER_CHECKED', 'REVENU PASS', 'SORTI NO_LONGER_CHECKED']);
  });

  it('un cumul qui baisse parce que les pleins ou les compteurs ont été réécrits n’est pas expliqué', async () => {
    const org = await company();
    const [contradicted, noMeter, restarted] = [await truck(org, 'RELEVE'), await truck(org, 'SANS-KM'), await truck(org, 'MARGE')];
    const last = new Map<Truck, string | undefined>();
    for (const one of [contradicted, noMeter, restarted]) {
      await fuelSetting(org, one, 30, wanted);
      last.set(one, (await driving(org, one, [200, 300])).at(-1));
    }
    expect((await judged(org, code)).found).toMatchObject([80, 80, 80].map((litres) => ({ facts: { litres: String(litres), otherSites: 0 } })));
    // Un relevé plus haut, juste avant le dernier plein : son compteur est contredit.
    const { rows: [meter] } = await admin.query<{ id: string }>('SELECT id FROM assets.asset_meter WHERE asset_id = $1', [contradicted.id]);
    await history(
      `INSERT INTO assets.meter_reading (tenant_id, asset_meter_id, unit_code, value, read_at, quality, source_level, created_by)
       VALUES ($1, $2, 'KM', 3500, $3, 'VALID', 'N0', $4)`,
      [org.tenant, meter?.id, at(12), org.admin.id],
    );
    await cancel(last.get(noMeter) ?? '');
    await fill(org, noMeter, { on: 10, litres: 300 });
    // Une autre marge un jour, puis la même : le cumul repart de ce jour.
    await fuelSetting(org, restarted, 2, { ...wanted, marginPercent: '15' });
    await fuelSetting(org, restarted, 1, wanted);
    expect((await judged(org, code)).found).toEqual([]);
    expect(await ended(org)).toEqual(['MARGE', 'RELEVE', 'SANS-KM'].map((label) => `${label} NO_LONGER_CHECKED`));
  });

  it('suit l’équipement : l’atelier de son site apprend le total, et combien de pleins ont été payés ailleurs', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    await fuelSetting(org, one, 30, wanted);
    await fill(org, one, { on: 20, km: 1000 });
    await fill(org, one, { on: 15, km: 2000, litres: 300, site: org.otherSite });
    await judged(org, code);
    const { items } = await register(org, 'open', await memberWith(org, 'WORKSHOP_MANAGER', org.site));
    expect(items).toMatchObject([{ ruleCode: code, facts: { litres: '80', otherSites: 1 } }]);
    expect((await register(org, 'open', await memberWith(org, 'WORKSHOP_MANAGER', org.otherSite))).items).toEqual([]);
  });

  it('alerte une fois activée, sur le même constat à chaque passage', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    await fuelSetting(org, one, 30, wanted);
    await driving(org, one, [300, 220]);
    await judged(org, code);
    expect((await alerts(org)).items).toEqual([]);
    await activate(org, code);
    await judged(org, code);
    await fill(org, one, { on: 3, km: 4000, litres: 300 });
    await judged(org, code);
    expect((await alerts(org)).items).toMatchObject([{ ruleCode: code, severity: 'HIGH', subject: { label: 'TR-1' }, facts: { litres: '80' } }]);
    expect((await register(org)).items).toMatchObject([{ facts: { litres: '160', compared: 3 } }]);
  });
});

// ————— Droits et isolation —————

describe('droits et isolation', () => {
  it('le gasoil demande le droit de lire la consommation, en plus de l’équipement', async () => {
    const { rows } = await admin.query(`SELECT code, permissions FROM decision.rule WHERE code LIKE 'P0-%' ORDER BY code`);
    const fuel = ['asset.read', 'fuel.read'];
    expect(rows).toEqual([
      { code: 'P0-FUL-01', permissions: fuel }, { code: 'P0-FUL-02', permissions: fuel },
      ...['P0-INS-02', 'P0-INS-03', 'P0-INS-04'].map((code) => ({ code, permissions: ['asset.read'] })),
    ]);
  });

  /** Les trois genres de constat chez un client. */
  async function busy(prefix: string) {
    const org = await company();
    const one = await truck(org, `${prefix}-1`);
    await measure(org, one, await point(org, one, { lowLimit: '3' }), '2');
    await fuelSetting(org, one, 30, { tankLitres: '250', reference: { meter: 'KM', value: '20' }, marginPercent: '10', limitLitres: '30' });
    await fill(org, one, { on: 20, km: 1000 });
    await fill(org, one, { on: 10, km: 2000, litres: 300 });
    return { org, one };
  }
  const all = ['P0-FUL-01', 'P0-FUL-02', 'P0-INS-02'];

  it('l’atelier voit les trois genres de constat sans lire les dépenses, sur son site seulement', async () => {
    const { org } = await busy('A');
    await judged(org, 'P0-INS-02');
    const seen = async (role: string, node: OrgNodeId | null = null) => {
      const { items } = await register(org, 'open', await memberWith(org, role, node));
      return items.map(({ ruleCode }) => ruleCode).sort();
    };
    expect(await seen('WORKSHOP_MANAGER')).toEqual(all);
    expect(await seen('WORKSHOP_MANAGER', org.site)).toEqual(all);
    expect(await seen('WORKSHOP_MANAGER', org.otherSite)).toEqual([]);
    expect(await seen('FLEET_MANAGER')).toEqual(all);
  });

  it('un client ne voit et ne provoque rien chez un autre', async () => {
    const [{ org: mine }, { org: other }] = [await busy('MOI'), await busy('AUTRE')];
    await judged(mine, 'P0-INS-02');
    // Seul mon client a été passé : le registre de l'autre reste vide, et le mien ne parle que de moi.
    expect((await register(other)).items).toEqual([]);
    const { items } = await register(mine);
    expect(items.map(({ ruleCode }) => ruleCode).sort()).toEqual(all);
    expect(JSON.stringify(items)).not.toContain('AUTRE');
    const rows = await inTenant(app, other.tenant, async () => {
      const { rows: found } = await app.query<{ total: number }>('SELECT count(*)::integer AS total FROM decision.rule_run WHERE awaiting IS NOT NULL');
      return found[0]?.total;
    });
    expect(rows).toBe(0);
    await judged(other, 'P0-INS-02');
    expect((await register(mine)).items).toEqual(items);
  });
});
