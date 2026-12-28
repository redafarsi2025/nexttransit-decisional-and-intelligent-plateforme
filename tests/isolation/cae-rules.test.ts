// Les six règles CAE et les cinq indicateurs d'entretien et de réparation (mission 3.12), avec la vraie base et le vrai
// passage du worker. Le jugement seul a ses cas de référence dans tests/cae-rules.test.ts ; ici : ce que la base donne à
// chaque règle, comment un constat finit ou revient, les droits, et un second client qui ne voit et ne provoque rien. Les
// indicateurs sont refaits à la main, avec leurs lignes.
import { addDocument, addDocumentType, setDocumentNotice, withdrawDocument } from '@nexttransit/assets';
import { exceptionsResponse, type EngineRuleCode, type ExceptionsResponse, type IndicatorCode, type RuleParameters } from '@nexttransit/contracts';
import { openDatabase, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import { listAlerts, listExceptions, openAlertCase, readAlert, readCase, setAlertPolicy, setRule, treatAlert } from '@nexttransit/decision';
import {
  type AssetClassId,
  type AssetId,
  type MembershipId,
  type OrgNodeId,
  type ServicePlanId,
  type TenantId,
  type UserId,
} from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import { setIndicator } from '@nexttransit/kpi';
import { changeServiceSetting, createServicePlan, declareServiceBaseline, reviseServicePlan, type PlanCriterion } from '@nexttransit/maintenance';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readers, writers } from '../../apps/api/dist/callers.js';
import { computeIndicator } from '../../apps/api/dist/indicator-sources.js';
import { runAlertEngine } from '../../apps/workers/dist/alerts.js';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture } from './fixture.ts';
import { testPolicy } from './policy.ts';
import { pastTransfer } from './transfer.ts';

let database: ProductDatabase;
let api: Database;
let jobs: Database;
let make: ReturnType<typeof fixture>;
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
  parts: string;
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
  const parts = await history(`INSERT INTO assets.expense_category (tenant_id, nature, name, created_by) VALUES ($1, 'PARTS', 'Pièces', $2)`, [tenant, member.id]);
  return { tenant, entity, site: site.id, otherSite: otherSite.id, admin: member, parts };
}
async function memberWith({ tenant }: Company, role: string, node: OrgNodeId | null = null): Promise<Member> {
  const member = await make.member(tenant);
  await make.role(tenant, member.id, role, node);
  return member;
}

interface Truck {
  id: AssetId;
  classId: AssetClassId;
  meter: string;
}
/** Un équipement en service depuis six cents jours sur ce site ; `like` : de la même classe. */
async function truck(org: Company, code: string, { like, site = org.site, since = 600 }: { like?: Truck; site?: OrgNodeId; since?: number } = {}): Promise<Truck> {
  const { id } = await make.asset(org.tenant);
  const classId = like?.classId ?? (await make.assetClass(org.tenant, ['KM']));
  await history('UPDATE org.operational_entity SET org_node_id = $2 WHERE id = (SELECT entity_id FROM assets.asset WHERE id = $1)', [id, site]);
  await history(`UPDATE assets.asset SET lifecycle = 'ACTIVE', activated_at = $2, internal_code = $3, class_id = $4 WHERE id = $1`, [id, at(since), code, classId]);
  const meter = await history(`INSERT INTO assets.asset_meter (tenant_id, asset_id, class_id, kind) VALUES ($1, $2, $3, 'KM')`, [org.tenant, id, classId]);
  return { id, classId, meter };
}
const retire = ({ id }: Truck) => history(`UPDATE assets.asset SET lifecycle = 'RETIRED', retired_at = now() WHERE id = $1`, [id]);
const reading = (org: Company, { meter }: Truck, value: string, ago: number, reason: 'DECREASE' | 'JUMP' | null = null) =>
  history(
    `INSERT INTO assets.meter_reading (tenant_id, asset_meter_id, unit_code, value, read_at, quality, quality_reason, source_level, created_by)
     VALUES ($1, $2, 'KM', $3, $4, $5, $6, 'N0', $7)`,
    [org.tenant, meter, value, at(ago), reason === null ? 'VALID' : 'QUARANTINED', reason, org.admin.id],
  );
/** Une dépense payée à un fournisseur dont le nom ne doit sortir nulle part. */
const spend = (org: Company, { id }: Truck, amount: number, ago = 5, currency = 'DZD', place = org.site) =>
  history(
    `INSERT INTO assets.expense (tenant_id, spent_on, category_id, org_node_id, asset_id, amount, currency, supplier, source_level, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'Garage de M. Untel', 'N0', $8)`,
    [org.tenant, day(ago), org.parts, place, id, amount, currency, org.admin.id],
  );
const stop = (org: Company, { id }: Truck, ago: number, plannedEnd: number | null = null) =>
  history(
    `INSERT INTO maintenance.downtime_event (tenant_id, asset_id, cause, started_at, planned_end_at, note, declared_by) VALUES ($1, $2, $3, $4, $5, 'Motif fictif', $6)`,
    [org.tenant, id, plannedEnd === null ? 'BREAKDOWN' : 'WORKSHOP_SLOT', new Date(Date.now() - ago * 24 * hour), plannedEnd === null ? null : new Date(Date.now() - plannedEnd * 24 * hour), org.admin.id],
  );

let numbers = 0;
interface Repaired {
  /** Ouvert, puis clos, il y a tant de jours ; `null` : pas encore clos. */
  opened: number;
  closed?: number | null;
  found?: string | null;
  declared?: string | null;
  status?: 'IN_PROGRESS' | 'CANCELLED' | 'CLOSED';
  kind?: 'CORRECTIVE' | 'PREVENTIVE';
}
async function order(org: Company, { id }: Truck, { opened, closed = null, found = null, declared = null, status = closed === null ? 'IN_PROGRESS' : 'CLOSED', kind = 'CORRECTIVE' }: Repaired) {
  const work = await history(
    `INSERT INTO maintenance.work_order (tenant_id, number, asset_id, kind, description, status, proposed_by, proposed_at, status_by, closed_at)
     VALUES ($1, $2, $3, $8, 'Travail fictif', $4, $5, $6, $5, $7)`,
    [org.tenant, (numbers += 1), id, status, org.admin.id, at(opened), closed === null ? null : at(closed), kind],
  );
  if (found !== null) {
    await history(
      `INSERT INTO maintenance.repair_finding (tenant_id, work_order_id, cause, causal_confidence, system_code, recorded_by) VALUES ($1, $2, 'Cause fictive', 'CONFIRMED', $3, $4)`,
      [org.tenant, work, found, org.admin.id],
    );
  }
  if (declared !== null) {
    await history(
      `INSERT INTO maintenance.defect (tenant_id, asset_id, work_order_id, system_code, description, reported_severity, severity, status, observed_at, reported_by, triaged_by, triaged_at)
       VALUES ($1, $2, $3, $4, 'Signalement fictif', 'HIGH', 'HIGH', 'RESOLVED', $5, $6, $6, $5)`,
      [org.tenant, id, work, declared, at(opened), org.admin.id],
    );
  }
  return work;
}
const step = (org: Company, work: string, to: string, when: Date) =>
  history(`INSERT INTO maintenance.work_order_transition (tenant_id, work_order_id, to_status, actor_id, at) VALUES ($1, $2, $3, $4, $5)`, [org.tenant, work, to, org.admin.id, when]);

type Readers = ReturnType<typeof readers>;
type Writers = ReturnType<typeof writers>;
/** Agit comme l'API : client et acteur de la session, droits relus en base. */
function as<T>({ tenant }: Company, member: Member, work: (t: TenantTransaction, read: Readers, write: Writers) => Promise<T>) {
  const actor = { kind: 'MEMBER', membershipId: member.id } as const;
  return withTenant(api, tenant, (t) => work(t, readers(t, actor), writers(t, actor, { userId: member.userId } as Session)), actor);
}
const sent = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

/** Règle ses limites, et l'active au besoin. */
async function rule(org: Company, code: EngineRuleCode, parameters: RuleParameters = {}, mode: 'OBSERVATION' | 'ACTIVE' = 'OBSERVATION') {
  if (mode === 'ACTIVE') await as(org, org.admin, (t, _, write) => setAlertPolicy(t, write.decisions, testPolicy));
  await as(org, org.admin, (t, _, write) =>
    setRule(t, write.decisions, code, { mode, severity: 'HIGH', waitDays: 0, responsibleId: mode === 'ACTIVE' ? org.admin.id : null, escalationId: null, parameters }),
  );
}
const register = (org: Company, state: 'open' | 'ended' = 'open', member = org.admin) =>
  as(org, member, async (t, read) => exceptionsResponse.parse(sent(await listExceptions(t, read.decisions, { state, page: 1, size: 50 }))));
const alerts = async (org: Company, member = org.admin) =>
  (await as(org, member, (t, read) => listAlerts(t, read.decisions, { scope: 'all', state: 'open', page: 1, size: 50 }))).items;
const close = async (org: Company) => {
  for (const { id } of await alerts(org)) {
    await as(org, org.admin, (t, _, write) => treatAlert(t, write.decisions, id, { action: 'CLOSE', outcome: 'ACTION_DONE', verdict: 'CONFIRMED', note: null }));
  }
};
/** Un passage complet, puis ce que le registre dit de cette règle. */
async function judged(org: Company, code: EngineRuleCode) {
  expect(await runAlertEngine(jobs, { tenantId: org.tenant })).toEqual([]);
  const { items, checks } = await register(org);
  const { awaiting, insufficient } = checks.find(({ ruleCode }) => ruleCode === code) as ExceptionsResponse['checks'][number];
  const found = items.filter(({ ruleCode }) => ruleCode === code).sort((a, b) => a.record.label.localeCompare(b.record.label));
  return { found, labels: found.map(({ record }) => record.label), facts: found.map(({ facts }) => facts), awaiting, insufficient };
}
const ended = async (org: Company) => (await register(org, 'ended')).items.map(({ record, endReason }) => `${record.label} ${endReason ?? ''}`).sort();

// ————— CAE-01 —————

const yearly: PlanCriterion = { kind: 'DAYS', interval: '365', notice: '10', tolerance: '7' };
const plan = (org: Company, { classId }: Truck, criteria: PlanCriterion[] = [yearly]) =>
  as(org, org.admin, (t, _, write) =>
    createServicePlan(t, write.maintenance, { classId, assetId: null, replacesId: null, name: 'Vidange', work: 'Vidange fictive', systemCode: null, criteria }),
  );
const served = (org: Company, planId: ServicePlanId, { id }: Truck, ago: number | null, km?: string) =>
  as(org, org.admin, (t, _, write) =>
    declareServiceBaseline(t, write.maintenance, { planId, assetId: id, doneOn: ago === null ? null : day(ago), meters: km === undefined ? [] : [{ kind: 'KM', value: km }] }),
  );

describe('CAE-01, un entretien approche, est dû ou en retard', () => {
  const code = 'CAE-01';

  it('attend un plan du client, puis juge chaque équipement selon son dernier entretien', async () => {
    const org = await company();
    const late = await truck(org, 'RETARD');
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: true });
    const [soon, fine, unknown] = [await truck(org, 'BIENTOT', { like: late }), await truck(org, 'LOIN', { like: late }), await truck(org, 'INCONNU', { like: late })];
    await truck(org, 'SANS-PLAN');
    const service = await plan(org, late);
    await served(org, service, late, 380);
    await served(org, service, soon, 360);
    await served(org, service, fine, 30);
    const first = await judged(org, code);
    // Sans dernier entretien, ou sans plan, rien n'est conclu.
    expect(first).toMatchObject({ labels: ['BIENTOT', 'RETARD'], awaiting: false, insufficient: 2 });
    expect(first.facts).toMatchObject([
      { kind: 'SERVICE_DUE', plan: 'Vidange', state: 'SOON', criterion: 'DAYS', remaining: null, dueOn: day(-5), notice: '10', tolerance: '7', lastDoneOn: day(360), order: null, doubt: null },
      { state: 'OVERDUE', dueOn: day(15), lastDoneOn: day(380) },
    ]);
    expect(unknown.id).not.toBe(fine.id);
    // Fait : le cycle recommence. Un entretien annoncé puis retiré ne corrige rien.
    await served(org, service, late, 1);
    expect((await judged(org, code)).labels).toEqual(['BIENTOT']);
    expect(await ended(org)).toEqual(['RETARD PASS']);
  });

  it('un compteur dit le même seuil en kilomètres, et le plan changé n’est pas une correction', async () => {
    const org = await company();
    const one = await truck(org, 'KM');
    const service = await plan(org, one, [{ kind: 'KM', interval: '20000', notice: '2000', tolerance: '1000' }]);
    await reading(org, one, '100000', 60);
    await served(org, service, one, 60, '100000');
    await reading(org, one, '119500', 1);
    expect((await judged(org, code)).facts).toMatchObject([{ state: 'SOON', criterion: 'KM', remaining: '500', notice: '2000', tolerance: '1000' }]);
    await as(org, org.admin, (t, _, write) =>
      reviseServicePlan(t, write.maintenance, { planId: service, version: 1, name: 'Vidange', work: 'Vidange fictive', systemCode: null, criteria: [{ kind: 'KM', interval: '40000', notice: '2000', tolerance: '1000' }] }),
    );
    expect((await judged(org, code)).found).toEqual([]);
    expect(await ended(org)).toEqual(['KM NO_LONGER_CHECKED']);
  });

  it('alerte close au préavis : elle revient une fois la tolérance passée, pas avant', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    const service = await plan(org, one);
    await served(org, service, one, 366);
    await rule(org, code, {}, 'ACTIVE');
    await judged(org, code);
    expect(await alerts(org)).toHaveLength(1);
    await close(org);
    await judged(org, code);
    expect(await alerts(org)).toEqual([]);
    await as(org, org.admin, (t, _, write) =>
      reviseServicePlan(t, write.maintenance, { planId: service, version: 1, name: 'Vidange', work: 'Vidange fictive', systemCode: null, criteria: [{ ...yearly, tolerance: '0' }] }),
    );
    await judged(org, code);
    expect(await alerts(org)).toMatchObject([{ facts: { state: 'OVERDUE' } }]);
  });

  it('alerte close, entretien déclaré fait, puis déclaration corrigée : le retard revenu se signale à nouveau', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    const service = await plan(org, one);
    await served(org, service, one, 380);
    await rule(org, code, {}, 'ACTIVE');
    await judged(org, code);
    await close(org);
    await judged(org, code);
    expect(await alerts(org)).toEqual([]);
    await served(org, service, one, 1);
    expect((await judged(org, code)).found).toEqual([]);
    await served(org, service, one, 380);
    await judged(org, code);
    expect(await alerts(org)).toMatchObject([{ facts: { state: 'OVERDUE', lastDoneOn: day(380) } }]);
  });

  it('une échéance seulement estimée se signale avec son doute, et un relevé la dément', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    await as(org, org.admin, (t, _, write) => changeServiceSetting(t, write.maintenance, 90));
    const service = await plan(org, one, [{ kind: 'KM', interval: '20000', notice: '2000', tolerance: '1000' }]);
    await reading(org, one, '100000', 60);
    await served(org, service, one, 60, '100000');
    // Cinq cents kilomètres par jour jusqu'il y a quarante jours : l'échéance est sans doute passée.
    await reading(org, one, '110000', 40);
    expect((await judged(org, code)).facts).toMatchObject([{ state: 'UPCOMING', projected: true, doubt: 'ESTIMATED' }]);
    await reading(org, one, '110500', 1);
    expect((await judged(org, code)).found).toEqual([]);
    expect(await ended(org)).toEqual(['TR-1 PASS']);
  });
});

// ————— CAE-02 —————

describe('CAE-02, un coût bien au-dessus de la classe', () => {
  const code = 'CAE-02';
  const limits = { costMultiple: '2', minimumGroup: '3', periodDays: '30' };

  it('compare à la médiane de la classe, au-delà du multiple seulement, et dit ce qui manque', async () => {
    const org = await company();
    const dear = await truck(org, 'CHER');
    const [a, b, limit] = [await truck(org, 'A', { like: dear }), await truck(org, 'B', { like: dear }), await truck(org, 'LIMITE', { like: dear })];
    await spend(org, dear, 200.01);
    for (const one of [a, b]) await spend(org, one, 100);
    // Exactement le double n'est pas « au-delà ». Une dépense d'avant la période ne compte pas.
    await spend(org, limit, 100, 2);
    await spend(org, limit, 9000, 31);
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: true });
    await rule(org, code, limits);
    const { found, insufficient } = await judged(org, code);
    expect(insufficient).toBe(0);
    expect(found).toMatchObject([
      {
        record: { label: 'CHER' },
        facts: {
          kind: 'COST_ABOVE_GROUP', amount: '200.01', median: '100', currency: 'DZD', compared: 4, without: 0,
          firstDay: day(29), lastDay: day(0), costMultiple: '2', minimumGroup: 3, periodDays: 30, doubt: null,
        },
      },
    ]);
    // Un équipement sans dépense n'est pas un coût nul : le constat reste, avec son doute.
    await truck(org, 'SANS', { like: dear });
    expect((await judged(org, code)).facts).toMatchObject([{ compared: 4, without: 1, doubt: 'MISSING_COSTS' }]);
  });

  it('se tait sous l’effectif du client, devant une autre devise et devant un équipement trop récent', async () => {
    const org = await company();
    const dear = await truck(org, 'CHER');
    const [other, foreign] = [await truck(org, 'AUTRE', { like: dear }), await truck(org, 'DEVISE', { like: dear })];
    const recent = await truck(org, 'NEUF', { like: dear, since: 10 });
    await spend(org, dear, 9000);
    await spend(org, other, 10);
    await spend(org, foreign, 10, 5, 'EUR');
    await spend(org, recent, 10);
    await rule(org, code, limits);
    // Deux coûts comparables sur les trois demandés ; les deux autres équipements ne se comparent pas.
    expect(await judged(org, code)).toMatchObject({ found: [], insufficient: 4 });
  });

  it('une dépense annulée ou une limite changée ne dit jamais que le coût a baissé', async () => {
    const org = await company();
    const dear = await truck(org, 'CHER');
    const group = [await truck(org, 'A', { like: dear }), await truck(org, 'B', { like: dear })];
    for (const one of group) await spend(org, one, 100);
    await spend(org, dear, 100);
    const wrong = await spend(org, dear, 500);
    await rule(org, code, limits);
    expect((await judged(org, code)).labels).toEqual(['CHER']);
    await history(`UPDATE assets.expense SET cancelled_at = now(), cancelled_by = created_by, cancel_reason = 'Erreur' WHERE id = $1`, [wrong]);
    expect((await judged(org, code)).found).toEqual([]);
    expect(await ended(org)).toEqual(['CHER NO_LONGER_CHECKED']);
  });

  it('un équipement sorti du parc n’a pas vu son coût baisser', async () => {
    const org = await company();
    const dear = await truck(org, 'CHER');
    for (const name of ['A', 'B', 'C']) await spend(org, await truck(org, name, { like: dear }), 100);
    await spend(org, dear, 900);
    await rule(org, code, limits);
    expect((await judged(org, code)).labels).toEqual(['CHER']);
    await retire(dear);
    expect((await judged(org, code)).found).toEqual([]);
    expect(await ended(org)).toEqual(['CHER NO_LONGER_CHECKED']);
  });

  it('se compare dans l’entité juridique, et ne se lit qu’avec les dépenses de toute l’entité', async () => {
    const org = await company();
    const { nodeId: otherEntity } = await make.legalEntity(org.tenant);
    const far = (await make.node(org.tenant, 'SITE', { id: otherEntity, type: 'LEGAL_ENTITY' })).id;
    const dear = await truck(org, 'CHER');
    // Les comparables sont sur un autre site de la même entité.
    for (const name of ['A', 'B']) await spend(org, await truck(org, name, { like: dear, site: org.otherSite }), 100, 5, 'DZD', org.otherSite);
    // Ceux d'une autre entité juridique ne comptent pas : ils feraient taire la règle.
    for (const name of ['X', 'Y', 'Z']) await spend(org, await truck(org, name, { like: dear, site: far }), 9000, 5, 'DZD', far);
    // Une dépense payée par l'autre entité ne se compare pas, et ne se dit pas.
    const shared = await truck(org, 'PARTAGE', { like: dear });
    await spend(org, shared, 5000);
    await spend(org, shared, 1, 5, 'DZD', far);
    await spend(org, dear, 900);
    await rule(org, code, limits, 'ACTIVE');
    const { found, insufficient } = await judged(org, code);
    expect(insufficient).toBe(1);
    expect(found).toMatchObject([
      { subject: { kind: 'ASSET', id: dear.id, nodeId: org.entity }, record: { label: 'CHER' }, facts: { amount: '900', median: '100', compared: 3, without: 1 } },
    ]);
    const onSite = await memberWith(org, 'FLEET_MANAGER', org.site);
    const elsewhere = await memberWith(org, 'FLEET_MANAGER', otherEntity);
    const whole = await memberWith(org, 'FLEET_MANAGER', org.entity);
    for (const member of [onSite, elsewhere]) {
      expect((await register(org, 'open', member)).items).toEqual([]);
      expect(await alerts(org, member)).toEqual([]);
    }
    expect((await register(org, 'open', whole)).items).toHaveLength(1);
    const [alert] = await alerts(org, whole);
    if (!alert) throw new Error('aucune alerte');
    await expect(as(org, onSite, (t, read) => readAlert(t, read.decisions, alert.id))).rejects.toThrow();
    // Le dossier porte sur l'équipement : qui n'en lit que le site voit le dossier, pas l'alerte ni ses montants.
    const { caseId } = await as(org, org.admin, (t, _, write) =>
      openAlertCase(t, write.decisions, { alertId: alert.id, question: 'Que faire ?', dueAt: new Date(Date.now() + 5 * 24 * hour), related: [], causes: [], options: [] }),
    );
    const seen = JSON.stringify(await as(org, onSite, (t, read) => readCase(t, read.decisions, caseId)));
    expect(seen).toContain('CHER');
    expect(seen).not.toContain('COST_ABOVE_GROUP');
    // Passé à l'autre entité, il n'est plus comparé aux mêmes : rien n'a baissé.
    await history('UPDATE org.operational_entity SET org_node_id = $2 WHERE id = (SELECT entity_id FROM assets.asset WHERE id = $1)', [dear.id, far]);
    expect((await judged(org, code)).found).toEqual([]);
    expect(await ended(org)).toEqual(['CHER NO_LONGER_CHECKED']);
  });
});

// ————— CAE-03 —————

describe('CAE-03, le même système réparé plusieurs fois', () => {
  const code = 'CAE-03';
  const limits = { repairCount: '3', windowDays: '30' };

  it('compte les réparations closes du même système, dans la fenêtre du client', async () => {
    const org = await company();
    const [again, twice, old] = [await truck(org, 'REVIENT'), await truck(org, 'DEUX'), await truck(org, 'ANCIEN')];
    for (const closed of [30, 12, 2]) await order(org, again, { opened: closed + 1, closed, found: 'BRAKES' });
    await order(org, again, { opened: 3, closed: 2, found: 'ENGINE' });
    for (const closed of [20, 2]) await order(org, twice, { opened: closed + 1, closed, found: 'BRAKES' });
    // Hors de la fenêtre, encore ouvert, ou annulé : ce n'est pas une réparation de plus.
    for (const closed of [31, 12, 2]) await order(org, old, { opened: closed + 1, closed, found: 'BRAKES' });
    await order(org, old, { opened: 1, found: 'BRAKES' });
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: true });
    await rule(org, code, limits);
    const { found } = await judged(org, code);
    expect(found).toMatchObject([
      {
        record: { label: 'REVIENT' },
        facts: { kind: 'SAME_SYSTEM_REPAIRED', systemCode: 'BRAKES', repairs: 3, firstOn: day(30), lastOn: day(2), repairCount: 3, windowDays: 30, doubt: null },
        window: { from: day(30), to: day(2) },
      },
    ]);
  });

  it('un système seulement signalé réduit la fiabilité ; sans aucun nom, rien n’est conclu', async () => {
    const org = await company();
    const [declared, unnamed, corrected] = [await truck(org, 'SIGNALE'), await truck(org, 'SANS-NOM'), await truck(org, 'CORRIGE')];
    for (const closed of [9, 6]) await order(org, declared, { opened: closed + 1, closed, found: 'BRAKES' });
    await order(org, declared, { opened: 4, closed: 3, declared: 'BRAKES' });
    for (const closed of [9, 6]) await order(org, unnamed, { opened: closed + 1, closed, found: 'BRAKES' });
    await order(org, unnamed, { opened: 4, closed: 3 });
    // Le constat de l'atelier fait foi, pas le signalement.
    for (const closed of [9, 6, 3]) await order(org, corrected, { opened: closed + 1, closed, declared: 'BRAKES', found: closed === 3 ? 'ENGINE' : 'BRAKES' });
    await rule(org, code, limits);
    const { labels, facts, insufficient } = await judged(org, code);
    expect(labels).toEqual(['SIGNALE']);
    expect(facts).toMatchObject([{ doubt: 'DECLARED_SYSTEM' }]);
    expect(insufficient).toBe(1);
  });

  it('close, l’alerte ne revient que sur une réparation de plus', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    for (const closed of [9, 6, 3]) await order(org, one, { opened: closed + 1, closed, found: 'WHEELS_TYRES' });
    await rule(org, code, limits, 'ACTIVE');
    await judged(org, code);
    await close(org);
    await judged(org, code);
    expect(await alerts(org)).toEqual([]);
    await order(org, one, { opened: 2, closed: 1, found: 'WHEELS_TYRES' });
    await judged(org, code);
    expect(await alerts(org)).toMatchObject([{ facts: { repairs: 4 } }]);
  });
});

// ————— CAE-04 —————

describe('CAE-04, un arrêt trop long ou sans ordre', () => {
  const code = 'CAE-04';

  it('chaque limite se règle seule : la durée de l’arrêt, ou le temps laissé pour ouvrir un ordre', async () => {
    const org = await company();
    const [long, bare, short, planned] = [await truck(org, 'LONG'), await truck(org, 'SANS-ORDRE'), await truck(org, 'COURT'), await truck(org, 'PREVU')];
    await stop(org, long, 10.1);
    await order(org, long, { opened: 9 });
    await stop(org, bare, 3.1);
    // Un ordre annulé, ou clos avant l'arrêt, ne couvre rien.
    await order(org, bare, { opened: 2, status: 'CANCELLED' });
    await order(org, bare, { opened: 20, closed: 15 });
    await stop(org, short, 0.5);
    // Un arrêt planifié ne se compte qu'après sa fin prévue.
    await stop(org, planned, 40, -2);
    // Un ordre préparé sans arrêt ne déclenche rien.
    await order(org, await truck(org, 'PREPARE'), { opened: 60 });
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: true });
    await rule(org, code, { stoppedDays: '10' });
    expect(await judged(org, code)).toMatchObject({ labels: ['LONG'], facts: [{ tooLong: true, withoutOrder: false, stoppedDays: 10, withoutOrderDays: null }] });
    await rule(org, code, { stoppedDays: '10', withoutOrderDays: '3' });
    expect(await judged(org, code)).toMatchObject({ labels: ['LONG', 'SANS-ORDRE'], facts: [{}, { tooLong: false, withoutOrder: true, doubt: null }] });
    await order(org, bare, { opened: 1 });
    expect((await judged(org, code)).labels).toEqual(['LONG']);
    await history('UPDATE maintenance.downtime_event SET ended_at = now(), ended_by = declared_by WHERE asset_id = $1', [long.id]);
    expect((await judged(org, code)).found).toEqual([]);
    expect(await ended(org)).toContain('SANS-ORDRE PASS');
  });

  it('un arrêt planifié qui déborde se signale avec son doute, et un équipement sorti n’est pas « remis en service »', async () => {
    const org = await company();
    const one = await truck(org, 'DEBORDE');
    await stop(org, one, 40, 12);
    await rule(org, code, { stoppedDays: '10', withoutOrderDays: '0' });
    expect((await judged(org, code)).facts).toMatchObject([{ tooLong: true, withoutOrder: false, doubt: 'PLANNED_STOP' }]);
    await retire(one);
    expect((await judged(org, code)).found).toEqual([]);
    expect(await ended(org)).toEqual(['DEBORDE NO_LONGER_CHECKED']);
  });

  it('un entretien préparé avant la panne ne la couvre pas ; un ordre ouvert depuis, de quelque sorte, la couvre', async () => {
    const org = await company();
    const [before, since] = [await truck(org, 'AVANT'), await truck(org, 'DEPUIS')];
    for (const one of [before, since]) await stop(org, one, 5);
    await order(org, before, { opened: 12, kind: 'PREVENTIVE' });
    await order(org, since, { opened: 2, kind: 'PREVENTIVE' });
    await rule(org, code, { withoutOrderDays: '3' });
    expect((await judged(org, code)).labels).toEqual(['AVANT']);
  });

  it('alerte close : elle revient si l’ordre est annulé, puis si l’arrêt devient trop long', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    await stop(org, one, 5);
    await rule(org, code, { withoutOrderDays: '3', stoppedDays: '10' }, 'ACTIVE');
    await judged(org, code);
    await close(org);
    await judged(org, code);
    expect(await alerts(org)).toEqual([]);
    const work = await order(org, one, { opened: 2 });
    expect((await judged(org, code)).found).toEqual([]);
    await history(`UPDATE maintenance.work_order SET status = 'CANCELLED' WHERE id = $1`, [work]);
    await judged(org, code);
    expect(await alerts(org)).toMatchObject([{ facts: { tooLong: false, withoutOrder: true } }]);
    await close(org);
    await judged(org, code);
    expect(await alerts(org)).toEqual([]);
    await rule(org, code, { withoutOrderDays: '3', stoppedDays: '5' }, 'ACTIVE');
    await judged(org, code);
    expect(await alerts(org)).toMatchObject([{ facts: { tooLong: true } }]);
  });
});

// ————— CAE-05 —————

describe('CAE-05, un document expiré ou bientôt expiré', () => {
  const code = 'CAE-05';
  const kind = (org: Company, noticeDays: number | null) =>
    as(org, org.admin, (t, _, write) => addDocumentType(t, write.assets, { nature: 'INSURANCE', name: 'Assurance', noticeDays }));
  const document = (org: Company, { id }: Truck, typeId: Awaited<ReturnType<typeof kind>>, until: number | null) =>
    as(org, org.admin, (t, _, write) =>
      addDocument(t, write.assets, id, { typeId, reference: 'POLICE-SECRETE', issuer: null, validFrom: null, expiresOn: until === null ? null : day(-until), withoutExpiry: false }),
    );

  it('suit le préavis du client : bientôt, expiré, renouvelé', async () => {
    const org = await company();
    const [soon, over, fine, undated] = [await truck(org, 'BIENTOT'), await truck(org, 'EXPIRE'), await truck(org, 'VALABLE'), await truck(org, 'SANS-DATE')];
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: true });
    const insurance = await kind(org, 30);
    await document(org, soon, insurance, 30);
    await document(org, over, insurance, -1);
    await document(org, fine, insurance, 31);
    await document(org, undated, insurance, null);
    const { labels, facts, insufficient, awaiting } = await judged(org, code);
    expect({ labels, insufficient, awaiting }).toEqual({ labels: ['BIENTOT', 'EXPIRE'], insufficient: 1, awaiting: false });
    expect(facts).toMatchObject([
      { kind: 'DOCUMENT_ENDING', document: 'Assurance', until: day(-30), expired: false, noticeDays: 30, doubt: null },
      { until: day(1), expired: true },
    ]);
    // Ni la référence ni l'émetteur du document ne partent dans le registre.
    expect(JSON.stringify(facts)).not.toContain('POLICE');
    await document(org, over, insurance, 365);
    await judged(org, code);
    expect(await ended(org)).toEqual(['EXPIRE PASS']);
  });

  it('sans préavis réglé, seul un document expiré se signale ; un document écarté ou un préavis changé ne corrige rien', async () => {
    const org = await company();
    const [soon, over] = [await truck(org, 'BIENTOT'), await truck(org, 'EXPIRE')];
    const insurance = await kind(org, null);
    await document(org, soon, insurance, 5);
    const written = await document(org, over, insurance, -3);
    expect((await judged(org, code)).labels).toEqual(['EXPIRE']);
    await as(org, org.admin, (t, _, write) => withdrawDocument(t, write.assets, written, 'Mauvais équipement'));
    await as(org, org.admin, (t, _, write) => setDocumentNotice(t, write.assets, insurance, 10));
    expect((await judged(org, code)).labels).toEqual(['BIENTOT']);
    await as(org, org.admin, (t, _, write) => setDocumentNotice(t, write.assets, insurance, 2));
    expect((await judged(org, code)).found).toEqual([]);
    expect(await ended(org)).toEqual(['BIENTOT NO_LONGER_CHECKED', 'EXPIRE NO_LONGER_CHECKED']);
  });

  it('alerte close : un préavis changé ne la ramène pas ; un document plus récent et déjà expiré, si', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    const insurance = await kind(org, 10);
    await document(org, one, insurance, 5);
    await rule(org, code, {}, 'ACTIVE');
    await judged(org, code);
    await close(org);
    for (const notice of [2, 10]) {
      await as(org, org.admin, (t, _, write) => setDocumentNotice(t, write.assets, insurance, notice));
      expect((await judged(org, code)).labels).toEqual(notice === 2 ? [] : ['TR-1']);
      expect(await alerts(org)).toEqual([]);
    }
    const expired = await truck(org, 'TR-2');
    await document(org, expired, insurance, -10);
    await judged(org, code);
    await close(org);
    await document(org, expired, insurance, -2);
    await judged(org, code);
    expect(await alerts(org)).toMatchObject([{ facts: { until: day(2), expired: true } }]);
  });
});

// ————— CAE-06 —————

describe('CAE-06, un relevé de compteur incohérent', () => {
  it('signale un recul et un saut, et dit quand le compteur a peut-être été remplacé', async () => {
    const org = await company();
    const [back, jump, answered] = [await truck(org, 'RECULE'), await truck(org, 'SAUTE'), await truck(org, 'REPONDU')];
    for (const one of [back, jump, answered]) await reading(org, one, '1000', 9);
    await reading(org, back, '10', 3);
    await history(`UPDATE assets.meter_reading SET quality = 'QUARANTINED', quality_reason = 'DECREASE' WHERE asset_meter_id = $1 AND value = 10`, [back.meter]);
    await reading(org, jump, '999999', 3, 'JUMP');
    await reading(org, jump, '10', 2, 'DECREASE');
    await reading(org, answered, '10', 3, 'DECREASE');
    await reading(org, answered, '1100', 2);
    const { labels, facts, awaiting } = await judged(org, 'CAE-06');
    expect({ labels, awaiting }).toEqual({ labels: ['RECULE', 'SAUTE'], awaiting: false });
    expect(facts).toMatchObject([
      { kind: 'READINGS_QUARANTINED', readings: 1, doubt: 'METER_REPLACED' },
      { readings: 2, doubt: null },
    ]);
    await reading(org, jump, '1200', 1);
    await retire(back);
    await judged(org, 'CAE-06');
    expect(await ended(org)).toEqual(['RECULE NO_LONGER_CHECKED', 'SAUTE PASS']);
  });

  it('alerte close : elle ne revient que sur un relevé douteux de plus', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    await reading(org, one, '1000', 9);
    await reading(org, one, '10', 5, 'DECREASE');
    await rule(org, 'CAE-06', {}, 'ACTIVE');
    await judged(org, 'CAE-06');
    await close(org);
    await judged(org, 'CAE-06');
    expect(await alerts(org)).toEqual([]);
    await reading(org, one, '20', 1, 'DECREASE');
    await judged(org, 'CAE-06');
    expect(await alerts(org)).toMatchObject([{ facts: { readings: 2 } }]);
  });

  it('reprend chez chaque client le registre et le réglage de l’ancienne règle DQ-RDG-01', async () => {
    const orgs = [await company(), await company()];
    for (const org of orgs) {
      const one = await truck(org, 'TR-1');
      for (const [value, ago, reason] of [['1000', 9, null], ['10', 5, 'DECREASE']] as const) await reading(org, one, value, ago, reason);
      await rule(org, 'CAE-06');
      expect((await judged(org, 'CAE-06')).labels).toEqual(['TR-1']);
    }
    const file = readFileSync('database/migrations/socle/20261229150000_regles_cae_et_indicateurs.sql', 'utf8');
    const last = "DELETE FROM decision.rule WHERE code = 'DQ-RDG-01';";
    const takeover = file.slice(file.indexOf('DO $$'), file.indexOf(last) + last.length);
    const tables = ['rule_setting', 'rule_run', 'rule_exception', 'rule_evaluation'];
    const rows = async () => {
      const read: { line: { facts?: object } }[][] = [];
      for (const table of tables) {
        read.push((await admin.query<{ line: { facts?: object } }>(`SELECT to_jsonb(x) AS line FROM decision.${table} x WHERE tenant_id = ANY ($1) AND rule_code IN ('CAE-06', 'DQ-RDG-01') ORDER BY id`, [orgs.map(({ tenant }) => tenant)])).rows);
      }
      return read;
    };
    const now = await rows();
    expect(now.map((lines) => lines.length)).toEqual([2, 2, 2, 2]);
    await admin.query('BEGIN');
    try {
      // La base d'avant la mission, chez les deux clients.
      await admin.query('SET LOCAL session_replication_role = replica');
      await admin.query(`INSERT INTO decision.rule (code, domain, source, permissions, suggested_severity, raises, position)
        VALUES ('DQ-RDG-01', 'DATA', 'ENGINE', '{asset.read}', 'MEDIUM', false, 98)`);
      await admin.query(`INSERT INTO decision.rule_version (rule_code, version, since) VALUES ('DQ-RDG-01', 1, '2026-12-24')`);
      for (const table of tables) await admin.query(`UPDATE decision.${table} SET rule_code = 'DQ-RDG-01' WHERE rule_code = 'CAE-06'`);
      for (const table of tables.slice(2)) await admin.query(`UPDATE decision.${table} SET facts = facts - 'doubt' WHERE rule_code = 'DQ-RDG-01'`);
      await admin.query('SET LOCAL session_replication_role = origin');
      await admin.query('SET LOCAL ROLE nt_owner');
      await admin.query(takeover);
      await admin.query('RESET ROLE');
      const { rows: left } = await admin.query(`SELECT code FROM decision.rule WHERE code = 'DQ-RDG-01'`);
      expect(left).toEqual([]);
      // La fiabilité, que l'ancienne règle ne disait pas, reste non dite.
      const undoubted = now.map((lines, index) => (index < 2 ? lines : lines.map(({ line }) => ({ line: { ...line, facts: { ...line.facts, doubt: null } } }))));
      expect(await rows()).toEqual(undoubted);
    } finally {
      await admin.query('ROLLBACK');
    }
  });
});

// ————— Les cinq indicateurs, refaits à la main —————

const compute = (org: Company, code: IndicatorCode, choice: { asset?: AssetId; node?: OrgNodeId } = {}, days = { from: day(100), to: day(0) }, member = org.admin) =>
  as(org, member, async (t, read) => (await computeIndicator(t, read, code, { ...choice, days, currency: null, meter: null })).checked.reading);
const linesOf = ({ lines }: Awaited<ReturnType<typeof compute>>) =>
  lines.map(({ label, reason, counted, quantity, base }) => `${counted ? '+' : '-'} ${label} ${reason} ${quantity?.value ?? ''}/${base ?? ''}`).sort();

/** Un entretien signé par un ordre, avec ce que la base en a gardé. */
async function serviceDone(org: Company, one: Truck, planId: ServicePlanId, { before, done, exact = true, km }: { before: number; done: number; exact?: boolean; km?: [string, string] }) {
  const work = await order(org, one, { opened: done + 1, closed: done });
  await history(`UPDATE maintenance.work_order SET kind = 'PREVENTIVE' WHERE id = $1`, [work]);
  await history(`INSERT INTO maintenance.work_order_service (tenant_id, work_order_id, asset_id, plan_id, plan_version, plan_name, plan_work) VALUES ($1, $2, $3, $4, 1, 'Vidange', 'Travail')`, [org.tenant, work, one.id, planId]);
  if (km) {
    await history(
      `INSERT INTO maintenance.due_item (tenant_id, plan_id, plan_version, asset_id, work_order_id, kind, interval_value, tolerance, reference_value, reference_on, done_value, done_on, done_exact)
       VALUES ($1, $2, 1, $3, $4, 'KM', 20000, 1000, $5, $6, $7, $8, true)`,
      [org.tenant, planId, one.id, work, km[0], day(before), km[1], day(done)],
    );
  } else if (exact) {
    await history(
      `INSERT INTO maintenance.due_item (tenant_id, plan_id, plan_version, asset_id, work_order_id, kind, interval_value, tolerance, reference_on, done_on, done_exact)
       VALUES ($1, $2, 1, $3, $4, 'DAYS', 365, 7, $5, $6, true)`,
      [org.tenant, planId, one.id, work, day(before), day(done)],
    );
  }
  await history(
    `INSERT INTO maintenance.service_baseline (tenant_id, plan_id, asset_id, done_on, source, work_order_id, created_by) VALUES ($1, $2, $3, $4, 'WORK_ORDER', $5, $6)`,
    [org.tenant, planId, one.id, day(done), work, org.admin.id],
  );
}

describe('les indicateurs d’entretien', () => {
  it('FL-03 et FL-04 : faits à temps, faits en retard, pas faits, et ce qui ne se vérifie pas', async () => {
    const org = await company();
    const good = await truck(org, 'BON');
    expect((await compute(org, 'FL-04')).outcome).toEqual({ status: 'INSUFFICIENT_DATA', missing: 'SERVICE_PLANS' });
    const [late, missed, blind] = [await truck(org, 'TARDIF', { like: good }), await truck(org, 'OUBLIE', { like: good, site: org.otherSite }), await truck(org, 'AVEUGLE', { like: good })];
    const service = await plan(org, good);
    expect(await compute(org, 'FL-04')).toMatchObject({ outcome: { missing: 'KNOWN_DUES' }, gaps: [{ code: 'UNKNOWN_DUES', count: 4 }] });
    expect((await compute(org, 'FL-03')).outcome).toEqual({ status: 'INSUFFICIENT_DATA', missing: 'SERVICES' });
    // Fait 372 jours après le précédent : à la tolérance exacte. Puis 373 : au-delà.
    await serviceDone(org, good, service, { before: 372 + 10, done: 10 });
    await serviceDone(org, late, service, { before: 373 + 10, done: 10 });
    await serviceDone(org, blind, service, { before: 200, done: 10, exact: false });
    await served(org, service, missed, 400);
    const onTime = await compute(org, 'FL-03');
    // Un sur trois : 33,3 %, arrondi vers le bas.
    expect(onTime.outcome).toEqual({ status: 'COMPUTED', value: '33.3', numerator: '1', denominator: '3' });
    expect(onTime.gaps).toEqual([{ code: 'UNKNOWN_TOLERANCE', count: 1 }]);
    expect(linesOf(onTime)).toEqual(['+ BON · Vidange ON_TIME 1/1', '+ OUBLIE · Vidange OVERDUE 0/1', '+ TARDIF · Vidange LATE 0/1', '- AVEUGLE · Vidange UNKNOWN_TOLERANCE /']);
    const overdue = await compute(org, 'FL-04');
    expect(overdue.outcome).toEqual({ status: 'COMPUTED', value: '1', numerator: '1', denominator: null });
    expect(linesOf(overdue)).toEqual(['+ OUBLIE · Vidange OVERDUE 1/']);
    // Zéro est un vrai zéro sur le site qui n'a rien en retard ; hier ne se recompte pas.
    expect((await compute(org, 'FL-04', { node: org.site })).outcome).toMatchObject({ value: '0' });
    expect((await compute(org, 'FL-03', { node: org.site })).outcome).toMatchObject({ value: '50' });
    expect((await compute(org, 'FL-04', { asset: missed.id })).outcome).toMatchObject({ value: '1' });
    expect((await compute(org, 'FL-04', {}, { from: day(100), to: day(1) })).outcome).toEqual({ status: 'INSUFFICIENT_DATA', missing: 'TODAY' });
    // Sorti du parc, il n'a plus rien à faire.
    await retire(missed);
    expect((await compute(org, 'FL-04')).outcome).toMatchObject({ value: '0' });
    expect((await compute(org, 'FL-03')).outcome).toMatchObject({ value: '50' });
  });

  it('FL-03 : un mois passé garde ses retards, même rattrapés depuis', async () => {
    const org = await company();
    const good = await truck(org, 'BON');
    const [caught, later] = [await truck(org, 'RATTRAPE', { like: good }), await truck(org, 'PLUS-TARD', { like: good })];
    const service = await plan(org, good);
    const past = { from: day(100), to: day(5) };
    await serviceDone(org, good, service, { before: 370, done: 10 });
    // Dû il y a trois jours, après la période : fait à temps depuis, il ne la concerne pas.
    await serviceDone(org, later, service, { before: 368, done: 2 });
    await served(org, service, caught, 400);
    const before = await compute(org, 'FL-03', {}, past);
    expect(before.outcome).toMatchObject({ value: '50', numerator: '1', denominator: '2' });
    await serviceDone(org, caught, service, { before: 400, done: 2 });
    const after = await compute(org, 'FL-03', {}, past);
    expect(after.outcome).toEqual(before.outcome);
    expect(linesOf(after)).toEqual(['+ BON · Vidange ON_TIME 1/1', '+ RATTRAPE · Vidange LATE 0/1']);
  });

  it('FL-03 : au compteur, le retard date du relevé qui atteint l’échéance, avant comme après l’entretien', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    const service = await plan(org, one, [{ kind: 'KM', interval: '20000', notice: '2000', tolerance: '1000' }]);
    await reading(org, one, '100000', 60);
    await served(org, service, one, 60, '100000');
    await reading(org, one, '119999', 20);
    await reading(org, one, '121500', 10);
    const upTo = async (ago: number) => (await compute(org, 'FL-03', {}, { from: day(100), to: day(ago) })).outcome;
    const expected = [{ status: 'INSUFFICIENT_DATA', missing: 'SERVICES' }, { status: 'COMPUTED', value: '0', numerator: '0', denominator: '1' }];
    expect([await upTo(15), await upTo(5)]).toEqual(expected);
    await serviceDone(org, one, service, { before: 60, done: 2, km: ['100000', '121500'] });
    expect([await upTo(15), await upTo(5)]).toEqual(expected);
  });

  it('une cible manquée un mois passé ne se dit pas redevenue conforme quand l’équipement en retard sort du parc', async () => {
    const org = await company();
    const good = await truck(org, 'BON');
    const missed = await truck(org, 'OUBLIE', { like: good });
    const service = await plan(org, good);
    const [year, month] = day(0).split('-').map(Number) as [number, number];
    const done = Math.round((Date.now() - Date.UTC(year, month - 2, 10, 8)) / (24 * hour));
    await serviceDone(org, good, service, { before: done + 365, done });
    await served(org, service, missed, 500);
    await as(org, org.admin, (t, _, write) => setIndicator(t, write.indicators, 'FL-03', { target: '90', responsibleId: null }));
    expect((await judged(org, 'KP-TGT-01')).facts).toMatchObject([{ indicator: 'FL-03', value: '50', target: '90' }]);
    await retire(missed);
    expect((await judged(org, 'KP-TGT-01')).found).toEqual([]);
    const { items } = await register(org, 'ended');
    expect(items.filter(({ ruleCode }) => ruleCode === 'KP-TGT-01')).toMatchObject([{ endReason: 'NO_LONGER_CHECKED' }]);
  });
});

describe('les indicateurs de réparation', () => {
  it('FL-07 : même système dans la fenêtre du client, même quand la première réparation précède la période', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    await order(org, one, { opened: 45, closed: 40, found: 'BRAKES' });
    // Ouverte dix jours après la clôture de la première, close dans la période.
    await order(org, one, { opened: 30, closed: 20, found: 'BRAKES' });
    await order(org, one, { opened: 15, closed: 14, found: 'ENGINE' });
    await order(org, one, { opened: 8, closed: 7, found: 'BRAKES' });
    await order(org, one, { opened: 5, closed: 4 });
    const days = { from: day(25), to: day(0) };
    const unset = await compute(org, 'FL-07', {}, days);
    expect(unset.outcome).toEqual({ status: 'INSUFFICIENT_DATA', missing: 'REPAIR_WINDOW' });
    expect(unset.lines.every(({ counted }) => !counted)).toBe(true);
    await rule(org, 'CAE-03', { repairCount: '9', windowDays: '10' });
    const read = await compute(org, 'FL-07', {}, days);
    // Une sur trois : 33,4 %, arrondi vers le haut. La dernière s'ouvre douze jours après : hors de la fenêtre.
    expect(read.outcome).toEqual({ status: 'COMPUTED', value: '33.4', numerator: '1', denominator: '3' });
    expect(read.gaps).toEqual([{ code: 'REPAIR_WINDOW', count: 10 }, { code: 'UNNAMED_SYSTEM', count: 1 }]);
    await rule(org, 'CAE-03', { repairCount: '9', windowDays: '12' });
    expect((await compute(org, 'FL-07', {}, days)).outcome).toMatchObject({ value: '66.7' });
  });

  it('FL-14 : du début du travail à la remise en service, sans l’attente de pièces', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    const [first, second] = [await order(org, one, { opened: 12, closed: 5 }), await order(org, one, { opened: 4, closed: 3 })];
    await order(org, one, { opened: 4, closed: 2 });
    await step(org, first, 'PROPOSED', at(12));
    await step(org, first, 'IN_PROGRESS', at(10));
    await step(org, first, 'WAITING_PARTS', at(9));
    await step(org, first, 'IN_PROGRESS', at(6));
    await step(org, first, 'CLOSED', at(5));
    await step(org, second, 'IN_PROGRESS', at(3, '05:00'));
    await step(org, second, 'CLOSED', at(3));
    // Deux jours pour la première, quatre heures pour la seconde ; la troisième n'est jamais passée par « En cours ».
    const read = await compute(org, 'FL-14');
    expect(read.outcome).toEqual({ status: 'COMPUTED', value: String(26 * hour), numerator: String(52 * hour), denominator: '2' });
    expect(read.gaps).toEqual([{ code: 'NEVER_STARTED', count: 1 }]);
    expect((await compute(org, 'FL-14', {}, { from: day(50), to: day(40) })).outcome).toMatchObject({ missing: 'REPAIRS' });
  });

  it('FL-15 : l’usage et les pannes de toute la classe, sous l’effectif minimal aucun chiffre', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    const [two, still] = [await truck(org, 'TR-2', { like: one }), await truck(org, 'IMMOBILE', { like: one })];
    await truck(org, 'AUTRE-CLASSE');
    for (const [asset, from, to] of [[one, '1000', '7000'], [two, '500', '4500.5']] as const) {
      await reading(org, asset, from, 90);
      await reading(org, asset, to, 5);
    }
    for (const opened of [80, 60, 40, 20]) await order(org, one, { opened, closed: opened - 1 });
    // Annulé, d'avant le premier compteur, d'après le dernier, ou d'un équipement sans usage : pas compté.
    await order(org, one, { opened: 30, status: 'CANCELLED' });
    await order(org, one, { opened: 95, closed: 94 });
    // Le jour du premier compteur : ouverte avant ou après le relevé, personne ne le sait.
    await order(org, one, { opened: 90, closed: 89 });
    await order(org, one, { opened: 2 });
    await order(org, still, { opened: 30, closed: 29 });
    const few = await compute(org, 'FL-15', { asset: one.id });
    expect(few.outcome).toEqual({ status: 'INSUFFICIENT_DATA', missing: 'ENOUGH_FAILURES' });
    expect(few.gaps).toEqual([{ code: 'MINIMUM_FAILURES', count: 5 }, { code: 'WITHOUT_USAGE', count: 1 }]);
    await order(org, two, { opened: 50, closed: 49 });
    const read = await compute(org, 'FL-15', { asset: still.id });
    // (6 000 + 4 000,5) km pour cinq pannes.
    expect(read.outcome).toEqual({ status: 'COMPUTED', value: '2000.1', numerator: '10000.5', denominator: '5' });
    expect(linesOf(read)).toEqual([
      ...Array.from({ length: 4 }, () => '+ TR-1 FAILURE /1'), '+ TR-1 USED 6000/', '+ TR-2 FAILURE /1', '+ TR-2 USED 4000.5/', '- IMMOBILE NO_USAGE /',
    ]);
    // Deux relevés qui se contredisent ne mesurent rien.
    await reading(org, two, '100', 20);
    expect((await compute(org, 'FL-15', { asset: one.id })).gaps).toContainEqual({ code: 'WITHOUT_USAGE', count: 2 });
  });

  it('une cible sur les réparations répétées se vérifie comme les autres, au dernier mois complet', async () => {
    const org = await company();
    const one = await truck(org, 'TR-1');
    const [year, month] = day(0).split('-').map(Number) as [number, number];
    const inLastMonth = (date: number) => Math.round((Date.now() - Date.UTC(year, month - 2, date, 8)) / (24 * hour));
    await order(org, one, { opened: inLastMonth(3), closed: inLastMonth(4), found: 'BRAKES' });
    await order(org, one, { opened: inLastMonth(8), closed: inLastMonth(9), found: 'BRAKES' });
    await as(org, org.admin, (t, _, write) => setIndicator(t, write.indicators, 'FL-07', { target: '20', responsibleId: null }));
    expect(await judged(org, 'KP-TGT-01')).toMatchObject({ found: [] });
    await rule(org, 'CAE-03', { repairCount: '9', windowDays: '30' });
    expect((await judged(org, 'KP-TGT-01')).facts).toMatchObject([{ indicator: 'FL-07', value: '50', target: '20', assumption: null }]);
  });
});

// ————— Droits et isolation —————

describe('droits et isolation', () => {
  /** Un constat de chaque règle chez un client. */
  async function busy(prefix: string) {
    const org = await company();
    const one = await truck(org, `${prefix}-1`);
    const [two, three] = [await truck(org, `${prefix}-2`, { like: one }), await truck(org, `${prefix}-3`, { like: one })];
    await served(org, await plan(org, one), one, 400);
    await spend(org, one, 900);
    for (const other of [two, three]) await spend(org, other, 100);
    for (const closed of [9, 6, 3]) await order(org, one, { opened: closed + 1, closed, found: 'BRAKES' });
    await stop(org, two, 20);
    const insurance = await as(org, org.admin, (t, _, write) => addDocumentType(t, write.assets, { nature: 'INSURANCE', name: `Assurance ${prefix}`, noticeDays: 30 }));
    await as(org, org.admin, (t, _, write) =>
      addDocument(t, write.assets, one.id, { typeId: insurance, reference: null, issuer: null, validFrom: null, expiresOn: day(3), withoutExpiry: false }),
    );
    await reading(org, one, '10', 1, 'DECREASE');
    await rule(org, 'CAE-02', { costMultiple: '2', minimumGroup: '3', periodDays: '30' });
    await rule(org, 'CAE-03', { repairCount: '3', windowDays: '30' });
    await rule(org, 'CAE-04', { stoppedDays: '10' });
    return { org, one };
  }
  const all = ['CAE-01', 'CAE-02', 'CAE-03', 'CAE-04', 'CAE-05', 'CAE-06'];
  const codes = ({ items }: ExceptionsResponse) => items.map(({ ruleCode }) => ruleCode).sort();

  it('le coût demande le droit de lire les dépenses, et chacun ne lit que son site', async () => {
    const { org } = await busy('A');
    await judged(org, 'CAE-01');
    expect(codes(await register(org))).toEqual(all);
    const seen = async (role: string, node: OrgNodeId | null = null) => register(org, 'open', await memberWith(org, role, node));
    const workshop = await seen('WORKSHOP_MANAGER');
    expect(codes(workshop)).toEqual(all.filter((code) => code !== 'CAE-02'));
    expect(JSON.stringify(workshop)).not.toContain('COST_ABOVE_GROUP');
    expect(codes(await seen('WORKSHOP_MANAGER', org.otherSite))).toEqual([]);
    expect(codes(await seen('FLEET_MANAGER', org.entity))).toEqual(all);
    // La médiane vient aussi des autres sites : le droit sur un seul ne suffit pas.
    expect(codes(await seen('FLEET_MANAGER', org.site))).toEqual(all.filter((code) => code !== 'CAE-02'));
    expect(JSON.stringify(await register(org))).not.toContain('Untel');
  });

  it('un client ne voit et ne provoque rien chez un autre, ni dans les règles, ni dans les indicateurs', async () => {
    const [{ org: mine, one }, { org: other, one: foreign }] = [await busy('MOI'), await busy('AUTRE')];
    await judged(mine, 'CAE-01');
    expect((await register(other)).items).toEqual([]);
    const { items } = await register(mine);
    expect(codes(await register(mine))).toEqual(all);
    expect(JSON.stringify(items)).not.toContain('AUTRE');
    await judged(other, 'CAE-01');
    expect((await register(mine)).items).toEqual(items);
    for (const code of ['FL-03', 'FL-04', 'FL-07', 'FL-14', 'FL-15'] as const) {
      const read = await compute(mine, code, { asset: one.id });
      expect(JSON.stringify(read)).not.toContain('AUTRE');
      expect(read.lines.every(({ label }) => label.startsWith('MOI'))).toBe(true);
      await expect(compute(mine, code, { asset: foreign.id })).rejects.toThrow();
    }
  });

  it('un indicateur ne montre que les sites lisibles, et le dit quand sa classe est plus large', async () => {
    const org = await company();
    const here = await truck(org, 'ICI');
    const there = await truck(org, 'AILLEURS', { like: here, site: org.otherSite });
    for (const one of [here, there]) {
      await reading(org, one, '1000', 90);
      await reading(org, one, '2000', 5);
      await order(org, one, { opened: 10, closed: 9, found: 'BRAKES' });
    }
    const local = await memberWith(org, 'WORKSHOP_MANAGER', org.site);
    const read = await compute(org, 'FL-15', { asset: here.id }, undefined, local);
    expect(JSON.stringify(read.lines)).not.toContain('AILLEURS');
    expect(read.gaps).toContainEqual({ code: 'READABLE_PLACES_ONLY' });
    expect((await compute(org, 'FL-14', { node: org.site }, undefined, local)).lines.map(({ label }) => label)).toEqual(['ICI']);
    await expect(compute(org, 'FL-14', { node: org.otherSite }, undefined, local)).rejects.toThrow();
    // Sans choisir de lieu, seuls ses sites entrent dans le chiffre.
    const service = await plan(org, here);
    for (const one of [here, there]) await serviceDone(org, one, service, { before: 300, done: 20 });
    await rule(org, 'CAE-03', { repairCount: '9', windowDays: '30' });
    for (const code of ['FL-03', 'FL-07', 'FL-14'] as const) {
      const { lines } = await compute(org, code, {}, undefined, local);
      expect(new Set(lines.map(({ label }) => label.split(' ')[0])), code).toEqual(new Set(['ICI']));
      expect(new Set((await compute(org, code)).lines.map(({ label }) => label.split(' ')[0])), code).toEqual(new Set(['ICI', 'AILLEURS']));
    }
  });

  it('une réparation et un entretien restent au site où ils ont été faits, et suivent l’équipement pour qui le lit', async () => {
    const org = await company();
    const one = await truck(org, 'MUTE', { site: org.otherSite });
    const service = await plan(org, one);
    await order(org, one, { opened: 21, closed: 20, found: 'BRAKES' });
    await serviceDone(org, one, service, { before: 300, done: 20 });
    await pastTransfer(admin, { tenant: org.tenant, asset: one.id, from: org.otherSite, to: org.site, by: org.admin.id, arrivedAt: at(10) });
    await order(org, one, { opened: 6, closed: 5, found: 'ENGINE' });
    await rule(org, 'CAE-03', { repairCount: '9', windowDays: '30' });
    const local = await memberWith(org, 'WORKSHOP_MANAGER', org.site);
    const count = async (code: IndicatorCode, choice: Parameters<typeof compute>[2], member = org.admin) => (await compute(org, code, choice, undefined, member)).lines.length;
    for (const [code, there, here] of [['FL-07', 1, 1], ['FL-14', 1, 1], ['FL-03', 1, 0]] as const) {
      expect([await count(code, { node: org.otherSite }), await count(code, { node: org.site })], code).toEqual([there, here]);
      expect(await count(code, { asset: one.id }, local), code).toBe(there + here);
    }
    expect(await count('FL-03', {}, local)).toBe(0);
  });
});
