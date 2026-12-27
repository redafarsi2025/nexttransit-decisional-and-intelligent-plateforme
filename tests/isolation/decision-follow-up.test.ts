// De la décision au résultat (mission 3.35), avec la vraie base. Presque tout part d'un contrat ou d'un lieu : rien ici ne
// suppose un équipement. L'action, son responsable et sa preuve ; la revue à la date dite, jugée contre la valeur de
// référence ; les plafonds (S-17) et la solidité ; chaque règle tenue par la base en SQL direct, avec ses verrous.
import { cancelExpense, createClass, createExpenseCategories, recordExpense, registerAsset, type Caller as AssetsCaller } from '@nexttransit/assets';
import { confirmContract, createContract, createThirdParty, readContract, updateContract, type Caller as ContractsCaller } from '@nexttransit/commercial';
import { openDatabase, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import {
  addOption,
  changeAction,
  decideCase,
  findOverdueActions,
  findOverdueReviews,
  listFollowUp,
  listProofs,
  moveCase,
  openContractCase,
  planAction,
  readApprovalLimits,
  readCase,
  recordOutcome,
  setApprovalLimits,
  type ActionChange,
  type Caller,
  type NewDecision,
  type NewOutcome,
} from '@nexttransit/decision';
import {
  AccessDenied,
  RuleViolation,
  type DecisionActionId,
  type DecisionCaseId,
  type ExpenseCategoryId,
  type ExpenseId,
  type LegalEntityId,
  type MembershipId,
  type OrgNodeId,
  type TenantId,
  type UserId,
} from '@nexttransit/domain';
import { authorize, membersWith } from '@nexttransit/identity';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { baseline, dayIn, firstAction, strength } from './decision-inputs.ts';
import { fixture } from './fixture.ts';
import { race } from './race.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let api: Database;
let jobs: Database;
let make: ReturnType<typeof fixture>;
let app: pg.Client;
let other: pg.Client;
/** Superutilisateur : lit tout, et recule les dates que la base refuse de réécrire. */
let admin: pg.Client;

beforeAll(async () => {
  database = await startProductDatabase();
  const options = {
    maxConnections: 4,
    onError: (error: Error) => {
      throw error;
    },
  };
  api = openDatabase(database.urlOf('nt_app'), options);
  jobs = openDatabase(database.urlOf('nt_worker'), options);
  make = fixture(await database.connect('nt_owner'));
  app = await database.connect('nt_app');
  other = await database.connect('nt_app');
  admin = await database.connect();
});
afterAll(async () => {
  await (api as Database | undefined)?.close();
  await (jobs as Database | undefined)?.close();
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
  otherSite: OrgNodeId;
  admin: Member;
}

async function company(): Promise<Company> {
  const tenant = await make.tenant();
  const entity = await make.legalEntity(tenant);
  const parent = { id: entity.nodeId, type: 'LEGAL_ENTITY' } as const;
  const site = (await make.node(tenant, 'SITE', parent)).id;
  const otherSite = (await make.node(tenant, 'SITE', parent)).id;
  const boss = await make.member(tenant);
  await make.role(tenant, boss.id, 'TENANT_ADMIN', null);
  return { tenant, entity, site, otherSite, admin: boss };
}
async function memberWith({ tenant }: Company, role: string, node: OrgNodeId | null = null): Promise<Member> {
  const member = await make.member(tenant);
  await make.role(tenant, member.id, role, node);
  return member;
}

type AnyCaller = Caller & AssetsCaller & ContractsCaller;
/** Agit comme le fait l'API : client et acteur de la session, droits relus en base. */
function as<T>({ tenant }: Company, member: Member, work: (transaction: TenantTransaction, caller: AnyCaller) => Promise<T>) {
  return withTenant(
    api,
    tenant,
    (transaction) => {
      const authorization = authorize(transaction, { kind: 'MEMBER', membershipId: member.id });
      return work(transaction, {
        membershipId: member.id,
        userId: member.userId,
        channel: 'web',
        self: member.id,
        can: (permission, node) => authorization.can(permission, node),
        visibleNodes: (permission) => authorization.visibleNodes(permission),
        membersWith: (permissions, node) => membersWith(transaction, permissions, node),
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
    if (error instanceof pg.DatabaseError) return error.constraint ?? error.code ?? 'erreur';
    throw error;
  }
}

const tomorrow = () => new Date(Date.now() + 86_400_000);

/** SQL direct de l'application, sans le module : la base seule tient la règle. */
const direct = (org: Company, member: Member | null, sql: string, values: unknown[] = [], kind = 'MEMBER') =>
  refusal(() => directly(org, member, sql, values, kind));
const directly = (org: Company, member: Member | null, sql: string, values: unknown[] = [], kind = 'MEMBER') =>
  inTenant(app, org.tenant, async () => {
    if (member) await app.query("SELECT set_config('app.actor_kind', $1, true), set_config('app.actor_id', $2, true)", [kind, member.id]);
    return (await app.query<Record<string, unknown>>(sql, values)).rows;
  });
/** Tout ce qui date une décision et sa suite recule de `days` jours, comme si le temps avait passé. */
async function pass(org: Company, days: number) {
  await admin.query('BEGIN');
  await admin.query('SET LOCAL session_replication_role = replica');
  for (const [table, instants, dates] of [
    ['decision.decision', ['decided_at'], ['review_on']],
    ['decision.action', ['planned_at'], ['due_on', 'done_on']],
    ['decision.action_event', ['at'], ['due_on']],
    ['decision.outcome', ['reviewed_at'], ['next_review_on']],
  ] as const) {
    const moves = [
      ...instants.map((name) => `${name} = ${name} - make_interval(days => $2)`),
      ...dates.map((name) => `${name} = ${name} - $2::integer`),
    ];
    await admin.query(`UPDATE ${table} SET ${moves.join(', ')} WHERE tenant_id = $1`, [org.tenant, days]);
  }
  await admin.query('COMMIT');
}

const contractOf = (org: Company, code = `CT-${crypto.randomUUID().slice(0, 8)}`) =>
  as(org, org.admin, async (t, caller) => {
    const party = `CL-${code}`;
    await createThirdParty(t, caller, { code: party, name: 'Société Fictive', customer: true, supplier: false, legalNature: 'COMPANY' });
    return createContract(t, caller, contractFacts(code, org.site));
  });
const contractFacts = (code: string, nodeId: OrgNodeId) => ({
  code,
  kind: 'CONTRACT' as const,
  title: 'Transport de matériaux',
  nodeId,
  party: { side: 'CUSTOMER' as const, code: `CL-${code}` },
  startsOn: '2026-01-01',
  endsOn: '2026-12-31',
  agreedAmount: '1200000',
  currency: null,
  signedOn: '2025-12-20',
  documentRef: 'Marché fictif',
});

type Kind = 'INSPECT' | 'ACT' | 'DO_NOTHING';
const option = (org: Company, member: Member, caseId: DecisionCaseId, kind: Kind, estimatedCost: string | null = null) =>
  as(org, member, (t, caller) =>
    addOption(t, caller, caseId, { kind, summary: `Option ${kind}`, consequences: 'Suite écrite', estimatedCost, estimatedDelayHours: null }),
  );
const read = (org: Company, member: Member, caseId: DecisionCaseId) => as(org, member, (t, caller) => readCase(t, caller, caseId));
const decide = (org: Company, member: Member, caseId: DecisionCaseId, choice: NewDecision) =>
  as(org, member, (t, caller) => decideCase(t, caller, caseId, choice));

/** Un dossier de contrat confirmé, instruit par `chief` ; le coût d'« agir » est donné. */
async function prepared(org: Company, { cost = null, reliability = 'MEDIUM' }: { cost?: string | null; reliability?: 'LOW' | 'MEDIUM' } = {}) {
  const chief = await memberWith(org, 'FLEET_MANAGER', org.site);
  const manager = await memberWith(org, 'EXECUTIVE');
  const contractId = await contractOf(org);
  const { version: read1 } = await as(org, manager, (t, caller) => readContract(t, caller, contractId));
  await as(org, manager, (t, caller) => confirmContract(t, caller, contractId, { version: read1 }));
  const { caseId } = await as(org, chief, (t, caller) =>
    openContractCase(t, caller, { contractId, question: 'Faut-il reconduire ce contrat ?', dueAt: tomorrow() }),
  );
  await option(org, chief, caseId, 'INSPECT');
  await option(org, chief, caseId, 'ACT', cost);
  await option(org, chief, caseId, 'DO_NOTHING');
  await as(org, chief, (t, caller) => moveCase(t, caller, caseId, { to: 'PREPARED', reliability, ...strength }));
  const { version, options } = await read(org, manager, caseId);
  const optionOf = (kind: Kind) => {
    const found = options.find((one) => one.kind === kind);
    if (!found) throw new Error(`Option ${kind} absente`);
    return found.id;
  };
  const choice = (kind: Kind, more: Partial<Extract<NewDecision, { kind: 'CHOICE' }>> = {}): NewDecision => ({
    kind: 'CHOICE',
    optionId: optionOf(kind),
    caseVersion: version,
    reason: 'Le prix ne couvre plus le trajet',
    expectedEffect: 'Un contrat qui couvre ses coûts',
    reviewOn: dayIn(30),
    baseline,
    action: kind === 'DO_NOTHING' ? null : firstAction(chief.id),
    ...more,
  });
  return { org, chief, manager, contractId, caseId, version, optionOf, choice };
}

/** Un dossier décidé : agir, avec une première action confiée à `chief`. */
async function decided(kind: Kind = 'ACT') {
  const found = await prepared(await company());
  const { decisionId } = await decide(found.org, found.manager, found.caseId, found.choice(kind));
  const actionId = (await read(found.org, found.manager, found.caseId)).followUp?.actions[0]?.id as DecisionActionId;
  return { ...found, decisionId, actionId };
}
const now = async (org: Company, id: DecisionActionId) =>
  (await admin.query<{ version: number; status: string }>('SELECT version, status FROM decision.action WHERE id = $1 AND tenant_id = $2', [id, org.tenant])).rows[0];
type Change = ActionChange extends infer C ? (C extends unknown ? Omit<C, 'version'> & { version?: number } : never) : never;
const change = async (org: Company, member: Member, id: DecisionActionId, what: Change) => {
  const version = what.version ?? (await now(org, id))?.version ?? 0;
  await as(org, member, (t, caller) => changeAction(t, caller, id, { ...what, version }));
};
const said = (doneOn = dayIn(0)): Change => ({ to: 'DONE', proof: { kind: 'STATEMENT', statement: 'Avenant envoyé au client', doneOn } });
const review = (org: Company, member: Member, caseId: DecisionCaseId, more: Partial<NewOutcome> = {}) =>
  as(org, member, (t, caller) =>
    recordOutcome(t, caller, caseId, { result: 'CONFIRMED', observation: 'Le nouveau prix est appliqué', resultId: null, nextReviewOn: null, ...more }),
  );
const eventsOf = async (org: Company, type: string) =>
  (await admin.query<{ payload: Record<string, unknown> }>('SELECT payload FROM events.outbox_event WHERE tenant_id = $1 AND event_type = $2', [org.tenant, type])).rows.map(
    ({ payload }) => payload,
  );

/** Une dépense fictive du site, faite aujourd'hui. */
async function spend(
  org: Company,
  {
    amount = '7',
    contractCode = null,
    assetCode = null,
    nodeId = org.site,
    spentOn = dayIn(0),
    acceptedIssues = [],
  }: { amount?: string; contractCode?: string | null; assetCode?: string | null; nodeId?: OrgNodeId; spentOn?: string; acceptedIssues?: string[] } = {},
): Promise<ExpenseId> {
  const { rows } = await admin.query<{ id: ExpenseCategoryId }>('SELECT id FROM assets.expense_category WHERE tenant_id = $1', [org.tenant]);
  return as(org, org.admin, async (t, caller) => {
    const [categoryId] = rows.length > 0 ? rows.map(({ id }) => id) : await createExpenseCategories(t, caller, [{ nature: 'PARTS', name: 'Frais' }]);
    if (!categoryId) throw new Error('Catégorie absente');
    const outcome = await recordExpense(t, caller, {
      spentOn,
      categoryId,
      amount,
      currency: null,
      assetCode,
      nodeId,
      contractCode,
      litres: null,
      fullTank: null,
      quantity: null,
      kmValue: null,
      hoursValue: null,
      supplier: null,
      invoiceNumber: null,
      periodic: null,
      acceptedIssues,
    });
    if (outcome.outcome !== 'RECORDED') throw new Error(JSON.stringify(outcome));
    return outcome.expenseId;
  });
}
const assetOf = (org: Company, siteNodeId: OrgNodeId = org.site) =>
  as(org, org.admin, async (t, caller) => {
    const classId = await createClass(t, caller, { code: `C${String(Math.random()).slice(2, 10)}`, name: 'Classe fictive', meters: [{ kind: 'KM', maxDailyUsage: null }], requiredIdentifiers: [] });
    return (await registerAsset(t, caller, { siteNodeId, classId, internalCode: `CAM-${String(Math.random()).slice(2, 10)}`, identifiers: {}, readings: [] })).assetId;
  });
/** Un ordre de travail signé : seule sa ligne compte ici, son parcours est l'affaire du module Maintenance. */
async function order(org: Company, asset: string, closedAt = 'now()'): Promise<string> {
  const { rows } = await admin.query<{ number: number }>('SELECT coalesce(max(number), 0) + 1 AS number FROM maintenance.work_order WHERE tenant_id = $1', [org.tenant]);
  await admin.query('BEGIN');
  await admin.query('SET LOCAL session_replication_role = replica');
  const made = await admin.query<{ id: string }>(
    `INSERT INTO maintenance.work_order (tenant_id, asset_id, number, kind, status, description, proposed_by, status_by, closed_at)
     VALUES ($1, $2, $3, 'CORRECTIVE', 'CLOSED', 'Freins', $4, $4, ${closedAt}) RETURNING id`,
    [org.tenant, asset, rows[0]?.number, org.admin.id],
  );
  await admin.query('COMMIT');
  return made.rows[0]?.id ?? '';
}
/** Un dossier instruit sur un actif ou un lieu, sans anomalie : la ligne qu'écrira le module qui apportera cette origine. */
async function inspected(org: Company, { assetId = null, nodeId = null }: { assetId?: string | null; nodeId?: OrgNodeId | null }) {
  const [opened] = await directly(
    org,
    org.admin,
    `INSERT INTO decision.control_case (tenant_id, asset_id, org_node_id, question, due_at, opened_by) VALUES ($1, $2, $3, 'Le garder ?', now() + interval '1 day', $4) RETURNING id`,
    [org.tenant, assetId, nodeId, org.admin.id],
  );
  const caseId = opened?.['id'] as DecisionCaseId;
  await directly(org, org.admin, `INSERT INTO decision.case_item (tenant_id, case_id, asset_id, kind, statement, added_by) VALUES ($1, $2, $3, 'STATEMENT', 'Bruit au freinage', $4)`, [org.tenant, caseId, assetId, org.admin.id]);
  for (const kind of ['INSPECT', 'DO_NOTHING'] as const) await option(org, org.admin, caseId, kind);
  await as(org, org.admin, (t, caller) => moveCase(t, caller, caseId, { to: 'PREPARED', reliability: 'LOW', ...strength }));
  const { version, options } = await read(org, org.admin, caseId);
  const choice = (owner: Member): NewDecision => ({
    kind: 'CHOICE',
    optionId: options.find(({ kind }) => kind === 'INSPECT')?.id ?? ('' as never),
    caseVersion: version,
    reason: 'Mesurer',
    expectedEffect: 'Une réponse',
    reviewOn: dayIn(30),
    baseline,
    action: firstAction(owner.id),
  });
  return { caseId, choice };
}
/** Le même, décidé : inspecter, avec une action confiée à `owner`. */
async function inspecting(org: Company, subject: { assetId?: string; nodeId?: OrgNodeId }, owner?: Member) {
  const manager = await memberWith(org, 'EXECUTIVE');
  const { caseId, choice } = await inspected(org, subject);
  const { decisionId } = await decide(org, manager, caseId, choice(owner ?? manager));
  const actionId = (await read(org, manager, caseId)).followUp?.actions[0]?.id as DecisionActionId;
  return { org, manager, caseId, decisionId, actionId };
}
const proofsFor = (org: Company, member: Member, id: DecisionActionId) => as(org, member, (t, caller) => listProofs(t, caller, id, { limit: 5 }));
const byWorkOrder = (workOrderId: string): Change => ({ to: 'DONE', proof: { kind: 'WORK_ORDER', workOrderId: workOrderId as never } });
const byExpense = (expenseId: ExpenseId): Change => ({ to: 'DONE', proof: { kind: 'EXPENSE', expenseId } });
/** Cite une preuve en SQL direct : la base seule dit si elle vaut. */
const citeDirectly = (org: Company, member: Member, id: DecisionActionId, kind: 'WORK_ORDER' | 'EXPENSE' | 'CONTRACT', record: string) =>
  direct(org, member, `UPDATE decision.action SET status = 'DONE', proof_kind = $2, ${kind.toLowerCase()}_id = $3, done_on = $5, changed_by = $4 WHERE id = $1`, [id, kind, record, member.id, dayIn(0)]);
/** Un rôle d'essai, avec ces seuls droits. */
async function onlyRole(code: string, permissions: string[]) {
  await admin.query('INSERT INTO iam.role VALUES ($1) ON CONFLICT DO NOTHING', [code]);
  for (const one of permissions) await admin.query('INSERT INTO iam.role_permission VALUES ($1, $2) ON CONFLICT DO NOTHING', [code, one]);
  return code;
}
const setLimits = (org: Company, member: Member, FLEET_MANAGER: string | null, more: Record<string, string | null> = {}) =>
  as(org, member, (t, caller) =>
    setApprovalLimits(t, caller, {
      limits: Object.entries({ TENANT_ADMIN: null, EXECUTIVE: null, FLEET_MANAGER, ...more }).map(([role, amount]) => ({ role: role as never, amount })),
    }),
  );

describe('de la décision au résultat, depuis un contrat', () => {
  it('un parcours complet : décider, faire, prouver, revoir ; chaque étape se lit, et le dossier décidé ne change pas', async () => {
    const { org, chief, manager, caseId, actionId } = await decided();
    const frozen = await read(org, manager, caseId);
    expect(frozen).toMatchObject({
      status: 'DECIDED',
      strength: 'WEAK',
      strengthReason: strength.strengthReason,
      decisions: [{ baseline: { kind: 'STATEMENT', statement: baseline.statement }, confounders: null }],
      followUp: {
        stage: 'IN_ACTION',
        reviewDue: false,
        actions: [{ position: 1, owner: { membershipId: chief.id }, mine: false, status: 'OPEN', overdue: false, proof: null, history: [{ kind: 'PLANNED' }] }],
        outcomes: [],
      },
    });
    await change(org, chief, actionId, said());
    expect((await read(org, chief, caseId)).followUp).toMatchObject({
      stage: 'TO_REVIEW',
      reviewOn: dayIn(30),
      actions: [{ status: 'DONE', mine: true, doneOn: dayIn(0), proof: { kind: 'STATEMENT', statement: 'Avenant envoyé au client' } }],
    });
    // La date de revue est fixée avant de connaître le résultat.
    expect(await refusal(() => review(org, manager, caseId))).toBe('decision.review_early');
    await pass(org, 30);
    await review(org, manager, caseId, { nextReviewOn: dayIn(60), distortions: 'Moins de voyages ce mois' });
    expect((await read(org, manager, caseId)).followUp).toMatchObject({
      stage: 'TO_REVIEW',
      reviewOn: dayIn(60),
      reviewDue: false,
      outcomes: [{ position: 1, result: 'CONFIRMED', byDecider: true, resultId: null, distortions: 'Moins de voyages ce mois', nextReviewOn: dayIn(60) }],
    });
    expect(await refusal(() => review(org, manager, caseId))).toBe('decision.review_early');
    await pass(org, 60);
    expect(await refusal(() => review(org, org.admin, caseId, { result: 'NOT_CONFIRMED' }))).toBe('decision.lesson_required');
    await review(org, org.admin, caseId, { result: 'NOT_CONFIRMED', lesson: 'Fixer le prix au kilomètre' });
    const closed = await read(org, manager, caseId);
    expect(closed.followUp).toMatchObject({ stage: 'CLOSED', reviewOn: null, outcomes: [{ position: 1 }, { position: 2, byDecider: false, lesson: 'Fixer le prix au kilomètre' }] });
    // Clos : plus rien ne s'ajoute, et la décision est telle qu'elle a été prise.
    expect(await refusal(() => review(org, manager, caseId))).toBe('decision.follow_up_closed');
    expect(await refusal(() => as(org, manager, (t, caller) => planAction(t, caller, caseId, firstAction(chief.id))))).toBe('decision.follow_up_closed');
    expect(closed).toMatchObject({ status: 'DECIDED', version: frozen.version, evidence: frozen.evidence, options: frozen.options });

    expect(await eventsOf(org, 'ActionValidated')).toMatchObject([{ caseId, validatedBy: chief.id, proof: 'STATEMENT', doneOn: dayIn(0) }]);
    expect(await eventsOf(org, 'OutcomeRecorded')).toMatchObject([
      { caseId, result: 'CONFIRMED', reviewedBy: manager.id, nextReviewOn: expect.any(String) as unknown },
      { caseId, result: 'NOT_CONFIRMED', reviewedBy: org.admin.id, nextReviewOn: null },
    ]);
    // Aucun mot des personnes ne sort dans un événement.
    expect(JSON.stringify([await eventsOf(org, 'ActionValidated'), await eventsOf(org, 'OutcomeRecorded')])).not.toMatch(/Avenant|prix/);
  });

  it('le suivi de toute l’entreprise : les actions et les revues, les siennes d’abord ; ce qu’on a appris', async () => {
    const org = await company();
    const [one, two] = [await prepared(org), await prepared(org)];
    await decide(org, one.manager, one.caseId, one.choice('ACT'));
    await decide(org, two.manager, two.caseId, two.choice('ACT', { reviewOn: dayIn(10) }));
    const seen = await as(org, two.chief, (t, caller) => listFollowUp(t, caller, { limit: 1 }));
    expect(seen).toMatchObject({
      actions: [{ mine: true, case: { id: two.caseId, question: 'Faut-il reconduire ce contrat ?' } }],
      reviews: [{ case: { id: two.caseId }, stage: 'IN_ACTION', reviewOn: dayIn(10), overdue: false }],
      results: { confirmed: 0, notConfirmed: 0, notMeasurable: 0 },
      lessons: [],
      truncated: { actions: true, reviews: true },
    });
    const [action] = (await read(org, two.manager, two.caseId)).followUp?.actions ?? [];
    await change(org, two.chief, action?.id as DecisionActionId, said());
    await pass(org, 11);
    await review(org, two.manager, two.caseId, { result: 'NOT_MEASURABLE', lesson: 'Relever le prix de revient avant' });
    const after = await as(org, two.chief, (t, caller) => listFollowUp(t, caller, { limit: 10 }));
    expect(after).toMatchObject({
      actions: [{ mine: false, overdue: true, case: { id: one.caseId } }],
      reviews: [{ case: { id: one.caseId } }],
      results: { confirmed: 0, notConfirmed: 0, notMeasurable: 1 },
      lessons: [{ case: { id: two.caseId }, result: 'NOT_MEASURABLE', lesson: 'Relever le prix de revient avant' }],
    });
    // Un responsable d'un autre lieu n'en voit rien ; un autre client non plus.
    const elsewhere = await memberWith(org, 'FLEET_MANAGER', org.otherSite);
    const nothing = { actions: [], reviews: [], results: { confirmed: 0, notConfirmed: 0, notMeasurable: 0 }, lessons: [] };
    expect(await as(org, elsewhere, (t, caller) => listFollowUp(t, caller, { limit: 10 }))).toMatchObject(nothing);
    const stranger = await company();
    expect(await as(stranger, stranger.admin, (t, caller) => listFollowUp(t, caller, { limit: 10 }))).toMatchObject(nothing);
  });

  it('« ne rien faire » se revoit aussi, sans action', async () => {
    const { org, chief, manager, caseId, decisionId } = await decided('DO_NOTHING');
    expect((await read(org, manager, caseId)).followUp).toMatchObject({ stage: 'TO_REVIEW', actions: [] });
    expect(await refusal(() => as(org, manager, (t, caller) => planAction(t, caller, caseId, firstAction(chief.id))))).toBe('decision.action_needless');
    expect(await direct(org, manager, insertAction, [org.tenant, caseId, decisionId, chief.id, dayIn(1), manager.id])).toBe('action_decision');
    await pass(org, 30);
    await review(org, manager, caseId);
    expect((await read(org, manager, caseId)).followUp?.stage).toBe('CLOSED');
    // Une action demandée pour ne rien faire, ou absente pour agir : le module le dit avant la base.
    const again = await prepared(org);
    expect(await refusal(() => decide(org, again.manager, again.caseId, again.choice('DO_NOTHING', { action: firstAction(chief.id) })))).toBe('decision.action_needless');
    expect(await refusal(() => decide(org, again.manager, again.caseId, again.choice('ACT', { action: null })))).toBe('decision.action_required');
  });

  it('rien n’a été fait : l’effet ne se juge pas', async () => {
    const { org, manager, caseId, actionId } = await decided();
    await pass(org, 30);
    expect(await refusal(() => review(org, manager, caseId))).toBe('decision.review_action_open');
    await change(org, manager, actionId, { to: 'CANCELLED', note: 'Le client a rompu le contrat' });
    expect((await read(org, manager, caseId)).followUp).toMatchObject({ stage: 'TO_PLAN', reviewDue: true });
    expect(await refusal(() => review(org, manager, caseId))).toBe('decision.review_no_action');
    expect(await refusal(() => review(org, manager, caseId, { result: 'NOT_CONFIRMED', lesson: 'x' }))).toBe('decision.review_no_action');
    await review(org, manager, caseId, { result: 'NOT_MEASURABLE' });
  });
});

const insertAction = `INSERT INTO decision.action (tenant_id, case_id, decision_id, summary, owner_id, due_on, planned_by)
  VALUES ($1, $2, $3, 'Appeler', $4, $5, $6)`;

describe('une action : qui, quand, avec quelle preuve', () => {
  it('son responsable la dit faite ; qui décide la confie, la repousse ou l’abandonne ; les autres la lisent', async () => {
    const { org, chief, manager, caseId, actionId } = await decided();
    const reader = await memberWith(org, 'AUDITOR');
    const peer = await memberWith(org, 'CONTROLLER', org.site);
    for (const [member, what] of [
      [reader, said()],
      [peer, said()],
      [peer, { to: 'RESCHEDULED', dueOn: dayIn(9), note: 'x' }],
    ] as [Member, Change][]) {
      expect(await refusal(() => change(org, member, actionId, what))).toBe('refusé');
    }
    // `peer` ne décide pas : devenu responsable, il fait, mais ne repousse pas sa propre échéance.
    await change(org, manager, actionId, { to: 'REASSIGNED', ownerId: peer.id });
    expect(await refusal(() => change(org, peer, actionId, { to: 'RESCHEDULED', dueOn: dayIn(9), note: 'x' }))).toBe('refusé');
    expect(await refusal(() => change(org, manager, actionId, { to: 'RESCHEDULED', dueOn: dayIn(9) }))).toBe('decision.reason_required');
    expect(await refusal(() => change(org, manager, actionId, { to: 'RESCHEDULED', dueOn: dayIn(-2), note: 'x' }))).toBe('decision.action_due_past');
    expect(await refusal(() => change(org, manager, actionId, { to: 'REASSIGNED', ownerId: peer.id }))).toBe('decision.action_same');
    // Un responsable doit pouvoir faire l'action et lire le dossier.
    expect(await refusal(() => change(org, manager, actionId, { to: 'REASSIGNED', ownerId: reader.id }))).toBe('decision.action_owner');
    await change(org, manager, actionId, { to: 'RESCHEDULED', dueOn: dayIn(9), note: 'Le client répond lundi' });
    expect(await refusal(() => change(org, peer, actionId, { ...said(), version: 1 }))).toBe('decision.action_changed');
    await change(org, peer, actionId, said());
    expect(await refusal(() => change(org, manager, actionId, said()))).toBe('decision.action_finished');
    const [action] = (await read(org, reader, caseId)).followUp?.actions ?? [];
    expect(action?.history.map(({ kind, actor, note, dueOn }) => [kind, actor.membershipId, note, dueOn])).toEqual([
      ['PLANNED', manager.id, null, dayIn(7)],
      ['REASSIGNED', manager.id, null, dayIn(7)],
      ['RESCHEDULED', manager.id, 'Le client répond lundi', dayIn(9)],
      ['DONE', peer.id, null, dayIn(9)],
    ]);
    expect(chief.id).not.toBe(peer.id);
  });

  it('une autre action se prévoit par qui instruit ou décide, tant que le suivi est ouvert', async () => {
    const { org, chief, manager, caseId } = await decided();
    const reader = await memberWith(org, 'AUDITOR');
    const plan = (member: Member, more = {}) => refusal(() => as(org, member, (t, caller) => planAction(t, caller, caseId, { ...firstAction(chief.id), ...more })));
    expect(await plan(reader)).toBe('refusé');
    expect(await plan(manager, { ownerId: reader.id })).toBe('decision.action_owner');
    expect(await plan(manager, { dueOn: dayIn(-2) })).toBe('decision.action_due_past');
    expect(await plan(manager)).toBe('accepté');
    expect(await plan(chief)).toBe('accepté');
    expect((await read(org, chief, caseId)).followUp?.actions.map(({ position }) => position)).toEqual([1, 2, 3]);
    // Avant la décision, rien ne se prévoit.
    const early = await prepared(org);
    expect(await refusal(() => as(org, manager, (t, caller) => planAction(t, caller, early.caseId, firstAction(chief.id))))).toBe('decision.not_decided');
  });

  it('la fiche du contrat prouve l’action quand elle a changé depuis la décision', async () => {
    const { org, chief, manager, contractId, actionId } = await decided();
    const proof: Change = { to: 'DONE', proof: { kind: 'CONTRACT', doneOn: dayIn(0) } };
    expect(await as(org, chief, (t, caller) => listProofs(t, caller, actionId, { limit: 5 }))).toMatchObject({ workOrders: [], expenses: [], contractChanged: false });
    expect(await refusal(() => change(org, chief, actionId, proof))).toBe('decision.action_proof');
    const contract = await as(org, manager, (t, caller) => readContract(t, caller, contractId));
    const rewrite = async (endsOn: string) => {
      const { version } = await as(org, manager, (t, caller) => readContract(t, caller, contractId));
      await as(org, org.admin, (t, caller) => updateContract(t, caller, contractId, { ...contractFacts(contract.code, org.site), endsOn, version }));
    };
    // Une fiche remise comme elle était, puis confirmée de nouveau : trois versions de plus, et rien n'a changé.
    await rewrite('2027-06-30');
    await rewrite('2026-12-31');
    for (const confirmed of [false, true]) {
      if (confirmed) {
        const { version } = await as(org, manager, (t, caller) => readContract(t, caller, contractId));
        await as(org, manager, (t, caller) => confirmContract(t, caller, contractId, { version }));
      }
      expect((await proofsFor(org, chief, actionId)).contractChanged).toBe(false);
      expect(await citeDirectly(org, chief, actionId, 'CONTRACT', contractId)).toBe('action_proof');
    }
    await rewrite('2027-12-31');
    expect((await as(org, chief, (t, caller) => listProofs(t, caller, actionId, { limit: 5 }))).contractChanged).toBe(true);
    await change(org, chief, actionId, proof);
    const { rows } = await admin.query('SELECT snapshot FROM decision.action WHERE id = $1', [actionId]);
    expect(rows).toMatchObject([{ snapshot: { code: contract.code, endsOn: '2027-12-31' } }]);
    // La fiche d'un autre contrat, même changée, ne prouve rien.
    const other = await decided();
    expect(await citeDirectly(other.org, other.chief, other.actionId, 'CONTRACT', await contractOf(other.org))).toBe('action_proof');
  });

  it('une dépense citée prouve l’action ; son montant se lit avec le droit de lire les dépenses', async () => {
    const { org, manager, contractId, caseId, actionId } = await decided();
    const { code } = await as(org, manager, (t, caller) => readContract(t, caller, contractId));
    const mine = await spend(org, { contractCode: code, amount: '1200.5' });
    const foreign = await spend(org, { contractCode: `${code}-X`, acceptedIssues: ['UNKNOWN_CONTRACT'] });
    expect((await as(org, manager, (t, caller) => listProofs(t, caller, actionId, { limit: 5 }))).expenses).toMatchObject([{ id: mine, amount: '1200.5', currency: 'DZD' }]);
    expect(await refusal(() => change(org, manager, actionId, { to: 'DONE', proof: { kind: 'EXPENSE', expenseId: foreign } }))).toBe('decision.action_proof');
    expect(await direct(org, manager, `UPDATE decision.action SET status = 'DONE', proof_kind = 'EXPENSE', expense_id = $2, changed_by = $3 WHERE id = $1`, [actionId, foreign, manager.id])).toBe(
      'action_proof',
    );
    await change(org, manager, actionId, { to: 'DONE', proof: { kind: 'EXPENSE', expenseId: mine } });
    const proofFor = async (member: Member) => (await read(org, member, caseId)).followUp?.actions[0]?.proof;
    expect(await proofFor(manager)).toMatchObject({ kind: 'EXPENSE', expense: { spentOn: dayIn(0), currency: 'DZD', cancelled: false } });
    // Annulée ensuite : la preuve reste ce qui a été cité, et dit qu'elle ne vaut plus.
    await as(org, org.admin, (t, caller) => cancelExpense(t, caller, mine, 'Saisie en double'));
    expect(await proofFor(manager)).toMatchObject({ expense: { cancelled: true } });
    // Un rôle qui lit le dossier et le contrat, sans les dépenses : la preuve existe, son montant reste caché.
    await onlyRole('ESSAI_SUIVI', ['decision_case.read', 'contract.read']);
    expect(await proofFor(await memberWith(org, 'ESSAI_SUIVI'))).toEqual({ kind: 'EXPENSE', expense: null });
  });

  it('ce que la base refuse seule', async () => {
    const { org, chief, manager, caseId, decisionId, actionId } = await decided();
    const insert = (more: { member?: Member; due?: string; owner?: string; kind?: string } = {}) =>
      direct(org, more.member ?? manager, insertAction, [org.tenant, caseId, decisionId, more.owner ?? chief.id, more.due ?? dayIn(3), manager.id], more.kind);
    expect(await insert({ kind: 'SUPPORT' })).toBe('action_support');
    expect(await insert({ member: chief })).toBe('action_actor');
    expect(await insert({ due: dayIn(-2) })).toBe('action_due_past');
    const gone = await memberWith(org, 'CONTROLLER');
    await admin.query("UPDATE iam.tenant_membership SET status = 'REVOKED', revoked_at = statement_timestamp() WHERE id = $1", [gone.id]);
    expect(await insert({ owner: gone.id })).toBe('action_owner');
    expect(await insert()).toBe('accepté');
    // Colonnes jamais écrites par l'application : refus de droit ; ce qui est écrit reste.
    expect(await direct(org, manager, "UPDATE decision.action SET summary = 'x' WHERE id = $1", [actionId])).toBe('42501');
    expect(await direct(org, manager, 'DELETE FROM decision.action WHERE id = $1', [actionId])).toBe('42501');
    const update = (set: string, member = manager, kind = 'MEMBER') =>
      direct(org, member, `UPDATE decision.action SET changed_by = '${member.id}', ${set} WHERE id = $1`, [actionId], kind);
    expect(await update(`due_on = '${dayIn(5)}', note = 'x'`, manager, 'SUPPORT')).toBe('action_support');
    expect(await direct(org, chief, `UPDATE decision.action SET changed_by = $2, due_on = $3, note = 'x' WHERE id = $1`, [actionId, manager.id, dayIn(5)])).toBe('action_actor');
    expect(await update(`due_on = '${dayIn(5)}', note = 'x', owner_id = '${manager.id}'`)).toBe('action_change');
    expect(await update(`note = 'seulement un mot'`)).toBe('action_change');
    expect(await update(`due_on = '${dayIn(5)}'`)).toBe('action_event_justified');
    expect(await update(`status = 'CANCELLED'`)).toBe('action_event_justified');
    expect(await update(`due_on = '${dayIn(-2)}', note = 'x'`)).toBe('action_due_past');
    expect(await update(`owner_id = '${gone.id}'`)).toBe('action_owner');
    // Faite sans preuve, avec deux preuves, avant la décision, ou demain.
    const done = (proof: string, day: string) => update(`status = 'DONE', done_on = '${day}', ${proof}`);
    expect(await done("note = 'x'", dayIn(0))).toMatch(/action_(done_check|one_proof)/);
    expect(await done("proof_kind = 'STATEMENT'", dayIn(0))).toBe('action_one_proof');
    expect(await done("proof_kind = 'STATEMENT', statement = 'x'", dayIn(-2))).toBe('action_done_date');
    expect(await done("proof_kind = 'STATEMENT', statement = 'x'", dayIn(2))).toBe('action_done_date');
    expect(await done("proof_kind = 'STATEMENT', statement = 'x'", dayIn(0))).toBe('accepté');
    expect(await update(`due_on = '${dayIn(5)}', note = 'x'`)).toBe('action_finished');
    // L'historique ne s'écrit que par les déclencheurs, et ne se réécrit pas.
    expect(
      await direct(org, manager, `INSERT INTO decision.action_event (tenant_id, action_id, kind, actor_id, owner_id, due_on) VALUES ($1, $2, 'DONE', $3, $3, $4)`, [org.tenant, actionId, manager.id, dayIn(1)]),
    ).toBe('action_event_direct');
    for (const table of ['action_event', 'outcome', 'approval_policy']) {
      expect(await direct(org, manager, `DELETE FROM decision.${table}`)).toBe('42501');
    }
    // Même le propriétaire des tables ne réécrit pas ce qui est fixe.
    const byOwner = (sql: string) => refusal(() => admin.query(sql));
    expect(await byOwner(`UPDATE decision.action_event SET note = 'x' WHERE action_id = '${actionId}'`)).not.toBe('accepté');
    const { rows } = await admin.query<{ id: string }>("SELECT id FROM decision.action WHERE case_id = $1 AND status = 'OPEN'", [caseId]);
    expect(await byOwner(`UPDATE decision.action SET summary = 'x', due_on = due_on + 1, note = 'x' WHERE id = '${rows[0]?.id ?? ''}'`)).toBe('action_fixed');
    expect(
      await byOwner(
        `INSERT INTO decision.action (tenant_id, case_id, decision_id, summary, owner_id, due_on, planned_by, status) SELECT tenant_id, case_id, decision_id, 'x', owner_id, due_on, planned_by, 'CANCELLED' FROM decision.action WHERE id = '${actionId}'`,
      ),
    ).toBe('action_new');
  });

  it('un départ et une action confiée au même moment ne se croisent pas', async () => {
    const { org, manager, caseId, decisionId } = await decided();
    const leaver = await memberWith(org, 'CONTROLLER');
    const verdict = await race(
      admin,
      (hold) =>
        inTenant(other, org.tenant, async () => {
          await other.query("UPDATE iam.tenant_membership SET status = 'REVOKED', revoked_at = statement_timestamp() WHERE id = $1", [leaver.id]);
          await hold();
        }),
      () => direct(org, manager, insertAction, [org.tenant, caseId, decisionId, leaver.id, dayIn(3), manager.id]),
    );
    expect(verdict).toBe('action_owner');
  });

  it('une revue et une action prévue au même moment passent l’une après l’autre', async () => {
    const { org, chief, manager, caseId, decisionId, actionId } = await decided();
    await change(org, chief, actionId, said());
    await pass(org, 30);
    const outcome = `INSERT INTO decision.outcome (tenant_id, case_id, decision_id, result, observation, reviewed_by) VALUES ($1, $2, $3, 'CONFIRMED', 'x', $4)`;
    const values = [org.tenant, caseId, decisionId, manager.id];
    const planned = await race(
      admin,
      (hold) =>
        inTenant(other, org.tenant, async () => {
          await other.query(insertAction, [org.tenant, caseId, decisionId, chief.id, dayIn(3), manager.id]);
          await hold();
        }),
      () => direct(org, manager, outcome, values),
    );
    expect(planned).toBe('outcome_action_open');
    const { rows } = await admin.query<{ id: DecisionActionId }>("SELECT id FROM decision.action WHERE case_id = $1 AND status = 'OPEN'", [caseId]);
    await change(org, manager, rows[0]?.id as DecisionActionId, { to: 'CANCELLED', note: 'Inutile' });
    const reviewed = await race(
      admin,
      (hold) =>
        inTenant(other, org.tenant, async () => {
          await other.query(outcome, values);
          await hold();
        }),
      () => direct(org, manager, insertAction, [org.tenant, caseId, decisionId, chief.id, dayIn(3), manager.id]),
    );
    expect(reviewed).toBe('action_closed');
  });
});

describe('un équipement : l’ordre de travail prouve l’action', () => {
  it('signé après la décision, et sur le bon actif seulement', async () => {
    const org = await company();
    const manager = await memberWith(org, 'EXECUTIVE');
    const [truck, neighbour] = [await assetOf(org), await assetOf(org)];
    const { caseId, choice } = await inspected(org, { assetId: truck });
    // Un ordre signé le jour même, avant la décision : il ne la suit pas.
    const before = await order(org, truck, "now() - interval '1 hour'");
    await decide(org, manager, caseId, choice(manager));
    const actionId = (await read(org, manager, caseId)).followUp?.actions[0]?.id as DecisionActionId;
    const [after, elsewhere] = [await order(org, truck), await order(org, neighbour)];
    const cite = (workOrderId: string) => refusal(() => change(org, manager, actionId, { to: 'DONE', proof: { kind: 'WORK_ORDER', workOrderId: workOrderId as never } }));
    expect((await as(org, manager, (t, caller) => listProofs(t, caller, actionId, { limit: 5 }))).workOrders.map(({ id }) => id)).toEqual([after]);
    expect(await cite(before)).toBe('decision.action_proof');
    expect(await cite(elsewhere)).toBe('decision.action_proof');
    for (const id of [before, elsewhere]) {
      expect(await direct(org, manager, `UPDATE decision.action SET status = 'DONE', proof_kind = 'WORK_ORDER', work_order_id = $2, changed_by = $3 WHERE id = $1`, [actionId, id, manager.id])).toBe('action_proof');
    }
    expect(await cite(after)).toBe('accepté');
    expect((await read(org, manager, caseId)).followUp?.actions[0]).toMatchObject({ doneOn: dayIn(0), proof: { kind: 'WORK_ORDER', workOrderId: after } });
  });
});

describe('ce qui prouve une action, et ce qui ne la prouve pas', () => {
  it('une dépense : faite depuis la décision, pour le sujet du dossier, et pas annulée', async () => {
    const org = await company();
    const [truck, neighbour] = [await assetOf(org), await assetOf(org)];
    const { rows } = await admin.query<{ id: string; internal_code: string }>('SELECT id, internal_code FROM assets.asset WHERE tenant_id = $1', [org.tenant]);
    const codeOf = (id: string) => rows.find((one) => one.id === id)?.internal_code ?? '';
    const { manager, actionId } = await inspecting(org, { assetId: truck });
    const good = await spend(org, { assetCode: codeOf(truck) });
    const cancelled = await spend(org, { assetCode: codeOf(truck), amount: '8' });
    await as(org, org.admin, (t, caller) => cancelExpense(t, caller, cancelled, 'Saisie en double'));
    const early = await spend(org, { assetCode: codeOf(truck), amount: '9', spentOn: dayIn(-1) });
    const elsewhere = await spend(org, { assetCode: codeOf(neighbour) });
    const noAsset = await spend(org, { amount: '11' });
    expect((await proofsFor(org, manager, actionId)).expenses.map(({ id }) => id)).toEqual([good]);
    for (const id of [cancelled, early, elsewhere, noAsset]) {
      expect(await refusal(() => change(org, manager, actionId, byExpense(id)))).toBe('decision.action_proof');
      expect(await citeDirectly(org, manager, actionId, 'EXPENSE', id)).toBe('action_proof');
    }
    // Annulée au même moment qu'elle est citée : la preuve attend, puis se voit annulée.
    const verdict = await race(
      admin,
      (hold) =>
        as(org, org.admin, async (t, caller) => {
          await cancelExpense(t, caller, good, 'Erreur');
          await hold();
        }),
      () => citeDirectly(org, manager, actionId, 'EXPENSE', good),
    );
    expect(verdict).toBe('action_proof');
  });

  it('un dossier sur une société se prouve par ce qui se fait dans ses sites, pas ailleurs', async () => {
    const org = await company();
    const onSite = await assetOf(org, org.site);
    const foreign = await assetOf(org, org.otherSite);
    // Sur la société : les deux sites comptent. Sur un site : lui seul.
    const whole = await inspecting(org, { nodeId: org.entity.nodeId });
    const part = await inspecting(org, { nodeId: org.site });
    const [near, far] = [await order(org, onSite), await order(org, foreign)];
    const [here, there] = [await spend(org), await spend(org, { nodeId: org.otherSite })];
    const seen = async ({ manager, actionId }: typeof whole) => {
      const { workOrders, expenses } = await proofsFor(org, manager, actionId);
      return [workOrders.map(({ id }) => id).sort(), expenses.map(({ id }) => id).sort()];
    };
    expect(await seen(whole)).toEqual([[near, far].sort(), [here, there].sort()]);
    expect(await seen(part)).toEqual([[near], [here]]);
    expect(await refusal(() => change(org, part.manager, part.actionId, byWorkOrder(far)))).toBe('decision.action_proof');
    expect(await citeDirectly(org, part.manager, part.actionId, 'WORK_ORDER', far)).toBe('action_proof');
    expect(await citeDirectly(org, part.manager, part.actionId, 'EXPENSE', there)).toBe('action_proof');
    await change(org, part.manager, part.actionId, byWorkOrder(near));
    await change(org, whole.manager, whole.actionId, byExpense(there));
  });

  it('se propose et se cite seulement par qui la lit', async () => {
    const org = await company();
    const truck = await assetOf(org);
    const { rows } = await admin.query<{ internal_code: string }>('SELECT internal_code FROM assets.asset WHERE id = $1', [truck]);
    const workshop = await memberWith(org, 'WORKSHOP_MANAGER', org.site);
    const { actionId } = await inspecting(org, { assetId: truck }, workshop);
    const [expense, work] = [await spend(org, { assetCode: rows[0]?.internal_code ?? '' }), await order(org, truck)];
    // Le chef d'atelier lit les équipements, pas les dépenses.
    expect(await proofsFor(org, workshop, actionId)).toMatchObject({ workOrders: [{ id: work }], expenses: [] });
    expect(await refusal(() => change(org, workshop, actionId, byExpense(expense)))).toBe('decision.action_proof');
    // Un rôle qui répond d'une action sans lire les équipements.
    await onlyRole('ESSAI_ACTION', ['decision_case.read', 'decision_action.execute']);
    const helper = await memberWith(org, 'ESSAI_ACTION', org.site);
    const second = await inspecting(org, { assetId: truck }, helper);
    const later = await order(org, truck);
    expect(await proofsFor(org, helper, second.actionId)).toMatchObject({ workOrders: [], expenses: [] });
    expect(await refusal(() => change(org, helper, second.actionId, byWorkOrder(later)))).toBe('decision.action_proof');
    expect(await refusal(() => change(org, helper, second.actionId, said()))).toBe('accepté');
  });
});

describe('une revue : ce que la base refuse seule', () => {
  const outcome = `INSERT INTO decision.outcome (tenant_id, case_id, decision_id, result, observation, kpi_result_id, lesson, next_review_on, reviewed_by)
    VALUES ($1, $2, $3, $4, 'Constat', $5, $6, $7, $8)`;
  interface Attempt {
    result?: string;
    kpi?: string | null;
    lesson?: string | null;
    next?: string | null;
    member?: Member;
    kind?: string;
  }

  it('sans accès support, à sa date, avec une leçon, et une suite à venir', async () => {
    const { org, chief, manager, caseId, decisionId, actionId } = await decided();
    const attempt = ({ result = 'CONFIRMED', lesson = null, next = null, member = manager, kind }: Attempt = {}) =>
      direct(org, member, outcome, [org.tenant, caseId, decisionId, result, null, lesson, next, manager.id], kind);
    await change(org, chief, actionId, said());
    expect(await attempt()).toBe('outcome_early');
    await pass(org, 30);
    expect(await attempt({ kind: 'SUPPORT' })).toBe('outcome_support');
    expect(await attempt({ member: chief })).toBe('outcome_actor');
    expect(await attempt({ next: dayIn(0) })).toBe('outcome_next_past');
    expect(await attempt({ result: 'NOT_CONFIRMED' })).toBe('outcome_lesson_required');
    // Une décision d'avant cette mission n'a pas de valeur de référence : son résultat n'est pas mesurable.
    await admin.query('BEGIN');
    await admin.query('SET LOCAL session_replication_role = replica');
    await admin.query('UPDATE decision.decision SET baseline_statement = NULL WHERE id = $1', [decisionId]);
    await admin.query('COMMIT');
    expect(await attempt()).toBe('outcome_no_baseline');
    expect(await refusal(() => review(org, manager, caseId))).toBe('decision.review_no_baseline');
    expect(await attempt({ result: 'NOT_MEASURABLE' })).toBe('accepté');
    expect(await attempt({ result: 'NOT_MEASURABLE' })).toBe('outcome_closed');
  });

  it('une abstention ne se revoit pas : elle se reprend', async () => {
    const { org, manager, caseId, version } = await prepared(await company());
    const { decisionId } = await decide(org, manager, caseId, { kind: 'ABSTENTION', caseVersion: version, reason: 'Il manque le prix', reviewOn: dayIn(3) });
    expect((await read(org, manager, caseId)).followUp).toBeNull();
    expect(await refusal(() => review(org, manager, caseId))).toBe('decision.not_decided');
    expect(await direct(org, manager, outcome, [org.tenant, caseId, decisionId, 'NOT_MEASURABLE', null, null, null, manager.id])).toBe('outcome_decision');
    expect(await direct(org, manager, insertAction, [org.tenant, caseId, decisionId, manager.id, dayIn(3), manager.id])).toBe('action_decision');
  });

  it('une référence chiffrée se compare au même chiffre, sur une période d’après la décision', async () => {
    const org = await company();
    const found = await prepared(org);
    const { rows } = await admin.query<{ entity_id: string }>('SELECT entity_id FROM commercial.contract WHERE id = $1', [found.contractId]);
    const entity = rows[0]?.entity_id;
    const kpiRow = (member: Member, more: Record<string, unknown> = {}): [string, unknown[]] => {
      const row: Record<string, unknown> = {
        tenant_id: org.tenant, kpi_code: 'DP-01', kpi_version: 1, entity_id: entity, org_node_id: null, first_day: dayIn(-20), last_day: dayIn(-11),
        period_from: new Date(Date.now() - 20 * 86_400_000), period_to: new Date(Date.now() - 10 * 86_400_000), currency: 'DZD', status: 'COMPUTED', missing: null,
        value: '900', numerator: '900', denominator: null, gaps: '[]', line_count: 0, computed_by: member.id, ...more,
      };
      const names = Object.keys(row);
      return [`INSERT INTO kpi.kpi_result (${names.join(', ')}) VALUES (${names.map((_, i) => `$${String(i + 1)}`).join(', ')}) RETURNING id`, Object.values(row)];
    };
    const kpi = async (member: Member, more: Record<string, unknown> = {}) => (await directly(org, member, ...kpiRow(member, more)))[0]?.['id'] as string;
    // Le chiffre de départ entre au dossier, renvoyé à l'instruction ; un chiffre non calculé ne fait pas une référence.
    await as(org, found.manager, (t, caller) => moveCase(t, caller, found.caseId, { to: 'OPEN', reason: 'Ajouter les dépenses' }));
    const cite = `INSERT INTO decision.case_item (tenant_id, case_id, kind, kpi_result_id, added_by) VALUES ($1, $2, 'INDICATOR', $3, $4) RETURNING id`;
    const item = async (resultId: string) => (await directly(org, found.chief, cite, [org.tenant, found.caseId, resultId, found.chief.id]))[0]?.['id'] as string;
    const good = await item(await kpi(found.chief));
    const empty = await item(await kpi(found.chief, { status: 'INSUFFICIENT_DATA', value: null, numerator: null, missing: 'EXPENSES' }));
    await as(org, found.chief, (t, caller) => moveCase(t, caller, found.caseId, { to: 'PREPARED', reliability: 'MEDIUM', ...strength }));
    const { version } = await read(org, found.manager, found.caseId);
    const by = (itemId: string) => found.choice('ACT', { caseVersion: version, baseline: { kind: 'INDICATOR', itemId } });
    expect(await refusal(() => decide(org, found.manager, found.caseId, by(empty)))).toBe('decision.baseline_indicator');
    const { decisionId } = await decide(org, found.manager, found.caseId, by(good));
    const seen = await read(org, found.manager, found.caseId);
    expect(seen.decisions[0]?.baseline).toEqual({ kind: 'INDICATOR', itemId: good });
    expect(seen.followUp?.measureFrom).toBe(dayIn(0));
    // Le chiffre d'un autre dossier n'est pas une référence.
    const { manager } = found;
    const stranger = await prepared(org);
    expect(
      await direct(
        org,
        manager,
        `INSERT INTO decision.decision (tenant_id, case_id, kind, option_id, reason, expected_effect, review_on, decided_by, case_version, baseline_item_id)
         VALUES ($1, $2, 'CHOICE', $3, 'x', 'x', $4, $5, $6, $7)`,
        [org.tenant, stranger.caseId, stranger.optionOf('ACT'), dayIn(3), manager.id, stranger.version, good],
      ),
    ).toBe('decision_baseline_fkey');
    // Décidée il y a quarante jours, faite il y a trente : l'effet se mesure depuis le jour où c'est fait.
    await pass(org, 10);
    await change(org, found.chief, seen.followUp?.actions[0]?.id as DecisionActionId, said());
    await pass(org, 30);
    expect((await read(org, manager, found.caseId)).followUp?.measureFrom).toBe(dayIn(-30));

    const attempt = async (resultId: string | null, result = 'CONFIRMED', next: string | null = null) =>
      direct(org, manager, outcome, [org.tenant, found.caseId, decisionId, result, resultId, null, next, manager.id]);
    expect(await attempt(null)).toBe('outcome_not_measured');
    expect(await refusal(() => review(org, manager, found.caseId))).toBe('decision.review_not_measured');
    expect(await attempt(await kpi(manager, { entity_id: null, org_node_id: org.site }))).toBe('outcome_indicator');
    expect(await attempt(await kpi(manager, { currency: 'EUR' }))).toBe('outcome_indicator');
    expect(await attempt(await kpi(manager, { kpi_code: 'FL-20', kpi_version: 2 }))).toBe('outcome_indicator');
    expect(await attempt(await kpi(manager, { per_unit: 'KM' }))).toBe('outcome_indicator');
    expect(await attempt(await kpi(manager, { first_day: dayIn(-45) }))).toBe('outcome_period');
    // Après la décision, mais avant que l'action soit faite : c'est encore l'ancienne situation.
    expect(await attempt(await kpi(manager, { first_day: dayIn(-31) }))).toBe('outcome_period');
    // Une ligne annoncée manque : refusé avant même la fin de la transaction.
    const partial = await refusal(() =>
      inTenant(app, org.tenant, async () => {
        await app.query("SELECT set_config('app.actor_kind', 'MEMBER', true), set_config('app.actor_id', $1, true)", [manager.id]);
        const made = await app.query<{ id: string }>(...kpiRow(manager, { line_count: 1 }));
        await app.query(outcome, [org.tenant, found.caseId, decisionId, 'CONFIRMED', made.rows[0]?.id, null, null, manager.id]);
      }),
    );
    expect(partial).toBe('outcome_indicator_author');
    expect(await attempt(await kpi(org.admin))).toBe('outcome_indicator_author');
    expect(await attempt(await kpi(manager, { status: 'INSUFFICIENT_DATA', value: null, numerator: null, missing: 'EXPENSES' }))).toBe('outcome_not_measured');
    const measured = await kpi(manager, { first_day: dayIn(-30), value: '400', numerator: '400' });
    expect(await attempt(measured, 'CONFIRMED', dayIn(5))).toBe('accepté');
    // Le même calcul ne sert pas à deux revues.
    await pass(org, 5);
    expect(await attempt(measured)).toBe('outcome_kpi_result_key');
    const { rows: stored } = await admin.query('SELECT snapshot FROM decision.outcome WHERE decision_id = $1', [decisionId]);
    expect(stored).toMatchObject([{ snapshot: { code: 'DP-01', status: 'COMPUTED' } }]);
  });
});

describe('plafonds de montant (S-17)', () => {
  /** Un second responsable du site, qui n'a pas instruit : il décide jusqu'à son plafond. */
  const decider = (org: Company) => memberWith(org, 'FLEET_MANAGER', org.site);

  it('sans plafond fixé, rien n’est refusé, et l’écran le sait', async () => {
    const found = await prepared(await company(), { cost: '999999.99' });
    const manager = await decider(found.org);
    expect((await read(found.org, manager, found.caseId)).approval).toBeNull();
    expect(await as(found.org, manager, (t, caller) => readApprovalLimits(t, caller)).catch((error: unknown) => error)).toBeInstanceOf(AccessDenied);
    expect(await as(found.org, found.manager, (t, caller) => readApprovalLimits(t, caller))).toMatchObject({ policy: null, roles: ['TENANT_ADMIN', 'EXECUTIVE', 'FLEET_MANAGER'], currency: 'DZD', canManage: true });
    expect(await refusal(() => decide(found.org, manager, found.caseId, found.choice('ACT')))).toBe('accepté');
  });

  it('un choix au-dessus du plafond est refusé, au centime près ; un rôle sans plafond le prend', async () => {
    const org = await company();
    await setLimits(org, org.admin, '1000');
    const manager = await decider(org);
    const attempt = async (cost: string | null, kind: Kind = 'ACT') => {
      const found = await prepared(org, { cost });
      return { found, verdict: await refusal(() => decide(org, manager, found.caseId, found.choice(kind))) };
    };
    expect((await attempt('1000.00')).verdict).toBe('accepté');
    const over = await attempt('1000.01');
    expect(over.verdict).toBe('decision.over_limit');
    expect((await read(org, manager, over.found.caseId)).approval).toEqual({ limit: '1000', unlimited: false, currency: 'DZD' });
    expect((await read(org, over.found.manager, over.found.caseId)).approval).toEqual({ limit: null, unlimited: true, currency: 'DZD' });
    await decide(org, over.found.manager, over.found.caseId, over.found.choice('ACT'));
    // Un coût que personne n'a estimé peut dépasser tout plafond ; ne rien faire n'engage rien.
    expect((await attempt(null)).verdict).toBe('decision.cost_unknown');
    expect((await attempt(null, 'DO_NOTHING')).verdict).toBe('accepté');
  });

  it('changer un plafond ne touche pas les dossiers déjà ouverts', async () => {
    const org = await company();
    await setLimits(org, org.admin, '1000');
    const manager = await decider(org);
    const [old, still] = [await prepared(org, { cost: '5000' }), await prepared(org, { cost: '800' })];
    await setLimits(org, org.admin, '10000');
    expect(await refusal(() => decide(org, manager, old.caseId, old.choice('ACT')))).toBe('decision.over_limit');
    await setLimits(org, org.admin, '10');
    expect(await refusal(() => decide(org, manager, still.caseId, still.choice('ACT')))).toBe('accepté');
    const { rows } = await admin.query<{ inputs: { approvalLimits: unknown; strength: string; format: string } }>('SELECT inputs FROM decision.decision WHERE case_id = $1', [still.caseId]);
    expect(rows[0]?.inputs).toMatchObject({ format: 'case_inputs/6', strength: 'WEAK', approvalLimits: { limits: { FLEET_MANAGER: '1000' }, currency: 'DZD' } });
    const fresh = await prepared(org, { cost: '800' });
    expect(await refusal(() => decide(org, manager, fresh.caseId, fresh.choice('ACT')))).toBe('decision.over_limit');
  });

  it('se fixent par qui en a le droit, pour tous les rôles qui décident, dont un sans plafond', async () => {
    const org = await company();
    expect(await refusal(async () => setLimits(org, await decider(org), '1'))).toBe('refusé');
    expect(await refusal(async () => setLimits(org, await memberWith(org, 'EXECUTIVE', org.site), '1'))).toBe('refusé');
    expect(await refusal(() => setLimits(org, org.admin, '1', { TENANT_ADMIN: '5', EXECUTIVE: '5' }))).toBe('decision.limits_unlimited');
    expect(await refusal(() => setLimits(org, org.admin, '1', { TECHNICIAN: '5' }))).toBe('decision.limits_invalid');
    expect(await refusal(() => setLimits(org, org.admin, '1.234'))).toBe('decision.limits_invalid');
    const raw = 'INSERT INTO decision.approval_policy (tenant_id, limits, created_by) VALUES ($1, $2, $3)';
    const limits = { TENANT_ADMIN: null, EXECUTIVE: null, FLEET_MANAGER: '5' };
    const set = (value: unknown, member = org.admin, kind?: string) => direct(org, member, raw, [org.tenant, JSON.stringify(value), org.admin.id], kind);
    expect(await set(limits, org.admin, 'SUPPORT')).toBe('approval_policy_support');
    expect(await set(limits, await decider(org))).toBe('approval_policy_actor');
    expect(await set({ TENANT_ADMIN: null })).toBe('approval_policy_limits');
    expect(await set({ ...limits, FLEET_MANAGER: 5 })).toBe('approval_policy_limits');
    expect(await set({ ...limits, FLEET_MANAGER: '-5' })).toBe('approval_policy_limits');
    expect(await set(limits)).toBe('accepté');
    expect((await as(org, org.admin, (t, caller) => readApprovalLimits(t, caller))).policy).toMatchObject({ limits: [{ role: 'TENANT_ADMIN', amount: null }, { role: 'EXECUTIVE', amount: null }, { role: 'FLEET_MANAGER', amount: '5' }], currency: 'DZD' });
  });

  it('changer ou clore une décision demande le plafond qu’il fallait pour la prendre', async () => {
    const org = await company();
    await setLimits(org, org.admin, '1000');
    const capped = await decider(org);
    const taken = async (cost: string | null) => {
      const found = await prepared(org, { cost });
      await decide(org, found.manager, found.caseId, found.choice('ACT'));
      return { ...found, actionId: (await read(org, found.manager, found.caseId)).followUp?.actions[0]?.id as DecisionActionId };
    };
    const over = await taken('5000');
    const gestures: Change[] = [{ to: 'CANCELLED', note: 'Inutile' }, { to: 'RESCHEDULED', dueOn: dayIn(9), note: 'Plus tard' }, { to: 'REASSIGNED', ownerId: capped.id }, said()];
    for (const gesture of gestures) expect(await refusal(() => change(org, capped, over.actionId, gesture))).toBe('decision.over_limit');
    expect(await direct(org, capped, `UPDATE decision.action SET status = 'CANCELLED', note = 'x', changed_by = $2 WHERE id = $1`, [over.actionId, capped.id])).toBe('decision_over_limit');
    const unknown = await taken(null);
    expect(await refusal(() => change(org, capped, unknown.actionId, { to: 'CANCELLED', note: 'Inutile' }))).toBe('decision.cost_unknown');
    // Son responsable, au même plafond, la dit faite : il exécute, il ne décide pas.
    expect(await refusal(() => change(org, over.chief, over.actionId, { to: 'CANCELLED', note: 'x' }))).toBe('decision.over_limit');
    await change(org, over.chief, over.actionId, said());
    await pass(org, 30);
    expect(await refusal(() => review(org, capped, over.caseId))).toBe('decision.over_limit');
    await review(org, over.manager, over.caseId);
    // Sous son plafond, il change et revoit.
    const under = await taken('900');
    await change(org, capped, under.actionId, { to: 'RESCHEDULED', dueOn: dayIn(9), note: 'Plus tard' });
    await change(org, under.chief, under.actionId, said());
    await pass(org, 30);
    await review(org, capped, under.caseId);
  });

  it('les plafonds d’un dossier et sa solidité ne se posent pas à la main', async () => {
    const org = await company();
    await setLimits(org, org.admin, '1000');
    const { caseId } = await prepared(org);
    await setLimits(org, org.admin, '10');
    const { rows } = await admin.query<{ id: string }>('SELECT id FROM decision.approval_policy WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1', [org.tenant]);
    expect(await direct(org, org.admin, 'UPDATE decision.control_case SET approval_policy_id = NULL WHERE id = $1', [caseId])).toBe('42501');
    expect(await refusal(() => admin.query('UPDATE decision.control_case SET approval_policy_id = $2 WHERE id = $1', [caseId, rows[0]?.id]))).toBe('control_case_fixed');
    expect(
      await refusal(() =>
        admin.query(
          `INSERT INTO decision.control_case (tenant_id, org_node_id, question, due_at, opened_by, strength, strength_reason) VALUES ($1, $2, 'x', now() + interval '1 day', $3, 'WEAK', 'x')`,
          [org.tenant, org.site, org.admin.id],
        ),
      ),
    ).toBe('control_case_new');
  });

  it('le plafond suit les rôles que la personne a maintenant, sur le lieu du dossier', async () => {
    const org = await company();
    await setLimits(org, org.admin, '1000');
    const found = await prepared(org, { cost: '5000' });
    const limitOf = async (member: Member) => {
      const { rows } = await admin.query<{ amount: string | null }>(
        'SELECT decision.member_limit(c.tenant_id, c.approval_policy_id, $2, decision.case_place(c))::text AS amount FROM decision.control_case c WHERE c.id = $1',
        [found.caseId, member.id],
      );
      return rows[0]?.amount;
    };
    expect(await limitOf(await memberWith(org, 'FLEET_MANAGER', org.entity.nodeId))).toBe('1000');
    expect(await limitOf(await memberWith(org, 'EXECUTIVE', org.otherSite))).toBeNull();
    expect(await limitOf(await memberWith(org, 'AUDITOR'))).toBeNull();
    const both = await memberWith(org, 'FLEET_MANAGER', org.site);
    await make.role(org.tenant, both.id, 'EXECUTIVE', org.site);
    expect(await limitOf(both)).toBe('Infinity');
    await admin.query("UPDATE iam.role_assignment SET valid_to = greatest(statement_timestamp(), valid_from + interval '1 microsecond') WHERE membership_id = $1 AND role_code = 'EXECUTIVE'", [both.id]);
    expect(await limitOf(both)).toBe('1000');
  });
});

describe('solidité et valeur de référence, dites avant de connaître le résultat', () => {
  it('jamais au-dessus de la fiabilité des preuves, toujours motivée, jugée de nouveau après un renvoi', async () => {
    const org = await company();
    const { manager, chief, caseId } = await prepared(org);
    await as(org, manager, (t, caller) => moveCase(t, caller, caseId, { to: 'OPEN', reason: 'À revoir' }));
    expect(await read(org, chief, caseId)).toMatchObject({ strength: null, strengthReason: null });
    const submit = (reliability: 'LOW' | 'MEDIUM', more: object) => refusal(() => as(org, chief, (t, caller) => moveCase(t, caller, caseId, { to: 'PREPARED', reliability, ...more })));
    expect(await submit('LOW', { strength: 'MEDIUM', strengthReason: 'x' })).toBe('decision.strength_above');
    expect(await submit('MEDIUM', { strength: 'STRONG', strengthReason: 'x' })).toBe('decision.strength_above');
    expect(await submit('MEDIUM', {})).toBe('decision.strength_required');
    expect(await submit('MEDIUM', { strength: 'MEDIUM', strengthReason: ' ' })).not.toBe('accepté');
    const raw = (set: string) => direct(org, chief, `UPDATE decision.control_case SET status = 'PREPARED', reliability = 'LOW', status_by = $2${set} WHERE id = $1`, [caseId, chief.id]);
    expect(await raw('')).toBe('control_case_strength_required');
    expect(await raw(", strength = 'WEAK'")).toBe('control_case_strength_reason');
    expect(await raw(", strength = 'MEDIUM', strength_reason = 'x'")).toBe('control_case_strength_above');
    expect(await submit('MEDIUM', { strength: 'MEDIUM', strengthReason: 'Contrat confirmé' })).toBe('accepté');
    expect((await read(org, chief, caseId)).strength).toBe('MEDIUM');
    // Soumise, elle ne se change plus sans renvoi.
    expect(await direct(org, manager, "UPDATE decision.control_case SET status = 'DROPPED', status_reason = 'x', strength = 'WEAK', status_by = $2 WHERE id = $1", [caseId, manager.id])).toBe('control_case_transition');
  });

  it('un choix demande sa référence, prise dans son propre dossier ; une abstention n’en a pas', async () => {
    const { org, manager, caseId, version, optionOf } = await prepared(await company());
    const raw = (columns: string, values: string, kind = 'CHOICE') =>
      direct(
        org,
        manager,
        `INSERT INTO decision.decision (tenant_id, case_id, kind, option_id, reason, expected_effect, review_on, decided_by, case_version${columns})
         VALUES ($1, $2, '${kind}', ${kind === 'CHOICE' ? `'${optionOf('ACT')}'` : 'NULL'}, 'x', ${kind === 'CHOICE' ? "'x'" : 'NULL'}, $3, $4, $5${values})`,
        [org.tenant, caseId, dayIn(3), manager.id, version],
      );
    expect(await raw('', '')).toBe('decision_baseline_required');
    const item = (await read(org, manager, caseId)).evidence[0]?.id ?? '';
    // La fiche du contrat est une preuve, pas un chiffre.
    expect(await raw(', baseline_item_id', `, '${item}'`)).toBe('decision_baseline_indicator');
    expect(await raw(', baseline_item_id, baseline_statement', `, '${item}', 'x'`)).toMatch(/decision_baseline_(one|indicator)/);
    expect(await raw(', baseline_statement', ", 'x'", 'ABSTENTION')).toBe('decision_baseline_one');
    expect(await raw(', baseline_statement', ", 'Prix de départ'")).toBe('accepté');
  });
});

describe('actions et revues en retard', () => {
  const late = async (org: Company) => ({
    actions: await withTenant(jobs, org.tenant, findOverdueActions),
    reviews: await withTenant(jobs, org.tenant, findOverdueReviews),
  });

  it('une action après son dernier jour, une revue après sa date ; plus rien une fois faites', async () => {
    const { org, chief, manager, caseId, actionId } = await decided();
    await pass(org, 7);
    // Le dernier jour est encore à temps.
    expect(await late(org)).toEqual({ actions: [], reviews: [] });
    await pass(org, 1);
    expect((await late(org)).actions).toMatchObject([
      { recordType: 'DECISION_ACTION', recordId: actionId, responsibleId: chief.id, permissions: ['contract.read'], label: '1/1', facts: { kind: 'ACTION_OVERDUE', caseId, position: 1, dueOn: dayIn(-1) }, window: { from: dayIn(0), to: null } },
    ]);
    await change(org, chief, actionId, said());
    expect((await late(org)).actions).toEqual([]);
    await pass(org, 22);
    expect((await late(org)).reviews).toEqual([]);
    await pass(org, 1);
    expect((await late(org)).reviews).toMatchObject([{ recordType: 'DECISION_CASE', recordId: caseId, responsibleId: manager.id, facts: { kind: 'REVIEW_OVERDUE', number: 1, reviewOn: dayIn(-1) } }]);
    await review(org, manager, caseId);
    expect(await late(org)).toEqual({ actions: [], reviews: [] });
  });
});

describe('droits et isolation', () => {
  it('qui ne décide pas ne revoit pas ; un autre lieu, un autre client n’atteignent rien', async () => {
    const { org, chief, manager, caseId, actionId } = await decided();
    await change(org, chief, actionId, said());
    await pass(org, 30);
    const controller = await memberWith(org, 'CONTROLLER');
    const elsewhere = await memberWith(org, 'FLEET_MANAGER', org.otherSite);
    expect(await refusal(() => review(org, controller, caseId))).toBe('refusé');
    const stranger = await company();
    for (const [company_, member] of [
      [org, elsewhere],
      [stranger, stranger.admin],
    ] as const) {
      for (const attempt of [
        () => review(company_, member, caseId),
        () => change(company_, member, actionId, { ...said(), version: 2 }),
        () => as(company_, member, (t, caller) => listProofs(t, caller, actionId, { limit: 5 })),
        () => as(company_, member, (t, caller) => planAction(t, caller, caseId, firstAction(manager.id))),
      ]) {
        expect(await refusal(attempt)).toBe('refusé');
      }
    }
    const { rows } = await admin.query('SELECT status FROM decision.action WHERE case_id = $1', [caseId]);
    expect(rows).toEqual([{ status: 'DONE' }]);
  });

  it('un dossier de contrat demande de lire les contrats, même à qui instruit et exécute', async () => {
    const { org, manager, caseId, actionId } = await decided();
    // Le chef d'atelier lit et instruit les dossiers, répond d'actions, mais ne lit pas les contrats.
    const workshop = await memberWith(org, 'WORKSHOP_MANAGER', org.site);
    expect(await as(org, workshop, (t, caller) => listFollowUp(t, caller, { limit: 5 }))).toMatchObject({ actions: [], reviews: [] });
    expect(await refusal(() => read(org, workshop, caseId))).toBe('refusé');
    expect(await refusal(() => proofsFor(org, workshop, actionId))).toBe('refusé');
    expect(await refusal(() => as(org, workshop, (t, caller) => planAction(t, caller, caseId, firstAction(workshop.id))))).toBe('refusé');
    expect(await refusal(() => change(org, manager, actionId, { to: 'REASSIGNED', ownerId: workshop.id }))).toBe('decision.action_owner');
  });

  it('un responsable qui a perdu son droit ne dit plus son action faite', async () => {
    const { org, manager, actionId } = await decided();
    const owner = await memberWith(org, 'CONTROLLER');
    await change(org, manager, actionId, { to: 'REASSIGNED', ownerId: owner.id });
    await admin.query("UPDATE iam.role_assignment SET valid_to = greatest(statement_timestamp(), valid_from + interval '1 microsecond') WHERE membership_id = $1", [owner.id]);
    // Il lit encore le dossier et le contrat.
    await make.role(org.tenant, owner.id, 'AUDITOR', null);
    expect(await refusal(() => change(org, owner, actionId, said()))).toBe('refusé');
  });

  it('chaque écriture du suivi entre au journal d’audit, avec son auteur', async () => {
    const { org, chief, manager, caseId, actionId } = await decided();
    await setLimits(org, org.admin, '1000');
    await change(org, chief, actionId, said());
    await pass(org, 30);
    await review(org, manager, caseId);
    const { rows } = await admin.query<{ what: string }>(
      `SELECT concat_ws(' ', object_type, action, count(*), string_agg(DISTINCT actor_id::text, ',')) AS what FROM ops.audit_log
       WHERE tenant_id = $1 AND object_type IN ('decision.action', 'decision.action_event', 'decision.outcome', 'decision.approval_policy') GROUP BY object_type, action`,
      [org.tenant],
    );
    expect(rows.map(({ what }) => what).sort()).toEqual([
      `decision.action INSERT 1 ${manager.id}`,
      `decision.action UPDATE 1 ${chief.id}`,
      `decision.action_event INSERT 2 ${[chief.id, manager.id].sort().join(',')}`,
      `decision.approval_policy INSERT 1 ${org.admin.id}`,
      `decision.outcome INSERT 1 ${manager.id}`,
    ].sort());
  });

  it('lire un nom dans un dossier, le suivi ou les plafonds s’inscrit au carnet', async () => {
    const { org, chief, manager, caseId, actionId } = await decided();
    await setLimits(org, org.admin, '1000');
    // Un ancien responsable, qui ne peut plus répondre d'une action : seul l'historique le nomme encore.
    const former = await memberWith(org, 'CONTROLLER');
    await change(org, manager, actionId, { to: 'REASSIGNED', ownerId: former.id });
    await change(org, manager, actionId, { to: 'REASSIGNED', ownerId: chief.id });
    await admin.query("UPDATE iam.role_assignment SET valid_to = greatest(statement_timestamp(), valid_from + interval '1 microsecond') WHERE membership_id = $1", [former.id]);
    const auditor = await memberWith(org, 'AUDITOR');
    const seenBy = async (work: () => Promise<unknown>) => {
      const latest = "SELECT id, subject_id FROM privacy.processing_activity_log WHERE tenant_id = $1 AND purpose = 'decision_follow_up' AND operation = 'READ'";
      const before = new Set((await admin.query<{ id: string }>(latest, [org.tenant])).rows.map(({ id }) => id));
      await work();
      return (await admin.query<{ id: string; subject_id: string }>(latest, [org.tenant])).rows.filter(({ id }) => !before.has(id)).map(({ subject_id }) => subject_id).sort();
    };
    expect(await seenBy(() => as(org, auditor, (t, caller) => listFollowUp(t, caller, { limit: 5 })))).toEqual([chief.id]);
    expect(await seenBy(() => as(org, chief, (t, caller) => listFollowUp(t, caller, { limit: 5 })))).toEqual([]);
    expect(await seenBy(() => as(org, auditor, (t, caller) => readApprovalLimits(t, caller)))).toEqual([org.admin.id]);
    expect(await seenBy(() => read(org, auditor, caseId))).toEqual(expect.arrayContaining([chief.id, manager.id, former.id]));
  });

  it('confier une action, la dire faite et revoir s’inscrivent au carnet', async () => {
    const { org, chief, manager, caseId, actionId } = await decided();
    await change(org, chief, actionId, said());
    await pass(org, 30);
    await review(org, manager, caseId);
    const { rows } = await admin.query<{ subject_id: string }>(
      "SELECT subject_id FROM privacy.processing_activity_log WHERE tenant_id = $1 AND purpose = 'decision_record' AND operation = 'COLLECT' ORDER BY id",
      [org.tenant],
    );
    const subjects = rows.map(({ subject_id }) => subject_id);
    expect(subjects.filter((id) => id === chief.id).length).toBeGreaterThanOrEqual(2);
    expect(subjects.at(-1)).toBe(manager.id);
  });
});
