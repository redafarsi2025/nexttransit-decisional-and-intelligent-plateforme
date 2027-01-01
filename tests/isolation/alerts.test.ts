// Moteur d'alertes (mission 3.25) avec la vraie base et le vrai passage du worker : registre des exceptions, alerte avec un
// responsable, un délai et une suite, rapprochement écrit, « Décider » sur un équipement, un contrat et un lieu, règles
// tenues par la base en SQL direct, droits par lieu et isolation entre clients.
import { createContract, createThirdParty, setContractClosed, updateContract } from '@nexttransit/commercial';
import {
  alertResponse,
  alertsResponse,
  decisionCaseResponse,
  exceptionsResponse,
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
import { baseline, firstAction, strength } from './decision-inputs.ts';
import { fixture } from './fixture.ts';
import { rulesOnly, testPolicy } from './policy.ts';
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
  as(org, member, (t, _, write) => setAlertPolicy(t, write.decisions, { ...testPolicy, ...more }));
const rule = (org: Company, code: EngineRuleCode, more: Partial<RuleChoice> = {}, member = org.admin) =>
  as(org, member, (t, _, write) =>
    setRule(t, write.decisions, code, { mode: 'ACTIVE', severity: 'MEDIUM', waitDays: 0, responsibleId: org.admin.id, escalationId: null, parameters: {}, ...more }),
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

/** Un constat que la règle CN-END-01 rendrait sur un simple lieu : ses données demandent `contract.read`. */
const onPlace = (org: Company, more: Partial<RuleFinding> = {}): RuleFinding => ({
  recordType: 'CONTRACT',
  recordId: '00000000-0000-7000-8000-000000000001',
  periodKey: 'ONGOING',
  subject: { nodeId: org.site },
  label: 'OBLIGATION-1',
  responsibleId: null,
  facts: { kind: 'CONTRACT_PAST_END', endsOn: today },
  window: { from: today, to: null },
  ...more,
});
const report = (org: Company, findings: RuleFinding[]) =>
  withTenant(jobs, org.tenant, (t) =>
    applyReport(t, engine(t), 'CN-END-01', () => Promise.resolve({ findings, periods: ['ONGOING'], insufficient: [] })),
  );
const choices = [
  { kind: 'ACT' as const, summary: 'Agir', consequences: 'Coût à chiffrer', estimatedCost: null, estimatedDelayHours: null },
  { kind: 'INSPECT' as const, summary: 'Contrôler', consequences: 'Une visite', estimatedCost: null, estimatedDelayHours: null },
  { kind: 'DO_NOTHING' as const, summary: 'Attendre', consequences: 'Le constat dure', estimatedCost: null, estimatedDelayHours: null },
];
const move = (org: Company, id: DecisionCaseId, step: Parameters<typeof moveCase>[3], member = org.admin) =>
  refusal(() => as(org, member, (t, _, write) => moveCase(t, write.decisions, id, step)));
/** Un membre dont le rôle, propre à cet essai, n'a que ces permissions. */
async function memberWhoCan(org: Company, role: string, permissions: string[]): Promise<Member> {
  await admin.query('INSERT INTO iam.role VALUES ($1) ON CONFLICT DO NOTHING', [role]);
  for (const one of permissions) await admin.query('INSERT INTO iam.role_permission VALUES ($1, $2) ON CONFLICT DO NOTHING', [role, one]);
  return memberWith(org, role);
}
const close5s = (one: string | null | undefined, other: number) => {
  expect(Math.abs(new Date(one ?? 0).getTime() - other)).toBeLessThan(5_000);
};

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
    expect(decisionCaseResponse.omit({ suggestedReviewDays: true }).parse(sent(found))).toMatchObject({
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
    await as(org, org.admin, (t, _, write) => moveCase(t, write.decisions, caseId, { to: 'PREPARED', reliability: 'LOW', ...strength }));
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
        baseline,
        action: firstAction(org.admin.id),
      }),
    );
    const { rows } = await admin.query<{ inputs: { originAlertId: string; hypotheses: unknown[]; versions: unknown } }>(
      'SELECT inputs FROM decision.decision WHERE case_id = $1',
      [caseId],
    );
    expect(rows[0]?.inputs).toMatchObject({ originAlertId: alert.id, alertNow: { ruleCode: 'CN-END-01' }, versions: { rules: [{ id: 'CN-END-01', version: 1 }, { id: 'HU-OBS-01', version: 1 }] } });
    expect(rows[0]?.inputs.hypotheses).toHaveLength(1);

    // La date de l'action passe, puis celle de la revue : les deux règles du suivi (3.35) préviennent chacun pour sa part.
    await rule(org, 'DC-ACT-01');
    await rule(org, 'DC-OUT-01');
    await pass(org);
    expect((await register(org)).items.map(({ ruleCode }) => ruleCode)).not.toContain('DC-ACT-01');
    await history(`UPDATE decision.action SET due_on = $2 WHERE case_id = $1`, [caseId, daysAgo(2)]);
    await history(`UPDATE decision.decision SET review_on = $2 WHERE case_id = $1`, [caseId, daysAgo(2)]);
    await pass(org);
    const late = (await list(org, { domain: 'DECISION' })).items;
    expect(late.map(({ ruleCode, owner: responsible }) => [ruleCode, responsible?.membershipId]).sort()).toEqual([
      ['DC-ACT-01', org.admin.id],
      ['DC-OUT-01', boss.id],
    ]);
    const facts = Object.fromEntries(await Promise.all(late.map(async (one) => [one.ruleCode, (await detail(org, one.id)).facts] as const)));
    expect(facts).toMatchObject({
      'DC-ACT-01': { kind: 'ACTION_OVERDUE', caseId, position: 1, dueOn: daysAgo(2) },
      'DC-OUT-01': { kind: 'REVIEW_OVERDUE', reviewOn: daysAgo(2) },
    });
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
    // FL-01 arrondit le taux au dixième inférieur (règle de availability.ts), sans arrondi au plus proche.
    const days = new Date(Date.UTC(year, month - 1, 0)).getUTCDate();
    const expectedTenths = Math.floor((1000 * (days - 6)) / days);
    const value = Number(alert.facts?.kind === 'INDICATOR_BELOW_TARGET' && alert.facts.value);
    expect(value).toBe(expectedTenths / 10);
    // La cible retirée, la règle ne juge plus : ni corrigé au registre, ni « le fait a cessé » sur l'alerte.
    await target(org, null);
    await pass(org);
    expect((await register(org, 'ended')).items).toMatchObject([{ endReason: 'NO_LONGER_CHECKED' }]);
    expect(await only(org)).toMatchObject({ id: alert.id, clearedAt: null, uncheckedAt: expect.any(String) as string });
    // La cible remise, le même fait se vérifie de nouveau : il n'est pas « revenu ».
    await target(org, '95', chief.id);
    await pass(org);
    expect(await only(org)).toMatchObject({ id: alert.id, clearedAt: null, uncheckedAt: null, recurrences: 0 });
    expect((await detail(org, alert.id)).history.map(({ kind }) => kind)).toEqual(['RAISED', 'UNCHECKED', 'RECHECKED']);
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

it('remplit le registre des dossiers sans suite et des relevés mis de côté, sans alerte', async () => {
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
    ['CAE-06', 'READINGS_QUARANTINED'],
    ['DC-OPN-01', 'CASE_OVERDUE'],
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
    const { rows: read } = await admin.query<{ subject_id: string }>(
      `SELECT DISTINCT subject_id FROM privacy.processing_activity_log WHERE tenant_id = $1 AND purpose = 'alert_follow_up' AND operation = 'READ'`,
      [org.tenant],
    );
    await list(org);
    expect(read.map(({ subject_id }) => subject_id)).toEqual([colleague.id]);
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
    const rules = await as(org, org.admin, async (t, read) => rulesOnly.parse(sent(await listRules(t, read.decisions))));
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

  it('ne remonte qu’à une personne qui peut lire l’alerte, au réglage comme à l’échéance', async () => {
    const org = await company();
    const [technician, local, boss] = [
      await memberWith(org, 'TECHNICIAN'),
      await memberWith(org, 'EXECUTIVE', org.site),
      await memberWith(org, 'EXECUTIVE'),
    ];
    await contractOf(org, 'CT-1', daysAgo(3));
    await policy(org);
    for (const one of [technician, local]) {
      expect(await refusal(() => rule(org, 'CN-END-01', { escalationId: one.id }))).toBe('decision.rule_escalation');
    }
    await rule(org, 'CN-END-01', { severity: 'CRITICAL', escalationId: boss.id });
    await pass(org);
    const { id } = await only(org);
    await history(`UPDATE iam.role_assignment SET valid_to = now() - interval '1 minute' WHERE membership_id = $1`, [boss.id]);
    await age(id, 5);
    await follow(org);
    const late = await detail(org, id);
    expect(late).toMatchObject({ escalated: true, overdue: true, escalation: null });
    expect(late.history.find(({ kind }) => kind === 'ESCALATED')?.owner).toBeNull();
  });

  it('donne une échéance, une fois les délais confirmés, à ce qui n’en avait pas', async () => {
    const org = await company();
    const { alertId: critical } = await say(org, { severity: 'CRITICAL' });
    const { alertId: info } = await say(org, { severity: 'INFO' });
    await follow(org);
    expect((await detail(org, critical)).dueAt).toBeNull();
    await policy(org, { criticalHours: 4 });
    await follow(org);
    close5s((await detail(org, critical)).dueAt, Date.now() + 4 * hour);
    expect((await detail(org, info)).dueAt).toBeNull();
    await follow(org);
    expect((await detail(org, critical)).history.map(({ kind }) => kind)).toEqual(['RAISED', 'SCHEDULED']);
    const reschedule = `UPDATE decision.alert SET due_at = now() + interval '9 days', changed_by = NULL WHERE id = $1`;
    expect(await direct(org, worker, reschedule, [critical])).toBe('alert_schedule');
    expect(await direct(org, worker, reschedule, [info])).toBe('alert_schedule');
  });

  it('rend, après un report, le temps travaillé qui restait, jours de repos exclus', async () => {
    const org = await company();
    // Demain se repose ; l'échéance d'un jour travaillé tombe donc après-demain.
    const tomorrow = ((new Date(`${today}T12:00Z`).getUTCDay() + 6) % 7) + 2;
    await policy(org, { highDays: 1, restDays: [tomorrow > 7 ? 1 : tomorrow] });
    const { alertId: id } = await say(org, { severity: 'HIGH' });
    const start = Date.now();
    close5s((await detail(org, id)).dueAt, start + 48 * hour);
    await act(org, id, { action: 'SNOOZE', until: new Date(start + 48 * hour), note: 'Attente' });
    close5s((await detail(org, id)).dueAt, start + 72 * hour);
    await act(org, id, { action: 'RESUME' });
    close5s((await detail(org, id)).dueAt, start + 48 * hour);
    // Déjà en retard, elle reprend à la fin du report, sans délai de plus.
    await age(id, 60);
    await act(org, id, { action: 'SNOOZE', until: new Date(start + 5 * hour), note: 'Attente' });
    close5s((await detail(org, id)).dueAt, start + 5 * hour);
    const long = { action: 'SNOOZE' as const, until: new Date(start + 91 * 24 * hour), note: 'Trop long' };
    await act(org, id, { action: 'RESUME' });
    expect(await refusal(() => act(org, id, long))).toBe('decision.alert_snooze_date');
  });

  it('ne reprend que ce qui a été reporté', async () => {
    const org = await company();
    const { alertId: id } = await say(org);
    expect(await refusal(() => act(org, id, { action: 'RESUME' }))).toBe('decision.alert_transition');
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
        refusal(() => as(org, org.admin, (t, _, write) => moveCase(t, write.decisions, caseId, { to: 'PREPARED', reliability, ...strength })));
      expect(await prepare('MEDIUM')).toBe('decision.not_corroborated');
      await act(org, alertId, { action: 'VERIFY', verdict: 'CONFIRMED', note: null }, checker);
      await as(org, org.admin, (t, _, write) => addEvidence(t, write.decisions, caseId, { kind: 'ALERT', alertId }));
      expect(await prepare('MEDIUM')).toBe('accepté');
    }
  });

  it('ne conclut plus sur un fait que quelqu’un a dit faux, ou n’a pas gardé confirmé', async () => {
    const org = await company();
    const [checker, boss] = [await memberWith(org, 'FLEET_MANAGER'), await memberWith(org, 'EXECUTIVE')];
    const opened = async (reliability: 'LOW' | 'MEDIUM' | null) => {
      const { alertId } = await say(org);
      await act(org, alertId, { action: 'VERIFY', verdict: 'CONFIRMED', note: null }, checker);
      const { caseId } = await decide(org, alertId, { options: choices });
      if (reliability !== null) expect(await move(org, caseId, { to: 'PREPARED', reliability, ...strength })).toBe('accepté');
      return { alertId, caseId };
    };
    const choose = async (caseId: DecisionCaseId, kind: 'ACT' | 'INSPECT') => {
      const { version, options } = await dossier(org, caseId, boss);
      const optionId = options.find((one) => one.kind === kind)?.id ?? '';
      const choice = { kind: 'CHOICE' as const, optionId: optionId as never, expectedEffect: 'Effet', caseVersion: version, reason: 'Motif', reviewOn: daysAgo(-7), baseline, action: firstAction(org.admin.id) };
      return refusal(() => as(org, boss, (t, _, write) => decideCase(t, write.decisions, caseId, choice)));
    };
    const falsify = (alertId: AlertId) => act(org, alertId, { action: 'CLOSE', outcome: 'FALSE_ALARM', verdict: 'NOT_CONFIRMED', note: 'Bon retrouvé' }, checker);

    const early = await opened(null);
    await falsify(early.alertId);
    for (const reliability of ['LOW', 'MEDIUM'] as const) {
      expect(await move(org, early.caseId, { to: 'PREPARED', reliability, ...strength })).toBe('decision.alert_refuted');
    }
    const low = await opened('LOW');
    await falsify(low.alertId);
    expect(await choose(low.caseId, 'INSPECT')).toBe('decision.alert_refuted');
    // « On ne sait pas » : la fiabilité moyenne ne tient plus, une inspection de fiabilité basse reste permise.
    const [medium, doubtful] = [await opened('MEDIUM'), await opened('LOW')];
    for (const { alertId } of [medium, doubtful]) await act(org, alertId, { action: 'VERIFY', verdict: 'UNKNOWN', note: null }, checker);
    expect(await choose(medium.caseId, 'ACT')).toBe('decision.alert_refuted');
    expect(await choose(doubtful.caseId, 'INSPECT')).toBe('accepté');
    const again = await opened(null);
    await act(org, again.alertId, { action: 'VERIFY', verdict: 'UNKNOWN', note: null }, checker);
    expect(await move(org, again.caseId, { to: 'PREPARED', reliability: 'MEDIUM', ...strength })).toBe('decision.not_corroborated');
    expect(await choose((await opened('MEDIUM')).caseId, 'ACT')).toBe('accepté');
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
    await as(org, author, (t, _, write) => moveCase(t, write.decisions, caseId, { to: 'PREPARED', reliability: 'LOW', ...strength }));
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

  it('cachent chaque chemin vers une alerte dont la personne ne lit pas les données', async () => {
    const org = await company();
    await policy(org);
    await rule(org, 'CN-END-01');
    const seen = await say(org);
    await report(org, [onPlace(org), onPlace(org, { recordId: '00000000-0000-7000-8000-000000000002', subject: { nodeId: org.otherSite } })]);
    const hidden = (await list(org, { domain: 'CONTRACT' })).items.find(({ subject }) => subject.id === org.site)?.id as AlertId;
    const { caseId } = await decide(org, hidden);
    // Tout sur ce lieu, sauf les données de la règle.
    const partial = await memberWhoCan(org, 'ESSAI_LIEU', ['alert.read', 'alert.treat', 'decision_case.read', 'decision_case.prepare']);
    // Les alertes et leurs données, sans les dossiers.
    const outside = await memberWhoCan(org, 'ESSAI_ALERTES', ['alert.read', 'contract.read']);
    expect((await detail(org, seen.alertId)).related.map(({ alert }) => alert.id)).toEqual([hidden]);
    expect((await detail(org, seen.alertId, partial)).related).toEqual([]);
    expect((await dossier(org, caseId)).originAlert?.id).toBe(hidden);
    expect((await dossier(org, caseId, partial)).originAlert).toBeNull();
    expect((await detail(org, hidden)).openCase?.id).toBe(caseId);
    expect((await detail(org, hidden, outside)).openCase).toBeNull();
    expect(await refusal(() => decide(org, hidden, {}, partial))).toBe('refusé');
    const own = await decide(org, seen.alertId, {}, partial);
    expect(await refusal(() => as(org, partial, (t, _, write) => addEvidence(t, write.decisions, own.caseId, { kind: 'ALERT', alertId: hidden })))).toBe('refusé');
    // Ni les lieux, ni les responsables, ni les comptes du registre ne trahissent ce qui est caché.
    const everything = await register(org);
    expect(everything.places).toHaveLength(2);
    expect(everything.responsibles).toHaveLength(1);
    expect(await register(org, 'open', partial)).toMatchObject({ items: [], places: [], responsibles: [] });
    const counted = async (member: Member) =>
      (await as(org, member, async (t, read) => rulesOnly.parse(sent(await listRules(t, read.decisions))))).rules.find(({ code }) => code === 'CN-END-01');
    expect(await counted(org.admin)).toMatchObject({ openExceptions: 2, verdicts: { open: 2 } });
    expect(await counted(partial)).toMatchObject({ openExceptions: null, verdicts: null });
    const away = await memberWith(org, 'FLEET_MANAGER', org.otherSite);
    const unjudged = async (member: Member) => (await register(org, 'open', member)).checks.find(({ ruleCode }) => ruleCode === 'CN-END-01')?.insufficient;
    expect([await unjudged(org.admin), await unjudged(partial), await unjudged(away)]).toEqual([0, null, null]);
  });

  it('ne comptent pas un dossier de contrat pour qui ne lit pas les contrats', async () => {
    const org = await company();
    const contract = await contractOf(org, 'CT-1', null);
    const { alertId } = await say(org, { subject: { kind: 'CONTRACT', id: contract }, domain: 'CONTRACT' });
    const { caseId } = await decide(org, alertId);
    await history(`UPDATE decision.control_case SET due_at = now() - interval '2 days', opened_at = now() - interval '5 days' WHERE id = $1`, [caseId]);
    await pass(org);
    const workshop = await memberWith(org, 'WORKSHOP_MANAGER');
    const counted = async (member: Member) =>
      (await as(org, member, (t, read) => listRules(t, read.decisions))).rules.find(({ code }) => code === 'DC-OPN-01')?.openExceptions;
    expect([await counted(org.admin), await counted(workshop)]).toEqual([1, 0]);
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
    await policy(org);
    await rule(org, 'CN-END-01');
    await report(org, [onPlace(org)]);
    expect(await only(org)).toMatchObject({ subject: { kind: 'NODE' }, record: { label: 'OBLIGATION-1' } });
  });
});

describe('le moteur et une personne en même temps', () => {
  /** Le moteur a lu l'alerte, puis la personne agit avant qu'il n'écrive. */
  const meanwhile = async (org: Company, work: () => Promise<unknown>) => {
    let acted = false;
    await withTenant(jobs, org.tenant, (t) =>
      followAlerts(t, {
        membersWith: async (permissions, node) => {
          if (!acted) await work();
          acted = true;
          return membersWith(t, permissions, node);
        },
      }),
    );
    expect(acted).toBe(true);
  };

  it('n’efface pas une réaffectation et ne s’arrête pas sur une fermeture', async () => {
    const org = await company();
    await policy(org);
    const leaver = await memberWith(org, 'FLEET_MANAGER');
    const colleague = await memberWith(org, 'WORKSHOP_MANAGER');
    const { alertId: moved } = await say(org, {}, leaver);
    const { alertId: closed } = await say(org, {}, leaver);
    await history(`UPDATE iam.role_assignment SET valid_to = now() - interval '1 minute' WHERE membership_id = $1`, [leaver.id]);
    await meanwhile(org, async () => {
      await act(org, moved, { action: 'ASSIGN', ownerId: colleague.id });
      await act(org, closed, { action: 'CLOSE', outcome: 'ACTION_DONE', verdict: 'CONFIRMED', note: null });
    });
    expect((await detail(org, moved)).owner?.membershipId).toBe(colleague.id);
    expect((await detail(org, moved)).history.map(({ kind }) => kind)).toEqual(['RAISED', 'ASSIGNED']);
    expect((await detail(org, closed)).status).toBe('CLOSED');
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
    // Le moteur ne signe au nom de personne, et ne désigne pas qui prévenir.
    expect(await asWorker(`status = 'ACKNOWLEDGED', changed_by = $1`, [me.id])).toBe('alert_actor');
    expect(await asWorker(`owner_id = $1, changed_by = $1`, [me.id])).toBe('alert_actor');
    expect(await asWorker(`escalation_id = $1`, [other.id])).toBe('alert_escalation');
    expect(await asWorker(`due_at = now()`)).toBe('alert_schedule');
    for (const column of ['verdict', 'verified_by', 'outcome', 'severity', 'snoozed_until', 'note']) {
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

  it('ne garde qu’une exception et qu’une alerte ouvertes par fait, et ne touche plus à ce qui est fini', async () => {
    const org = await company();
    await policy(org);
    await rule(org, 'CN-END-01');
    const second = '00000000-0000-7000-8000-000000000002';
    await report(org, [onPlace(org), onPlace(org, { recordId: second })]);
    const { items } = await register(org);
    const [one, two] = items.map(({ id, alert }) => ({ id, alert: alert?.id as AlertId }));
    if (!one || !two) throw new Error('exceptions absentes');
    const again = `INSERT INTO decision.rule_exception (tenant_id, rule_code, rule_version, record_type, record_id, period_key, org_node_id, label, permissions, facts, window_from)
      SELECT tenant_id, rule_code, rule_version, record_type, record_id, period_key, org_node_id, label, permissions, facts, window_from FROM decision.rule_exception WHERE id = $1`;
    expect(await direct(org, worker, again, [one.id])).toBe('rule_exception_open_key');
    expect(await refusal(() => history(`UPDATE decision.alert SET record_id = (SELECT record_id FROM decision.alert WHERE id = $2) WHERE id = $1`, [one.alert, two.alert]))).toBe('alert_open_key');
    const born = again.replace('window_from)', 'window_from, end_reason)').replace('window_from FROM', "window_from, 'PASS' FROM");
    expect(await direct(org, admin, born, [one.id])).toBe('rule_exception_new');
    await report(org, []);
    expect(await direct(org, worker, `UPDATE decision.rule_exception SET label = 'Autre' WHERE id = $1`, [one.id])).toBe('rule_exception_ended');
    await act(org, one.alert, { action: 'CLOSE', outcome: 'ACTION_DONE', verdict: 'CONFIRMED', note: null });
    const raise = `INSERT INTO decision.alert (tenant_id, rule_code, exception_id) VALUES ($1, 'CN-END-01', $2)`;
    expect(await direct(org, worker, raise, [org.tenant, one.id])).toBe('alert_exception');
    // Remontée une fois, elle ne l'est plus.
    await age(two.alert, 24 * 30);
    const escalate = 'UPDATE decision.alert SET escalated_at = now() WHERE id = $1';
    expect(await direct(org, worker, escalate, [two.alert])).toBe('accepté');
    expect(await direct(org, worker, escalate, [two.alert])).toBe('alert_escalation');
  });

  it('ne rapproche que des alertes en cours dont les périodes se croisent', async () => {
    const org = await company();
    await policy(org);
    await rule(org, 'CN-END-01');
    const id = (last: number) => `00000000-0000-7000-8000-00000000000${String(last)}`;
    await report(org, [
      onPlace(org, { recordId: id(1), window: { from: daysAgo(40), to: daysAgo(30) } }),
      onPlace(org, { recordId: id(2), window: { from: daysAgo(40), to: today } }),
      onPlace(org, { recordId: id(3) }),
    ]);
    const all = (await register(org)).items;
    const alertOf = (last: number) => all.find(({ record }) => record.id === id(last))?.alert?.id as AlertId;
    await act(org, alertOf(3), { action: 'CLOSE', outcome: 'ACTION_DONE', verdict: 'CONFIRMED', note: null });
    const { alertId } = await say(org);
    expect((await detail(org, alertId)).related.map(({ alert }) => alert.id)).toEqual([alertOf(2)]);
  });

  it('refuse une personne partie et tout enregistrement d’un autre client', async () => {
    const [org, other] = [await company(), await company()];
    const gone = await make.member(org.tenant, { status: 'REVOKED' });
    const asset = await truck(other);
    const { rows: [entity] } = await admin.query<{ id: string }>('SELECT entity_id AS id FROM assets.asset WHERE id = $1', [asset]);
    const { alertId } = await say(org);
    const { alertId: foreign } = await say(other);
    const assign = 'UPDATE decision.alert SET owner_id = $2, changed_by = $3 WHERE id = $1';
    expect(await direct(org, app, assign, [alertId, gone.id, org.admin.id], org.admin)).toBe('alert_owner');
    expect(await direct(org, app, assign, [alertId, other.admin.id, org.admin.id], org.admin)).toMatch(/^(alert_owner|alert_event_tenant_id_owner_id)_fkey$/);
    const write = `INSERT INTO decision.alert (tenant_id, rule_code, domain, entity_id, severity, statement, window_from, raised_by)
      VALUES ($1, 'HU-OBS-01', 'STOCK', $2, 'MEDIUM', 'Vu', $3, $4)`;
    expect(await direct(org, app, write, [org.tenant, entity?.id, today, org.admin.id], org.admin)).toBe('alert_entity_fkey');
    const open = `INSERT INTO decision.control_case (tenant_id, org_node_id, origin_alert_id, question, due_at, opened_by)
      VALUES ($1, $2, $3, 'Que faire ?', now() + interval '1 day', $4)`;
    expect(await direct(org, app, open, [org.tenant, org.site, foreign, org.admin.id], org.admin)).toBe('control_case_alert_fkey');
    const { caseId } = await decide(org, alertId);
    const cite = `INSERT INTO decision.case_item (tenant_id, case_id, kind, alert_id, added_by) VALUES ($1, $2, 'ALERT', $3, $4)`;
    expect(await direct(org, app, cite, [org.tenant, caseId, foreign, org.admin.id], org.admin)).toBe('case_item_alert_fkey');
  });

  it('masque le constat dans le journal d’audit, et ne laisse vider aucun historique', async () => {
    const org = await company();
    const { alertId } = await say(org, { statement: 'Constat à ne pas recopier' });
    await act(org, alertId, { action: 'ACKNOWLEDGE' });
    const { rows } = await admin.query<{ text: string }>(`SELECT l::text AS text FROM ops.audit_log l WHERE tenant_id = $1 AND object_type = 'decision.alert'`, [org.tenant]);
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain('recopier');
    for (const table of ['alert_event', 'alert_link', 'alert_policy', 'rule_setting', 'case_hypothesis', 'rule_evaluation']) {
      const { rows: triggers } = await admin.query(
        `SELECT FROM pg_trigger WHERE tgrelid = $1::regclass AND tgname IN ('append_only', 'no_truncate') AND tgenabled = 'O'`,
        [`decision.${table}`],
      );
      expect(triggers).toHaveLength(2);
      expect(await refusal(() => admin.query(`TRUNCATE decision.${table} CASCADE`))).toBe('append_only');
    }
  });

  it('compte le temps travaillé qui reste d’un instant à un autre', async () => {
    const org = await company();
    await policy(org, { restDays: [7, 1] });
    // Il reste deux jours le mercredi 23 ; repris le samedi 26, avec dimanche et lundi de repos, ils mènent au mercredi 30.
    const { rows } = await inTenant(app, org.tenant, () =>
      app.query<Record<string, unknown>>(
        `SELECT extract(epoch FROM decision.worked_time($1, '2026-12-23T09:00Z', '2026-12-25T09:00Z'))::integer AS left,
           decision.after_worked_time($1, '2026-12-26T09:00Z', '2 days') AS due,
           extract(epoch FROM decision.worked_time($1, '2026-12-26T09:00Z', '2026-12-30T09:00Z'))::integer AS same,
           extract(epoch FROM decision.worked_time($1, '2026-12-26T09:00Z', '2026-12-23T09:00Z'))::integer AS late,
           decision.after_worked_time($1, '2026-12-27T09:00Z', '1 day') AS "fromRest"`,
        [org.tenant],
      ),
    );
    expect(rows[0]).toEqual({
      left: 172_800,
      due: new Date('2026-12-30T09:00Z'),
      same: 172_800,
      late: 0,
      // Le mardi 29 en entier, à l'heure d'Alger.
      fromRest: new Date('2026-12-29T23:00Z'),
    });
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

// En dernier : le catalogue est commun à tous les clients de ce fichier.
it('une règle passée à une nouvelle version met à jour ses exceptions, et les finit encore', async () => {
  const org = await company();
  const contract = await contractOf(org, 'CT-1', daysAgo(3));
  await contractOf(org, 'CT-2', daysAgo(3));
  await pass(org);
  await admin.query(`INSERT INTO decision.rule_version (rule_code, version, since) VALUES ('CN-END-01', 2, '2026-12-31')`);
  await as(org, org.admin, (t, _, write) => setContractClosed(t, write.contracts, contract, { closed: true, version: 1 }));
  const [first] = (await register(org)).items;
  expect(await direct(org, worker, `UPDATE decision.rule_exception SET label = 'Autre' WHERE id = $1`, [first?.id])).toBe('rule_exception_current_version');
  expect(await pass(org)).toEqual([]);
  expect((await register(org)).items.map(({ record }) => record.label)).toEqual(['CT-2']);
  const { rows } = await admin.query<{ rule_version: number; end_reason: string | null }>(
    'SELECT rule_version, end_reason FROM decision.rule_exception WHERE tenant_id = $1 ORDER BY end_reason',
    [org.tenant],
  );
  expect(rows).toEqual([{ rule_version: 2, end_reason: 'PASS' }, { rule_version: 2, end_reason: null }]);
});
