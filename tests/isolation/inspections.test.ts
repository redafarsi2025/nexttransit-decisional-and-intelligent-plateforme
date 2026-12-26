// Inspections mesurées (mission 3.6) avec la vraie base : comparaison à la limite du client, mesure sans limite, mesure
// écartée avec son motif, limites d'un seul actif, durée de validité, droits, règles de la base et isolation entre clients.
import { listLimits, textLimits } from '@nexttransit/contracts';
import { openDatabase, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  RuleViolation,
  type AssetClassId,
  type AssetId,
  type InspectionLimitId,
  type InspectionMeasurementId,
  type MeasurementPointId,
  type MembershipId,
  type OrgNodeId,
  type TenantId,
  type UserId,
} from '@nexttransit/domain';
import { authorize } from '@nexttransit/identity';
import {
  createMeasurementPoint,
  discardMeasurement,
  followedPointsOf,
  listInspections,
  listMeasurementPoints,
  listMeasurementUnits,
  measurementsToWatch,
  recordInspection,
  retireMeasurementPoint,
  returnToClassLimits,
  setInspectionLimit,
  type Caller,
  type LimitSettings,
  type MeasurementWatch,
  type PointContent,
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
const raw = (org: Client, text: string, values: unknown[]) =>
  inTenant(admin, org.tenant, async () => {
    await admin.query('SET LOCAL session_replication_role = replica');
    await admin.query(text, values);
  });

/** Un équipement en service ; `like` : de la même classe et du même site. */
async function machine(org: Client, like?: Machine): Promise<Machine> {
  const { tenant } = org;
  const classId = like?.classId ?? (await make.assetClass(tenant, ['KM']));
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
  await raw(org, "UPDATE assets.asset SET lifecycle = 'ACTIVE', activated_at = now() - interval '900 days' WHERE id = $1", [id]);
  const site = await admin.query<{ site: OrgNodeId }>(
    'SELECT e.org_node_id AS site FROM assets.asset a JOIN org.operational_entity e ON e.id = a.entity_id WHERE a.id = $1',
    [id],
  );
  return { id, classId, site: site.rows[0]?.site as OrgNodeId };
}

const as = <T>({ tenant, member }: Client, work: (transaction: TenantTransaction, caller: Caller) => Promise<T>, who: Member = member) => {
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

const hour = 3_600_000;
const day = 24 * hour;
const past = (milliseconds: number) => new Date(Date.now() - milliseconds);
const unset: LimitSettings = { lowLimit: null, lowWarning: null, highWarning: null, highLimit: null, readingError: null, validityDays: null };
const pad: PointContent = {
  systemCode: 'BRAKES',
  name: 'Épaisseur de garniture',
  position: 'Avant gauche',
  method: 'Pied à coulisse',
  conditions: 'Roue déposée',
  unitCode: 'MILLIMETRE',
};

const point = (org: Client, { classId }: { classId: AssetClassId }, given: Partial<PointContent & LimitSettings> = {}, who?: Member) =>
  as(org, (t, caller) => createMeasurementPoint(t, caller, { classId, ...pad, ...unset, ...given }), who);
const inspect = (org: Client, { id }: Machine, values: [MeasurementPointId, string][], inspectedAt = past(hour), who?: Member) =>
  as(
    org,
    (t, caller) =>
      recordInspection(t, caller, { assetId: id, inspectedAt, note: null, measurements: values.map(([pointId, value]) => ({ pointId, value })) }),
    who,
  );
const measured = async (org: Client, machine: Machine, pointId: MeasurementPointId, value: string, at?: Date, who?: Member) => {
  const [only] = (await inspect(org, machine, [[pointId, value]], at, who)).measurements;
  if (!only) throw new Error('Mesure absente');
  return only;
};
const followed = (org: Client, { id }: Machine, who?: Member) => as(org, (t, caller) => followedPointsOf(t, caller, id), who);
const history = (org: Client, { id }: Machine, who?: Member) => as(org, (t, caller) => listInspections(t, caller, id, { limit: 50 }), who);
const seenBy = async (org: Client, machine: Machine, pointId: MeasurementPointId): Promise<InspectionLimitId | null> =>
  (await followed(org, machine)).find(({ id }) => id === pointId)?.limits?.id ?? null;
const change = async (org: Client, machine: Machine, pointId: MeasurementPointId, own: boolean, given: Partial<LimitSettings>, who?: Member) => {
  const seenId = own ? await seenBy(org, machine, pointId) : ((await points(org)).find(({ id }) => id === pointId)?.limits?.id ?? null);
  return as(org, (t, caller) => setInspectionLimit(t, caller, { pointId, assetId: own ? machine.id : null, seenId, ...unset, ...given }), who);
};
const points = async (org: Client, who?: Member) => (await as(org, listMeasurementPoints, who)).items;
const watch = (org: Client, one: MeasurementWatch | null = null, who?: Member) =>
  as(org, (t, caller) => measurementsToWatch(t, caller, { watch: one, limit: 100, offset: 0 }), who);
const discard = (org: Client, measurementId: InspectionMeasurementId, given: { reason?: string; value?: string | null } = {}, who?: Member) =>
  as(org, (t, caller) => discardMeasurement(t, caller, { measurementId, reason: 'Mauvaise lecture', value: null, ...given }), who);

describe('la mesure se compare à la limite du client', () => {
  it.each<[string, Partial<LimitSettings>, [string, string][]]>([
    ['aucune limite', {}, [['0', 'NO_LIMIT'], ['-40.5', 'NO_LIMIT'], ['999999999.999', 'NO_LIMIT']]],
    ['l’erreur de l’instrument seule ne juge rien', { readingError: '0.1' }, [['3', 'NO_LIMIT']]],
    // La valeur égale à la limite l'atteint, comme dans le calcul de la tendance d'usure.
    ['limite basse', { lowLimit: '3' }, [['3.001', 'OK'], ['3', 'CRITICAL'], ['3.000', 'CRITICAL'], ['2.999', 'CRITICAL'], ['0', 'CRITICAL']]],
    ['limite haute', { highLimit: '95' }, [['94.999', 'OK'], ['95', 'CRITICAL'], ['120', 'CRITICAL'], ['-12', 'OK']]],
    ['limite basse et seuil d’alerte', { lowLimit: '3', lowWarning: '5' }, [['5.001', 'OK'], ['5', 'WARNING'], ['3.001', 'WARNING'], ['3', 'CRITICAL']]],
    ['limite haute et seuil d’alerte', { highWarning: '80', highLimit: '95' }, [['79.999', 'OK'], ['80', 'WARNING'], ['94.999', 'WARNING'], ['95', 'CRITICAL']]],
    [
      'une pression : trop basse ou trop haute',
      { lowLimit: '7', lowWarning: '7.5', highWarning: '9', highLimit: '9.5' },
      [['7', 'CRITICAL'], ['7.5', 'WARNING'], ['8.2', 'OK'], ['9', 'WARNING'], ['9.5', 'CRITICAL']],
    ],
  ])('%s', async (_name, settings, expected) => {
    const org = await client();
    const truck = await machine(org);
    const id = await point(org, truck, settings);
    const found: [string, string][] = [];
    for (const [value] of expected) found.push([value, (await measured(org, truck, id, value)).verdict]);
    expect(found).toEqual(expected);
  });

  it('sans réglage, rien n’est supposé : ni limite, ni durée, ni erreur', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await point(org, truck);
    expect(await points(org)).toMatchObject([{ id, limits: null, changedAt: null, changedBy: null, assetsWithOwn: 0 }]);
    expect(await followed(org, truck)).toEqual([{ id, ...pad, limits: null, latest: null, redo: null, validUntil: null }]);
    await measured(org, truck, id, '2', past(900 * day));
    expect(await followed(org, truck)).toMatchObject([{ limits: null, latest: { value: '2', verdict: 'NO_LIMIT', recordedVerdict: 'NO_LIMIT' }, redo: null, validUntil: null }]);
    expect((await watch(org)).items).toEqual([]);
  });

  it('changer la limite ne réécrit aucune mesure ; la suivante suit la nouvelle', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await point(org, truck, { lowLimit: '3' });
    const before = await measured(org, truck, id, '4', past(3 * hour));
    await change(org, truck, id, false, { lowLimit: '5' });
    expect(await followed(org, truck)).toMatchObject([{ limits: { lowLimit: '5', own: false }, latest: { id: before.id, verdict: 'CRITICAL', recordedVerdict: 'OK' } }]);
    expect((await measured(org, truck, id, '4', past(2 * hour))).verdict).toBe('CRITICAL');
    // Ligne vide : la limite est retirée, et la mesure suivante se garde sans jugement.
    await change(org, truck, id, false, {});
    expect((await measured(org, truck, id, '4')).verdict).toBe('NO_LIMIT');
    expect((await history(org, truck)).map(({ measurements }) => measurements.map((one) => [one.verdict, one.limits?.lowLimit]))).toEqual([
      [['NO_LIMIT', null]],
      [['CRITICAL', '5']],
      [['OK', '3']],
    ]);
  });

  it('une limite fixée, durcie ou retirée après la mesure se voit tout de suite dans la liste', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await point(org, truck);
    await measured(org, truck, id, '2');
    expect((await watch(org)).counts).toEqual({ CRITICAL: 0, WARNING: 0, REDO: 0 });
    const seen = async () => {
      const { counts, items } = await watch(org);
      return [counts.CRITICAL, counts.WARNING, items.map(({ latest }) => [latest?.verdict, latest?.recordedVerdict])];
    };
    await change(org, truck, id, false, { lowLimit: '3' });
    expect(await seen()).toEqual([1, 0, [['CRITICAL', 'NO_LIMIT']]]);
    expect(await watch(org, 'CRITICAL')).toMatchObject({ total: 1, items: [{ asset: { id: truck.id } }] });
    await change(org, truck, id, true, { lowLimit: '1', lowWarning: '2.5' });
    expect(await seen()).toEqual([0, 1, [['WARNING', 'NO_LIMIT']]]);
    await change(org, truck, id, true, {});
    expect(await seen()).toEqual([0, 0, []]);
    // L'historique garde le jugement de la saisie.
    expect((await history(org, truck))[0]?.measurements).toMatchObject([{ verdict: 'NO_LIMIT', limits: null }]);
  });

  it('une limite propre à un actif l’emporte, jusqu’à ce qu’elle soit rendue à la classe', async () => {
    const org = await client();
    const truck = await machine(org);
    const twin = await machine(org, truck);
    const id = await point(org, truck, { lowLimit: '3' });
    await change(org, truck, id, true, { lowLimit: '6' });
    expect((await measured(org, truck, id, '5', past(3 * hour))).verdict).toBe('CRITICAL');
    expect((await measured(org, twin, id, '5')).verdict).toBe('OK');
    expect(await points(org)).toMatchObject([{ limits: { lowLimit: '3', own: false }, assetsWithOwn: 1 }]);
    // Changer la limite de la classe ne touche pas celle de l'actif.
    await change(org, truck, id, false, { lowLimit: '4' });
    expect(await followed(org, truck)).toMatchObject([{ limits: { lowLimit: '6', own: true } }]);
    expect(await followed(org, twin)).toMatchObject([{ limits: { lowLimit: '4', own: false } }]);
    const seenId = (await seenBy(org, truck, id)) as InspectionLimitId;
    await as(org, (t, caller) => returnToClassLimits(t, caller, { pointId: id, assetId: truck.id, seenId }));
    expect(await followed(org, truck)).toMatchObject([{ limits: { lowLimit: '4', own: false } }]);
    expect(await points(org)).toMatchObject([{ assetsWithOwn: 0 }]);
    // Une limite de classe ne se « rend » pas ; un actif sorti ne se compte plus.
    const common = (await seenBy(org, twin, id)) as InspectionLimitId;
    expect(await refusal(() => as(org, (t, caller) => returnToClassLimits(t, caller, { pointId: id, assetId: twin.id, seenId: common })))).toBe('maintenance.limits_changed');
    await change(org, twin, id, true, { lowLimit: '6' });
    expect(await points(org)).toMatchObject([{ assetsWithOwn: 1 }]);
    await raw(org, "UPDATE assets.asset SET lifecycle = 'RETIRED', retired_at = now() WHERE id = $1", [twin.id]);
    expect(await points(org)).toMatchObject([{ assetsWithOwn: 0 }]);
    // Déjà rendue : la personne regardait une page ancienne.
    expect(await refusal(() => as(org, (t, caller) => returnToClassLimits(t, caller, { pointId: id, assetId: truck.id, seenId })))).toBe('maintenance.limits_changed');
  });

  it('une limite écrite par un autre entre-temps ne s’écrase pas', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await point(org, truck, { lowLimit: '3' });
    const seenId = await seenBy(org, truck, id);
    const write = (lowLimit: string, seen: InspectionLimitId | null) =>
      refusal(() => as(org, (t, caller) => setInspectionLimit(t, caller, { pointId: id, assetId: null, seenId: seen, ...unset, lowLimit })));
    expect(await write('4', seenId)).toBe('accepté');
    expect(await write('5', seenId)).toBe('maintenance.limits_changed');
    expect(await write('5', null)).toBe('maintenance.limits_changed');
    expect(await points(org)).toMatchObject([{ limits: { lowLimit: '4' } }]);
  });
});

describe('ce qui est refusé', () => {
  it('une mesure impossible à rattacher, future, mal écrite ou vide', async () => {
    const org = await client();
    const [truck, digger] = [await machine(org), await machine(org)];
    const id = await point(org, truck);
    const tries = (values: [MeasurementPointId, string][], at?: Date, on = truck) => refusal(() => inspect(org, on, values, at));
    expect(await tries([[id, '3']], undefined, digger)).toBe('maintenance.point_other_class');
    expect(await tries([['00000000-0000-7000-8000-000000000000' as MeasurementPointId, '3']])).toBe('maintenance.point_other_class');
    expect(await tries([[id, '3']], new Date(Date.now() + hour))).toBe('maintenance.date_future');
    expect(await tries([[id, '3']], new Date(NaN))).toBe('maintenance.date_invalid');
    expect(await tries([[id, '3']], new Date('1899-12-31T00:00:00Z'))).toBe('maintenance.date_invalid');
    expect(await tries([])).toBe('maintenance.inspection_empty');
    for (const value of ['', '3,5', '1e3', 'NaN', 'Infinity', '3.1234', '1234567890']) expect(await tries([[id, value]]), value).toBe('maintenance.value_invalid');
    expect(await tries([[id, '3'], [id, '4']])).toBe('maintenance.value_invalid');
    expect(await history(org, truck)).toEqual([]);
    await raw(org, "UPDATE assets.asset SET lifecycle = 'RETIRED', retired_at = now() WHERE id = $1", [truck.id]);
    expect(await tries([[id, '3']])).toBe('maintenance.asset_retired');
    expect(await refusal(() => change(org, truck, id, true, { lowLimit: '3' }))).toBe('maintenance.asset_retired');
  });

  it('un point retiré ne se mesure plus ; ses mesures restent, et son nom redevient libre', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await point(org, truck, { lowLimit: '3' });
    await measured(org, truck, id, '2');
    expect((await watch(org)).items).toHaveLength(1);
    expect(await refusal(() => point(org, truck, { name: 'ÉPAISSEUR de garniture' }))).toBe('maintenance.point_name_used');
    expect(await refusal(() => point(org, truck, { position: 'Avant droit' }))).toBe('accepté');
    const retire = () => refusal(() => as(org, (t, caller) => retireMeasurementPoint(t, caller, id)));
    expect(await retire()).toBe('accepté');
    expect(await retire()).toBe('maintenance.point_retired');
    expect(await refusal(() => measured(org, truck, id, '2'))).toBe('maintenance.point_retired');
    expect(await refusal(() => change(org, truck, id, false, { lowLimit: '1' }))).toBe('maintenance.point_retired');
    expect((await watch(org)).items).toEqual([]);
    expect((await followed(org, truck)).map(({ position }) => position)).toEqual(['Avant droit']);
    expect(await history(org, truck)).toMatchObject([{ measurements: [{ point: { id }, value: '2', verdict: 'CRITICAL' }] }]);
    expect(await refusal(() => point(org, truck))).toBe('accepté');
  });

  it('un réglage qui se contredit, une unité ou un système hors des listes', async () => {
    const org = await client();
    const truck = await machine(org);
    const tries = (given: Partial<PointContent & LimitSettings>) => refusal(() => point(org, truck, given));
    for (const given of [
      { lowLimit: '3', highLimit: '3' },
      { lowLimit: '4', highLimit: '3' },
      { lowLimit: '3', lowWarning: '3' },
      { lowLimit: '3', lowWarning: '2' },
      { highLimit: '9', highWarning: '9' },
      { lowLimit: '3', lowWarning: '6', highWarning: '5', highLimit: '9' },
      { lowLimit: '3', highWarning: '2', highLimit: '9' },
      { lowWarning: '3' },
      { highWarning: '3' },
      { readingError: '0' },
      { readingError: '-1' },
      { lowLimit: '3,5' },
    ]) {
      expect(await tries(given), JSON.stringify(given)).toBe('maintenance.limits_invalid');
    }
    expect(await tries({ validityDays: 0 })).toBe('maintenance.limits_invalid');
    expect(await tries({ unitCode: 'POUCE' })).toBe('maintenance.unit_unknown');
    expect(await tries({ unitCode: 'BRAKES' })).toBe('maintenance.unit_unknown');
    expect(await tries({ systemCode: 'MILLIMETRE' })).toBe('maintenance.system_unknown');
    expect(await tries({ name: ' ' })).toBe('maintenance.text_invalid');
    expect(await tries({ method: 'x'.repeat(textLimits.note + 1) })).toBe('maintenance.text_invalid');
    expect(await points(org)).toEqual([]);
    const units = await as(org, listMeasurementUnits);
    expect(units.map(({ code }) => code)).toContain('BAR');
    expect(units.every(({ label, examples }) => label.ar !== '' && examples !== null)).toBe(true);
  });
});

describe('une mesure fausse s’écarte avec son motif', () => {
  it('elle ne compte plus et reste lisible ; la précédente redevient la dernière', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await point(org, truck, { lowLimit: '3' });
    const good = await measured(org, truck, id, '6', past(5 * hour));
    const wrong = await measured(org, truck, id, '0.6', past(4 * hour));
    expect((await watch(org)).counts).toEqual({ CRITICAL: 1, WARNING: 0, REDO: 0 });
    expect(await refusal(() => discard(org, wrong.id, { reason: '  ' }))).toBe('maintenance.reason_required');
    expect(await discard(org, wrong.id, { reason: 'Virgule oubliée' })).toBeNull();
    expect(await followed(org, truck)).toMatchObject([{ latest: { id: good.id, value: '6' } }]);
    expect((await watch(org)).counts).toEqual({ CRITICAL: 0, WARNING: 0, REDO: 0 });
    expect((await history(org, truck))[0]).toMatchObject({
      measurements: [{ id: wrong.id, value: '0.6', verdict: 'CRITICAL', discarded: { by: 'Personne fictive', reason: 'Virgule oubliée' }, canDiscard: false }],
    });
    expect(await refusal(() => discard(org, wrong.id))).toBe('maintenance.measurement_discarded');
  });

  it('la valeur juste s’écrit dans la même inspection, jugée avec la limite de ce jour-là', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await point(org, truck, { lowLimit: '3' });
    const at = past(4 * hour);
    const wrong = await measured(org, truck, id, '0.6', at);
    await change(org, truck, id, false, { lowLimit: '8' });
    expect(await refusal(() => discard(org, wrong.id, { value: '6,0' }))).toBe('maintenance.value_invalid');
    const right = await discard(org, wrong.id, { value: '6' });
    expect(right?.verdict).toBe('OK');
    expect(await followed(org, truck)).toMatchObject([{ latest: { id: right?.id, measuredAt: at, verdict: 'CRITICAL', recordedVerdict: 'OK' } }]);
    const [only, ...others] = await history(org, truck);
    expect(others).toEqual([]);
    expect(only?.measurements.map((one) => [one.value, one.correction, one.discarded !== null])).toEqual([['0.6', false, true], ['6', true, false]]);
    // La correction peut être fausse, elle aussi ; un point retiré entre-temps n'empêche pas de corriger.
    await as(org, (t, caller) => retireMeasurementPoint(t, caller, id));
    expect((await discard(org, right?.id as InspectionMeasurementId, { value: '2' }))?.verdict).toBe('CRITICAL');
  });

  it('son auteur l’écarte ; celle d’un autre demande le droit de fixer les limites', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await point(org, truck);
    const [author, other, chief] = [await colleague(org, 'TECHNICIAN', null), await colleague(org, 'TECHNICIAN', null), await colleague(org, 'WORKSHOP_MANAGER', truck.site)];
    const [first, next] = [await measured(org, truck, id, '3', past(3 * hour), author), await measured(org, truck, id, '4', past(2 * hour), author)];
    const can = async (who: Member) => (await history(org, truck, who)).map(({ measurements }) => measurements[0]?.canDiscard);
    expect([await can(author), await can(other), await can(chief)]).toEqual([[true, true], [false, false], [true, true]]);
    expect(await refusal(() => discard(org, first.id, {}, other))).toBe('refusé');
    expect(await refusal(() => discard(org, first.id, {}, author))).toBe('accepté');
    // L'auteur qui ne mesure plus n'écarte plus.
    await raw(org, "DELETE FROM iam.role_assignment WHERE membership_id = $1", [author.id]);
    await make.role(org.tenant, author.id, 'AUDITOR', null);
    expect(await can(author)).toEqual([false, false]);
    expect(await refusal(() => discard(org, next.id, {}, author))).toBe('refusé');
    expect(await refusal(() => discard(org, next.id, {}, chief))).toBe('accepté');
  });
});

describe('ce qui demande un regard', () => {
  it('la limite atteinte d’abord, puis le seuil d’alerte, puis les mesures à refaire', async () => {
    const org = await client();
    const truck = await machine(org);
    const twin = await machine(org, truck);
    const id = await point(org, truck, { lowLimit: '3', lowWarning: '5', validityDays: 15 });
    expect((await followed(org, truck))[0]).toMatchObject({ redo: 'NEVER', validUntil: null });
    await measured(org, truck, id, '8', past(15 * day));
    // Quinze jours après, elle vaut encore ; le lendemain, elle est à refaire.
    expect((await followed(org, truck))[0]?.redo).toBeNull();
    const old = await machine(org, truck);
    await measured(org, old, id, '8', past(16 * day));
    expect((await followed(org, old))[0]?.redo).toBe('EXPIRED');
    const worn = await machine(org, truck);
    await measured(org, worn, id, '4');
    await measured(org, truck, id, '2', past(20 * day));
    const gone = await machine(org, truck);
    await measured(org, gone, id, '1');
    expect((await watch(org)).items.map(({ asset, latest, redo }) => [asset.id, latest?.verdict ?? null, redo])).toEqual([
      [gone.id, 'CRITICAL', null],
      [worn.id, 'WARNING', null],
      [old.id, 'OK', 'EXPIRED'],
      [twin.id, null, 'NEVER'],
    ]);
    expect(await watch(org, 'REDO')).toMatchObject({ counts: { CRITICAL: 1, WARNING: 1, REDO: 2 }, points: 1, total: 2 });
    expect((await watch(org, 'CRITICAL')).items).toMatchObject([{ asset: { id: gone.id }, point: { id, unitCode: 'MILLIMETRE' }, limits: { lowLimit: '3' } }]);
    // Un équipement en transfert roule encore : il reste dans la liste.
    await raw(org, "UPDATE assets.asset SET lifecycle = 'IN_TRANSFER' WHERE id = $1", [gone.id]);
    expect((await watch(org)).counts.CRITICAL).toBe(1);
    await raw(org, "UPDATE assets.asset SET lifecycle = 'RETIRED', retired_at = now() WHERE id = $1", [gone.id]);
    expect((await watch(org)).counts.CRITICAL).toBe(0);
  });

  it('les jours de validité se comptent dans le calendrier du client', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await point(org, truck, { validityDays: 30 });
    // 23 h 30 UTC, c'est déjà le lendemain à Alger.
    await measured(org, truck, id, '8', new Date('2026-03-10T23:30:00Z'));
    expect(await followed(org, truck)).toMatchObject([{ redo: 'EXPIRED', validUntil: '2026-04-10' }]);
  });

  it('reste rapide avec un grand parc et des mesures anciennes', async () => {
    const org = await client();
    const truck = await machine(org);
    const ids: MeasurementPointId[] = [];
    for (let position = 1; position <= 10; position += 1) ids.push(await point(org, truck, { position: `Roue ${String(position)}`, lowLimit: '3', validityDays: 15 }));
    // Sans les gardes de la base : douze mois de mesures anciennes ne s'écrivent pas une par une.
    await raw(
      org,
      `WITH entity AS (
         INSERT INTO org.operational_entity (tenant_id, entity_type, org_node_id, label) SELECT $1, 'ASSET', $2, 'Engin fictif' FROM generate_series(1, 300) RETURNING id
       ), asset AS (
         INSERT INTO assets.asset (tenant_id, entity_id, class_id, internal_code, lifecycle, activated_at)
         SELECT $1, id, $3, 'G-' || id, 'ACTIVE', now() FROM entity RETURNING id
       ), visit AS (
         INSERT INTO maintenance.inspection (tenant_id, asset_id, inspected_at, recorded_by)
         SELECT $1, a.id, now() - n * interval '15 days', $4 FROM asset a, generate_series(1, 12) n RETURNING id, asset_id, inspected_at
       )
       INSERT INTO maintenance.inspection_measurement (tenant_id, inspection_id, asset_id, point_id, value, measured_at, limit_id, verdict, recorded_by)
       SELECT $1, v.id, v.asset_id, l.point_id, 8, v.inspected_at, l.id, 'OK', $4
       FROM visit v, maintenance.inspection_limit l WHERE l.tenant_id = $1 AND l.point_id = ANY ($5::uuid[])`,
      [org.tenant, truck.site, truck.classId, org.member.id, ids],
    );
    await admin.query('ANALYZE');
    const start = performance.now();
    const { total } = await watch(org);
    expect(total).toBe(10);
    expect(performance.now() - start).toBeLessThan(4_000);
  }, 60_000);
});

describe('événement, droits et isolation', () => {
  it('l’inspection part dans un seul événement, sans nom de personne', async () => {
    const org = await client();
    const truck = await machine(org);
    const [id, other] = [await point(org, truck, { lowLimit: '3' }), await point(org, truck, { name: 'Tension', unitCode: 'VOLT', systemCode: null, position: null })];
    const at = past(2 * hour);
    const { inspectionId } = await inspect(org, truck, [[id, '2.5'], [other, '12.6']], at);
    const { rows } = await admin.query<{ payload: { measurements: unknown[] }; aggregate_id: string; org_scope: string }>(
      "SELECT payload, aggregate_id, org_scope FROM events.outbox_event WHERE tenant_id = $1 AND event_type = 'InspectionCompleted'",
      [org.tenant],
    );
    expect(rows).toMatchObject([{ aggregate_id: inspectionId, org_scope: truck.site, payload: { assetId: truck.id, inspectedAt: at.toISOString() } }]);
    expect(rows[0]?.payload.measurements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ pointId: id, systemCode: 'BRAKES', unitCode: 'MILLIMETRE', value: '2.5', verdict: 'CRITICAL' }),
        expect.objectContaining({ pointId: other, systemCode: null, unitCode: 'VOLT', value: '12.6', verdict: 'NO_LIMIT' }),
      ]),
    );
    expect(JSON.stringify(rows)).not.toContain('Personne fictive');
  });

  it('mesurer, fixer une limite et lire suivent le rôle et le site', async () => {
    const holders = async (permission: string) =>
      (await admin.query<{ role_code: string }>('SELECT role_code FROM iam.role_permission WHERE permission_code = $1 ORDER BY 1', [permission])).rows.map((row) => row.role_code);
    expect(await holders('inspection.record')).toEqual(['FLEET_MANAGER', 'TECHNICIAN', 'TENANT_ADMIN', 'WORKSHOP_MANAGER']);
    expect(await holders('inspection_limit.manage')).toEqual(['FLEET_MANAGER', 'TENANT_ADMIN', 'WORKSHOP_MANAGER']);
    const org = await client();
    const [mine, elsewhere] = [await machine(org), await machine(org)];
    const [here, away] = [await point(org, mine, { lowLimit: '3' }), await point(org, elsewhere, { lowLimit: '3' })];
    const [chief, technician, reader] = [
      await colleague(org, 'WORKSHOP_MANAGER', mine.site),
      await colleague(org, 'TECHNICIAN', mine.site),
      await colleague(org, 'AUDITOR', null),
    ];
    // Un point vaut pour toute une classe : il demande le droit sur tout le client. Les limites d'un actif, sur son site.
    expect(await refusal(() => point(org, mine, { name: 'B' }, chief))).toBe('refusé');
    expect(await refusal(() => change(org, mine, here, false, { lowLimit: '4' }, chief))).toBe('refusé');
    expect(await refusal(() => as(org, (t, caller) => retireMeasurementPoint(t, caller, here), chief))).toBe('refusé');
    expect(await refusal(() => change(org, mine, here, true, { lowLimit: '4' }, chief))).toBe('accepté');
    expect(await refusal(() => change(org, elsewhere, away, true, { lowLimit: '4' }, chief))).toBe('refusé');
    expect(await refusal(() => change(org, mine, here, true, { lowLimit: '4' }, technician))).toBe('refusé');
    expect(await refusal(() => measured(org, mine, here, '2', undefined, technician))).toBe('accepté');
    expect(await refusal(() => measured(org, elsewhere, away, '2', undefined, technician))).toBe('refusé');
    expect(await refusal(() => measured(org, mine, here, '2', undefined, reader))).toBe('refusé');
    await measured(org, elsewhere, away, '1');
    expect(await history(org, elsewhere, technician)).toEqual([]);
    expect(await followed(org, elsewhere, technician)).toEqual([]);
    expect((await watch(org, null, technician)).items.map(({ asset }) => asset.id)).toEqual([mine.id]);
    expect((await watch(org, null, reader)).items).toHaveLength(2);
    // Il voit combien d'actifs de son site ont leurs propres limites, pas les autres.
    await change(org, elsewhere, away, true, { lowLimit: '9' });
    expect((await points(org, technician)).map(({ assetsWithOwn }) => assetsWithOwn).sort()).toEqual([0, 1]);
    const outsider = await make.member(org.tenant);
    expect(await refusal(() => points(org, outsider))).toBe('refusé');
    expect(await refusal(() => watch(org, null, outsider))).toBe('refusé');
  });

  it('lire le nom de qui a mesuré, écarté ou réglé s’inscrit au carnet', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await point(org, truck, { lowLimit: '3' });
    const [reader, author] = [await colleague(org, 'FLEET_MANAGER', null), await colleague(org, 'TECHNICIAN', null)];
    await discard(org, (await measured(org, truck, id, '2', undefined, author)).id);
    const seen = async () =>
      (await admin.query<{ subject: string }>("SELECT subject_id AS subject FROM privacy.processing_activity_log WHERE tenant_id = $1 AND purpose = 'inspection_follow_up'", [org.tenant])).rows.map((row) => row.subject);
    await followed(org, truck, reader);
    await watch(org, null, reader);
    expect(await seen()).toEqual([]);
    await points(org, reader);
    expect(await seen()).toEqual([org.member.id]);
    await history(org, truck, reader);
    expect((await seen()).slice(1).sort()).toEqual([org.member.id, author.id].sort());
  });

  it('rien d’un client n’entre chez l’autre', async () => {
    const [org, other] = [await client(), await client()];
    const [mine, foreign] = [await machine(org), await machine(other)];
    const [own, theirs] = [await point(org, mine, { lowLimit: '3' }), await point(other, foreign, { lowLimit: '3' })];
    const kept = await measured(other, foreign, theirs, '1');
    const state = async () => [await points(other), await history(other, foreign), await followed(other, foreign)];
    const before = await state();
    expect((await points(org)).map(({ id }) => id)).toEqual([own]);
    expect(await watch(org)).toMatchObject({ points: 1, items: [] });
    expect(await history(org, foreign)).toEqual([]);
    expect(await followed(org, foreign)).toEqual([]);
    expect(await refusal(() => point(org, foreign))).toBe('refusé');
    expect(await refusal(() => measured(org, foreign, theirs, '1'))).toBe('refusé');
    expect(await refusal(() => measured(org, mine, theirs, '1'))).toBe('maintenance.point_other_class');
    expect(await refusal(() => discard(org, kept.id))).toBe('refusé');
    for (const assetId of [null, mine.id, foreign.id]) {
      expect(await refusal(() => as(org, (t, caller) => setInspectionLimit(t, caller, { pointId: theirs, assetId, seenId: null, ...unset })))).toBe('refusé');
    }
    expect(await refusal(() => as(org, (t, caller) => retireMeasurementPoint(t, caller, theirs)))).toBe('refusé');
    expect(await state()).toEqual(before);
  });
});

/** Chaque renvoi, client compris : `colonnes → table (colonnes)`. Un déclencheur refuse parfois avant la clé, qui doit rester. */
const keys = (columns: Record<string, string>) => ['tenant_id → iam.tenant(tenant_id)', ...Object.entries(columns).map(([column, table]) => `tenant_id, ${column} → ${table}(tenant_id, id)`)];
const member = 'iam.tenant_membership';
const listed = (kind: string) => `${kind}_taxonomy, ${kind}_code → packs.taxonomy_item(taxonomy, code)`;
const expectedKeys: Record<string, string[]> = {
  measurement_point: [...keys({ class_id: 'assets.asset_class', created_by: member, retired_by: member }), listed('system'), listed('unit')],
  inspection_limit: keys({ point_id: 'maintenance.measurement_point', asset_id: 'assets.asset', created_by: member }),
  inspection: keys({ asset_id: 'assets.asset', recorded_by: member }),
  inspection_measurement: [
    ...keys({
      point_id: 'maintenance.measurement_point',
      limit_id: 'maintenance.inspection_limit',
      replaces_id: 'maintenance.inspection_measurement',
      recorded_by: member,
      discarded_by: member,
    }),
    'tenant_id, inspection_id, asset_id → maintenance.inspection(tenant_id, id, asset_id)',
  ],
};

describe('règles tenues par la base, en SQL direct', () => {
  const direct = (org: Client, text: string, values: unknown[], settings: Record<string, string> = {}) =>
    refusal(() =>
      inTenant(app, org.tenant, async () => {
        for (const [name, value] of Object.entries(settings)) await app.query('SELECT set_config($1, $2, true)', [name, value]);
        await app.query(text, values);
      }),
    );
  const insertion = (org: Client, table: string, row: Record<string, unknown>): [string, unknown[]] => {
    const given = { tenant_id: org.tenant, ...row };
    const names = Object.keys(given);
    return [`INSERT INTO maintenance.${table} (${names.join(', ')}) VALUES (${names.map((_, i) => `$${String(i + 1)}`).join(', ')})`, Object.values(given)];
  };
  const put = (org: Client, table: string, row: Record<string, unknown>, settings?: Record<string, string>) => direct(org, ...insertion(org, table, row), settings);
  /** Le propriétaire des tables a tous les droits de colonne : les déclencheurs tiennent quand même. */
  const asOwner = (org: Client, table: string, row: Record<string, unknown>) =>
    refusal(() => inTenant(owner, org.tenant, () => owner.query(...insertion(org, table, row))));
  const actor = (kind: string, id: string) => ({ 'app.actor_kind': kind, 'app.actor_id': id });

  it('auteur, support, heures et jugement viennent de la base ; rien ne s’efface ni ne se réécrit', async () => {
    const org = await client();
    const truck = await machine(org);
    const someone = await make.member(org.tenant);
    const [me, support] = [actor('MEMBER', org.member.id), actor('SUPPORT', org.member.id)];
    const pointRow = { class_id: truck.classId, name: 'Jeu', method: 'Cale', unit_code: 'MILLIMETRE', created_by: org.member.id };
    expect(await put(org, 'measurement_point', pointRow, support)).toBe('23514 measurement_point_support');
    expect(await put(org, 'measurement_point', { ...pointRow, created_by: someone.id }, me)).toBe('23514 measurement_point_actor');
    expect(await put(org, 'measurement_point', { ...pointRow, unit_code: 'BRAKES' })).toBe('23503 measurement_point_unit_fkey');
    const id = await point(org, truck, { lowLimit: '3' });
    const onPoint = (set: string, values: unknown[], settings = me) => direct(org, `UPDATE maintenance.measurement_point SET ${set} WHERE id = $1`, [id, ...values], settings);
    for (const column of ['name', 'method', 'unit_code', 'class_id']) expect(await onPoint(`${column} = ${column}`, []), column).toBe('42501');
    expect(await onPoint('retired_by = $2, retired_at = now()', [org.member.id], support)).toBe('23514 measurement_point_support');
    expect(await onPoint('retired_by = $2, retired_at = now()', [someone.id])).toBe('23514 measurement_point_actor');

    const limitRow = { point_id: id, low_limit: '2', created_by: org.member.id };
    expect(await put(org, 'inspection_limit', limitRow, support)).toBe('23514 inspection_limit_support');
    expect(await put(org, 'inspection_limit', { ...limitRow, created_by: someone.id }, me)).toBe('23514 inspection_limit_actor');
    expect(await put(org, 'inspection_limit', { ...limitRow, back_to_class: true, asset_id: truck.id })).toBe('23514 inspection_limit_back_check');
    expect(await put(org, 'inspection_limit', { point_id: id, back_to_class: true, created_by: org.member.id })).toBe('23514 inspection_limit_back_check');
    expect(await put(org, 'inspection_limit', { ...limitRow, asset_id: (await machine(org)).id })).toBe('23514 measurement_point_other_class');
    for (const value of ['NaN', 'Infinity', '-Infinity', '1000000000', '0.0001']) {
      for (const column of ['low_limit', 'high_limit']) {
        expect(await put(org, 'inspection_limit', { point_id: id, [column]: value, created_by: org.member.id }), `${column} ${value}`).toBe(`23514 inspection_limit_${column}_check`);
      }
    }

    const at = past(hour);
    const visit = { asset_id: truck.id, inspected_at: at, recorded_by: org.member.id };
    expect(await put(org, 'inspection', visit, support)).toBe('23514 inspection_support');
    expect(await put(org, 'inspection', { ...visit, recorded_by: someone.id }, me)).toBe('23514 inspection_actor');
    expect(await put(org, 'inspection', { ...visit, inspected_at: new Date(Date.now() + hour) })).toBe('23514 inspection_future');

    const { inspectionId, measurements } = await inspect(org, truck, [[id, '2']], at);
    const kept = measurements[0]?.id as InspectionMeasurementId;
    const row = { inspection_id: inspectionId, asset_id: truck.id, point_id: id, value: '9', recorded_by: org.member.id };
    // L'inspection s'écrit en une fois ; une mesure ne s'y ajoute pas après coup.
    expect(await put(org, 'inspection_measurement', row, me)).toBe('23514 inspection_measurement_late');
    expect(await put(org, 'inspection_measurement', row, support)).toBe('23514 inspection_measurement_support');
    expect(await put(org, 'inspection_measurement', { ...row, recorded_by: someone.id }, me)).toBe('23514 inspection_measurement_actor');
    expect(await put(org, 'inspection_measurement', { ...row, verdict: 'OK' })).toBe('42501');
    expect(await put(org, 'inspection_measurement', { ...row, measured_at: at })).toBe('42501');
    const other = await point(org, truck, { name: 'Autre' });
    expect(await put(org, 'inspection_measurement', { ...row, point_id: other, asset_id: (await machine(org, truck)).id })).toBe('23503 inspection_measurement_inspection_fkey');
    // Une correction remplace une mesure écartée, au même point.
    expect(await put(org, 'inspection_measurement', { ...row, replaces_id: kept })).toBe('23514 inspection_measurement_replaces_other');
    const onMeasurement = (set: string, values: unknown[], settings = me) =>
      direct(org, `UPDATE maintenance.inspection_measurement SET ${set} WHERE id = $1`, [kept, ...values], settings);
    for (const column of ['value', 'verdict', 'limit_id', 'measured_at', 'point_id']) expect(await onMeasurement(`${column} = ${column}`, []), column).toBe('42501');
    const aside = 'discarded_by = $2, discarded_at = now(), discard_reason = $3';
    expect(await onMeasurement(aside, [org.member.id, 'Faux'], support)).toBe('23514 inspection_measurement_support');
    expect(await onMeasurement(aside, [someone.id, 'Faux'])).toBe('23514 inspection_measurement_actor');
    expect(await onMeasurement(aside, [org.member.id, ' '])).toBe('23514 inspection_measurement_discard_reason_check');
    expect(await onMeasurement(aside, [org.member.id, null])).toBe('23514 inspection_measurement_discard_check');
    expect(await onMeasurement(aside, [org.member.id, 'Faux'])).toBe('accepté');
    expect(await onMeasurement(aside, [org.member.id, 'Autre motif'])).toBe('23514 inspection_measurement_discarded');
    expect(await onMeasurement('discarded_by = NULL, discarded_at = NULL, discard_reason = NULL', [])).toBe('23514 inspection_measurement_discarded');
    expect(await put(org, 'inspection_measurement', { ...row, point_id: other, replaces_id: kept })).toBe('23514 inspection_measurement_replaces_other');
    expect(await put(org, 'inspection_measurement', { ...row, replaces_id: kept })).toBe('accepté');
    expect(await put(org, 'inspection_measurement', { ...row, replaces_id: kept })).toMatch(/^23505 inspection_measurement_(kept|replaces)_key$/);

    // Le propriétaire donne un jugement, une heure et une date : la base les remplace.
    expect(await asOwner(org, 'inspection', { ...visit, recorded_at: '2020-01-01' })).toBe('accepté');
    expect(await asOwner(org, 'inspection_limit', { ...limitRow, created_at: '2020-01-01' })).toBe('accepté');
    expect(await asOwner(org, 'measurement_point', { ...pointRow, created_at: '2020-01-01' })).toBe('accepté');
    await inTenant(owner, org.tenant, async () => {
      const { rows } = await owner.query<{ id: string }>(`${insertion(org, 'inspection', visit)[0]} RETURNING id`, insertion(org, 'inspection', visit)[1]);
      await owner.query(...insertion(org, 'inspection_measurement', { ...row, inspection_id: rows[0]?.id, value: '1', verdict: 'OK', measured_at: '2020-01-01', recorded_at: '2020-01-01' }));
    });
    const old = await admin.query(
      `SELECT FROM maintenance.inspection WHERE tenant_id = $1 AND recorded_at < '2021-01-01'
       UNION ALL SELECT FROM maintenance.inspection_limit WHERE tenant_id = $1 AND created_at < '2021-01-01'
       UNION ALL SELECT FROM maintenance.measurement_point WHERE tenant_id = $1 AND created_at < '2021-01-01'
       UNION ALL SELECT FROM maintenance.inspection_measurement WHERE tenant_id = $1 AND (least(recorded_at, measured_at) < '2021-01-01' OR (value = 1 AND verdict <> 'CRITICAL'))`,
      [org.tenant],
    );
    expect(old.rowCount).toBe(0);
    for (const table of ['measurement_point', 'inspection_limit', 'inspection', 'inspection_measurement']) {
      expect(await direct(org, `DELETE FROM maintenance.${table}`, []), table).toBe('42501');
    }
    for (const table of ['inspection_limit', 'inspection']) expect(await direct(org, `UPDATE maintenance.${table} SET tenant_id = tenant_id`, []), table).toBe('42501');
  });

  it('un point retiré, un actif sorti et une correction déjà faite sont définitifs', async () => {
    const org = await client();
    const truck = await machine(org);
    const [id, closed] = [await point(org, truck, { lowLimit: '3' }), await point(org, truck, { name: 'Autre' })];
    const me = org.member.id;
    const retire = (set: string, values: unknown[] = []) => direct(org, `UPDATE maintenance.measurement_point SET ${set} WHERE id = $1`, [closed, ...values]);
    expect(await retire("retired_by = $2, retired_at = '2020-01-01'", [me])).toBe('accepté');
    expect(await retire("retired_by = $2, retired_at = '2021-01-01'", [me])).toBe('23514 measurement_point_retired');
    expect(await retire('retired_by = NULL, retired_at = NULL')).toBe('23514 measurement_point_retired');
    expect(await put(org, 'inspection_limit', { point_id: closed, low_limit: '2', created_by: me })).toBe('23514 measurement_point_retired');

    const [first, next] = [await inspect(org, truck, [[id, '2']], past(3 * hour)), await inspect(org, truck, [[id, '2']], past(2 * hour))];
    const [wrong, elsewhere] = [first.measurements[0]?.id, next.measurements[0]?.id] as InspectionMeasurementId[];
    const aside = (measurement: unknown) =>
      direct(org, "UPDATE maintenance.inspection_measurement SET discarded_by = $2, discarded_at = '2020-01-01', discard_reason = 'Faux' WHERE id = $1", [measurement, me]);
    expect([await aside(wrong), await aside(elsewhere)]).toEqual(['accepté', 'accepté']);
    const right = { inspection_id: first.inspectionId, asset_id: truck.id, point_id: id, value: '9', recorded_by: me, replaces_id: wrong };
    expect(await put(org, 'inspection_measurement', { ...right, replaces_id: elsewhere })).toBe('23514 inspection_measurement_replaces_other');
    expect(await put(org, 'inspection_measurement', right)).toBe('accepté');
    const { rows } = await admin.query<{ id: string }>('SELECT id FROM maintenance.inspection_measurement WHERE replaces_id = $1', [wrong]);
    expect(await aside(rows[0]?.id)).toBe('accepté');
    expect(await put(org, 'inspection_measurement', right)).toBe('23505 inspection_measurement_replaces_key');
    // L'heure du retrait et celle de l'écart viennent de la base.
    const old = await admin.query(
      `SELECT FROM maintenance.measurement_point WHERE tenant_id = $1 AND retired_at < '2022-01-01'
       UNION ALL SELECT FROM maintenance.inspection_measurement WHERE tenant_id = $1 AND discarded_at < '2022-01-01'`,
      [org.tenant],
    );
    expect(old.rowCount).toBe(0);

    await raw(org, "UPDATE assets.asset SET lifecycle = 'RETIRED', retired_at = now() WHERE id = $1", [truck.id]);
    expect(await put(org, 'inspection', { asset_id: truck.id, inspected_at: past(hour), recorded_by: me })).toBe('23514 inspection_asset_retired');
    expect(await put(org, 'inspection_limit', { point_id: id, asset_id: truck.id, low_limit: '2', created_by: me })).toBe('23514 inspection_asset_retired');
  });

  it('chaque renvoi vise une ligne du même client', async () => {
    const [org, other] = [await client(), await client()];
    const [mine, foreign] = [await machine(org), await machine(other)];
    const [id, theirs] = [await point(org, mine, { lowLimit: '3' }), await point(other, foreign, { lowLimit: '3' })];
    const kept = await inspect(org, mine, [[id, '2']]);
    const wrong = await measured(other, foreign, theirs, '2');
    const stranger = other.member.id;
    const me = org.member.id;
    expect(await put(org, 'inspection_limit', { point_id: id, asset_id: foreign.id, low_limit: '2', created_by: me })).toMatch(/inspection_limit_asset_fkey|measurement_point_other_class/);
    expect(await direct(org, 'UPDATE maintenance.measurement_point SET retired_by = $2, retired_at = now() WHERE id = $1', [id, stranger])).toMatch(/^23503 /);
    const measurement = kept.measurements[0]?.id;
    expect(
      await direct(org, "UPDATE maintenance.inspection_measurement SET discarded_by = $2, discarded_at = now(), discard_reason = 'Faux' WHERE id = $1", [measurement, stranger]),
    ).toMatch(/^23503 /);
    const row = { inspection_id: kept.inspectionId, asset_id: mine.id, point_id: id, value: '9', recorded_by: me };
    expect(await put(org, 'inspection_measurement', { ...row, replaces_id: wrong.id })).toMatch(/^23503 inspection_measurement_replaces_fkey$|kept_key/);
    for (const [table, expected] of Object.entries(expectedKeys)) {
      const { rows } = await admin.query<{ text: string }>(
        `SELECT regexp_replace(pg_get_constraintdef(oid), '^FOREIGN KEY \\((.*?)\\) REFERENCES ', '\\1 → ') AS text
         FROM pg_constraint WHERE contype = 'f' AND conrelid = $1::regclass`,
        [`maintenance.${table}`],
      );
      expect(rows.map(({ text }) => text).sort(), table).toEqual([...expected].sort());
    }
  });

  it('un nombre impossible, un texte vide ou trop long est refusé par la base', async () => {
    const org = await client();
    const truck = await machine(org);
    const me = org.member.id;
    const id = await point(org, truck);
    for (const value of ['NaN', 'Infinity', '-Infinity', '1000000000', '0.0001']) {
      for (const [side, limit] of [['low', '1'], ['high', '999999999']] as const) {
        const given = { point_id: id, [`${side}_limit`]: limit, [`${side}_warning`]: value, created_by: me };
        expect(await put(org, 'inspection_limit', given), `${side} ${value}`).toContain(`inspection_limit_${side}_warning_check`);
      }
      const written = refusal(() =>
        inTenant(app, org.tenant, async () => {
          const [text, values] = insertion(org, 'inspection', { asset_id: truck.id, inspected_at: past(hour), recorded_by: me });
          const { rows } = await app.query<{ id: string }>(`${text} RETURNING id`, values);
          await app.query(...insertion(org, 'inspection_measurement', { inspection_id: rows[0]?.id, asset_id: truck.id, point_id: id, value, recorded_by: me }));
        }),
      );
      expect(await written, value).toBe('23514 inspection_measurement_value_check');
    }
    const row = { class_id: truck.classId, name: 'Jeu', method: 'Cale', unit_code: 'MILLIMETRE', created_by: me };
    for (const [column, most] of [['name', textLimits.name], ['position', textLimits.name], ['method', textLimits.note], ['conditions', textLimits.note]] as const) {
      for (const text of [' ', 'x'.repeat(most + 1)]) {
        expect(await put(org, 'measurement_point', { ...row, [column]: text }), column).toBe(`23514 measurement_point_${column}_check`);
      }
    }
    for (const note of [' ', 'x'.repeat(textLimits.note + 1)]) {
      expect(await put(org, 'inspection', { asset_id: truck.id, inspected_at: past(hour), recorded_by: me, note })).toBe('23514 inspection_note_check');
    }
    expect(await direct(org, 'UPDATE maintenance.measurement_point SET retired_at = now() WHERE id = $1', [id])).toBe('23514 measurement_point_retired_check');
  });

  it('une transaction plus ancienne n’ajoute rien à une inspection écrite depuis', async () => {
    const org = await client();
    const truck = await machine(org);
    const [id, other] = [await point(org, truck), await point(org, truck, { name: 'Autre' })];
    const late = await refusal(() =>
      inTenant(app, org.tenant, async () => {
        await app.query('SELECT now()');
        const { inspectionId } = await inspect(org, truck, [[id, '2']]);
        await app.query(...insertion(org, 'inspection_measurement', { inspection_id: inspectionId, asset_id: truck.id, point_id: other, value: '2', recorded_by: org.member.id }));
      }),
    );
    expect(late).toBe('23514 inspection_measurement_late');
  });

  it('un actif qui sort attend l’inspection ou la limite en cours', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await point(org, truck);
    for (const row of [
      insertion(org, 'inspection', { asset_id: truck.id, inspected_at: past(hour), recorded_by: org.member.id }),
      insertion(org, 'inspection_limit', { point_id: id, asset_id: truck.id, low_limit: '2', created_by: org.member.id }),
    ]) {
      await inTenant(app, org.tenant, async () => {
        await app.query(...row);
        const leaving = await refusal(() =>
          inTenant(admin, org.tenant, async () => {
            await admin.query("SET LOCAL session_replication_role = replica; SET LOCAL lock_timeout = '300ms'");
            await admin.query("UPDATE assets.asset SET lifecycle = 'RETIRED', retired_at = now() WHERE id = $1", [truck.id]);
          }),
        );
        expect(leaving, row[0]).toBe('55P03');
      });
    }
  });

  it('une unité ou un système retiré de la liste ne se choisit plus ; l’ancien point continue', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await point(org, truck, { unitCode: 'PERCENT', systemCode: 'BODY' });
    await admin.query("UPDATE packs.taxonomy_item SET retired_at = now() WHERE code IN ('PERCENT', 'BODY')");
    try {
      expect(await refusal(() => point(org, truck, { name: 'B', unitCode: 'PERCENT' }))).toBe('maintenance.unit_unknown');
      expect(await refusal(() => point(org, truck, { name: 'B', systemCode: 'BODY' }))).toBe('maintenance.system_unknown');
      expect((await measured(org, truck, id, '40')).verdict).toBe('NO_LIMIT');
      expect(await refusal(() => as(org, (t, caller) => retireMeasurementPoint(t, caller, id)))).toBe('accepté');
    } finally {
      await admin.query("UPDATE packs.taxonomy_item SET retired_at = NULL WHERE code IN ('PERCENT', 'BODY')");
    }
  });

  it('une mesure en cours et un changement de limite se suivent, verrou de la base compris', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await point(org, truck, { lowLimit: '3' });
    const waits = ([text, values]: [string, unknown[]]) =>
      refusal(() =>
        inTenant(second, org.tenant, async () => {
          await second.query("SET LOCAL lock_timeout = '300ms'");
          await second.query(text, values);
        }),
      );
    const limit = insertion(org, 'inspection_limit', { point_id: id, low_limit: '5', created_by: org.member.id });
    const visit = insertion(org, 'inspection', { asset_id: truck.id, inspected_at: past(hour), recorded_by: org.member.id });
    await inTenant(app, org.tenant, async () => {
      const { rows } = await app.query<{ id: string }>(`${visit[0]} RETURNING id`, visit[1]);
      await app.query(...insertion(org, 'inspection_measurement', { inspection_id: rows[0]?.id, asset_id: truck.id, point_id: id, value: '4', recorded_by: org.member.id }));
      expect(await waits(limit)).toBe('55P03');
    });
    let judged: Promise<{ verdict: string }> | undefined;
    await inTenant(app, org.tenant, async () => {
      await app.query(...limit);
      expect(await waits(limit)).toBe('55P03');
      judged = measured(org, truck, id, '4');
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    expect((await judged)?.verdict).toBe('CRITICAL');
  });

  it('chaque écriture laisse sa trace dans le journal d’audit', async () => {
    const org = await client();
    const truck = await machine(org);
    const id = await point(org, truck, { lowLimit: '3' });
    await discard(org, (await measured(org, truck, id, '2')).id, { value: '4' });
    const { rows } = await admin.query<{ name: string; actions: string[] }>(
      `SELECT split_part(object_type, '.', 2) AS name, array_agg(action::text ORDER BY id) AS actions FROM ops.audit_log
       WHERE tenant_id = $1 AND object_type ~ 'inspection|measurement' GROUP BY 1 ORDER BY 1`,
      [org.tenant],
    );
    expect(rows).toEqual([
      { name: 'inspection', actions: ['INSERT'] },
      { name: 'inspection_limit', actions: ['INSERT'] },
      { name: 'inspection_measurement', actions: ['INSERT', 'UPDATE', 'INSERT'] },
      { name: 'measurement_point', actions: ['INSERT'] },
    ]);
  });

  it('la plus longue inspection acceptée s’enregistre en une fois', async () => {
    const org = await client();
    const truck = await machine(org);
    await inTenant(owner, org.tenant, () =>
      owner.query(
        `INSERT INTO maintenance.measurement_point (tenant_id, class_id, name, method, unit_code, created_by)
         SELECT $1, $2, 'Point ' || n, 'Cale', 'MILLIMETRE', $3 FROM generate_series(1, $4::int) n`,
        [org.tenant, truck.classId, org.member.id, listLimits.inspectionMeasurements],
      ),
    );
    const all = (await points(org)).map(({ id }): [MeasurementPointId, string] => [id, '1']);
    expect((await inspect(org, truck, all)).measurements).toHaveLength(listLimits.inspectionMeasurements);
  });
});
