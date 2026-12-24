// Entretiens préventifs (mission 3.5) avec la vraie base : plans par classe et par actif, dernier entretien connu, échéances
// en km et en heures moteur, ordre qui traite l'entretien, droits, règles tenues par la base et isolation entre clients.
import { listMeteredAssets, type Reader as AssetsReader } from '@nexttransit/assets';
import { openDatabase, tenantToday, withTenant, type Database, type MeterKind, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  RuleViolation,
  type AssetClassId,
  type AssetId,
  type MembershipId,
  type OrgNodeId,
  type ServicePlanId,
  type TenantId,
  type UserId,
  type WorkOrderId,
} from '@nexttransit/domain';
import { authorize } from '@nexttransit/identity';
import {
  addFinding,
  changeServiceSetting,
  countServicePlans,
  createServicePlan,
  declareNoParts,
  declareServiceBaseline,
  listCompletedServices,
  listServicePlans,
  moveWorkOrder,
  proposeWorkOrder,
  readServiceSetting,
  readWorkOrder,
  recordLabour,
  releaseWorkOrder,
  retireServicePlan,
  reviseServicePlan,
  serviceDuesOf,
  serviceUsageDays,
  type Caller,
  type NewServicePlan,
  type PlanCriterion,
} from '@nexttransit/maintenance';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture } from './fixture.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let api: Database;
let make: ReturnType<typeof fixture>;
let app: pg.Client;
let admin: pg.Client;
let owner: pg.Client;
let second: pg.Client;

beforeAll(async () => {
  database = await startProductDatabase();
  api = openDatabase(database.urlOf('nt_app'), {
    maxConnections: 4,
    onError: (error) => {
      throw error;
    },
  });
  make = fixture(await database.connect('nt_owner'));
  app = await database.connect('nt_app');
  admin = await database.connect();
  owner = await database.connect('nt_owner');
  second = await database.connect('nt_app');
});
afterAll(async () => {
  await (api as Database | undefined)?.close();
  await (database as ProductDatabase | undefined)?.stop();
});

interface Member {
  id: MembershipId;
  userId: UserId;
}
interface Client {
  tenant: TenantId;
  member: Member;
}
interface Machine {
  id: AssetId;
  site: OrgNodeId;
  classId: AssetClassId;
}

async function client(): Promise<Client> {
  const tenant = await make.tenant();
  const member = await make.member(tenant);
  await make.role(tenant, member.id, 'TENANT_ADMIN', null);
  return { tenant, member };
}
async function colleague({ tenant }: Client, role: string, node: OrgNodeId | null): Promise<Member> {
  const member = await make.member(tenant);
  await make.role(tenant, member.id, role, node);
  return member;
}

/** Écrit ce que la base refuse de recevoir après coup : superutilisateur, sans déclencheur. */
async function raw(text: string, values: unknown[]): Promise<void> {
  await admin.query('BEGIN');
  await admin.query('SET LOCAL session_replication_role = replica');
  await admin.query(text, values);
  await admin.query('COMMIT');
}

/** Un équipement en service, avec ces compteurs ; `like` : de la même classe et du même site. */
async function machine({ tenant }: Client, kinds: MeterKind[] = ['KM'], like?: Machine): Promise<Machine> {
  const classId = like?.classId ?? (await make.assetClass(tenant, kinds));
  const { rows } = await inTenant(admin, tenant, async () => {
    const entity = like
      ? await admin.query<{ id: string }>(
          `INSERT INTO org.operational_entity (tenant_id, entity_type, org_node_id, label) VALUES ($1, 'ASSET', $2, 'Engin fictif') RETURNING id`,
          [tenant, like.site],
        )
      : { rows: [{ id: await make.assetEntity(tenant) }] };
    return admin.query<{ id: AssetId }>(
      `INSERT INTO assets.asset (tenant_id, entity_id, class_id, internal_code, lifecycle, activated_at)
       VALUES ($1, $2, $3, 'M-' || upper(left(gen_random_uuid()::text, 8)), 'DRAFT', NULL) RETURNING id`,
      [tenant, entity.rows[0]?.id, classId],
    );
  });
  const id = rows[0]?.id as AssetId;
  await raw("UPDATE assets.asset SET lifecycle = 'ACTIVE', activated_at = now() - interval '900 days' WHERE id = $1", [id]);
  for (const kind of kinds) {
    await raw(
      `INSERT INTO assets.asset_meter (tenant_id, asset_id, class_id, kind) SELECT $1, $2, $3, $4
       WHERE NOT EXISTS (SELECT FROM assets.asset_meter WHERE asset_id = $2 AND kind = $4)`,
      [tenant, id, classId, kind],
    );
  }
  const site = await admin.query<{ site: OrgNodeId }>(
    'SELECT e.org_node_id AS site FROM assets.asset a JOIN org.operational_entity e ON e.id = a.entity_id WHERE a.id = $1',
    [id],
  );
  return { id, classId, site: site.rows[0]?.site as OrgNodeId };
}

/** Le jour chez le client fictif (Alger), tant de jours avant aujourd'hui. */
const ago = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date(Date.now() - days * 86_400_000));

/** Un relevé valide, à midi, tant de jours avant aujourd'hui ; aujourd'hui : à l'instant. */
const read = ({ tenant }: Client, { id }: Machine, kind: MeterKind, days: number, value: string, quality = 'VALID') =>
  raw(
    `INSERT INTO assets.meter_reading (tenant_id, asset_meter_id, unit_code, value, read_at, source_level, quality, quality_reason)
     SELECT m.tenant_id, m.id, m.unit_code, $4, CASE WHEN $5 = 0 THEN now() ELSE ($6::date + time '12:00') AT TIME ZONE 'Africa/Algiers' END,
       'N0', $7, CASE WHEN $7 = 'QUARANTINED' THEN 'JUMP' END
     FROM assets.asset_meter m WHERE m.tenant_id = $1 AND m.asset_id = $2 AND m.kind = $3`,
    [tenant, id, kind, value, days, ago(days), quality],
  );

const as = <T>({ tenant, member }: Client, work: (transaction: TenantTransaction, caller: Caller & AssetsReader) => Promise<T>, who: Member = member) => {
  const actor = { kind: 'MEMBER' as const, membershipId: who.id };
  return withTenant(
    api,
    tenant,
    (transaction) => {
      const rights = authorize(transaction, actor);
      return work(transaction, {
        membershipId: who.id,
        self: who.id,
        userId: who.userId,
        channel: 'web',
        can: (permission, node) => rights.can(permission, node),
        visibleNodes: (permission) => rights.visibleNodes(permission),
      });
    },
    actor,
  );
};

/** Code du refus, règle de la base, ou « accepté ». */
async function refusal(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
    return 'accepté';
  } catch (error) {
    if (error instanceof RuleViolation) return error.rule;
    if (error instanceof AccessDenied) return 'refusé';
    if (error instanceof pg.DatabaseError) return [error.code, error.constraint].filter(Boolean).join(' ');
    throw error;
  }
}

const km: PlanCriterion = { kind: 'KM', interval: '20000', notice: '2000', tolerance: '1000' };
const hours: PlanCriterion = { kind: 'HOURS', interval: '250', notice: '25', tolerance: '25' };
const days: PlanCriterion = { kind: 'DAYS', interval: '365', notice: '7', tolerance: '7' };

const plan = (org: Client, target: Partial<NewServicePlan>, criteria: PlanCriterion[] = [km], who?: Member) =>
  as(
    org,
    (transaction, caller) =>
      createServicePlan(
        transaction,
        caller,
        { classId: null, assetId: null, replacesId: null, name: 'Vidange', work: 'Vidange et filtres', systemCode: 'ENGINE', criteria, ...target },
      ),
    who,
  );
const baseline = (
  org: Client,
  planId: ServicePlanId,
  { id }: Machine,
  doneOn: string | null,
  meters: Partial<Record<MeterKind, string>> = {},
  who?: Member,
) =>
  as(
    org,
    (transaction, caller) =>
      declareServiceBaseline(transaction, caller, {
        planId,
        assetId: id,
        doneOn,
        meters: Object.entries(meters).map(([kind, value]) => ({ kind: kind as MeterKind, value })),
      }),
    who,
  );
const dues = (org: Client, who?: Member) =>
  as(org, async (transaction, caller) => serviceDuesOf(transaction, await listMeteredAssets(transaction, caller, { usageDays: 90 })), who);
const plans = (org: Client, who?: Member) => as(org, listServicePlans, who);

const propose = (org: Client, { id }: Machine, servicePlanIds: ServicePlanId[], kind: 'PREVENTIVE' | 'CORRECTIVE' = 'PREVENTIVE', who?: Member) =>
  as(org, (t, caller) => proposeWorkOrder(t, caller, { assetId: id, kind, description: 'Entretien fictif', defectIds: [], servicePlanIds }), who);

/** Mène l'ordre jusqu'à la signature par une autre personne que celle qui a travaillé. */
async function complete(org: Client, workOrderId: WorkOrderId, during: () => Promise<void> = async () => {}): Promise<void> {
  const worker = await colleague(org, 'WORKSHOP_MANAGER', null);
  const move = (to: 'APPROVED' | 'IN_PROGRESS' | 'TO_VERIFY') => as(org, (t, caller) => moveWorkOrder(t, caller, { workOrderId, to }), worker);
  await move('APPROVED');
  await move('IN_PROGRESS');
  await during();
  await as(
    org,
    async (t, caller) => {
      await recordLabour(t, caller, { workOrderId, startedAt: new Date(Date.now() - 7_200_000), endedAt: new Date(Date.now() - 3_600_000) });
      await declareNoParts(t, caller, { workOrderId, reason: 'Aucune' });
      await addFinding(t, caller, { workOrderId, cause: 'Entretien fait', confidence: 'CONFIRMED' });
    },
    worker,
  );
  await move('TO_VERIFY');
  await as(org, (t, caller) => releaseWorkOrder(t, caller, { workOrderId }));
}

describe('échéances', () => {
  it('un camion en km et un engin en heures moteur, sur le même parcours et sans télématique', async () => {
    const org = await client();
    const [truck, digger] = [await machine(org), await machine(org, ['HOURS'])];
    const service = await plan(org, { classId: truck.classId }, [km, days]);
    const oil = await plan(org, { classId: digger.classId, name: 'Entretien 250 h' }, [hours, days]);
    await baseline(org, service, truck, ago(100), { KM: '100000' });
    await baseline(org, oil, digger, ago(60), { HOURS: '4000' });
    await read(org, truck, 'KM', 90, '101000');
    await read(org, truck, 'KM', 0, '110000');
    await read(org, digger, 'HOURS', 30, '4110.5');
    await read(org, digger, 'HOURS', 0, '4260.5');
    const { today, dues: found, assetsWithoutPlan } = await dues(org);
    expect([today, assetsWithoutPlan]).toEqual([ago(0), 0]);
    expect(found).toMatchObject([
      { asset: { id: digger.id }, plan: { id: oil, own: false }, state: 'DUE', deciding: 'HOURS', projected: true },
      { asset: { id: truck.id }, plan: { id: service }, state: 'UPCOMING', deciding: 'KM', dueOn: ago(-100), projected: true, workOrder: null },
    ]);
    expect(found[0]?.criteria[0]).toMatchObject({ dueValue: '4250', remaining: '-10.5', usage: { perDay: '5' } });
    expect(found[1]?.criteria[0]).toMatchObject({ dueValue: '120000', remaining: '10000', current: { on: ago(0), value: '110000' } });
    expect(found[1]?.lastService).toEqual({ doneOn: ago(100), declared: true, workOrder: null });
  });

  it('sans dernier entretien connu, ou sans relevé : à compléter, jamais zéro ; une déclaration fausse se retire', async () => {
    const org = await client();
    const truck = await machine(org);
    const service = await plan(org, { classId: truck.classId });
    const first = async () => (await dues(org)).dues[0];
    expect(await first()).toMatchObject({ state: 'UNKNOWN', dueOn: null, lastService: null, criteria: [{ missing: 'NO_BASELINE' }] });
    await baseline(org, service, truck, ago(30));
    expect(await first()).toMatchObject({ state: 'UNKNOWN', criteria: [{ missing: 'NO_BASELINE_METER' }] });
    await baseline(org, service, truck, ago(30), { KM: '50000' });
    expect(await first()).toMatchObject({ state: 'UNKNOWN', criteria: [{ missing: 'NO_READING', dueValue: '70000' }] });
    // Un relevé en quarantaine n'est pas une donnée.
    await read(org, truck, 'KM', 1, '990000', 'QUARANTINED');
    expect(await first()).toMatchObject({ criteria: [{ missing: 'NO_READING' }] });
    await read(org, truck, 'KM', 0, '69000');
    expect(await first()).toMatchObject({ state: 'SOON', criteria: [{ remaining: '1000' }] });
    await baseline(org, service, truck, null);
    expect(await first()).toMatchObject({ state: 'UNKNOWN', lastService: null });
  });

  it('l’usage se mesure sur les relevés des derniers jours réglés ; sans eux, depuis le relevé d’avant', async () => {
    const org = await client();
    const truck = await machine(org);
    await read(org, truck, 'KM', 400, '1000');
    await read(org, truck, 'KM', 200, '2000');
    await read(org, truck, 'KM', 0, '4000');
    const since = async () => (await as(org, (t, caller) => listMeteredAssets(t, caller, { usageDays: 90 })))[0]?.meters;
    expect(await since()).toEqual([{ kind: 'KM', last: { on: ago(0), value: '4000' }, since: { on: ago(200), value: '2000' } }]);
    await read(org, truck, 'KM', 90, '3000');
    await read(org, truck, 'KM', 10, '3900');
    expect(await since()).toMatchObject([{ since: { on: ago(90), value: '3000' } }]);
  });

  it('aucune durée n’est supposée : sans réglage, l’usage part du dernier entretien ; le client donne la sienne', async () => {
    const [org, other] = [await client(), await client()];
    const truck = await machine(org);
    const id = await plan(org, { classId: truck.classId });
    await read(org, truck, 'KM', 60, '94000');
    await baseline(org, id, truck, ago(50), { KM: '100000' });
    const setting = (who?: Member) => as(org, serviceUsageDays, who);
    const first = async () =>
      (await as(org, async (t, caller) => serviceDuesOf(t, await listMeteredAssets(t, caller, { usageDays: await serviceUsageDays(t) })))).dues[0];
    expect(await setting()).toBeNull();
    expect((await first())?.criteria[0]).toMatchObject({ missing: 'NO_READING', usage: null });
    await read(org, truck, 'KM', 0, '105000');
    expect((await first())?.criteria[0]).toMatchObject({ usage: { perDay: '100', from: ago(50), to: ago(0) } });
    await as(org, (t, caller) => changeServiceSetting(t, caller, 30));
    await as(org, (t, caller) => changeServiceSetting(t, caller, 60));
    expect(await setting()).toBe(60);
    expect((await first())?.criteria[0]).toMatchObject({ usage: { from: ago(60), to: ago(0) } });
    expect(await as(other, readServiceSetting)).toBeNull();
    const local = await colleague(org, 'FLEET_MANAGER', truck.site);
    expect(await refusal(() => as(org, (t, caller) => changeServiceSetting(t, caller, 10), local))).toBe('refusé');
    expect(await refusal(() => as(org, (t, caller) => changeServiceSetting(t, caller, 0)))).toBe('service_setting_usage_days_check');
  });

  it('le plan d’un actif s’ajoute à ceux de sa classe, ou en remplace un ; retiré, celui de la classe revient', async () => {
    const org = await client();
    const truck = await machine(org);
    const twin = await machine(org, ['KM'], truck);
    const shared = await plan(org, { classId: truck.classId });
    const extra = await plan(org, { assetId: truck.id, name: 'Hayon' }, [days]);
    const harsh = await plan(org, { assetId: truck.id, replacesId: shared, name: 'Vidange, piste' }, [{ ...km, interval: '10000' }]);
    const applied = async () => {
      const found = (await dues(org)).dues;
      return [truck, twin].map(({ id }) => found.filter((one) => one.asset.id === id).map((one) => one.plan.id).sort());
    };
    expect(await applied()).toEqual([[extra, harsh].sort(), [shared]]);
    expect(await refusal(() => baseline(org, shared, truck, ago(1)))).toBe('maintenance.plan_not_applied');
    expect(await refusal(() => baseline(org, extra, twin, ago(1)))).toBe('maintenance.plan_not_applied');
    expect(await refusal(() => propose(org, twin, [harsh]))).toBe('maintenance.plan_not_applied');
    expect(await refusal(() => plan(org, { assetId: truck.id, replacesId: shared, name: 'Encore' }))).toBe('maintenance.plan_replaces');
    expect(await refusal(() => plan(org, { assetId: truck.id, replacesId: extra, name: 'Encore' }))).toBe('maintenance.plan_replaces');
    await as(org, (t, caller) => retireServicePlan(t, caller, harsh));
    expect(await applied()).toEqual([[extra, shared].sort(), [shared]]);
    // Il se déclare et se commande de nouveau, pas seulement à l'écran ; le nom du plan retiré est libre.
    expect(await refusal(() => baseline(org, shared, truck, ago(1)))).toBe('accepté');
    expect(await refusal(() => propose(org, truck, [shared]))).toBe('accepté');
    const former = await plan(org, { classId: truck.classId, name: 'Ancien' });
    await as(org, (t, caller) => retireServicePlan(t, caller, former));
    expect(await refusal(() => plan(org, { assetId: truck.id, replacesId: former, name: 'Suite' }))).toBe('maintenance.plan_replaces');
    const again = await plan(org, { classId: truck.classId, name: 'Ancien' });
    await as(org, (t, caller) => retireServicePlan(t, caller, again));
    const { items } = await plans(org);
    expect(items.map((one) => [one.id, one.asset?.id ?? null, one.canManage])).toEqual([[extra, truck.id, true], [shared, null, true]]);
  });

  it('un actif sorti ou en brouillon n’a pas d’échéance ; un équipement sans plan se compte', async () => {
    const org = await client();
    const [truck, alone] = [await machine(org), await machine(org)];
    const twin = await machine(org, ['KM'], truck);
    await plan(org, { classId: truck.classId });
    expect((await dues(org)).assetsWithoutPlan).toBe(1);
    await raw("UPDATE assets.asset SET lifecycle = 'DRAFT', activated_at = NULL WHERE id = $1", [twin.id]);
    await raw("UPDATE assets.asset SET lifecycle = 'RETIRED', retired_at = now() WHERE id = $1", [alone.id]);
    const { dues: found, assetsWithoutPlan } = await dues(org);
    expect([found.map((one) => one.asset.id), assetsWithoutPlan]).toEqual([[truck.id], 0]);
    expect(await refusal(() => plan(org, { assetId: alone.id }))).toBe('maintenance.asset_retired');
    expect(await refusal(() => baseline(org, (found[0]?.plan.id ?? '') as ServicePlanId, alone, ago(1)))).toBe('maintenance.asset_retired');
  });
});

describe('plans', () => {
  it('une version de plus vaut depuis le dernier entretien, et l’ancienne reste écrite', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await plan(org, { classId: truck.classId });
    await baseline(org, id, truck, ago(10), { KM: '100000' });
    await read(org, truck, 'KM', 0, '103000');
    const revise = (version: number, criteria: PlanCriterion[], who?: Member) =>
      as(org, (t, caller) => reviseServicePlan(t, caller, { planId: id, version, name: 'Vidange courte', work: 'Vidange', systemCode: null, criteria }), who);
    await revise(1, [{ ...km, interval: '5000', notice: '500' }, days]);
    expect((await dues(org)).dues[0]).toMatchObject({ plan: { name: 'Vidange courte', systemCode: null }, criteria: [{ dueValue: '105000' }, { kind: 'DAYS' }] });
    // Lue avant la modification d'un autre : la seconde écriture ne l'efface pas en silence.
    expect(await refusal(() => revise(1, [km]))).toBe('maintenance.plan_changed');
    expect((await plans(org)).items).toMatchObject([{ version: 2, changedBy: 'Personne fictive', criteria: [{ interval: '5000' }, { kind: 'DAYS' }] }]);
    const { rows } = await admin.query('SELECT plan_version, kind FROM maintenance.service_plan_criterion WHERE plan_id = $1 ORDER BY 1, 2', [id]);
    expect(rows).toEqual([
      { plan_version: 1, kind: 'KM' },
      { plan_version: 2, kind: 'DAYS' },
      { plan_version: 2, kind: 'KM' },
    ]);
    await as(org, (t, caller) => retireServicePlan(t, caller, id));
    expect(await refusal(() => revise(2, [km]))).toBe('maintenance.plan_retired');
    expect(await refusal(() => as(org, (t, caller) => retireServicePlan(t, caller, id)))).toBe('maintenance.plan_retired');
    expect((await dues(org)).dues).toEqual([]);
  });

  it('refuse une cible, un nom, un critère ou un compteur qui n’ont pas de sens', async () => {
    const org = await client();
    const truck = await machine(org);
    const to = { classId: truck.classId };
    expect(await refusal(() => plan(org, {}))).toBe('maintenance.plan_target');
    expect(await refusal(() => plan(org, { ...to, assetId: truck.id }))).toBe('maintenance.plan_target');
    expect(await refusal(() => plan(org, to, []))).toBe('maintenance.plan_criteria');
    expect(await refusal(() => plan(org, to, [km, km]))).toBe('maintenance.plan_criteria');
    expect(await refusal(() => plan(org, to, [hours]))).toBe('maintenance.plan_meter');
    expect(await refusal(() => plan(org, { ...to, systemCode: 'INCONNU' }))).toBe('maintenance.system_unknown');
    for (const wrong of [
      { ...km, interval: '0' }, { ...km, notice: '20000' }, { ...km, tolerance: '20000' }, { ...km, interval: '-1' }, { ...km, notice: '' },
      { ...days, interval: '30.5' }, { ...days, notice: '1.5' }, { ...days, tolerance: '1.5' }, { ...days, interval: '36501' },
    ]) {
      expect(await refusal(() => plan(org, to, [wrong])), JSON.stringify(wrong)).toBe('maintenance.plan_margins');
    }
    expect(await refusal(() => plan(org, to))).toBe('accepté');
    expect(await refusal(() => plan(org, { ...to, name: ' VIDANGE ' }))).toBe('maintenance.plan_name_used');
    await raw("UPDATE packs.taxonomy_item SET retired_at = now() WHERE code = 'COOLING'", []);
    expect(await refusal(() => plan(org, { ...to, name: 'Froid', systemCode: 'COOLING' }))).toBe('maintenance.system_unknown');
    await raw("UPDATE packs.taxonomy_item SET retired_at = NULL WHERE code = 'COOLING'", []);
    // Le même nom sur une autre cible ne se confond pas.
    expect(await refusal(() => plan(org, { assetId: truck.id }))).toBe('accepté');
  });

  it('un entretien déclaré : ni futur, ni avant celui qu’un ordre prouve, ni compteur illisible', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await plan(org, { classId: truck.classId }, [km, days]);
    expect(await refusal(() => baseline(org, id, truck, ago(-1)))).toBe('maintenance.date_future');
    expect(await refusal(() => baseline(org, id, truck, '2026-02-30'))).toBe('maintenance.date_invalid');
    expect(await refusal(() => baseline(org, id, truck, null, { KM: '1' }))).toBe('maintenance.date_invalid');
    expect(await refusal(() => baseline(org, id, truck, ago(1), { KM: '12,5' }))).toBe('maintenance.meter_value_invalid');
    const { workOrderId } = await propose(org, truck, [id]);
    await complete(org, workOrderId);
    expect(await refusal(() => baseline(org, id, truck, ago(1)))).toBe('maintenance.baseline_before_order');
    expect(await refusal(() => baseline(org, id, truck, null))).toBe('maintenance.baseline_proven');
    // Le compteur oublié au moment de l'ordre se complète, au même jour.
    expect((await dues(org)).dues[0]?.criteria[0]).toMatchObject({ missing: 'NO_BASELINE_METER' });
    expect(await refusal(() => baseline(org, id, truck, ago(0), { KM: '30000' }))).toBe('accepté');
    expect((await dues(org)).dues[0]).toMatchObject({ state: 'UPCOMING', criteria: [{ dueValue: '50000' }, {}] });
  });
});

describe('ordre qui traite l’entretien', () => {
  it('la clôture garde l’échéance traitée et repart du compteur lu pendant l’ordre', async () => {
    const org = await client();
    const digger = await machine(org, ['KM', 'HOURS']);
    const oil = await plan(org, { classId: digger.classId }, [hours, days]);
    const grease = await plan(org, { classId: digger.classId, name: 'Graissage' }, [{ ...hours, interval: '50', notice: '5', tolerance: '5' }]);
    await baseline(org, oil, digger, ago(100), { HOURS: '1000' });
    await baseline(org, grease, digger, ago(40), { HOURS: '1180' });
    await read(org, digger, 'HOURS', 50, '1150');
    await read(org, digger, 'HOURS', 3, '1235');
    const { workOrderId, number } = await propose(org, digger, [oil, grease]);
    expect((await dues(org)).dues.map((one) => [one.plan.id, one.state, one.workOrder])).toEqual([
      [grease, 'DUE', { id: workOrderId, number, status: 'PROPOSED' }],
      [oil, 'SOON', { id: workOrderId, number, status: 'PROPOSED' }],
    ]);
    expect(await refusal(() => propose(org, digger, [oil]))).toBe('maintenance.service_ordered');
    await complete(org, workOrderId, () => read(org, digger, 'HOURS', 0, '1240'));
    const after = (await dues(org)).dues;
    expect(after.map((one) => [one.plan.id, one.state, one.workOrder, one.criteria[0]?.dueValue])).toEqual([
      [grease, 'UPCOMING', null, '1290'],
      [oil, 'UPCOMING', null, '1490'],
    ]);
    expect(after[0]?.lastService).toEqual({ doneOn: ago(0), declared: false, workOrder: { id: workOrderId, number } });
    // 1 240 h : dans la tolérance des 250 h (1 275), au-delà de celle des 50 h (1 235).
    const history = await as(org, (t, caller) => listCompletedServices(t, caller, digger.id, { limit: 10 }));
    expect(history.map((one) => [one.planId, one.withinTolerance, one.meters])).toEqual([
      [grease, false, [{ kind: 'HOURS', on: ago(0), value: '1240' }]],
      [oil, true, [{ kind: 'HOURS', on: ago(0), value: '1240' }]],
    ]);
    const { rows } = await admin.query(
      `SELECT kind, plan_version, trim_scale(reference_value)::text AS reference, trim_scale(done_value)::text AS done, done_exact, within_tolerance
       FROM maintenance.due_item WHERE plan_id = $1 ORDER BY kind`,
      [oil],
    );
    expect(rows).toEqual([
      { kind: 'DAYS', plan_version: 1, reference: null, done: null, done_exact: true, within_tolerance: true },
      { kind: 'HOURS', plan_version: 1, reference: '1000', done: '1240', done_exact: true, within_tolerance: true },
    ]);
    // L'entretien suivant se commande de nouveau.
    expect(await refusal(() => propose(org, digger, [oil]))).toBe('accepté');
  });

  it('un compteur lu avant l’ordre prouve un dépassement, jamais le respect de la tolérance', async () => {
    const org = await client();
    const [kept, late] = [await machine(org), await machine(org)];
    for (const [truck, value] of [[kept, '19000'], [late, '22000']] as const) {
      const id = await plan(org, { classId: truck.classId });
      await baseline(org, id, truck, ago(100), { KM: '0' });
      await read(org, truck, 'KM', 5, value);
      await complete(org, (await propose(org, truck, [id])).workOrderId);
    }
    const outcome = async (truck: Machine) =>
      (await as(org, (t, caller) => listCompletedServices(t, caller, truck.id, { limit: 10 }))).map((one) => [one.withinTolerance, one.meters]);
    expect(await outcome(kept)).toEqual([[null, [{ kind: 'KM', on: ago(5), value: '19000' }]]]);
    expect(await outcome(late)).toEqual([[false, [{ kind: 'KM', on: ago(5), value: '22000' }]]]);
  });

  it('un relevé d’avant l’entretien précédent ne sert pas de compteur ; une première fois n’a pas d’échéance à juger', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await plan(org, { classId: truck.classId });
    await read(org, truck, 'KM', 50, '10000');
    await baseline(org, id, truck, ago(20), { KM: '15000' });
    await complete(org, (await propose(org, truck, [id])).workOrderId);
    const [due] = (await dues(org)).dues;
    expect(due).toMatchObject({ state: 'UNKNOWN', lastService: { doneOn: ago(0) }, criteria: [{ missing: 'NO_BASELINE_METER' }] });
    const other = await machine(org);
    const first = await plan(org, { classId: other.classId });
    await complete(org, (await propose(org, other, [first])).workOrderId);
    const count = await admin.query<{ count: string }>('SELECT count(*) FROM maintenance.due_item WHERE plan_id = $1', [first]);
    expect(count.rows[0]?.count).toBe('0');
  });

  it('annulé, l’ordre libère l’entretien ; un ordre correctif n’en traite aucun ; un plan retiré se termine', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await plan(org, { classId: truck.classId }, [days]);
    await baseline(org, id, truck, ago(10));
    expect(await refusal(() => propose(org, truck, [id], 'CORRECTIVE'))).toBe('maintenance.service_order_kind');
    const { workOrderId } = await propose(org, truck, [id]);
    expect(await as(org, (t, caller) => readWorkOrder(t, caller, workOrderId))).toMatchObject({
      services: [{ planId: id, name: 'Vidange', work: 'Vidange et filtres', kinds: ['DAYS'] }],
    });
    await as(org, (t, caller) => moveWorkOrder(t, caller, { workOrderId, to: 'CANCELLED', reason: 'Reporté' }));
    expect((await dues(org)).dues[0]).toMatchObject({ workOrder: null, lastService: { doneOn: ago(10) } });
    const again = await propose(org, truck, [id]);
    await as(org, (t, caller) => retireServicePlan(t, caller, id));
    expect(await refusal(() => propose(org, truck, [id]))).toBe('maintenance.plan_not_applied');
    await complete(org, again.workOrderId);
    expect(await as(org, (t, caller) => listCompletedServices(t, caller, truck.id, { limit: 10 }))).toMatchObject([{ planId: id, withinTolerance: true }]);
  });

  it('deux ordres simultanés pour le même entretien : un seul passe', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await plan(org, { classId: truck.classId });
    const results = await Promise.all([1, 2].map(() => refusal(() => propose(org, truck, [id]))));
    expect(results.sort()).toEqual(['accepté', 'maintenance.service_ordered']);
  });
});

describe('un ordre signé est une preuve', () => {
  const all: MeterKind[] = ['KM', 'HOURS', 'CYCLES'];
  const every = (value: string) => Object.fromEntries(all.map((kind) => [kind, value]));
  const everyCriterion: PlanCriterion[] = [...all.map((kind) => ({ ...km, kind })), days];
  const first = async (org: Client) => (await dues(org)).dues[0];
  const references = async (org: Client) => ((await first(org))?.criteria ?? []).slice(0, 3).map(({ reference }) => reference && [reference.on, reference.value]);
  /** Une machine à trois compteurs, avec un plan qui les suit tous. */
  const threeMeters = async () => {
    const org = await client();
    const truck = await machine(org, all);
    const id = await plan(org, { classId: truck.classId }, everyCriterion);
    const readAll = async (day: number, value: string) => {
      for (const kind of all) await read(org, truck, kind, day, value);
    };
    const sign = async (during?: () => Promise<void>) => complete(org, (await propose(org, truck, [id])).workOrderId, during);
    return { org, truck, id, readAll, sign };
  };
  /** Le dernier ordre a eu lieu tant de jours plus tôt. */
  const age = async (id: ServicePlanId, by: number) => {
    await raw(
      `UPDATE maintenance.service_baseline SET done_on = done_on - $2::int, created_at = created_at - $2::int * interval '1 day'
       WHERE plan_id = $1 AND source = 'WORK_ORDER'`,
      [id, by],
    );
  };

  it('deux ordres de suite sans relevé entre eux : le second ne reprend pas le compteur du premier', async () => {
    const { org, id, readAll, sign } = await threeMeters();
    await readAll(60, '119000');
    await sign();
    expect(await references(org)).toEqual(all.map(() => [ago(60), '119000']));
    await age(id, 50);
    await sign();
    expect(await references(org)).toEqual([null, null, null]);
    expect((await first(org))?.criteria.slice(0, 3).map(({ missing }) => missing)).toEqual(all.map(() => 'NO_BASELINE_METER'));
    const { rows } = await admin.query<{ kind: string; done: string | null }>(
      `SELECT kind, done_value AS done FROM maintenance.due_item WHERE plan_id = $1 AND kind <> 'DAYS' ORDER BY kind`,
      [id],
    );
    expect(rows.map(({ done }) => done)).toEqual([null, null, null]);
  });

  it('ni un relevé daté d’après la signature, ni un compteur en baisse ; le même jour, un relevé plus grand compte', async () => {
    for (const [day, value, kept] of [
      [-1, '16000', null],
      [10, '9000', null],
      [20, '15000', null],
      [20, '15100', '15100'],
      [19, '15000', '15000'],
    ] as const) {
      const { org, truck, id, readAll, sign } = await threeMeters();
      await baseline(org, id, truck, ago(20), every('15000'));
      await readAll(day, value);
      await sign();
      const { rows } = await admin.query<{ km: string | null; hours: string | null; cycles: string | null }>(
        `SELECT trim_scale(km_value)::text AS km, trim_scale(hours_value)::text AS hours, trim_scale(cycles_value)::text AS cycles
         FROM maintenance.service_baseline WHERE plan_id = $1 AND source = 'WORK_ORDER'`,
        [id],
      );
      expect(rows, `${value}, ${String(day)} jours`).toEqual([{ km: kept, hours: kept, cycles: kept }]);
    }
  });

  it('un critère sans compteur de départ n’a pas d’échéance à juger', async () => {
    const { org, truck, id, sign } = await threeMeters();
    await baseline(org, id, truck, ago(20), { HOURS: '10' });
    await sign();
    const { rows } = await admin.query('SELECT kind FROM maintenance.due_item WHERE plan_id = $1 ORDER BY kind', [id]);
    expect(rows).toEqual([{ kind: 'DAYS' }, { kind: 'HOURS' }]);
  });

  it('une déclaration fausse écrite après un ordre se retire : l’entretien signé revient', async () => {
    const { org, truck, id, readAll, sign } = await threeMeters();
    await sign(() => readAll(0, '119000'));
    await raw('UPDATE maintenance.service_baseline SET km_on = $2, hours_on = $2, cycles_on = $2 WHERE plan_id = $1', [id, ago(50)]);
    await age(id, 50);
    const proven = await first(org);
    expect(proven).toMatchObject({ lastService: { doneOn: ago(50), declared: false, workOrder: { number: 1 } } });
    await baseline(org, id, truck, ago(1), every('500000'));
    expect((await first(org))?.lastService).toEqual({ doneOn: ago(1), declared: true, workOrder: null });
    await baseline(org, id, truck, null);
    expect(await first(org)).toEqual(proven);
    expect(await refusal(() => baseline(org, id, truck, null))).toBe('maintenance.baseline_proven');
  });

  it('au jour de l’ordre, une déclaration complète ses compteurs et ne remplace pas ceux qu’il a lus', async () => {
    const { org, truck, id, readAll, sign } = await threeMeters();
    await sign(() => readAll(0, '119000'));
    for (const kind of all) {
      expect(await refusal(() => baseline(org, id, truck, ago(0), { [kind]: '180000' })), kind).toBe('maintenance.baseline_proven');
      expect(await refusal(() => baseline(org, id, truck, ago(0), { [kind]: '119000' })), kind).toBe('accepté');
    }
    await baseline(org, id, truck, ago(0));
    expect(await references(org)).toEqual(all.map(() => [ago(0), '119000']));
    expect((await first(org))?.lastService).toMatchObject({ doneOn: ago(0), declared: true, workOrder: { number: 1 } });
    // Un relevé valide du même jour corrige ce que l'ordre avait lu.
    await readAll(0, '119400');
    for (const kind of all) expect(await refusal(() => baseline(org, id, truck, ago(0), { [kind]: '119400' })), kind).toBe('accepté');
    await baseline(org, id, truck, null);
    expect((await first(org))?.lastService).toMatchObject({ declared: false });
    expect(await references(org)).toEqual(all.map(() => [ago(0), '119000']));
  });

  it('un compteur lu avant le jour de l’ordre se précise à la hausse seulement', async () => {
    const { org, truck, id, readAll, sign } = await threeMeters();
    await readAll(5, '118000');
    await sign();
    expect(await refusal(() => baseline(org, id, truck, ago(0), { KM: '117000' }))).toBe('maintenance.baseline_proven');
    await baseline(org, id, truck, ago(0), { KM: '118700' });
    expect(await references(org)).toEqual([[ago(0), '118700'], [ago(5), '118000'], [ago(5), '118000']]);
  });

  it('un plan modifié ensuite ne réécrit ni l’ordre, ni l’historique', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await plan(org, { classId: truck.classId }, [days]);
    const { workOrderId } = await propose(org, truck, [id]);
    await as(org, (t, caller) =>
      reviseServicePlan(t, caller, { planId: id, version: 1, name: 'Pneus', work: 'Changer les pneus', systemCode: null, criteria: [km] }));
    const written = async () => (await as(org, (t, caller) => readWorkOrder(t, caller, workOrderId))).services;
    expect(await written()).toEqual([{ planId: id, name: 'Vidange', work: 'Vidange et filtres', kinds: ['DAYS'] }]);
    await complete(org, workOrderId);
    expect(await written()).toEqual([{ planId: id, name: 'Vidange', work: 'Vidange et filtres', kinds: ['DAYS'] }]);
    expect(await as(org, (t, caller) => listCompletedServices(t, caller, truck.id, { limit: 10 }))).toMatchObject([{ planName: 'Vidange' }]);
    expect((await dues(org)).dues[0]).toMatchObject({ plan: { name: 'Pneus' }, lastService: { workOrder: { id: workOrderId } } });
  });
});

describe('droits et isolation', () => {
  it('lire le nom de qui a écrit un plan ou le réglage s’inscrit au carnet, pas lire ses propres écrits', async () => {
    const org = await client();
    const truck = await machine(org);
    await plan(org, { classId: truck.classId });
    await as(org, (t, caller) => changeServiceSetting(t, caller, 30));
    const reader = await colleague(org, 'FLEET_MANAGER', null);
    const seen = async () =>
      (await admin.query<{ subject: string }>("SELECT subject_id AS subject FROM privacy.processing_activity_log WHERE tenant_id = $1 AND purpose = 'service_plan_follow_up'", [org.tenant])).rows;
    await plans(org);
    await dues(org, reader);
    expect(await as(org, countServicePlans, reader)).toBe(1);
    expect(await seen()).toEqual([]);
    await plans(org, reader);
    expect(await seen()).toEqual([{ subject: org.member.id }]);
    expect(await as(org, readServiceSetting, reader)).toMatchObject({ usageDays: 30, changedBy: 'Personne fictive' });
    expect(await seen()).toHaveLength(2);
  });

  it('écrire un plan revient au parc et à l’atelier ; celui d’une classe demande le droit sur tout le client', async () => {
    const { rows } = await admin.query<{ role_code: string }>(
      "SELECT role_code FROM iam.role_permission WHERE permission_code = 'service_plan.manage' ORDER BY 1",
    );
    expect(rows.map(({ role_code }) => role_code)).toEqual(['FLEET_MANAGER', 'TENANT_ADMIN', 'WORKSHOP_MANAGER']);
    const org = await client();
    const [mine, elsewhere] = [await machine(org), await machine(org)];
    const local = await colleague(org, 'FLEET_MANAGER', mine.site);
    const technician = await colleague(org, 'TECHNICIAN', null);
    const shared = await plan(org, { classId: mine.classId });
    const away = await plan(org, { assetId: elsewhere.id });
    expect(await refusal(() => plan(org, { classId: mine.classId, name: 'B' }, [km], local))).toBe('refusé');
    expect(await refusal(() => plan(org, { assetId: elsewhere.id, name: 'B' }, [km], local))).toBe('refusé');
    expect(await refusal(() => plan(org, { assetId: mine.id, name: 'B' }, [km], technician))).toBe('refusé');
    expect(await refusal(() => as(org, (t, caller) => retireServicePlan(t, caller, shared), local))).toBe('refusé');
    expect(await refusal(() => baseline(org, away, elsewhere, ago(1), {}, local))).toBe('refusé');
    expect(await refusal(() => baseline(org, shared, mine, ago(1), {}, local))).toBe('accepté');
    const own = await plan(org, { assetId: mine.id, name: 'B' }, [km], local);
    // Il lit les plans de classe et ceux de son site ; il ne modifie que ceux de son site.
    const seen = await plans(org, local);
    expect(seen.canManageClasses).toBe(false);
    expect(seen.items.map((one) => [one.id, one.canManage])).toEqual([[own, true], [shared, false]]);
    expect(new Set((await dues(org, local)).dues.map((one) => one.asset.id))).toEqual(new Set([mine.id]));
    const outsider = await make.member(org.tenant);
    expect(await refusal(() => plans(org, outsider))).toBe('refusé');
  });

  it('rien d’un client n’entre chez l’autre', async () => {
    const [org, other] = [await client(), await client()];
    const [mine, foreign] = [await machine(org), await machine(other)];
    const [own, theirs] = [await plan(org, { classId: mine.classId }), await plan(other, { classId: foreign.classId })];
    await baseline(other, theirs, foreign, ago(3), { KM: '5' });
    expect((await dues(org)).dues.map((one) => one.plan.id)).toEqual([own]);
    expect((await plans(org)).items.map((one) => one.id)).toEqual([own]);
    expect(await refusal(() => plan(org, { classId: foreign.classId }))).toBe('refusé');
    expect(await refusal(() => plan(org, { assetId: foreign.id }))).toBe('refusé');
    expect(await refusal(() => plan(org, { assetId: mine.id, replacesId: theirs }))).toBe('maintenance.plan_replaces');
    expect(await refusal(() => baseline(org, theirs, mine, ago(1)))).toBe('maintenance.plan_not_applied');
    expect(await refusal(() => baseline(org, theirs, foreign, ago(1)))).toBe('refusé');
    expect(await refusal(() => propose(org, mine, [theirs]))).toBe('maintenance.plan_not_applied');
    expect(await refusal(() => as(org, (t, caller) => retireServicePlan(t, caller, theirs)))).toBe('refusé');
    expect(await as(org, (t, caller) => listCompletedServices(t, caller, foreign.id, { limit: 10 }))).toEqual([]);
  });
});

describe('règles tenues par la base, en SQL direct', () => {
  const direct = (org: Client, text: string, values: unknown[], settings: Record<string, string> = {}) =>
    refusal(() =>
      inTenant(app, org.tenant, async () => {
        for (const [name, value] of Object.entries(settings)) await app.query('SELECT set_config($1, $2, true)', [name, value]);
        await app.query(text, values);
      }),
    );
  const put = (org: Client, table: string, row: Record<string, unknown>, settings?: Record<string, string>) => {
    const given = { tenant_id: org.tenant, ...row };
    const names = Object.keys(given);
    return direct(
      org,
      `INSERT INTO maintenance.${table} (${names.join(', ')}) VALUES (${names.map((_, i) => `$${String(i + 1)}`).join(', ')})`,
      Object.values(given),
      settings,
    );
  };
  const actor = (kind: string, id: string) => ({ 'app.actor_kind': kind, 'app.actor_id': id });

  it('auteur, support, dates et versions viennent de la base ; rien ne s’efface', async () => {
    const org = await client();
    const truck = await machine(org);
    const someone = await make.member(org.tenant);
    const id = await plan(org, { classId: truck.classId });
    const [me, support] = [actor('MEMBER', org.member.id), actor('SUPPORT', org.member.id)];
    const row = { class_id: truck.classId, name: 'Autre', work: 'Travail', created_by: org.member.id, changed_by: org.member.id };
    expect(await put(org, 'service_plan', { ...row, created_by: someone.id }, me)).toBe('23514 service_plan_actor');
    expect(await put(org, 'service_plan', row, support)).toBe('23514 service_plan_support');
    expect(await put(org, 'service_plan', { ...row, version: 4 })).toBe('42501');
    expect(await put(org, 'service_plan', { ...row, asset_id: truck.id })).toBe('23514 service_plan_target_check');
    expect(await put(org, 'service_plan', { ...row, replaces_id: id })).toBe('23514 service_plan_replaces_check');
    const change = (set: string, values: unknown[], settings = me) =>
      direct(org, `UPDATE maintenance.service_plan SET ${set} WHERE id = $1`, [id, ...values], settings);
    expect(await change('changed_by = $2', [someone.id])).toBe('23514 service_plan_actor');
    expect(await change("name = 'x'", [], support)).toBe('23514 service_plan_support');
    expect(await change('class_id = NULL', [])).toBe('42501');
    expect(await put(org, 'service_plan_criterion', { plan_id: id, ...{ kind: 'DAYS', interval_value: '9', notice: '1', tolerance: '1' } }, support))
      .toBe('23514 service_plan_criterion_support');
    expect(await put(org, 'service_plan_criterion', { plan_id: id, plan_version: 9, kind: 'DAYS', interval_value: '9', notice: '1', tolerance: '1' }))
      .toBe('42501');
    const last = { plan_id: id, asset_id: truck.id, done_on: ago(1), created_by: org.member.id };
    expect(await put(org, 'service_baseline', last, support)).toBe('23514 service_baseline_support');
    expect(await put(org, 'service_baseline', { ...last, created_by: someone.id }, me)).toBe('23514 service_baseline_actor');
    expect(await put(org, 'service_baseline', { ...last, km_value: '5' })).toBe('23514 service_baseline_meters_check');
    expect(await put(org, 'service_baseline', { ...last, km_value: '5', km_on: ago(0) })).toBe('23514 service_baseline_meters_check');
    expect(await put(org, 'service_baseline', { ...last, done_on: null, km_value: '5', km_on: ago(3) })).toBe('23514 service_baseline_meters_check');
    expect(await put(org, 'service_baseline', { ...last, km_value: '-5', km_on: ago(1) })).toBe('23514 service_baseline_km_value_check');
    for (const meter of ['hours', 'cycles']) {
      expect(await put(org, 'service_baseline', { ...last, [`${meter}_value`]: '5' }), meter).toBe('23514 service_baseline_meters_check');
      expect(await put(org, 'service_baseline', { ...last, [`${meter}_on`]: ago(1) }), meter).toBe('23514 service_baseline_meters_check');
    }
    expect(await put(org, 'service_baseline', { ...last, done_on: '1899-12-31' })).toBe('23514 service_baseline_done_on_check');
    const days60 = { usage_days: 60, created_by: org.member.id };
    expect(await put(org, 'service_setting', days60, support)).toBe('23514 service_setting_support');
    expect(await put(org, 'service_setting', { ...days60, created_by: someone.id }, me)).toBe('23514 service_setting_actor');
    expect(await put(org, 'service_setting', { ...days60, usage_days: 3651 })).toBe('23514 service_setting_usage_days_check');
    // Le propriétaire des tables a tous les droits de colonne : les déclencheurs tiennent quand même.
    const asOwner = (text: string, values: unknown[]) => refusal(() => inTenant(owner, org.tenant, () => owner.query(text, values)));
    const insertPlan = (column: string, value: string, name = 'Autre') =>
      asOwner(
        `INSERT INTO maintenance.service_plan (tenant_id, class_id, name, work, created_by, changed_by, ${column}) VALUES ($1, $2, $3, 'Travail', $4, $4, $5)`,
        [org.tenant, truck.classId, name, org.member.id, value],
      );
    expect(await insertPlan('version', '4')).toBe('23514 service_plan_new');
    expect(await insertPlan('retired_at', '2020-01-01')).toBe('23514 service_plan_new');
    expect(await insertPlan('created_at', '2020-01-01', 'Daté')).toBe('accepté');
    expect(await insertPlan('changed_at', '2020-01-01', 'Changé')).toBe('accepté');
    const otherClass = await make.assetClass(org.tenant, ['KM']);
    expect(await asOwner('UPDATE maintenance.service_plan SET class_id = $2 WHERE id = $1', [id, otherClass])).toBe('23514 service_plan_fixed');
    expect(await asOwner('UPDATE maintenance.service_plan SET created_at = $2 WHERE id = $1', [id, '2020-01-01'])).toBe('23514 service_plan_fixed');
    await asOwner(
      "INSERT INTO maintenance.service_baseline (tenant_id, plan_id, asset_id, done_on, created_by, created_at) VALUES ($1, $2, $3, $4, $5, '2020-01-01')",
      [org.tenant, id, truck.id, ago(1), org.member.id],
    );
    await asOwner("INSERT INTO maintenance.service_setting (tenant_id, usage_days, created_by, created_at) VALUES ($1, 9, $2, '2020-01-01')", [org.tenant, org.member.id]);
    const old = await admin.query(
      `SELECT FROM maintenance.service_plan WHERE tenant_id = $1 AND least(created_at, changed_at) < '2021-01-01'
       UNION ALL SELECT FROM maintenance.service_baseline WHERE tenant_id = $1 AND created_at < '2021-01-01'
       UNION ALL SELECT FROM maintenance.service_setting WHERE tenant_id = $1 AND created_at < '2021-01-01'`,
      [org.tenant],
    );
    expect(old.rowCount).toBe(0);
    expect(await change("work = 'Autre travail'", [])).toBe('accepté');
    const changed = await admin.query<{ later: boolean }>('SELECT changed_at > created_at AS later FROM maintenance.service_plan WHERE id = $1', [id]);
    expect(changed.rows).toEqual([{ later: true }]);
    expect(await change('retired_at = $2', ['2020-01-01'])).toBe('accepté');
    const { rows } = await admin.query<{ recent: boolean; version: number }>(
      "SELECT retired_at > now() - interval '1 minute' AS recent, version FROM maintenance.service_plan WHERE id = $1",
      [id],
    );
    expect(rows).toEqual([{ recent: true, version: 2 }]);
    expect(await change("name = 'x'", [])).toBe('23514 service_plan_retired');
    expect(await put(org, 'service_plan_criterion', { plan_id: id, kind: 'DAYS', interval_value: '9', notice: '1', tolerance: '1' }))
      .toBe('23514 service_plan_retired');
    for (const table of ['service_plan', 'service_plan_criterion', 'service_baseline', 'work_order_service', 'due_item', 'service_setting']) {
      expect(await direct(org, `DELETE FROM maintenance.${table}`, []), table).toBe('42501');
    }
  });

  it('un entretien fait par un ordre ne s’écrit qu’à sa clôture', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await plan(org, { classId: truck.classId }, [days]);
    const { workOrderId } = await propose(org, truck, [id]);
    const target = { plan_id: id, asset_id: truck.id, work_order_id: workOrderId };
    expect(await put(org, 'service_baseline', { ...target, done_on: ago(0), source: 'WORK_ORDER', created_by: org.member.id })).toBe('42501 service_baseline_direct');
    expect(await put(org, 'service_baseline', { ...target, done_on: ago(0), created_by: org.member.id })).toBe('23514 service_baseline_origin_check');
    expect(
      await put(org, 'due_item', {
        ...target, plan_version: 1, kind: 'DAYS', interval_value: '1', tolerance: '1', reference_on: ago(9), done_on: ago(0), done_exact: true,
      }),
    ).toBe('42501 due_item_direct');
    // Une échéance en jours ne porte pas de compteur : vrai même pour qui passe les déclencheurs.
    expect(
      await refusal(() =>
        raw(
          `INSERT INTO maintenance.due_item (tenant_id, plan_id, plan_version, asset_id, work_order_id, kind, interval_value, tolerance, reference_value, reference_on, done_on, done_exact)
           VALUES ($1, $2, 1, $3, $4, 'DAYS', 9, 1, 5, $5, $5, true)`,
          [org.tenant, id, truck.id, workOrderId, ago(1)],
        ),
      ),
    ).toBe('23514 due_item_values_check');
    await admin.query('ROLLBACK');
    const other = await plan(org, { classId: truck.classId, name: 'Autre' }, [days]);
    // Un ordre ne traite pas l'entretien d'un autre actif, même quand le plan vaut pour les deux.
    const twin = await machine(org, ['KM'], truck);
    expect(await put(org, 'work_order_service', { ...target, asset_id: twin.id, plan_id: other })).toBe('23503 work_order_service_work_order_fkey');
    expect(await put(org, 'work_order_service', { ...target, plan_id: other, plan_name: 'Faux' })).toBe('42501');
    expect(await put(org, 'work_order_service', { ...target, plan_id: other }, actor('SUPPORT', org.member.id))).toBe('23514 work_order_service_support');
    // Approuvé, l'ordre ne reçoit plus d'entretien : le travail approuvé ne change pas en silence.
    await as(org, (t, caller) => moveWorkOrder(t, caller, { workOrderId, to: 'APPROVED' }));
    expect(await put(org, 'work_order_service', { ...target, plan_id: other })).toBe('23514 work_order_service_order');
  });

  it('deux écritures du même entretien se suivent, verrou de la base compris', async () => {
    const org = await client();
    const truck = await machine(org);
    const [id, other] = [await plan(org, { classId: truck.classId }, [days]), await plan(org, { classId: truck.classId, name: 'Autre' }, [days])];
    const orders = [(await propose(org, truck, [other])).workOrderId, (await propose(org, truck, [], 'CORRECTIVE')).workOrderId];
    await raw("UPDATE maintenance.work_order SET kind = 'PREVENTIVE' WHERE id = ANY($1)", [orders]);
    const service = 'INSERT INTO maintenance.work_order_service (tenant_id, work_order_id, asset_id, plan_id) VALUES ($1, $2, $3, $4)';
    const last = 'INSERT INTO maintenance.service_baseline (tenant_id, plan_id, asset_id, done_on, created_by) VALUES ($1, $2, $3, $4, $5)';
    const waits = (text: string, values: unknown[]) =>
      refusal(() =>
        inTenant(second, org.tenant, async () => {
          await second.query("SET LOCAL lock_timeout = '300ms'");
          await second.query(text, values);
        }),
      );
    await inTenant(app, org.tenant, async () => {
      await app.query(service, [org.tenant, orders[0], truck.id, id]);
      expect(await waits(service, [org.tenant, orders[1], truck.id, id])).toBe('55P03');
    });
    expect(await waits(service, [org.tenant, orders[1], truck.id, id])).toBe('23514 work_order_service_ordered');
    // La signature attend une déclaration en cours, et juge l'échéance depuis elle.
    let signing: Promise<void> | undefined;
    await inTenant(app, org.tenant, async () => {
      await app.query(last, [org.tenant, id, truck.id, ago(10), org.member.id]);
      expect(await waits(last, [org.tenant, id, truck.id, ago(9), org.member.id])).toBe('55P03');
      signing = complete(org, orders[0] as WorkOrderId);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
    });
    await signing;
    const { rows } = await admin.query('SELECT reference_on = $2::date AS judged FROM maintenance.due_item WHERE plan_id = $1', [id, ago(10)]);
    expect(rows).toEqual([{ judged: true }]);
  });

  it('le jour est celui du client, et chaque écriture laisse sa trace dans le journal', async () => {
    const org = await client();
    expect(await as(org, (transaction) => tenantToday(transaction))).toBe(ago(0));
    const truck = await machine(org);
    const id = await plan(org, { classId: truck.classId }, [days]);
    await baseline(org, id, truck, ago(5));
    await complete(org, (await propose(org, truck, [id])).workOrderId);
    const { rows } = await admin.query<{ name: string; count: number }>(
      `SELECT split_part(object_type, '.', 2) AS name, count(*)::int FROM ops.audit_log
       WHERE tenant_id = $1 AND object_type ~ 'service|due_item' GROUP BY 1 ORDER BY 1`,
      [org.tenant],
    );
    expect(rows).toEqual([
      { name: 'due_item', count: 1 },
      { name: 'service_baseline', count: 2 },
      { name: 'service_plan', count: 1 },
      { name: 'service_plan_criterion', count: 1 },
      { name: 'work_order_service', count: 1 },
    ]);
  });
});
