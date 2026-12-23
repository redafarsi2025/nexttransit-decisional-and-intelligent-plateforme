// De la décision au résultat (mission 3.35), avec la vraie base. Presque tout part d'un contrat ou d'un lieu : rien ici ne
// suppose un équipement. L'action, son responsable et sa preuve ; la revue à la date dite, jugée contre la valeur de
// référence ; les plafonds (S-17) et la solidité ; chaque règle tenue par la base en SQL direct, avec ses verrous.
import { createClass, createExpenseCategories, recordExpense, registerAsset, type Caller as AssetsCaller } from '@nexttransit/assets';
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
import { baseline, firstAction, strength } from './decision-inputs.ts';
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

const dayIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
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
async function prepared(org: Company, { cost = null, reliability = 'MEDIUM' as 'LOW' | 'MEDIUM' }: { cost?: string | null; reliability?: 'LOW' | 'MEDIUM' } = {}) {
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
  await as(org, member, (t, caller) => changeAction(t, caller, id, { ...what, version } as ActionChange));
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
    await as(org, org.admin, (t, caller) =>
      updateContract(t, caller, contractId, { ...contractFacts(contract.code, org.site), endsOn: '2027-12-31', version: contract.version }),
    );
    expect((await as(org, chief, (t, caller) => listProofs(t, caller, actionId, { limit: 5 }))).contractChanged).toBe(true);
    await change(org, chief, actionId, proof);
    const { rows } = await admin.query('SELECT snapshot FROM decision.action WHERE id = $1', [actionId]);
    expect(rows).toMatchObject([{ snapshot: { code: contract.code, endsOn: '2027-12-31', version: contract.version + 1 } }]);
  });

  it('une dépense citée prouve l’action ; son montant se lit avec le droit de lire les dépenses', async () => {
    const { org, manager, contractId, caseId, actionId } = await decided();
    const { code } = await as(org, manager, (t, caller) => readContract(t, caller, contractId));
    const [categoryId] = await as(org, org.admin, (t, caller) => createExpenseCategories(t, caller, [{ nature: 'PARTS', name: 'Frais' }]));
    if (!categoryId) throw new Error('Catégorie absente');
    const spend = (contractCode: string, amount: string, acceptedIssues: string[] = []) =>
      as(org, org.admin, async (t, caller) => {
        const outcome = await recordExpense(t, caller, {
          spentOn: dayIn(0),
          categoryId,
          amount,
          currency: null,
          assetCode: null,
          nodeId: org.site,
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
    const [mine, foreign] = [await spend(code, '1200.5'), await spend(`${code}-X`, '7', ['UNKNOWN_CONTRACT'])];
    expect((await as(org, manager, (t, caller) => listProofs(t, caller, actionId, { limit: 5 }))).expenses).toMatchObject([{ id: mine, amount: '1200.5', currency: 'DZD' }]);
    expect(await refusal(() => change(org, manager, actionId, { to: 'DONE', proof: { kind: 'EXPENSE', expenseId: foreign } }))).toBe('decision.action_proof');
    expect(await direct(org, manager, `UPDATE decision.action SET status = 'DONE', proof_kind = 'EXPENSE', expense_id = $2, changed_by = $3 WHERE id = $1`, [actionId, foreign, manager.id])).toBe(
      'action_proof',
    );
    await change(org, manager, actionId, { to: 'DONE', proof: { kind: 'EXPENSE', expenseId: mine } });
    const proofFor = async (member: Member) => (await read(org, member, caseId)).followUp?.actions[0]?.proof;
    expect(await proofFor(manager)).toMatchObject({ kind: 'EXPENSE', expense: { spentOn: dayIn(0), currency: 'DZD' } });
    // Un rôle qui lit le dossier et le contrat, sans les dépenses : la preuve existe, son montant reste caché.
    await admin.query("INSERT INTO iam.role VALUES ('ESSAI_SUIVI') ON CONFLICT DO NOTHING");
    for (const one of ['decision_case.read', 'contract.read']) {
      await admin.query("INSERT INTO iam.role_permission VALUES ('ESSAI_SUIVI', $1) ON CONFLICT DO NOTHING", [one]);
    }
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
    const assetOf = () =>
      as(org, org.admin, async (t, caller) => {
        const classId = await createClass(t, caller, { code: `C${String(Math.random()).slice(2, 10)}`, name: 'Classe fictive', meters: [{ kind: 'KM', maxDailyUsage: null }], requiredIdentifiers: [] });
        return (await registerAsset(t, caller, { siteNodeId: org.site, classId, internalCode: `CAM-${String(Math.random()).slice(2, 10)}`, identifiers: {}, readings: [] })).assetId;
      });
    const [truck, neighbour] = [await assetOf(), await assetOf()];
    // Un dossier sur l'actif, sans anomalie : la ligne qu'écrira le module qui apportera cette origine.
    const caseId = (await directly(org, org.admin, `INSERT INTO decision.control_case (tenant_id, asset_id, question, due_at, opened_by) VALUES ($1, $2, 'Le garder ?', now() + interval '1 day', $3) RETURNING id`, [org.tenant, truck, org.admin.id]))[0]?.['id'] as DecisionCaseId;
    await directly(org, org.admin, `INSERT INTO decision.case_item (tenant_id, case_id, asset_id, kind, statement, added_by) VALUES ($1, $2, $3, 'STATEMENT', 'Bruit au freinage', $4)`, [org.tenant, caseId, truck, org.admin.id]);
    for (const kind of ['INSPECT', 'DO_NOTHING'] as const) await option(org, org.admin, caseId, kind);
    await as(org, org.admin, (t, caller) => moveCase(t, caller, caseId, { to: 'PREPARED', reliability: 'LOW', ...strength }));
    const { version, options } = await read(org, manager, caseId);
    // Un ordre signé le jour même, avant la décision : il ne la suit pas.
    const order = async (asset: string, closedAt: string) => {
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
    };
    const before = await order(truck, "now() - interval '1 hour'");
    await decide(org, manager, caseId, {
      kind: 'CHOICE',
      optionId: options.find(({ kind }) => kind === 'INSPECT')?.id ?? ('' as never),
      caseVersion: version,
      reason: 'Mesurer',
      expectedEffect: 'Une réponse',
      reviewOn: dayIn(30),
      baseline,
      action: firstAction(manager.id),
    });
    const actionId = (await read(org, manager, caseId)).followUp?.actions[0]?.id as DecisionActionId;
    const [after, elsewhere] = [await order(truck, 'now()'), await order(neighbour, 'now()')];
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
    const kpi = async (member: Member, more: Record<string, unknown> = {}) => {
      const row: Record<string, unknown> = {
        tenant_id: org.tenant, kpi_code: 'DP-01', kpi_version: 1, entity_id: entity, org_node_id: null, first_day: dayIn(-20), last_day: dayIn(-11),
        period_from: new Date(Date.now() - 20 * 86_400_000), period_to: new Date(Date.now() - 10 * 86_400_000), currency: 'DZD', status: 'COMPUTED', missing: null,
        value: '900', numerator: '900', denominator: null, gaps: '[]', line_count: 0, computed_by: member.id, ...more,
      };
      const names = Object.keys(row);
      const made = await directly(org, member, `INSERT INTO kpi.kpi_result (${names.join(', ')}) VALUES (${names.map((_, i) => `$${String(i + 1)}`).join(', ')}) RETURNING id`, Object.values(row));
      return made[0]?.['id'] as string;
    };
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
    await change(org, found.chief, seen.followUp?.actions[0]?.id as DecisionActionId, said());
    await pass(org, 30);

    const { manager } = found;
    const attempt = async (resultId: string | null, result = 'CONFIRMED') => direct(org, manager, outcome, [org.tenant, found.caseId, decisionId, result, resultId, null, null, manager.id]);
    expect(await attempt(null)).toBe('outcome_not_measured');
    expect(await refusal(() => review(org, manager, found.caseId))).toBe('decision.review_not_measured');
    expect(await attempt(await kpi(manager, { entity_id: null, org_node_id: org.site }))).toBe('outcome_indicator');
    expect(await attempt(await kpi(manager, { currency: 'EUR' }))).toBe('outcome_indicator');
    expect(await attempt(await kpi(manager, { first_day: dayIn(-40) }))).toBe('outcome_period');
    expect(await attempt(await kpi(org.admin))).toBe('outcome_indicator_author');
    expect(await attempt(await kpi(manager, { status: 'INSUFFICIENT_DATA', value: null, numerator: null, missing: 'EXPENSES' }))).toBe('outcome_not_measured');
    expect(await attempt(await kpi(manager, { value: '400', numerator: '400' }))).toBe('accepté');
    const { rows: stored } = await admin.query('SELECT snapshot FROM decision.outcome WHERE decision_id = $1', [decisionId]);
    expect(stored).toMatchObject([{ snapshot: { code: 'DP-01', status: 'COMPUTED' } }]);
  });
});

describe('plafonds de montant (S-17)', () => {
  const setLimits = (org: Company, member: Member, FLEET_MANAGER: string | null, more: Record<string, string | null> = {}) =>
    as(org, member, (t, caller) =>
      setApprovalLimits(t, caller, {
        limits: Object.entries({ TENANT_ADMIN: null, EXECUTIVE: null, FLEET_MANAGER, ...more }).map(([role, amount]) => ({ role: role as never, amount })),
      }),
    );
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
    expect(rows[0]?.inputs).toMatchObject({ format: 'case_inputs/5', strength: 'WEAK', approvalLimits: { limits: { FLEET_MANAGER: '1000' }, currency: 'DZD' } });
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
