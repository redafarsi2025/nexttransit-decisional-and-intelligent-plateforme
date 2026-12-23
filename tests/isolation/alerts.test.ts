// Moteur d'alertes (mission 3.25) avec la vraie base et le vrai passage du worker : registre des exceptions, alerte avec un
// responsable, un délai et une suite, rapprochement écrit, « Décider » sur un équipement, un contrat et un lieu, règles
// tenues par la base en SQL direct, droits par lieu et isolation entre clients.
import { createContract, createThirdParty, setContractClosed, updateContract } from '@nexttransit/commercial';
import {
  alertResponse,
  alertRulesResponse,
  alertsResponse,
  decisionCaseResponse,
  exceptionsResponse,
  suggestedPolicy,
  type AlertPolicy,
  type AlertsResponse,
  type EngineRuleCode,
  type RuleFinding,
} from '@nexttransit/contracts';
import { openDatabase, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import {
  addEvidence,
  addHypothesis,
  addOption,
  applyReport,
  decideCase,
  followAlerts,
  listAlerts,
  listExceptions,
  listRules,
  moveCase,
  observe,
  openAlertCase,
  readAlert,
  readCase,
  recordFailure,
  setAlertPolicy,
  setRule,
  treatAlert,
  type AlertGesture,
  type NewObservation,
  type RuleChoice,
} from '@nexttransit/decision';
import {
  AccessDenied,
  RuleViolation,
  type AlertId,
  type AssetId,
  type ContractId,
  type DecisionCaseId,
  type MembershipId,
  type OrgNodeId,
  type TenantId,
  type UserId,
} from '@nexttransit/domain';
import { membersWith, type Session } from '@nexttransit/identity';
import { setIndicator } from '@nexttransit/kpi';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readers, writers } from '../../apps/api/dist/callers.js';
import { runAlertEngine, watchTenants } from '../../apps/workers/dist/alerts.js';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture } from './fixture.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let api: Database;
let jobs: Database;
let make: ReturnType<typeof fixture>;
let app: pg.Client;
let worker: pg.Client;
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
  worker = await database.connect('nt_worker');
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
}
type Readers = ReturnType<typeof readers>;
type Writers = ReturnType<typeof writers>;

const hour = 3_600_000;
const local = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(date);
const today = local(new Date());
const daysAgo = (days: number) => local(new Date(Date.now() - days * 24 * hour));
/** Le dernier mois complet, à l'heure d'Alger. */
const [year, month] = today.split('-').map(Number) as [number, number];
const monthStart = new Date(Date.UTC(year, month - 2, 1, -1));
const inMonth = (days: number) => new Date(monthStart.getTime() + days * 24 * hour);
const lastMonth = local(inMonth(2)).slice(0, 7);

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

/** Agit comme l'API : client et acteur de la session, droits relus en base. */
function as<T>({ tenant }: Company, member: Member, work: (t: TenantTransaction, read: Readers, write: Writers) => Promise<T>) {
  const actor = { kind: 'MEMBER', membershipId: member.id } as const;
  return withTenant(api, tenant, (t) => work(t, readers(t, actor), writers(t, actor, { userId: member.userId } as Session)), actor);
}
/** Ce que l'API rend, vérifié par son contrat : les instants y sont du texte. */
const sent = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

async function memberWith({ tenant }: Company, role: string, node: OrgNodeId | null = null): Promise<Member> {
  const member = await make.member(tenant);
  await make.role(tenant, member.id, role, node);
  return member;
}
async function company(): Promise<Company> {
  const tenant = await make.tenant();
  const { nodeId: entity } = await make.legalEntity(tenant);
  const parent = { id: entity, type: 'LEGAL_ENTITY' } as const;
  const [site, otherSite] = [await make.node(tenant, 'SITE', parent), await make.node(tenant, 'SITE', parent)];
  const member = await make.member(tenant);
  await make.role(tenant, member.id, 'TENANT_ADMIN', null);
  return { tenant, entity, site: site.id, otherSite: otherSite.id, admin: member };
}

async function contractOf(org: Company, code: string, endsOn: string | null, nodeId = org.site): Promise<ContractId> {
  return as(org, org.admin, async (t, _, write) => {
    await createThirdParty(t, write.contracts, { code: `CL ${code}`, name: `Client ${code}`, customer: true, supplier: false, legalNature: 'COMPANY' });
    return createContract(t, write.contracts, { code, ...contractFacts(code, endsOn, nodeId) });
  });
}
const contractFacts = (code: string, endsOn: string | null, nodeId: OrgNodeId) => ({
  kind: 'CONTRACT' as const,
  title: 'Transport de matériaux',
  nodeId,
  party: { side: 'CUSTOMER' as const, code: `CL ${code}` },
  startsOn: '2026-01-01',
  endsOn,
  agreedAmount: '1200000',
  currency: null,
  signedOn: '2025-12-20',
  documentRef: null,
});

/** Un équipement en service depuis longtemps sur ce site, avec des arrêts dans le dernier mois. */
async function truck(org: Company, node = org.site, stoppedDays = 0): Promise<AssetId> {
  const { id } = await make.asset(org.tenant);
  await history(`UPDATE org.operational_entity SET org_node_id = $2 WHERE id = (SELECT entity_id FROM assets.asset WHERE id = $1)`, [id, node]);
  await history(`UPDATE assets.asset SET lifecycle = 'ACTIVE', activated_at = $2, internal_code = upper(internal_code) WHERE id = $1`, [id, inMonth(-60)]);
  await stop(org, id, inMonth(3), inMonth(3 + stoppedDays));
  return id;
}
const stop = (org: Company, asset: AssetId, from: Date, to: Date) =>
  history(
    `INSERT INTO maintenance.downtime_event (tenant_id, asset_id, cause, started_at, ended_at, note, declared_by, ended_by)
     VALUES ($1, $2, 'BREAKDOWN', $3, $4, 'Motif fictif', $5, $5)`,
    [org.tenant, asset, from, to.getTime() === from.getTime() ? new Date(to.getTime() + 1) : to, org.admin.id],
  );

const policy = (org: Company, more: Partial<AlertPolicy> = {}, member = org.admin) =>
  as(org, member, (t, _, write) => setAlertPolicy(t, write.decisions, { ...suggestedPolicy, ...more }));
const rule = (org: Company, code: EngineRuleCode, more: Partial<RuleChoice> = {}, member = org.admin) =>
  as(org, member, (t, _, write) =>
    setRule(t, write.decisions, code, { mode: 'ACTIVE', severity: 'MEDIUM', waitDays: 0, responsibleId: org.admin.id, escalationId: null, ...more }),
  );
const pass = (org: Company) => runAlertEngine(jobs, { tenantId: org.tenant });
const list = (org: Company, more: Partial<Parameters<typeof listAlerts>[2]> = {}, member = org.admin): Promise<AlertsResponse> =>
  as(org, member, async (t, read) =>
    alertsResponse.parse(sent(await listAlerts(t, read.decisions, { scope: 'all', state: 'open', page: 1, size: 50, ...more }))),
  );
const only = async (org: Company, more: Partial<Parameters<typeof listAlerts>[2]> = {}) => {
  const { items } = await list(org, more);
  expect(items).toHaveLength(1);
  return items[0] as AlertsResponse['items'][number];
};
const detail = (org: Company, id: AlertId, member = org.admin) =>
  as(org, member, async (t, read) => alertResponse.parse(sent(await readAlert(t, read.decisions, id))));
const act = (org: Company, id: AlertId, gesture: AlertGesture, member = org.admin) =>
  as(org, member, (t, _, write) => treatAlert(t, write.decisions, id, gesture));
const register = (org: Company, state: 'open' | 'ended' = 'open', member = org.admin, more = {}) =>
  as(org, member, async (t, read) =>
    exceptionsResponse.parse(sent(await listExceptions(t, read.decisions, { state, page: 1, size: 50, ...more }))),
  );
const say = (org: Company, more: Partial<NewObservation> = {}, member = org.admin) =>
  as(org, member, (t, _, write) =>
    observe(t, write.decisions, {
      subject: { kind: 'NODE', id: org.site },
      domain: 'STOCK',
      severity: 'MEDIUM',
      statement: 'Le gasoil livré ne correspond pas au bon.',
      observedOn: today,
      ...more,
    }),
  );
const decide = (org: Company, alertId: AlertId, more: Partial<Parameters<typeof openAlertCase>[2]> = {}, member = org.admin) =>
  as(org, member, (t, _, write) =>
    openAlertCase(t, write.decisions, {
      alertId,
      question: 'Que faire de ce constat ?',
      dueAt: new Date(Date.now() + 24 * hour),
      related: [],
      causes: [],
      options: [],
      ...more,
    }),
  );
const dossier = (org: Company, id: DecisionCaseId, member = org.admin) => as(org, member, (t, read) => readCase(t, read.decisions, id));

async function refusal(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
    return 'accepté';
  } catch (error) {
    if (error instanceof AccessDenied) return 'refusé';
    if (error instanceof RuleViolation) return error.rule;
    if (error instanceof pg.DatabaseError) return error.constraint ?? error.code ?? 'erreur';
    return (error as Error).message;
  }
}
/** SQL direct d'un rôle, sans le module : la base seule tient la règle. */
const direct = (org: Company, client: pg.Client, query: string, values: unknown[] = [], member: Member | null = null, kind = 'MEMBER') =>
  refusal(() =>
    inTenant(client, org.tenant, async () => {
      if (member) await client.query(`SELECT set_config('app.actor_kind', $1, true), set_config('app.actor_id', $2, true)`, [kind, member.id]);
      const { rowCount } = await client.query(query, values);
      if (rowCount === 0) throw new Error('aucune ligne');
    }),
  );
/** Recule une alerte et ses délais, comme si le temps avait passé. */
const age = (id: AlertId, hours: number) =>
  history(
    `UPDATE decision.alert SET raised_at = raised_at - make_interval(hours => $2), due_at = due_at - make_interval(hours => $2),
       snoozed_until = snoozed_until - make_interval(hours => $2) WHERE id = $1`,
    [id, hours],
  );
const engine = (t: TenantTransaction) => ({ membersWith: (p: Parameters<typeof membersWith>[1], n: OrgNodeId) => membersWith(t, p, n) });
const follow = (org: Company) => withTenant(jobs, org.tenant, (t) => followAlerts(t, engine(t)));

// ————— Le contrat : un enregistrement qui n'est pas un équipement —————

describe('un contrat dont la fin est passée', () => {
  it('entre au registre sans alerter tant que la règle est en observation', async () => {
    const org = await company();
    await contractOf(org, 'CT-1', daysAgo(3));
    await contractOf(org, 'CT-2', daysAgo(-10));
    await contractOf(org, 'CT-3', null);
    expect(await pass(org)).toEqual([]);
    const { items, checks } = await register(org);
    expect(items).toMatchObject([
      {
        ruleCode: 'CN-END-01',
        domain: 'CONTRACT',
        subject: { kind: 'CONTRACT', label: 'CT-1' },
        record: { type: 'CONTRACT', label: 'CT-1' },
        facts: { kind: 'CONTRACT_PAST_END', endsOn: daysAgo(3) },
        window: { from: daysAgo(3), to: null },
        responsible: null,
        alert: null,
      },
    ]);
    expect(checks.every(({ succeededAt, failed }) => succeededAt !== null && !failed)).toBe(true);
    expect((await list(org)).open).toEqual({ total: 0, mine: 0, unowned: 0, overdue: 0, critical: 0 });
  });

  it('alerte une fois la règle activée, avec un responsable et un délai, sans doublon ni bruit', async () => {
    const org = await company();
    await contractOf(org, 'CT-1', daysAgo(3));
    expect(await refusal(() => rule(org, 'CN-END-01'))).toBe('decision.rule_policy');
    await policy(org, { mediumDays: 1, restDays: [] });
    await rule(org, 'CN-END-01');
    for (let turn = 0; turn < 3; turn += 1) await pass(org);
    const alert = await only(org);
    expect(alert).toMatchObject({ number: 1, status: 'RAISED', severity: 'MEDIUM', mine: true, overdue: false, owner: { membershipId: org.admin.id } });
    expect(new Date(alert.dueAt ?? 0).getTime() - new Date(alert.raisedAt).getTime()).toBe(24 * hour);
    expect((await detail(org, alert.id)).history.map(({ kind }) => kind)).toEqual(['RAISED']);
    // Un constat inchangé ne s'écrit qu'une fois, même après trois passages.
    const { rows } = await admin.query('SELECT result FROM decision.rule_evaluation WHERE tenant_id = $1', [org.tenant]);
    expect(rows).toEqual([{ result: 'FAIL' }]);
    const { rows: events } = await admin.query<{ event_type: string; system_actor: string; payload: object }>(
      `SELECT event_type, system_actor, payload FROM events.outbox_event WHERE tenant_id = $1 AND event_type LIKE 'Alert%'`,
      [org.tenant],
    );
    expect(events).toMatchObject([{ event_type: 'AlertRaised', system_actor: 'alert-engine', payload: { ruleCode: 'CN-END-01', ownerMembershipId: org.admin.id } }]);
    expect(JSON.stringify(events)).not.toContain('CT-1');
  });

  it('attend le nombre de jours choisi', async () => {
    const org = await company();
    await contractOf(org, 'CT-1', daysAgo(3));
    await policy(org);
    await rule(org, 'CN-END-01', { waitDays: 2 });
    await pass(org);
    expect((await list(org)).items).toEqual([]);
    await history(`UPDATE decision.rule_exception SET opened_at = opened_at - interval '2 days' WHERE tenant_id = $1`, [org.tenant]);
    await pass(org);
    await only(org);
  });

  it('dit que le fait a cessé, puis revient sur la même alerte ; fermée, elle ne revient qu’avec un nouveau constat', async () => {
    const org = await company();
    const contract = await contractOf(org, 'CT-1', daysAgo(3));
    await policy(org);
    await rule(org, 'CN-END-01');
    await pass(org);
    const { id } = await only(org);
    const prolong = (endsOn: string) =>
      as(org, org.admin, async (t, _, write) => {
        const { rows } = await admin.query<{ version: number }>('SELECT version FROM commercial.contract WHERE id = $1', [contract]);
        return updateContract(t, write.contracts, contract, { ...contractFacts('CT-1', endsOn, org.site), version: rows[0]?.version ?? 0 });
      });
    await prolong(daysAgo(-30));
    await pass(org);
    // L'alerte reste ouverte : une personne dit ce qu'il en était.
    expect(await only(org)).toMatchObject({ id, status: 'RAISED', recurrences: 0 });
    expect((await detail(org, id)).clearedAt).not.toBeNull();
    expect((await register(org, 'ended')).items).toMatchObject([{ endReason: 'PASS', alert: { id } }]);
    await prolong(daysAgo(1));
    await pass(org);
    expect(await only(org)).toMatchObject({ id, clearedAt: null, recurrences: 1 });
    expect((await detail(org, id))).toMatchObject({ facts: { endsOn: daysAgo(3) }, factsNow: { endsOn: daysAgo(1) } });
    await act(org, id, { action: 'CLOSE', outcome: 'RISK_ACCEPTED', verdict: 'CONFIRMED', note: 'Avenant en cours' });
    await pass(org);
    expect((await list(org)).items).toEqual([]);
    await prolong(daysAgo(-30));
    await pass(org);
    await prolong(daysAgo(1));
    await pass(org);
    expect(await only(org)).toMatchObject({ number: 2 });
    expect((await detail(org, id)).history.map(({ kind }) => kind)).toEqual(['RAISED', 'CLEARED', 'RETURNED', 'VERIFIED', 'CLOSED']);
  });

  it('« Décider » ouvre un dossier prérempli sur le contrat, sans rien décider ni lancer', async () => {
    const org = await company();
    await contractOf(org, 'CT-1', daysAgo(3));
    await policy(org);
    await rule(org, 'CN-END-01');
    await pass(org);
    const alert = await only(org);
    const { alertId: related } = await say(org, { domain: 'OPERATION' });
    const { caseId } = await decide(org, alert.id, {
      related: [related],
      causes: ['Avenant signé mais non enregistré'],
      options: [
        { kind: 'INSPECT', summary: 'Vérifier l’avenant', consequences: 'Un appel au client', estimatedCost: null, estimatedDelayHours: 4 },
        { kind: 'DO_NOTHING', summary: 'Attendre', consequences: 'Travail sans contrat', estimatedCost: null, estimatedDelayHours: null },
      ],
    });
    const found = await dossier(org, caseId);
    expect(decisionCaseResponse.parse(sent(found))).toMatchObject({
      status: 'OPEN',
      contract: { code: 'CT-1' },
      originAlert: { id: alert.id, number: alert.number, status: 'RAISED' },
      hypotheses: [{ statement: 'Avenant signé mais non enregistré', byMe: true }],
      missing: [],
      decisions: [],
      preparedByMe: true,
    });
    expect(found.evidence.map(({ kind }) => kind).sort()).toEqual(['ALERT', 'ALERT', 'CONTRACT']);
    expect(await only(org, { domain: 'CONTRACT' })).toMatchObject({ status: 'RAISED', openCase: { id: caseId } });
    expect((await detail(org, alert.id)).canDecide).toBe(false);
    expect(await refusal(() => decide(org, alert.id))).toBe('decision.case_already_open');
    // Les données figées de la décision gardent l'alerte et disent que la cause était une hypothèse.
    await as(org, org.admin, (t, _, write) => moveCase(t, write.decisions, caseId, { to: 'PREPARED', reliability: 'LOW' }));
    const { version, options } = await dossier(org, caseId);
    const boss = await memberWith(org, 'EXECUTIVE');
    const [option] = options;
    if (!option) throw new Error('option absente');
    await as(org, boss, (t, _, write) =>
      decideCase(t, write.decisions, caseId, {
        kind: 'CHOICE',
        optionId: option.id,
        expectedEffect: 'Savoir si le contrat court encore',
        caseVersion: version,
        reason: 'Le contrat est important',
        reviewOn: daysAgo(-7),
      }),
    );
    const { rows } = await admin.query<{ inputs: { originAlertId: string; hypotheses: unknown[]; versions: unknown } }>(
      'SELECT inputs FROM decision.decision WHERE case_id = $1',
      [caseId],
    );
    expect(rows[0]?.inputs).toMatchObject({ originAlertId: alert.id, alertNow: { ruleCode: 'CN-END-01' }, versions: { rules: [{ id: 'CN-END-01', version: 1 }, { id: 'HU-OBS-01', version: 1 }] } });
    expect(rows[0]?.inputs.hypotheses).toHaveLength(1);
  });
});

// ————— L'indicateur sous sa cible —————

describe('un indicateur sous sa cible', () => {
  const target = (org: Company, value: string | null, responsibleId: MembershipId | null = null) =>
    as(org, org.admin, (t, _, write) => setIndicator(t, write.indicators, 'FL-01', { target: value, responsibleId }));

  it('est cité lieu par lieu sur le dernier mois complet, avec sa version et sa réserve', async () => {
    const org = await company();
    await truck(org, org.site, 6);
    await truck(org, org.otherSite);
    await pass(org);
    expect((await register(org)).items).toEqual([]);
    const chief = await memberWith(org, 'FLEET_MANAGER');
    await target(org, '95', chief.id);
    await policy(org);
    await rule(org, 'KP-TGT-01', { severity: 'HIGH' });
    expect(await pass(org)).toEqual([]);
    const alert = await only(org);
    expect(alert).toMatchObject({
      severity: 'HIGH',
      subject: { kind: 'NODE', id: org.site },
      facts: { kind: 'INDICATOR_BELOW_TARGET', indicator: 'FL-01', assumption: 'O-03', target: '95' },
      // Celui de l'indicateur passe avant celui de la règle.
      owner: { membershipId: chief.id },
      window: { from: `${lastMonth}-01` },
    });
    expect(Number(alert.facts?.kind === 'INDICATOR_BELOW_TARGET' && alert.facts.value)).toBeLessThan(95);
    // La cible retirée, la règle ne juge plus : le constat s'arrête sans être dit corrigé.
    await target(org, null);
    await pass(org);
    expect((await register(org, 'ended')).items).toMatchObject([{ endReason: 'NO_LONGER_CHECKED' }]);
  });

  it('ne conclut rien sans donnée, et garde une exception ouverte', async () => {
    const org = await company();
    const id = await truck(org, org.site, 6);
    await target(org, '95');
    await pass(org);
    expect((await register(org)).items).toHaveLength(1);
    // Plus aucun fait : l'état devient inconnu, pas « disponible ».
    await admin.query('ALTER TABLE maintenance.downtime_event DISABLE TRIGGER USER');
    await admin.query('DELETE FROM maintenance.downtime_event WHERE asset_id = $1', [id]);
    await admin.query('ALTER TABLE maintenance.downtime_event ENABLE TRIGGER USER');
    await pass(org);
    const { items, checks } = await register(org);
    expect(items).toHaveLength(1);
    expect(checks.find(({ ruleCode }) => ruleCode === 'KP-TGT-01')).toMatchObject({ insufficient: 1, failed: false });
  });
});

// ————— Les autres exceptions —————

it('remplit le registre des dossiers sans suite, des relevés mis de côté et des imports bloqués, sans alerte', async () => {
  const org = await company();
  const { alertId } = await say(org);
  const { caseId } = await decide(org, alertId);
  await history(`UPDATE decision.control_case SET due_at = now() - interval '2 days', opened_at = now() - interval '5 days' WHERE id = $1`, [caseId]);
  const asset = await truck(org);
  const meter = await history(
    `INSERT INTO assets.asset_meter (tenant_id, asset_id, class_id, kind, created_by) SELECT tenant_id, id, class_id, 'KM', $2 FROM assets.asset WHERE id = $1`,
    [asset, org.admin.id],
  );
  const reading = (value: string, quality: string, when: Date) =>
    history(
      `INSERT INTO assets.meter_reading (tenant_id, asset_meter_id, unit_code, value, read_at, quality, quality_reason, source_level, created_by)
       VALUES ($1, $2, 'KM', $3, $4, $5, $6, 'N0', $7)`,
      [org.tenant, meter, value, when, quality, quality === 'VALID' ? null : 'DECREASE', org.admin.id],
    );
  await reading('1000', 'VALID', inMonth(1));
  await reading('10', 'QUARANTINED', inMonth(2));
  await pass(org);
  const { items } = await register(org);
  expect(items.map(({ ruleCode, facts }) => [ruleCode, facts.kind]).sort()).toEqual([
    ['DC-OPN-01', 'CASE_OVERDUE'],
    ['DQ-RDG-01', 'READINGS_QUARANTINED'],
  ]);
  expect(items.find(({ ruleCode }) => ruleCode === 'DC-OPN-01')?.responsible?.membershipId).toBe(org.admin.id);
  // Un relevé valide plus récent répond à la question.
  await reading('1500', 'VALID', inMonth(3));
  await pass(org);
  expect((await register(org)).items.map(({ ruleCode }) => ruleCode)).toEqual(['DC-OPN-01']);
  await policy(org);
  expect(await refusal(() => rule(org, 'DC-OPN-01'))).toBe('decision.rule_raises');
});

// ————— Le constat d'une personne et le suivi —————

describe('le suivi d’une alerte', () => {
  it('garde qui l’a prise, confiée, reportée, vérifiée et fermée', async () => {
    const org = await company();
    await policy(org, { highDays: 2, restDays: [] });
    const colleague = await memberWith(org, 'WORKSHOP_MANAGER');
    const { alertId: id } = await say(org, { severity: 'HIGH' });
    expect(await only(org)).toMatchObject({ ruleCode: 'HU-OBS-01', statement: 'Le gasoil livré ne correspond pas au bon.', facts: null, mine: true });
    await act(org, id, { action: 'ACKNOWLEDGE' });
    await act(org, id, { action: 'ASSIGN', ownerId: colleague.id });
    const before = new Date((await detail(org, id)).dueAt ?? 0).getTime();
    await act(org, id, { action: 'SNOOZE', until: new Date(Date.now() + 24 * hour), note: 'Bon de livraison demandé' }, colleague);
    const paused = new Date((await detail(org, id)).dueAt ?? 0).getTime();
    expect(Math.abs(paused - before - 24 * hour)).toBeLessThan(5_000);
    expect(await refusal(() => act(org, id, { action: 'SNOOZE', until: new Date(Date.now() + hour), note: 'Encore' }))).toBe('decision.alert_transition');
    await act(org, id, { action: 'RESUME' }, colleague);
    expect(Math.abs(new Date((await detail(org, id)).dueAt ?? 0).getTime() - before)).toBeLessThan(5_000);
    // Vérifiée par son auteur, elle ne vaut qu'une source ; redite par un autre, elle est corroborée.
    await act(org, id, { action: 'VERIFY', verdict: 'CONFIRMED', note: null });
    expect((await detail(org, id)).corroborated).toBe(false);
    await act(org, id, { action: 'VERIFY', verdict: 'CONFIRMED', note: 'Bon relu' }, colleague);
    expect((await detail(org, id)).corroborated).toBe(true);
    await act(org, id, { action: 'VERIFY', verdict: 'CONFIRMED', note: null });
    expect((await detail(org, id)).corroborated).toBe(true);
    await act(org, id, { action: 'CLOSE', outcome: 'ACTION_DONE', verdict: 'CONFIRMED', note: null }, colleague);
    const closed = await detail(org, id);
    expect(closed).toMatchObject({ status: 'CLOSED', verdict: 'CONFIRMED', outcome: 'ACTION_DONE', canTreat: false, canDecide: false, owners: [] });
    expect(closed.history.map(({ kind }) => kind)).toEqual(['RAISED', 'ACKNOWLEDGED', 'ASSIGNED', 'SNOOZED', 'RESUMED', 'VERIFIED', 'VERIFIED', 'CLOSED']);
    expect(await refusal(() => act(org, id, { action: 'ACKNOWLEDGE' }))).toBe('decision.alert_closed');
    expect((await list(org, { state: 'closed' })).items).toHaveLength(1);
    const rules = await as(org, org.admin, async (t, read) => alertRulesResponse.parse(sent(await listRules(t, read.decisions))));
    expect(rules.rules.find(({ code }) => code === 'HU-OBS-01')?.verdicts).toEqual({ confirmed: 1, notConfirmed: 0, unknown: 0, open: 0 });
  });

  it('refuse une fermeture sans suite cohérente ou sans explication', async () => {
    const org = await company();
    const { alertId: id } = await say(org);
    const close = (outcome: 'FALSE_ALARM' | 'ACTION_DONE' | 'RISK_ACCEPTED', verdict: 'CONFIRMED' | 'NOT_CONFIRMED', note: string | null) =>
      refusal(() => act(org, id, { action: 'CLOSE', outcome, verdict, note }));
    expect(await close('FALSE_ALARM', 'CONFIRMED', 'Erreur')).toBe('decision.alert_outcome');
    expect(await close('ACTION_DONE', 'NOT_CONFIRMED', null)).toBe('decision.alert_outcome');
    expect(await close('RISK_ACCEPTED', 'CONFIRMED', null)).toBe('decision.reason_required');
    expect(await close('FALSE_ALARM', 'NOT_CONFIRMED', 'Bon retrouvé')).toBe('accepté');
  });

  it('remonte une alerte à l’échéance, une seule fois, à la personne choisie', async () => {
    const org = await company();
    const boss = await memberWith(org, 'EXECUTIVE');
    await contractOf(org, 'CT-1', daysAgo(3));
    await policy(org);
    await rule(org, 'CN-END-01', { severity: 'CRITICAL', escalationId: boss.id });
    await pass(org);
    const { id } = await only(org);
    await follow(org);
    expect((await list(org, { scope: 'mine' }, boss)).items).toEqual([]);
    await age(id, 5);
    await follow(org);
    await follow(org);
    expect((await list(org, { scope: 'mine' }, boss)).items).toMatchObject([{ id, overdue: true, escalated: true }]);
    expect((await detail(org, id)).history.filter(({ kind }) => kind === 'ESCALATED')).toHaveLength(1);
  });

  it('ne laisse reporter une alerte critique qu’une fois, d’un délai au plus', async () => {
    const org = await company();
    await policy(org, { criticalHours: 4 });
    const { alertId: id } = await say(org, { severity: 'CRITICAL' });
    const snooze = (hours: number) => refusal(() => act(org, id, { action: 'SNOOZE', until: new Date(Date.now() + hours * hour), note: 'Attente' }));
    expect(await snooze(5)).toBe('decision.alert_snooze_critical');
    expect(await snooze(-1)).toBe('decision.alert_snooze_date');
    expect(await snooze(3)).toBe('accepté');
    await age(id, 3);
    await follow(org);
    expect(await only(org)).toMatchObject({ status: 'ACKNOWLEDGED', snoozedUntil: null });
    expect(await snooze(1)).toBe('decision.alert_snooze_critical');
  });

  it('remet en tête, sans responsable, celle dont le responsable a perdu ses droits', async () => {
    const org = await company();
    const leaver = await memberWith(org, 'FLEET_MANAGER');
    const { alertId: id } = await say(org, {}, leaver);
    await say(org, { severity: 'CRITICAL' });
    await history(`UPDATE iam.role_assignment SET valid_to = now() - interval '1 minute' WHERE membership_id = $1`, [leaver.id]);
    await follow(org);
    expect((await list(org)).items[0]).toMatchObject({ id, owner: null });
    expect((await list(org)).open).toMatchObject({ unowned: 1, critical: 1 });
    // La prendre en charge, c'est en répondre.
    await act(org, id, { action: 'ACKNOWLEDGE' });
    expect((await detail(org, id)).owner?.membershipId).toBe(org.admin.id);
  });

  it('demande un tri quand un lieu dépasse son budget d’alertes critiques, sans en cacher une', async () => {
    const org = await company();
    await policy(org, { criticalBudget: 1 });
    await say(org, { severity: 'CRITICAL' });
    expect((await list(org)).triage).toEqual([]);
    await say(org, { severity: 'CRITICAL' });
    const { items, triage } = await list(org);
    expect(items).toHaveLength(2);
    expect(triage).toMatchObject([{ critical: 2, budget: 1 }]);
  });
});

it('rapproche par une règle écrite, sans fusionner ni affirmer une cause', async () => {
  const org = await company();
  const asset = await truck(org);
  const other = await truck(org);
  const first = await say(org, { subject: { kind: 'ASSET', id: asset }, domain: 'EQUIPMENT', observedOn: daysAgo(2) });
  const same = await say(org, { subject: { kind: 'ASSET', id: asset }, domain: 'SPENDING' });
  // Deux équipements du même site et du même domaine : aucun lien écrit.
  const apart = await say(org, { subject: { kind: 'ASSET', id: other }, domain: 'EQUIPMENT' });
  const place = await say(org, { domain: 'EQUIPMENT' });
  await say(org, { subject: { kind: 'NODE', id: org.otherSite }, domain: 'EQUIPMENT' });
  const related = async ({ alertId }: { alertId: AlertId }) =>
    (await detail(org, alertId)).related.map(({ reason, alert }) => [reason, alert.id]).sort();
  expect(await related(first)).toEqual([['SAME_PLACE', place.alertId], ['SAME_SUBJECT', same.alertId]].sort());
  expect(await related(apart)).toEqual([['SAME_PLACE', same.alertId], ['SAME_PLACE', place.alertId]].sort());
  expect((await list(org)).items).toHaveLength(5);
});

// ————— « Décider » ailleurs que sur un contrat —————

describe('« Décider »', () => {
  it('ouvre un dossier sur un équipement et sur un lieu, de fiabilité moyenne si un autre a vérifié', async () => {
    const org = await company();
    const checker = await memberWith(org, 'FLEET_MANAGER');
    const asset = await truck(org);
    const options = [
      { kind: 'ACT' as const, summary: 'Agir', consequences: 'Coût à chiffrer', estimatedCost: null, estimatedDelayHours: null },
      { kind: 'DO_NOTHING' as const, summary: 'Attendre', consequences: 'Le constat dure', estimatedCost: null, estimatedDelayHours: null },
    ];
    for (const subject of [{ kind: 'ASSET' as const, id: asset }, { kind: 'NODE' as const, id: org.site }]) {
      const { alertId } = await say(org, { subject });
      const { caseId } = await decide(org, alertId, { options });
      const prepare = (reliability: 'LOW' | 'MEDIUM') =>
        refusal(() => as(org, org.admin, (t, _, write) => moveCase(t, write.decisions, caseId, { to: 'PREPARED', reliability })));
      expect(await prepare('MEDIUM')).toBe('decision.not_corroborated');
      await act(org, alertId, { action: 'VERIFY', verdict: 'CONFIRMED', note: null }, checker);
      await as(org, org.admin, (t, _, write) => addEvidence(t, write.decisions, caseId, { kind: 'ALERT', alertId }));
      expect(await prepare('MEDIUM')).toBe('accepté');
    }
  });

  it('ne verse au dossier ni une alerte étrangère ni une alerte fermée', async () => {
    const org = await company();
    const { alertId } = await say(org);
    const { alertId: elsewhere } = await say(org, { subject: { kind: 'NODE', id: org.otherSite } });
    expect(await refusal(() => decide(org, alertId, { related: [elsewhere] }))).toBe('decision.alert_subject');
    await act(org, alertId, { action: 'CLOSE', outcome: 'ACTION_DONE', verdict: 'CONFIRMED', note: null });
    expect(await refusal(() => decide(org, alertId))).toBe('decision.alert_closed');
  });

  it('compte celui qui écrit une hypothèse parmi ceux qui ont instruit', async () => {
    const org = await company();
    const [author, boss] = [await memberWith(org, 'FLEET_MANAGER'), await memberWith(org, 'TENANT_ADMIN')];
    const { alertId } = await say(org, {}, author);
    const { caseId } = await decide(org, alertId, {}, author);
    await as(org, boss, (t, _, write) => addHypothesis(t, write.decisions, caseId, 'Bon mal rempli'));
    for (const kind of ['INSPECT', 'DO_NOTHING'] as const) {
      await as(org, author, (t, _, write) =>
        addOption(t, write.decisions, caseId, { kind, summary: 'Option', consequences: 'Effet', estimatedCost: null, estimatedDelayHours: null }),
      );
    }
    await as(org, author, (t, _, write) => moveCase(t, write.decisions, caseId, { to: 'PREPARED', reliability: 'LOW' }));
    const found = await dossier(org, caseId, boss);
    expect(found.preparedByMe).toBe(true);
    const abstain = { kind: 'ABSTENTION' as const, caseVersion: found.version, reason: 'Attendre', reviewOn: daysAgo(-3) };
    expect(await refusal(() => as(org, boss, (t, _, write) => decideCase(t, write.decisions, caseId, abstain)))).toBe('decision.own_case');
  });
});

// ————— Droits et isolation —————

describe('les droits', () => {
  it('suivent le lieu et les données de l’alerte', async () => {
    const org = await company();
    await contractOf(org, 'CT-1', daysAgo(3));
    await policy(org);
    await rule(org, 'CN-END-01');
    await pass(org);
    const { id } = await only(org);
    const place = await say(org);
    // Le chef d'atelier ne lit pas les contrats ; l'auditeur lit tout et ne traite rien ; un autre site ne voit rien.
    const [workshop, auditor, away, driver] = [
      await memberWith(org, 'WORKSHOP_MANAGER'),
      await memberWith(org, 'AUDITOR'),
      await memberWith(org, 'FLEET_MANAGER', org.otherSite),
      await memberWith(org, 'TECHNICIAN'),
    ];
    const seen = async (member: Member) => (await list(org, {}, member)).items.map((one) => one.id).sort();
    expect(await seen(workshop)).toEqual([place.alertId]);
    expect(await seen(auditor)).toEqual([id, place.alertId].sort());
    expect(await seen(away)).toEqual([]);
    expect(await seen(driver)).toEqual([]);
    for (const member of [workshop, away, driver]) expect(await refusal(() => detail(org, id, member))).toBe('refusé');
    expect((await register(org, 'open', workshop)).items).toEqual([]);
    expect((await detail(org, id, auditor)).canTreat).toBe(false);
    expect(await refusal(() => act(org, id, { action: 'ACKNOWLEDGE' }, auditor))).toBe('refusé');
    expect(await refusal(() => act(org, id, { action: 'ASSIGN', ownerId: workshop.id }))).toBe('decision.alert_owner');
    expect((await detail(org, id)).owners.map(({ membershipId }) => membershipId)).toEqual([org.admin.id]);
    expect(await refusal(() => say(org, {}, away))).toBe('refusé');
    expect(await refusal(() => say(org, {}, driver))).toBe('refusé');
    expect(await refusal(() => policy(org, {}, workshop))).toBe('refusé');
    expect(await refusal(() => rule(org, 'CN-END-01', {}, auditor))).toBe('refusé');
    expect((await as(org, auditor, (t, read) => listRules(t, read.decisions)))).toMatchObject({ canManage: false, members: [] });
    expect((await list(org, {}, auditor)).canObserve).toBe(false);
  });

  it('cachent dans un dossier l’alerte que la personne ne peut pas lire', async () => {
    const org = await company();
    const contract = await contractOf(org, 'CT-1', daysAgo(3));
    const onContract = await say(org, { subject: { kind: 'CONTRACT', id: contract }, domain: 'CONTRACT' });
    const onPlace = await say(org);
    const { caseId } = await decide(org, onPlace.alertId, { related: [onContract.alertId] });
    const workshop = await memberWith(org, 'WORKSHOP_MANAGER');
    const hidden = (await dossier(org, caseId, workshop)).evidence.filter((one) => one.kind === 'ALERT');
    expect(hidden.map((one) => [one.alertId === onPlace.alertId, one.alert !== null])).toEqual([[true, true], [false, false]]);
  });

  it('ne laissent rien passer d’un client à l’autre', async () => {
    const [a, b] = [await company(), await company()];
    await contractOf(a, 'CT-1', daysAgo(3));
    await policy(a);
    await rule(a, 'CN-END-01');
    await pass(a);
    await pass(b);
    const { id } = await only(a);
    expect((await list(b)).open.total).toBe(0);
    expect((await register(b)).items).toEqual([]);
    expect(await refusal(() => detail(b, id))).toBe('refusé');
    expect(await refusal(() => act(b, id, { action: 'ACKNOWLEDGE' }))).toBe('refusé');
    expect(await refusal(() => decide(b, id))).toBe('refusé');
    expect(await refusal(() => rule(a, 'CN-END-01', { responsibleId: b.admin.id }))).toBe('refusé');
    expect((await as(b, b.admin, (t, read) => listRules(t, read.decisions))).policy).toBeNull();
  });
});

// ————— Le moteur —————

describe('le moteur', () => {
  it('note une règle en défaut, garde ce qu’il sait et vérifie les autres', async () => {
    const org = await company();
    await contractOf(org, 'CT-1', daysAgo(3));
    await pass(org);
    await withTenant(jobs, org.tenant, (t) => recordFailure(t, 'CN-END-01'));
    const { items, checks } = await register(org);
    expect(items).toHaveLength(1);
    expect(checks.find(({ ruleCode }) => ruleCode === 'CN-END-01')).toMatchObject({ failed: true });
    expect(checks.find(({ ruleCode }) => ruleCode === 'CN-END-01')?.succeededAt).not.toBeNull();
    expect(checks.find(({ ruleCode }) => ruleCode === 'DC-OPN-01')).toMatchObject({ failed: false });
    await pass(org);
    expect((await register(org)).checks.every(({ failed }) => !failed)).toBe(true);
  });

  it('ne passe qu’une fois à la fois, et ne met en file que les clients actifs', async () => {
    const org = await company();
    await contractOf(org, 'CT-1', daysAgo(3));
    await policy(org);
    await rule(org, 'CN-END-01');
    await Promise.all([pass(org), pass(org)]);
    await pass(org);
    await only(org);
    const suspended = await make.tenant('SUSPENDED');
    const queued: string[] = [];
    await watchTenants(jobs, {
      add: (_, { tenantId }, { jobId }) => {
        expect(jobId).toBe(tenantId);
        queued.push(tenantId);
        return Promise.resolve();
      },
    });
    expect(queued).toContain(org.tenant);
    expect(queued).not.toContain(suspended);
    await expect(runAlertEngine(jobs, { tenantId: suspended })).rejects.toThrow('Client indisponible');
  });

  it('confie à personne plutôt qu’à quelqu’un sans droit', async () => {
    const org = await company();
    const driver = await memberWith(org, 'TECHNICIAN');
    await contractOf(org, 'CT-1', daysAgo(3));
    await policy(org);
    await rule(org, 'CN-END-01', { responsibleId: driver.id });
    await pass(org);
    expect(await only(org)).toMatchObject({ owner: null });
  });

  it('accepte un constat d’un domaine que ce lot ne connaît pas encore, sur un simple lieu', async () => {
    const org = await company();
    const finding: RuleFinding = {
      recordType: 'CONTRACT',
      recordId: '00000000-0000-7000-8000-000000000001',
      periodKey: 'ONGOING',
      subject: { nodeId: org.site },
      label: 'OBLIGATION-1',
      responsibleId: null,
      facts: { kind: 'CONTRACT_PAST_END', endsOn: today },
      window: { from: today, to: null },
    };
    await policy(org);
    await rule(org, 'CN-END-01');
    await withTenant(jobs, org.tenant, (t) =>
      applyReport(t, engine(t), 'CN-END-01', () => Promise.resolve({ findings: [finding], periods: ['ONGOING'], insufficient: [] })),
    );
    expect(await only(org)).toMatchObject({ subject: { kind: 'NODE' }, record: { label: 'OBLIGATION-1' } });
  });
});

// ————— La base seule —————

describe('la base, sans le module', () => {
  it('ne laisse à la personne que ses gestes, et au moteur que les siens', async () => {
    const org = await company();
    await contractOf(org, 'CT-1', daysAgo(3));
    const other = await memberWith(org, 'EXECUTIVE');
    await policy(org);
    await rule(org, 'CN-END-01');
    await pass(org);
    const { id } = await only(org);
    const { admin: me } = org;
    const asApp = (set: string, values: unknown[] = [], member: Member | null = me, kind = 'MEMBER') =>
      direct(org, app, `UPDATE decision.alert SET ${set} WHERE id = '${id}'`, values, member, kind);
    const asWorker = (set: string, values: unknown[] = []) => direct(org, worker, `UPDATE decision.alert SET ${set} WHERE id = '${id}'`, values);
    const denied = '42501';
    expect(await asApp(`status = 'ACKNOWLEDGED', changed_by = $1`, [me.id], me, 'SUPPORT')).toBe('alert_support');
    expect(await asApp(`status = 'ACKNOWLEDGED', changed_by = $1`, [other.id])).toBe('alert_actor');
    expect(await asApp(`status = 'ACKNOWLEDGED'`)).toBe('alert_actor');
    expect(await asApp(`status = 'CLOSED', changed_by = $1`, [me.id])).toBe('alert_closing');
    expect(await asApp(`status = 'CLOSED', outcome = 'ACTION_DONE', changed_by = $1`, [me.id])).toBe('alert_closing');
    expect(await asApp(`verdict = NULL, verified_by = $1, changed_by = $1`, [me.id])).toBe('alert_verdict');
    expect(await asApp(`snoozed_until = now() + interval '1 day', changed_by = $1`, [me.id])).toBe('alert_transition');
    for (const column of ['severity', 'domain', 'facts', 'due_at', 'raised_at', 'escalated_at', 'cleared_at', 'exception_id', 'verified_at']) {
      expect(await asApp(`${column} = ${column}`)).toBe(denied);
    }
    expect(await asWorker(`status = 'ACKNOWLEDGED'`)).toBe('alert_engine');
    expect(await asWorker(`owner_id = $1`, [other.id])).toBe('alert_engine');
    expect(await asWorker(`escalated_at = now()`)).toBe('alert_escalation');
    expect(await asWorker(`cleared_at = now()`)).toBe('alert_cleared');
    for (const column of ['verdict', 'verified_by', 'outcome', 'severity', 'due_at', 'snoozed_until', 'note']) {
      expect(await asWorker(`${column} = ${column}`)).toBe(denied);
    }
    for (const client of [app, worker]) expect(await direct(org, client, `DELETE FROM decision.alert`)).toBe(denied);
    // Une exception finie, ou celle d'un autre fait, ne porte pas l'alerte.
    await contractOf(org, 'CT-2', daysAgo(1));
    await rule(org, 'CN-END-01', { mode: 'OBSERVATION' });
    await pass(org);
    const { items } = await register(org);
    const second = items.find(({ record }) => record.label === 'CT-2')?.id;
    expect(await asWorker(`exception_id = $1`, [second])).toBe('alert_exception');
    const raise = `INSERT INTO decision.alert (tenant_id, rule_code, exception_id) VALUES ($1, 'CN-END-01', $2)`;
    expect(await direct(org, worker, raise, [org.tenant, second])).toBe('alert_observation');
    expect(await direct(org, app, raise, [org.tenant, second], me)).toBe(denied);
    await rule(org, 'CN-END-01');
    expect(await direct(org, worker, `INSERT INTO decision.alert (tenant_id, rule_code) VALUES ($1, 'HU-OBS-01')`, [org.tenant])).toBe('alert_actor');
    expect(await direct(org, worker, raise, [org.tenant, second])).toBe('accepté');
    expect(await direct(org, worker, raise, [org.tenant, second])).toBe('alert_exception_key');
  });

  it('garde un constat, ses historiques et ses liens en ajout seul, écrits par elle', async () => {
    const org = await company();
    const { alertId } = await say(org);
    const { caseId } = await decide(org, alertId, { causes: ['Hypothèse'] });
    const denied = '42501';
    const write = `INSERT INTO decision.alert (tenant_id, rule_code, domain, org_node_id, severity, statement, window_from, owner_id, raised_by)
      VALUES ($1, 'HU-OBS-01', 'STOCK', $2, 'MEDIUM', $3, $4, $5, $5)`;
    const values = (statement: string, day = today, author = org.admin.id) => [org.tenant, org.site, statement, day, author];
    expect(await direct(org, app, write, values('Vu'), org.admin)).toBe('accepté');
    expect(await direct(org, app, write, values('  '), org.admin)).toBe('alert_statement_check');
    expect(await direct(org, app, write, values('Vu', daysAgo(-2)), org.admin)).toBe('alert_future');
    expect(await direct(org, app, write, values('Vu', today, (await make.member(org.tenant)).id), org.admin)).toBe('alert_actor');
    expect(await direct(org, app, `INSERT INTO decision.alert_event (tenant_id, alert_id, kind) VALUES ($1, $2, 'CLEARED')`, [org.tenant, alertId], org.admin)).toBe('alert_trace_direct');
    expect(await direct(org, app, `INSERT INTO decision.alert_link (tenant_id, alert_id, related_id, reason) VALUES ($1, $2, $2, 'SAME_PLACE')`, [org.tenant, alertId], org.admin)).toBe('alert_trace_direct');
    for (const table of ['alert_event', 'alert_link', 'alert_policy', 'rule_setting', 'case_hypothesis', 'rule_evaluation']) {
      for (const client of [app, worker]) {
        expect(await direct(org, client, `DELETE FROM decision.${table}`)).toBe(denied);
        expect(await direct(org, client, `UPDATE decision.${table} SET tenant_id = tenant_id`)).toBe(denied);
      }
    }
    for (const table of ['rule', 'rule_version']) expect(await direct(org, app, `DELETE FROM decision.${table}`)).toBe(denied);
    expect(await direct(org, app, `INSERT INTO decision.rule_exception (tenant_id) VALUES ($1)`, [org.tenant], org.admin)).toBe(denied);
    await as(org, org.admin, (t, _, w) => moveCase(t, w.decisions, caseId, { to: 'DROPPED', reason: 'Réglé' }));
    expect(
      await direct(org, app, `INSERT INTO decision.case_hypothesis (tenant_id, case_id, statement, added_by) VALUES ($1, $2, 'Tard', $3)`, [org.tenant, caseId, org.admin.id], org.admin),
    ).toBe('case_entry_status');
  });

  it('refuse un réglage signé d’un autre, d’un support ou confié à une personne partie', async () => {
    const org = await company();
    const gone = await make.member(org.tenant, { status: 'REVOKED' });
    const write = `INSERT INTO decision.alert_policy (tenant_id, critical_hours, high_days, medium_days, rest_days, critical_budget, created_by)
      VALUES ($1, 4, 2, 5, $3, 5, $2)`;
    expect(await direct(org, app, write, [org.tenant, gone.id, [5, 6]], org.admin)).toBe('alert_setting_actor');
    expect(await direct(org, app, write, [org.tenant, org.admin.id, [5, 6]], org.admin, 'SUPPORT')).toBe('alert_setting_support');
    // Sept jours de repos : aucun délai ne finirait jamais.
    expect(await direct(org, app, write, [org.tenant, org.admin.id, [1, 2, 3, 4, 5, 6, 7]], org.admin)).toMatch(/^alert_policy/);
    await policy(org);
    expect(await refusal(() => rule(org, 'CN-END-01', { responsibleId: gone.id }))).toBe('decision.rule_responsible');
    expect(await refusal(() => rule(org, 'CN-END-01', { severity: null }))).toBe('rule_setting_active');
  });

  it('compte les délais en jours travaillés du client', async () => {
    const org = await company();
    await policy(org, { criticalHours: 4, highDays: 2, mediumDays: 5, restDays: [5, 6] });
    // Mercredi 23 décembre 2026, 10 h à Alger : jeudi, puis dimanche.
    const { rows } = await inTenant(app, org.tenant, () =>
      app.query<{ critical: Date; high: Date; medium: Date; info: Date | null }>(
        `SELECT ${(['CRITICAL', 'HIGH', 'MEDIUM', 'INFO'] as const)
          .map((one) => `decision.alert_deadline($1, '${one}', '2026-12-23T09:00Z') AS ${one.toLowerCase()}`)
          .join(', ')}`,
        [org.tenant],
      ),
    );
    expect(rows[0]).toEqual({
      critical: new Date('2026-12-23T13:00Z'),
      high: new Date('2026-12-27T09:00Z'),
      medium: new Date('2026-12-30T09:00Z'),
      info: null,
    });
  });
});

it('un contrat fermé sort du registre', async () => {
  const org = await company();
  const contract = await contractOf(org, 'CT-1', daysAgo(3));
  await pass(org);
  await as(org, org.admin, (t, _, write) => setContractClosed(t, write.contracts, contract, { closed: true, version: 1 }));
  await pass(org);
  expect((await register(org)).items).toEqual([]);
});
