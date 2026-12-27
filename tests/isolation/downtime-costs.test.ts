// Où partent les jours d'arrêt et ce qu'ils coûtent (mission 3.1) avec la vraie base : étapes lues dans les
// historiques, coût d'une journée daté, droits par nœud, égalité avec la disponibilité et isolation entre clients.
import { listTracking } from '@nexttransit/assets';
import { openDatabase, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  RuleViolation,
  type AssetClassId,
  type AssetId,
  type DefectId,
  type MembershipId,
  type OrgNodeId,
  type TenantId,
  type UserId,
  type WorkOrderId,
} from '@nexttransit/domain';
import { authorize } from '@nexttransit/identity';
import {
  availabilityOf,
  downtimeCostsOf,
  listDowntimeRates,
  moveWorkOrder,
  proposeWorkOrder,
  reportDefect,
  setDowntimeRate,
  triageDefect,
  type Caller,
} from '@nexttransit/maintenance';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture } from './fixture.ts';
import { pastTransfer } from './transfer.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let api: Database;
let make: ReturnType<typeof fixture>;
let app: pg.Client;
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
  admin = await database.connect();
});
afterAll(async () => {
  await (api as Database | undefined)?.close();
  await (database as ProductDatabase | undefined)?.stop();
});

const day = 24 * 3_600_000;
/** Octobre 2026 à l'heure d'Alger (UTC+1), entièrement passé. */
const at = (date: number, hours = 0) => new Date(Date.UTC(2026, 9, date, hours - 1));
const october = { from: at(1), to: at(32) };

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

interface Member {
  id: MembershipId;
  userId: UserId;
}
interface Client {
  tenant: TenantId;
  member: Member;
}
interface Truck {
  id: AssetId;
  site: OrgNodeId;
  classId: AssetClassId;
  code: string;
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

async function truck({ tenant }: Client, activatedAt = at(-60)): Promise<Truck> {
  const { id } = await make.asset(tenant);
  await history("UPDATE assets.asset SET lifecycle = 'ACTIVE', activated_at = $2, internal_code = upper(internal_code) WHERE id = $1", [id, activatedAt]);
  const { rows } = await admin.query<{ site: OrgNodeId; classId: AssetClassId; code: string }>(
    `SELECT e.org_node_id AS site, a.class_id AS "classId", a.internal_code AS code
     FROM assets.asset a JOIN org.operational_entity e ON e.id = a.entity_id WHERE a.id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new Error('actif sans site');
  return { id, ...row };
}

const stop = ({ tenant, member }: Client, asset: Truck, start: Date, end: Date | null, more: { plannedEnd?: Date; defect?: string } = {}) =>
  history(
    `INSERT INTO maintenance.downtime_event
       (tenant_id, asset_id, cause, started_at, planned_end_at, ended_at, note, declared_by, ended_by, defect_id)
     VALUES ($1, $2, $3, $4, $5, $6, 'Motif fictif', $7, $8, $9)`,
    [tenant, asset.id, more.plannedEnd ? 'WORKSHOP_SLOT' : 'BREAKDOWN', start, more.plannedEnd ?? null, end, member.id, end && member.id, more.defect ?? null],
  );

/** Une anomalie et son historique ; `order` : l'ordre auquel elle est rattachée aujourd'hui. */
async function defect(
  { tenant, member }: Client,
  asset: Truck,
  { reported, observed = reported, severity = 'HIGH', order = null, steps = [] }: {
    reported: Date; observed?: Date; severity?: string; order?: string | null; steps?: [status: string, at: Date][];
  },
): Promise<string> {
  const status = steps.at(-1)?.[0] ?? 'REPORTED';
  const triaged = steps[0]?.[1] ?? null;
  const id = await history(
    `INSERT INTO maintenance.defect (tenant_id, asset_id, reported_severity, severity, description, observed_at, reported_by,
       reported_at, status, triaged_by, triaged_at, rejection_reason, work_order_id)
     VALUES ($1, $2, $3, $3, 'Anomalie fictive', $4, $5, $6, $7, $8, $9, $10, $11)`,
    [tenant, asset.id, severity, observed, member.id, reported, status, triaged && member.id, triaged, status === 'REJECTED' ? 'Motif' : null, order],
  );
  let from = 'REPORTED';
  for (const [to, when] of steps) {
    await history(
      `INSERT INTO maintenance.defect_transition (tenant_id, defect_id, from_status, to_status, from_severity, to_severity, actor_id, at, reason)
       VALUES ($1, $2, $3, $4, $5, $5, $6, $7, 'Motif')`,
      [tenant, id, from, to, severity, member.id, when],
    );
    from = to;
  }
  return id;
}

let numbers = 0;
/** Un ordre et son historique ; le premier pas est sa proposition. */
async function order({ tenant, member }: Client, asset: Truck, steps: [status: string, at: Date][]): Promise<string> {
  const [status, last] = steps.at(-1) ?? ['PROPOSED', at(1)];
  const id = await history(
    `INSERT INTO maintenance.work_order (tenant_id, number, asset_id, kind, description, status, proposed_by, proposed_at, status_by, closed_at)
     VALUES ($1, $2, $3, 'CORRECTIVE', 'Travail fictif', $4, $5, $6, $5, $7)`,
    [tenant, ++numbers, asset.id, status, member.id, steps[0]?.[1], status === 'CLOSED' ? last : null],
  );
  let from: string | null = null;
  for (const [to, when] of steps) {
    await history(
      `INSERT INTO maintenance.work_order_transition (tenant_id, work_order_id, from_status, to_status, actor_id, at, reason)
       VALUES ($1, $2, $3, $4, $5, $6, 'Motif')`,
      [tenant, id, from, to, member.id, when],
    );
    from = to;
  }
  return id;
}

/** Agit comme l'API : client et acteur de la session, droits relus en base. */
function as<T>({ tenant }: Client, member: Member, work: (transaction: TenantTransaction, caller: Caller) => Promise<T>) {
  const actor = { kind: 'MEMBER', membershipId: member.id } as const;
  return withTenant(
    api,
    tenant,
    (transaction) => {
      const authorization = authorize(transaction, actor);
      return work(transaction, {
        membershipId: member.id,
        userId: member.userId,
        channel: 'web',
        self: member.id,
        can: (permission, node) => authorization.can(permission, node),
        visibleNodes: (permission) => authorization.visibleNodes(permission),
      });
    },
    actor,
  );
}

const costs = (org: Client, member = org.member, { from, to } = october) =>
  as(org, member, async (transaction, caller) => {
    const authorization = authorize(transaction, { kind: 'MEMBER', membershipId: member.id });
    const reader = { can: authorization.can.bind(authorization), visibleNodes: authorization.visibleNodes.bind(authorization) };
    const tracked = await listTracking(transaction, reader, { from, until: to });
    const fleet = await availabilityOf(transaction, caller, { from, to, tracked });
    return { ...(await downtimeCostsOf(transaction, caller, { from, to, tracked })), fleet: fleet.fleet };
  });

const rate = (
  org: Client,
  target: { classId: AssetClassId } | { assetCode: string },
  amount: string | null,
  validFrom = '2026-01-01',
  { member = org.member, currency = 'DZD' } = {},
) =>
  as(org, member, (transaction, caller) =>
    setDowntimeRate(transaction, caller, {
      classId: null,
      assetCode: null,
      ...target,
      cost: amount === null ? null : { amount, currency },
      validFrom,
    }),
  );
const rates = (org: Client, member = org.member) => as(org, member, (transaction, caller) => listDowntimeRates(transaction, caller));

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

/** Étape → jours non planifiés. */
const days = (steps: readonly { step: string; unplanned: number }[]) =>
  Object.fromEntries(steps.map(({ step, unplanned }) => [step, unplanned / day]));

describe('transfert pendant un arrêt', () => {
  it('chaque site compte sa part et son coût, et ne montre que ses ordres de travail', async () => {
    const org = await client();
    const [asset, other] = [await truck(org), await truck(org)];
    await rate(org, { classId: asset.classId }, '10000');
    await stop(org, asset, at(10), at(20));
    const early = await order(org, asset, [['PROPOSED', at(11)], ['CLOSED', at(13)]]);
    const late = await order(org, asset, [['PROPOSED', at(17)], ['CLOSED', at(20)]]);
    await pastTransfer(admin, { tenant: org.tenant, asset: asset.id, from: asset.site, to: other.site, by: org.member.id, arrivedAt: at(16) });

    const parts = async (member?: Member) =>
      (await costs(org, member)).stops
        .map(({ asset: { siteId }, total, workOrders, shared }) => [siteId, total.unplanned / day, total.costs[0]?.amount, workOrders.map(({ id }) => id), shared])
        .sort(([, a], [, b]) => Number(b) - Number(a));
    const [first, last] = [[asset.site, 6, '60000.00', [early], true], [other.site, 4, '40000.00', [late], true]];
    expect(await parts()).toEqual([first, last]);
    const whole = await costs(org);
    expect(whole.total).toMatchObject({ unplanned: 10 * day, costs: [{ amount: '100000.00' }] });
    // Un arrêt partagé n'en fait qu'un, étape par étape comme au total.
    expect(whole.steps.every(({ stops }) => stops === 1)).toBe(true);
    expect(whole.fleet.unplannedStops).toBe(1);
    expect(await parts(await colleague(org, 'FLEET_MANAGER', asset.site))).toEqual([first]);
    const local = await colleague(org, 'FLEET_MANAGER', other.site);
    expect(await parts(local)).toEqual([last]);
    // Un arrêt entier d'avant l'arrivée : l'historique de l'équipement suit, son coût aussi ; jamais dans l'autre sens.
    const stays = (member: Member) =>
      as(org, member, (transaction) => {
        const authorization = authorize(transaction, { kind: 'MEMBER', membershipId: member.id });
        const reader = { can: authorization.can.bind(authorization), visibleNodes: authorization.visibleNodes.bind(authorization) };
        return listTracking(transaction, reader, { from: october.from, until: october.to, asset: asset.id });
      });
    const everything = await stays(org.member);
    const pastOf = async (member: Member) => {
      const { stops } = await as(org, member, (transaction, caller) => downtimeCostsOf(transaction, caller, { ...october, tracked: everything }));
      return { allowed: (await stays(member)).length, stops: stops.map(({ costReadable }) => costReadable) };
    };
    expect(await pastOf(local)).toEqual({ allowed: 2, stops: [true, true] });
    // Séjours transmis par erreur : seule sa part se relit.
    expect(await pastOf(await colleague(org, 'FLEET_MANAGER', asset.site))).toEqual({ allowed: 0, stops: [true] });
  });
});

describe('étapes', () => {
  it('un arrêt se découpe de la panne à la remise en service, avec le coût de chaque étape', async () => {
    const org = await client();
    const asset = await truck(org);
    await rate(org, { classId: asset.classId }, '10000');
    const work = await order(org, asset, [
      ['PROPOSED', at(5)], ['APPROVED', at(7)], ['WAITING_PARTS', at(8)], ['IN_PROGRESS', at(14)], ['TO_VERIFY', at(16)], ['CLOSED', at(17)],
    ]);
    const cause = await defect(org, asset, {
      observed: at(1),
      reported: at(3),
      order: work,
      steps: [['TRIAGED', at(4)], ['LINKED', at(5)], ['RESOLVED', at(17)]],
    });
    await stop(org, asset, at(3), at(18), { defect: cause });
    const report = await costs(org);
    expect(report.formula).toEqual({ id: 'FL-20', version: 2 });
    expect(days(report.steps)).toEqual({ TRIAGE: 1, ORDER: 1, APPROVE: 2, START: 1, PARTS: 6, REPAIR: 2, VERIFY: 1, RELEASE: 1 });
    expect(Object.fromEntries(report.steps.map(({ step, costs: [money] }) => [step, money?.amount]))).toEqual({
      TRIAGE: '10000.00', ORDER: '10000.00', APPROVE: '20000.00', START: '10000.00', PARTS: '60000.00', REPAIR: '20000.00', VERIFY: '10000.00', RELEASE: '10000.00',
    });
    expect(report.total).toEqual({ planned: 0, unplanned: 15 * day, uncosted: 0, costs: [{ currency: 'DZD', amount: '150000.00' }] });
    expect(report.stops).toMatchObject([
      { asset: { id: asset.id }, cause: 'BREAKDOWN', defect: { observedAt: at(1), reportedAt: at(3) }, workOrders: [{ id: work }], costReadable: true },
    ]);
  });

  it('un arrêt sans anomalie ni ordre est « cause pas encore signalée » ; une anomalie plus ancienne ne l’explique que si elle est critique', async () => {
    const org = await client();
    const [bare, minor, critical, during, other] = [await truck(org), await truck(org), await truck(org), await truck(org), await truck(org)];
    for (const asset of [bare, minor, critical, during]) await stop(org, asset, at(10), at(12));
    await defect(org, minor, { reported: at(2) });
    await defect(org, critical, { reported: at(2), severity: 'CRITICAL', steps: [['TRIAGED', at(3)]] });
    await defect(org, during, { reported: at(11) });
    // L'ordre d'un autre actif ne dit rien d'eux.
    await order(org, other, [['PROPOSED', at(9)]]);
    const { stops } = await costs(org);
    expect(Object.fromEntries(stops.map((one) => [one.asset.id, days(one.steps)]))).toEqual({
      [bare.id]: { REPORT: 2 },
      [minor.id]: { REPORT: 2 },
      [critical.id]: { ORDER: 2 },
      [during.id]: { REPORT: 1, TRIAGE: 1 },
    });
  });

  it('la gravité compte au moment de l’arrêt : relevée après coup, elle ne change pas un arrêt passé', async () => {
    const org = await client();
    const [later, during, lowered] = [await truck(org), await truck(org), await truck(org)];
    for (const asset of [later, during, lowered]) await stop(org, asset, at(10), at(12));
    const change = async (asset: Truck, from: string, to: string, when: Date) => {
      const id = await defect(org, asset, { reported: at(2), severity: from });
      await history('UPDATE maintenance.defect SET severity = $2 WHERE id = $1', [id, to]);
      await history(
        `INSERT INTO maintenance.defect_transition (tenant_id, defect_id, from_status, to_status, from_severity, to_severity, actor_id, at, reason)
         VALUES ($1, $2, 'REPORTED', 'REPORTED', $3, $4, $5, $6, 'Motif')`,
        [org.tenant, id, from, to, org.member.id, when],
      );
    };
    await change(later, 'LOW', 'CRITICAL', at(30));
    await change(during, 'LOW', 'CRITICAL', at(11));
    await change(lowered, 'CRITICAL', 'LOW', at(9));
    const { stops } = await costs(org);
    expect(Object.fromEntries(stops.map((one) => [one.asset.id, days(one.steps)]))).toEqual({
      [later.id]: { REPORT: 2 },
      [during.id]: { TRIAGE: 2 },
      [lowered.id]: { REPORT: 2 },
    });
  });

  it('l’anomalie qui a causé l’arrêt suit l’ordre auquel elle était rattachée, même annulé, pas un autre plus avancé', async () => {
    const org = await client();
    const asset = await truck(org);
    await order(org, asset, [['PROPOSED', at(1)], ['APPROVED', at(1, 1)], ['IN_PROGRESS', at(1, 2)]]);
    const first = await order(org, asset, [['PROPOSED', at(3)], ['APPROVED', at(5)], ['CANCELLED', at(6)]]);
    const second = await order(org, asset, [['PROPOSED', at(7)], ['APPROVED', at(8)], ['WAITING_PARTS', at(10)], ['CANCELLED', at(12)]]);
    const third = await order(org, asset, [['PROPOSED', at(13)]]);
    const cause = await defect(org, asset, {
      reported: at(2),
      order: third,
      steps: [['TRIAGED', at(2, 12)], ['LINKED', at(3)], ['TRIAGED', at(6)], ['LINKED', at(7)], ['TRIAGED', at(12)], ['LINKED', at(13)]],
    });
    await stop(org, asset, at(2), at(15), { defect: cause });
    const { stops } = await costs(org);
    // Approbation : 2 jours du premier ordre, 1 du deuxième, 2 du troisième. Atelier : 1 puis 2.
    expect(days(stops[0]?.steps ?? [])).toEqual({ TRIAGE: 0.5, ORDER: 0.5 + 1 + 1, APPROVE: 5, START: 3, PARTS: 2 });
    expect(stops[0]?.workOrders).toHaveLength(4);
    expect(stops[0]?.workOrders.map(({ id }) => id)).toEqual(expect.arrayContaining([first, second, third]));
  });

  it('un ordre fini entre deux arrêts du même actif n’entre que dans le premier', async () => {
    const org = await client();
    const asset = await truck(org);
    const done = await order(org, asset, [['PROPOSED', at(2)], ['CANCELLED', at(5)]]);
    await stop(org, asset, at(2), at(6));
    await stop(org, asset, at(10), at(12));
    const { stops } = await costs(org);
    expect(stops.map(({ workOrders }) => workOrders.map(({ id }) => id))).toEqual([[done], []]);
  });

  it('un ordre fini avant l’arrêt, ou ouvert après, n’y entre pas', async () => {
    const org = await client();
    const asset = await truck(org);
    await order(org, asset, [['PROPOSED', at(1)], ['APPROVED', at(2)], ['IN_PROGRESS', at(3)], ['TO_VERIFY', at(4)], ['CLOSED', at(5)]]);
    await order(org, asset, [['PROPOSED', at(20)]]);
    await stop(org, asset, at(10), at(12));
    const { stops } = await costs(org);
    expect(stops.map(({ steps, workOrders }) => [days(steps), workOrders])).toEqual([[{ REPORT: 2 }, []]]);
  });

  it('l’ordre annulé d’une anomalie se retrouve, avec les vraies commandes', async () => {
    const org = await client();
    const asset = await truck(org);
    const { defectId } = await as(org, org.member, (transaction, caller) =>
      reportDefect(transaction, caller, {
        assetId: asset.id, severity: 'HIGH', description: 'Frein qui grince', observedAt: new Date(Date.now() - day), immobilize: true,
      }),
    );
    const step = <T>(work: (transaction: TenantTransaction, caller: Caller) => Promise<T>) => as(org, org.member, work);
    const propose = async (ids: DefectId[]) => {
      const { workOrderId } = await step((transaction, caller) =>
        proposeWorkOrder(transaction, caller, { assetId: asset.id, kind: 'CORRECTIVE', description: 'Plaquettes', defectIds: ids }),
      );
      return workOrderId;
    };
    const move = (workOrderId: WorkOrderId, to: 'APPROVED' | 'CANCELLED') =>
      step((transaction, caller) => moveWorkOrder(transaction, caller, { workOrderId, to, reason: 'Motif fictif' }));
    await step((transaction, caller) => triageDefect(transaction, caller, { defectId, severity: 'HIGH' }));
    const first = await propose([defectId]);
    await move(first, 'APPROVED');
    await move(first, 'CANCELLED');
    const second = await propose([defectId]);
    const now = new Date();
    const { stops } = await costs(org, org.member, { from: new Date(now.getTime() - day), to: now });
    // L'anomalie qui a causé l'arrêt prime : chaque étape vient de l'ordre auquel elle était rattachée.
    expect(stops[0]?.steps.map(({ step: one }) => one)).toEqual(['TRIAGE', 'ORDER', 'APPROVE', 'START']);
    expect(stops[0]?.workOrders.map(({ id }) => id)).toEqual([first, second]);
    // Le deuxième ordre, encore proposé, n'a jamais attendu devant l'atelier : ce temps vient du premier.
    const { rows } = await admin.query<{ approved: Date; cancelled: Date }>(
      `SELECT min(at) FILTER (WHERE to_status = 'APPROVED') AS approved, min(at) FILTER (WHERE to_status = 'CANCELLED') AS cancelled
       FROM maintenance.work_order_transition WHERE work_order_id = $1`,
      [first],
    );
    const start = stops[0]?.steps.find(({ step: one }) => one === 'START');
    expect(start?.unplanned).toBe((rows[0]?.cancelled.getTime() ?? 0) - (rows[0]?.approved.getTime() ?? 0));
  });

  it('le total est celui de la disponibilité : planifié, débordement, chevauchement de période, activation, sortie', async () => {
    const org = await client();
    const [a, b, c, draft] = [await truck(org), await truck(org), await truck(org, at(20)), await make.asset(org.tenant)];
    await stop(org, a, at(-3), at(4));
    await stop(org, a, at(30), null);
    await stop(org, b, at(10), at(15), { plannedEnd: at(12) });
    await stop(org, c, at(18), at(23));
    await stop(org, { ...a, id: draft.id }, at(5), at(9));
    await stop(org, b, at(32), at(33));
    // Parti le 12 octobre, dit après coup : l'arrêt se compte jusqu'à la fin de ce jour, comme la disponibilité.
    const gone = await truck(org);
    await stop(org, gone, at(10), at(25));
    await history("UPDATE assets.asset SET lifecycle = 'RETIRED', retired_at = $2, exited_on = '2026-10-12' WHERE id = $1", [gone.id, at(28)]);
    const report = await costs(org);
    expect([report.total.unplanned / day, report.total.planned / day]).toEqual([3 + 2 + 3 + 3 + 3, 2]);
    expect(report.fleet).toMatchObject({
      unplanned: report.total.unplanned,
      planned: report.total.planned,
      unplannedStops: report.stops.filter(({ total }) => total.unplanned > 0).length,
    });
    expect(report.stops.reduce((sum, { total }) => sum + total.unplanned, 0)).toBe(report.total.unplanned);
    // Le plus long temps non planifié d'abord.
    const unplanned = report.stops.map(({ total }) => total.unplanned);
    expect(unplanned).toEqual([...unplanned].sort((x, y) => y - x));
  });
});

describe("coût d'une journée d'arrêt", () => {
  it('sans coût, le temps reste non chiffré ; la classe chiffre, l’actif l’emporte, son retrait rend la classe', async () => {
    const org = await client();
    const asset = await truck(org);
    await stop(org, asset, at(1), at(11));
    const total = async () => (await costs(org)).total;
    expect(await total()).toMatchObject({ uncosted: 10 * day, costs: [] });
    expect((await costs(org)).withoutCost).toEqual([{ classId: asset.classId, className: expect.any(String) as string, uncosted: 10 * day }]);
    await rate(org, { classId: asset.classId }, '1000', '2026-10-06');
    expect(await total()).toMatchObject({ uncosted: 5 * day, costs: [{ currency: 'DZD', amount: '5000.00' }] });
    await rate(org, { assetCode: asset.code.toLowerCase() }, '3000.5', '2026-10-03');
    // Trois à dix : huit jours au coût de l'actif.
    expect(await total()).toMatchObject({ uncosted: 2 * day, costs: [{ amount: '24004.00' }] });
    await rate(org, { assetCode: asset.code }, null, '2026-10-08');
    // Cinq jours de l'actif, puis trois de la classe.
    expect(await total()).toMatchObject({ uncosted: 2 * day, costs: [{ amount: '18002.50' }] });
    expect((await costs(org)).withoutCost).toMatchObject([{ uncosted: 2 * day }]);
  });

  it('le même jour, le dernier écrit vaut ; le jour commence à minuit chez le client ; deux devises ne s’additionnent pas', async () => {
    const org = await client();
    const asset = await truck(org);
    await stop(org, asset, at(4, 12), at(6));
    await rate(org, { classId: asset.classId }, '1000', '2026-10-01');
    await rate(org, { classId: asset.classId }, '9999', '2026-10-05', { currency: 'EUR' });
    await rate(org, { classId: asset.classId }, '20', '2026-10-05', { currency: 'EUR' });
    expect((await costs(org)).total.costs).toEqual([{ currency: 'DZD', amount: '500.00' }, { currency: 'EUR', amount: '20.00' }]);
    expect((await rates(org)).classes).toMatchObject([
      {
        classId: asset.classId,
        history: [
          { validFrom: '2026-10-05', cost: { amount: '20', currency: 'EUR' } },
          { validFrom: '2026-10-01', cost: { amount: '1000', currency: 'DZD' } },
        ],
      },
    ]);
  });

  it('les classes sans coût se lisent de la plus longue à la plus courte ; chaque coût dit qui l’a saisi, et quand', async () => {
    const org = await client();
    const [short, long] = [await truck(org), await truck(org)];
    await stop(org, short, at(1), at(2));
    await stop(org, long, at(1), at(9));
    expect((await costs(org)).withoutCost.map(({ classId }) => classId)).toEqual([long.classId, short.classId]);
    await rate(org, { assetCode: short.code }, '10');
    const [found] = (await rates(org)).assets;
    expect(found?.history).toMatchObject([{ enteredBy: 'Personne fictive', cost: { amount: '10' } }]);
    expect(Math.abs((found?.history[0]?.enteredAt.getTime() ?? 0) - Date.now())).toBeLessThan(5_000);
  });

  it('une cible double ou absente, un actif inconnu, un montant ou un jour impossible sont refusés', async () => {
    const org = await client();
    const asset = await truck(org);
    const both = { classId: asset.classId, assetCode: asset.code };
    expect(await refusal(() => rate(org, both, '1'))).toBe('maintenance.rate_target');
    expect(await refusal(() => rate(org, { assetCode: 'INCONNU' }, '1'))).toBe('maintenance.asset_unknown');
    for (const amount of ['0', '-1', '1.1234567', '1000000000000', 'abc', 'NaN']) {
      expect(await refusal(() => rate(org, { classId: asset.classId }, amount)), amount).toBe('maintenance.amount_invalid');
    }
    for (const from of ['2026-02-30', '0226-01-01', 'demain']) {
      expect(await refusal(() => rate(org, { classId: asset.classId }, '1', from)), from).not.toBe('accepté');
    }
    expect(await rates(org)).toEqual({ classes: [], assets: [] });
  });
});

describe('droits et isolation', () => {
  it('l’atelier voit les jours sans l’argent ; un droit de site ne voit et ne règle que son site', async () => {
    const org = await client();
    const [mine, elsewhere] = [await truck(org), await truck(org)];
    for (const asset of [mine, elsewhere]) {
      await rate(org, { classId: asset.classId }, '1000');
      await stop(org, asset, at(1), at(asset === mine ? 3 : 5));
    }
    await rate(org, { assetCode: elsewhere.code }, '2000');
    const workshop = await colleague(org, 'WORKSHOP_MANAGER', null);
    const seen = await costs(org, workshop);
    expect(seen.total).toMatchObject({ unplanned: 6 * day, costs: [] });
    expect([seen.hidden, seen.hiddenSteps.get('REPORT'), seen.withoutCost]).toEqual([6 * day, 6 * day, []]);
    expect(seen.stops.map(({ costReadable }) => costReadable)).toEqual([false, false]);
    expect(await refusal(() => rates(org, workshop))).toBe('refusé');
    expect(await refusal(() => rate(org, { assetCode: mine.code }, '1', '2026-01-01', { member: workshop }))).toBe('maintenance.asset_unknown');

    const local = await colleague(org, 'CONTROLLER', mine.site);
    const onSite = await costs(org, local);
    expect([onSite.stops.map(({ asset }) => asset.id), onSite.total.costs, onSite.hidden]).toEqual([[mine.id], [{ currency: 'DZD', amount: '2000.00' }], 0]);
    expect((await rates(org, local)).assets).toEqual([]);
    expect(await refusal(() => rate(org, { classId: mine.classId }, '1', '2026-01-01', { member: local }))).toBe('refusé');
    expect(await refusal(() => rate(org, { assetCode: elsewhere.code }, '1', '2026-01-01', { member: local }))).toBe('maintenance.asset_unknown');
    expect(await refusal(() => rate(org, { assetCode: mine.code }, '5', '2026-01-01', { member: local }))).toBe('accepté');
    expect((await rates(org, local)).assets).toMatchObject([{ assetId: mine.id, internalCode: mine.code }]);

    // Lit tout le parc, mais l'argent d'un seul site : le reste est caché, pas « sans coût ».
    const mixed = await colleague(org, 'WORKSHOP_MANAGER', null);
    await make.role(org.tenant, mixed.id, 'FLEET_MANAGER', mine.site);
    const part = await costs(org, mixed);
    expect([part.total.unplanned, part.hidden, part.total.costs, part.withoutCost]).toEqual([6 * day, 4 * day, [{ currency: 'DZD', amount: '10.00' }], []]);

    // Qui lit sans régler ne règle pas, et qui n'a aucun rôle ne voit rien.
    const reader = await colleague(org, 'EXECUTIVE', null);
    expect(await refusal(() => rate(org, { assetCode: mine.code }, '1', '2026-01-01', { member: reader }))).toBe('maintenance.asset_unknown');
    expect(await refusal(() => rate(org, { classId: mine.classId }, '1', '2026-01-01', { member: reader }))).toBe('refusé');
    const nobody = await make.member(org.tenant);
    expect((await costs(org, nobody)).stops).toEqual([]);
    expect(await refusal(() => rates(org, nobody))).toBe('refusé');
  });

  it('deux sites de la même classe : le coût lu sur l’un ne chiffre pas l’autre', async () => {
    const org = await client();
    const [mine, elsewhere] = [await truck(org), await truck(org)];
    await history('UPDATE assets.asset SET class_id = $2 WHERE id = $1', [elsewhere.id, mine.classId]);
    await rate(org, { classId: mine.classId }, '1000');
    await stop(org, mine, at(1), at(3));
    await stop(org, elsewhere, at(1), at(5));
    const mixed = await colleague(org, 'WORKSHOP_MANAGER', null);
    await make.role(org.tenant, mixed.id, 'FLEET_MANAGER', mine.site);
    const report = await costs(org, mixed);
    expect([report.total.costs, report.hidden]).toEqual([[{ currency: 'DZD', amount: '2000.00' }], 4 * day]);
    expect(report.stops.map(({ asset, total }) => [asset.id, total.costs.length])).toEqual([[elsewhere.id, 0], [mine.id, 1]]);
  });

  it('les rôles qui lisent et qui règlent le coût sont ceux de la fiche, et aucun autre', async () => {
    const holders = async (permission: string) => {
      const { rows } = await admin.query<{ role: string }>(
        "SELECT role_code AS role FROM iam.role_permission WHERE permission_code = $1 AND role_code NOT LIKE 'ESSAI%'",
        [permission],
      );
      return rows.map(({ role }) => role).sort();
    };
    expect(await holders('downtime_cost.manage')).toEqual(['CONTROLLER', 'FINANCE_EXECUTIVE', 'TENANT_ADMIN']);
    expect(await holders('downtime_cost.read')).toEqual(['AUDITOR', 'CONTROLLER', 'EXECUTIVE', 'FINANCE_EXECUTIVE', 'FLEET_MANAGER', 'TENANT_ADMIN']);
  });

  it("rien d'un client n'entre chez l'autre : arrêts, ordres, coûts, classe ou code visés", async () => {
    const [org, other] = [await client(), await client()];
    const [asset, foreign] = [await truck(org), await truck(other)];
    await stop(org, asset, at(1), at(3));
    await stop(other, foreign, at(1), at(9));
    await order(other, foreign, [['PROPOSED', at(1)]]);
    await rate(other, { classId: foreign.classId }, '7000');
    await rate(other, { assetCode: foreign.code }, '8000');
    const report = await costs(org);
    expect(report.stops.map((one) => [one.asset.id, days(one.steps)])).toEqual([[asset.id, { REPORT: 2 }]]);
    expect(report.total).toMatchObject({ unplanned: 2 * day, uncosted: 2 * day, costs: [] });
    expect(await rates(org)).toEqual({ classes: [], assets: [] });
    expect(await refusal(() => rate(org, { classId: foreign.classId }, '1'))).toBe('refusé');
    expect(await refusal(() => rate(org, { assetCode: foreign.code }, '1'))).toBe('maintenance.asset_unknown');
    expect((await rates(other)).classes).toMatchObject([{ history: [{ cost: { amount: '7000' } }] }]);
  });
});

describe('règles tenues par la base, en SQL direct', () => {
  it('une seule cible, montant et devise ensemble, bornes, auteur, support, ajout seul', async () => {
    const org = await client();
    const asset = await truck(org);
    const someone = await make.member(org.tenant);
    const put = (row: Record<string, unknown>, settings: Record<string, string> = {}) =>
      refusal(() =>
        inTenant(app, org.tenant, async () => {
          for (const [name, value] of Object.entries(settings)) await app.query('SELECT set_config($1, $2, true)', [name, value]);
          const given = {
            tenant_id: org.tenant, class_id: asset.classId, valid_from: '2026-01-01', daily_cost: '5', currency: 'DZD', created_by: org.member.id, ...row,
          };
          const names = Object.keys(given);
          await app.query(
            `INSERT INTO maintenance.downtime_rate (${names.join(', ')}) VALUES (${names.map((_, i) => `$${String(i + 1)}`).join(', ')})`,
            Object.values(given),
          );
        }),
      );
    expect(await put({})).toBe('accepté');
    expect(await put({ daily_cost: null, currency: null })).toBe('accepté');
    const [stranger, abroad] = [await truck(org), await truck(await client())];
    expect(await put({ class_id: null, asset_id: stranger.id })).toBe('accepté');
    expect(await put({ class_id: null, asset_id: abroad.id })).toBe('23503 downtime_rate_asset_fkey');
    expect(await put({ asset_id: asset.id })).toBe('23514 downtime_rate_target_check');
    expect(await put({ class_id: null })).toBe('23514 downtime_rate_target_check');
    expect(await put({ daily_cost: null })).toBe('23514 downtime_rate_money_check');
    expect(await put({ currency: null })).toBe('23514 downtime_rate_money_check');
    for (const amount of ['0', '-5', 'NaN', 'Infinity', '1000000000000', '0.0000001']) {
      expect(await put({ daily_cost: amount }), amount).toBe('23514 downtime_rate_daily_cost_check');
    }
    expect(await put({ currency: 'dzd' })).toBe('23514 downtime_rate_currency_check');
    for (const from of ['1899-12-31', '3000-01-01', 'infinity']) {
      expect(await put({ valid_from: from }), from).toBe('23514 downtime_rate_valid_from_check');
    }
    const actor = (kind: string, id: string) => ({ 'app.actor_kind': kind, 'app.actor_id': id });
    expect(await put({}, actor('MEMBER', org.member.id))).toBe('accepté');
    expect(await put({ created_by: someone.id }, actor('MEMBER', org.member.id))).toBe('23514 downtime_rate_actor');
    expect(await put({}, actor('SUPPORT', org.member.id))).toBe('23514 downtime_rate_support');
    // L'heure vient de la base ; rien ne se modifie ni ne s'efface.
    expect(await put({ created_at: '2020-01-01' })).toBe('42501');
    for (const change of ['UPDATE maintenance.downtime_rate SET daily_cost = 1', 'DELETE FROM maintenance.downtime_rate']) {
      expect(await refusal(() => inTenant(app, org.tenant, () => app.query(change)))).toBe('42501');
    }
    const { rows } = await admin.query<{ count: string }>(
      "SELECT count(*) FROM ops.audit_log WHERE tenant_id = $1 AND object_type LIKE '%downtime_rate'",
      [org.tenant],
    );
    expect(Number(rows[0]?.count)).toBe(4);
  });

  it('l’heure de saisie est celle de chaque ligne, même écrites par une seule commande', async () => {
    const org = await client();
    const asset = await truck(org);
    const { rows } = await inTenant(app, org.tenant, () =>
      app.query<{ different: boolean }>(
        `WITH written AS (
           INSERT INTO maintenance.downtime_rate (tenant_id, class_id, valid_from, daily_cost, currency, created_by)
           SELECT $1::uuid, $2::uuid, '2026-10-01', amount, 'DZD', $3::uuid FROM generate_series(1, 50) amount RETURNING created_at)
         SELECT count(DISTINCT created_at) > 1 AS different FROM written`,
        [org.tenant, asset.classId, org.member.id],
      ),
    );
    expect(rows).toEqual([{ different: true }]);
    expect((await rates(org)).classes).toMatchObject([{ history: [{ cost: { amount: '50' } }] }]);
  });

  it('deux coûts du même jour s’attendent : le second écrit est toujours le dernier', async () => {
    const org = await client();
    const asset = await truck(org);
    const second = await database.connect('nt_app');
    const put = (on: pg.Client, amount: string) =>
      on.query(
        "INSERT INTO maintenance.downtime_rate (tenant_id, class_id, valid_from, daily_cost, currency, created_by) VALUES ($1, $2, '2026-10-01', $3, 'DZD', $4)",
        [org.tenant, asset.classId, amount, org.member.id],
      );
    const begin = async (on: pg.Client) => {
      await on.query('BEGIN');
      await on.query("SELECT set_config('app.tenant_id', $1, true)", [org.tenant]);
    };
    await begin(app);
    await begin(second);
    await put(app, '1');
    let done = false;
    const waiting = put(second, '2').then(() => {
      done = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(done).toBe(false);
    await app.query('COMMIT');
    await waiting;
    await second.query('COMMIT');
    expect((await rates(org)).classes).toMatchObject([{ history: [{ cost: { amount: '2' } }] }]);
  });
});
