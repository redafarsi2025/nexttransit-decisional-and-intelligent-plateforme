// Le prix de l'attente (mission 3.13) avec la vraie base : lignes de coût de chaque choix, totaux calculés à la main,
// coût d'une journée d'arrêt masqué à qui n'a pas le droit de le lire, option corrigée, plafond, coût réel à la revue et
// isolation entre clients. Tous les montants sont fictifs.
import {
  cancelExpense, createClass, createExpenseCategories, listTracking, recordExpense, registerAsset, type Caller as AssetsCaller,
} from '@nexttransit/assets';
import { createContract, createThirdParty, type Caller as ContractsCaller } from '@nexttransit/commercial';
import { listLimits, textLimits, type ActualCostRequest, type OptionCostRequest } from '@nexttransit/contracts';
import { openDatabase, sql, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import {
  addOption, changeAction, decideCase, listCostChoices, listFollowUp, moveCase, readCase, recordOutcome, setApprovalLimits, type Caller, type NewOption,
} from '@nexttransit/decision';
import {
  AccessDenied, RuleViolation,
  type AssetClassId, type AssetId, type ContractId, type DecisionCaseId, type DecisionOptionId, type DowntimeEventId, type ExpenseId, type MembershipId,
  type OrgNodeId, type TenantId, type UserId,
} from '@nexttransit/domain';
import { authorize, membersWith } from '@nexttransit/identity';
import { availabilityOf, downtimeCostsOf, setDowntimeRate, type Caller as MaintenanceCaller } from '@nexttransit/maintenance';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { baseline, dayIn, firstAction, strength } from './decision-inputs.ts';
import { fixture } from './fixture.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let api: Database;
let make: ReturnType<typeof fixture>;
let app: pg.Client;
/** Superutilisateur : lit tout, et écrit le passé que la base refuse de recevoir après coup. */
let admin: pg.Client;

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
});
afterAll(async () => {
  await (api as Database | undefined)?.close();
  await (database as ProductDatabase | undefined)?.stop();
});

interface Member {
  id: MembershipId;
  userId: UserId;
}
interface Company {
  tenant: TenantId;
  site: OrgNodeId;
  boss: Member;
}
const memberWith = async (tenant: TenantId, role: string, node: OrgNodeId | null = null): Promise<Member> => {
  const member = await make.member(tenant);
  await make.role(tenant, member.id, role, node);
  return member;
};
async function company(): Promise<Company> {
  const tenant = await make.tenant();
  const entity = await make.legalEntity(tenant);
  const site = (await make.node(tenant, 'SITE', { id: entity.nodeId, type: 'LEGAL_ENTITY' })).id;
  return { tenant, site, boss: await memberWith(tenant, 'TENANT_ADMIN') };
}

type AnyCaller = Caller & AssetsCaller & MaintenanceCaller & ContractsCaller;
/** Agit comme l'API : client et acteur de la session, droits relus en base. */
function as<T>({ tenant }: Company, member: Member, work: (transaction: TenantTransaction, caller: AnyCaller) => Promise<T>) {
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
        membersWith: (permissions, node) => membersWith(transaction, permissions, node),
      });
    },
    actor,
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
const directly = ({ tenant }: Company, member: Member, sql: string, values: unknown[] = []) =>
  inTenant(app, tenant, async () => {
    await app.query("SELECT set_config('app.actor_kind', 'MEMBER', true), set_config('app.actor_id', $1, true)", [member.id]);
    return (await app.query<Record<string, unknown>>(sql, values)).rows;
  });
async function history<Id extends string>(text: string, values: unknown[]): Promise<Id> {
  await admin.query('BEGIN');
  await admin.query('SET LOCAL session_replication_role = replica');
  const { rows } = await admin.query<{ id: Id }>(`${text} RETURNING id`, values);
  await admin.query('COMMIT');
  if (!rows[0]) throw new Error('Rien écrit');
  return rows[0].id;
}

const code = (prefix: string) => `${prefix}-${String(Math.random()).slice(2, 10)}`;
interface Truck {
  id: AssetId;
  classId: AssetClassId;
  code: string;
}
const truckOf = (org: Company): Promise<Truck> =>
  as(org, org.boss, async (t, caller) => {
    const classId = await createClass(t, caller, { code: code('C').replace('-', ''), name: 'Classe fictive', meters: [{ kind: 'KM', maxDailyUsage: null }], requiredIdentifiers: [] });
    const internalCode = code('CAM');
    const { assetId } = await registerAsset(t, caller, { siteNodeId: org.site, classId, internalCode, identifiers: {}, readings: [] });
    return { id: assetId, classId, code: internalCode };
  });
/** Coût d'une journée d'arrêt, pour un camion ou pour sa classe. */
const rate = (org: Company, target: { classId: AssetClassId } | { assetCode: string }, amount: string | null, validFrom = '2026-01-01', currency = 'DZD') =>
  as(org, org.boss, (t, caller) =>
    setDowntimeRate(t, caller, { classId: null, assetCode: null, ...target, cost: amount === null ? null : { amount, currency }, validFrom }),
  );
const ago = (days: number, hours = 0) => new Date(Date.now() - days * 86_400_000 - hours * 3_600_000);
const stop = (org: Company, truck: Truck, start: Date, end: Date | null = null, plannedEnd: Date | null = null) =>
  history<DowntimeEventId>(
    `INSERT INTO maintenance.downtime_event (tenant_id, asset_id, cause, started_at, planned_end_at, ended_at, note, declared_by, ended_by)
     VALUES ($1, $2, $3, $4, $5, $6, 'Motif fictif', $7, $8)`,
    [org.tenant, truck.id, plannedEnd ? 'WORKSHOP_SLOT' : 'BREAKDOWN', start, plannedEnd, end, org.boss.id, end && org.boss.id],
  );
async function spend(org: Company, truck: Truck | null, amount: string, spentOn = dayIn(0), currency: string | null = null, contractCode: string | null = null): Promise<ExpenseId> {
  const known = await admin.query<{ id: string }>('SELECT id FROM assets.expense_category WHERE tenant_id = $1', [org.tenant]);
  return as(org, org.boss, async (t, caller) => {
    const ids = known.rows.length > 0 ? known.rows.map(({ id }) => id) : await createExpenseCategories(t, caller, [{ nature: 'PARTS', name: 'Pièces' }]);
    const outcome = await recordExpense(t, caller, {
      spentOn, categoryId: ids[0] as never, amount, currency, assetCode: truck?.code ?? null, nodeId: org.site, contractCode, litres: null,
      fullTank: null, quantity: null, kmValue: null, hoursValue: null, supplier: null, invoiceNumber: null, periodic: null, acceptedIssues: [],
    });
    if (outcome.outcome !== 'RECORDED') throw new Error(JSON.stringify(outcome));
    return outcome.expenseId;
  });
}

type Subject = Truck | { contractId: ContractId } | null;
/** Un dossier sur un camion, un contrat ou, à défaut, un lieu, avec un fait déclaré. */
async function caseOn(org: Company, subject: Subject): Promise<DecisionCaseId> {
  const contractId = subject && 'contractId' in subject ? subject.contractId : null;
  const truck = subject && 'code' in subject ? subject : null;
  const [opened] = await directly(
    org, org.boss,
    `INSERT INTO decision.control_case (tenant_id, asset_id, org_node_id, contract_id, question, due_at, opened_by) VALUES ($1, $2, $3, $5, 'Le garder ?', now() + interval '1 day', $4) RETURNING id`,
    [org.tenant, truck?.id ?? null, subject ? null : org.site, org.boss.id, contractId],
  );
  const caseId = opened?.['id'] as DecisionCaseId;
  await directly(org, org.boss, `INSERT INTO decision.case_item (tenant_id, case_id, asset_id, kind, statement, added_by) VALUES ($1, $2, $3, 'STATEMENT', 'Boîte bruyante', $4)`, [
    org.tenant, caseId, truck?.id ?? null, org.boss.id,
  ]);
  return caseId;
}
const add = (org: Company, caseId: DecisionCaseId, option: Partial<NewOption>, member = org.boss) =>
  as(org, member, (t, caller) =>
    addOption(t, caller, caseId, { kind: 'ACT', summary: 'Option', consequences: 'Suite écrite', estimatedCost: null, estimatedDelayHours: null, ...option }),
  );
const read = (org: Company, caseId: DecisionCaseId, member = org.boss) => as(org, member, (t, caller) => readCase(t, caller, caseId));
const lastOption = async (org: Company, caseId: DecisionCaseId, member = org.boss) => {
  const option = (await read(org, caseId, member)).options.at(-1);
  if (!option) throw new Error('Aucune option');
  return option;
};
const spending = (label: string, amount: string | null) => ({ kind: 'EXPENSE' as const, label, amount });
const back = (label: string, amount: string | null) => ({ kind: 'RECOVERY' as const, label, amount });
const stopped = (days: string | null) => ({ kind: 'STOP' as const, days });

/** Chiffre une option « réparer », puis la relit. */
async function priced(org: Company, caseId: DecisionCaseId, costs: OptionCostRequest) {
  await add(org, caseId, { course: 'REPAIR', costs });
  return lastOption(org, caseId);
}

/** Dossier décidé il y a trente jours, dont l'option choisie a ces lignes ; la revue est due. */
async function decided(org: Company, subject: Subject, costs: OptionCostRequest | null, estimatedCost: string | null = null) {
  const caseId = await caseOn(org, subject);
  // Un fait seulement déclaré donne une fiabilité faible : le dossier permet d'inspecter, pas d'agir.
  await add(org, caseId, { kind: 'INSPECT', costs, estimatedCost });
  const { id: optionId } = await lastOption(org, caseId);
  await add(org, caseId, { kind: 'DO_NOTHING' });
  await as(org, org.boss, (t, caller) => moveCase(t, caller, caseId, { to: 'PREPARED', reliability: 'LOW', ...strength }));
  const { version } = await read(org, caseId);
  // Qui a ouvert ou préparé le dossier n'en décide pas.
  const manager = await memberWith(org.tenant, 'EXECUTIVE');
  await as(org, manager, (t, caller) =>
    decideCase(t, caller, caseId, {
      kind: 'CHOICE', optionId, caseVersion: version, reason: 'Le moins long', expectedEffect: 'Il roule', reviewOn: dayIn(30), baseline, action: firstAction(org.boss.id),
    }),
  );
  const action = (await read(org, caseId)).followUp?.actions[0];
  if (!action) throw new Error('Aucune action');
  await as(org, org.boss, (t, caller) => changeAction(t, caller, action.id, { to: 'DONE', version: action.version, proof: { kind: 'STATEMENT', statement: 'Fait', doneOn: dayIn(0) } }));
  await admin.query('BEGIN');
  await admin.query('SET LOCAL session_replication_role = replica');
  await admin.query("UPDATE decision.decision SET decided_at = decided_at - interval '30 days', review_on = review_on - 30 WHERE case_id = $1", [caseId]);
  await admin.query("UPDATE decision.action SET planned_at = planned_at - interval '30 days', due_on = due_on - 30, done_on = done_on - 30 WHERE case_id = $1", [caseId]);
  await admin.query('COMMIT');
  return caseId;
}
const review = (org: Company, caseId: DecisionCaseId, costs: ActualCostRequest | null, member = org.boss, nextReviewOn: string | null = null) =>
  as(org, member, (t, caller) => recordOutcome(t, caller, caseId, { result: 'CONFIRMED', observation: 'Il roule', resultId: null, nextReviewOn, costs }));
/** La même revue écrite sans passer par le module. */
const directOutcome = async (org: Company, caseId: DecisionCaseId, cited: unknown, state: string | null = 'PARTIAL') => {
  const { rows } = await admin.query<{ id: string }>('SELECT id FROM decision.decision WHERE case_id = $1', [caseId]);
  return refusal(() =>
    directly(
      org, org.boss,
      `INSERT INTO decision.outcome (tenant_id, case_id, decision_id, result, observation, reviewed_by, cost_lines, cost_state) VALUES ($1, $2, $3, 'CONFIRMED', 'Vu', $4, $5, $6)`,
      [org.tenant, caseId, rows[0]?.id, org.boss.id, JSON.stringify(cited), state],
    ),
  );
};
/** Une revue qui en demande une autre, puis le temps passe : la suivante est due aujourd'hui. */
async function reviewThenWait(org: Company, caseId: DecisionCaseId, costs: ActualCostRequest) {
  await review(org, caseId, costs, org.boss, dayIn(1));
  await admin.query('BEGIN');
  await admin.query('SET LOCAL session_replication_role = replica');
  await admin.query('UPDATE decision.outcome SET next_review_on = next_review_on - 1 WHERE case_id = $1', [caseId]);
  await admin.query('COMMIT');
}
const actual = async (org: Company, caseId: DecisionCaseId, member = org.boss) => (await read(org, caseId, member)).followUp?.outcomes.at(-1)?.cost;
const expense = (expenseId: ExpenseId) => ({ kind: 'EXPENSE' as const, expenseId });
const downtime = (downtimeId: DowntimeEventId) => ({ kind: 'STOP' as const, downtimeId });
const declared = (label: string, amount: string, recovered = false) => ({ kind: 'DECLARED' as const, recovered, label, amount });

describe('coût prévu de chaque choix', () => {
  it('quatre choix côte à côte : le total est la somme des lignes, moins ce qui se reprend', async () => {
    const org = await company();
    const truck = await truckOf(org);
    await rate(org, { classId: truck.classId }, '10000');
    await rate(org, { assetCode: truck.code }, '12500.50');
    await stop(org, truck, ago(2));
    const caseId = await caseOn(org, truck);
    await add(org, caseId, { course: 'REPAIR', costs: [spending('Boîte d’occasion', '480000'), spending('Main-d’œuvre', '35000.25'), stopped('4')] });
    await add(org, caseId, { course: 'POSTPONE', costs: [stopped('10.5')] });
    await add(org, caseId, { course: 'POSTPONE', costs: [spending('Rien à acheter', '0'), stopped('10.5')] });
    await add(org, caseId, { course: 'REPLACE', costs: [spending('Camion', '9000000'), back('Reprise', '9500000'), stopped('0')] });
    await add(org, caseId, { kind: 'DO_NOTHING', costs: [stopped('30')] });
    const { options, subjectNow } = await read(org, caseId);
    // Le coût propre au camion passe avant celui de sa classe. 480 000 + 35 000,25 + 4 × 12 500,50.
    expect(options.map(({ course, estimatedCost, currency, costs, breakdownRisk }) => [course, estimatedCost, costs?.net, currency, breakdownRisk])).toEqual([
      ['REPAIR', '515000.25', '565002.25', 'DZD', false],
      // Attendre sans dire de dépense : ce qui s'engage n'est pas connu, donc le total non plus.
      ['POSTPONE', null, null, null, false],
      ['POSTPONE', '0.00', '131255.25', 'DZD', false],
      ['REPLACE', '9000000.00', '-500000.00', 'DZD', false],
      [null, '0.00', '375015.00', 'DZD', false],
    ]);
    expect(options[0]?.costs?.lines[2]).toEqual({
      kind: 'STOP', days: '4', amount: '50002.00', daily: { state: 'KNOWN', amount: '12500.5', currency: 'DZD', validFrom: '2026-01-01', scope: 'ASSET' },
    });
    expect(subjectNow).toMatchObject({ daily: { state: 'KNOWN', scope: 'ASSET' } });
    expect(subjectNow?.stoppedSince).toBeInstanceOf(Date);
  });

  it('une ligne non estimée rend le total inconnu, jamais zéro ; sans coût réglé non plus, sauf zéro journée', async () => {
    const org = await company();
    const truck = await truckOf(org);
    const caseId = await caseOn(org, truck);
    expect(await priced(org, caseId, [spending('Devis attendu', null), stopped('0')])).toMatchObject({ estimatedCost: null, currency: null, costs: { net: null, hidden: false } });
    const unset = await priced(org, caseId, [spending('Pièces', '1000'), stopped('3')]);
    // La dépense, elle, est connue : c'est elle que le plafond compare.
    expect(unset).toMatchObject({ estimatedCost: '1000.00', costs: { net: null, lines: [{ amount: '1000.00', currency: 'DZD' }, { days: '3', amount: null, daily: { state: 'UNSET' } }] } });
    expect(await priced(org, caseId, [spending('Pièces', '1000'), stopped('0')])).toMatchObject({ estimatedCost: '1000.00', costs: { net: '1000.00' } });
    await rate(org, { classId: truck.classId }, '10000');
    expect(await priced(org, caseId, [spending('Pièces', '1000'), stopped(null)])).toMatchObject({ estimatedCost: '1000.00', costs: { net: null, lines: [{}, { days: null, amount: null }] } });
    // Ce qui se reprend n'est pas estimé : le total est inconnu, pas la dépense.
    expect(await priced(org, caseId, [spending('Camion', '5000'), back('Reprise', null), stopped('1')])).toMatchObject({ estimatedCost: '5000.00', costs: { net: null } });
    // L'option d'hier garde son chiffre : le nouveau coût ne la réécrit pas.
    expect((await read(org, caseId)).options[1]?.costs?.lines[1]).toMatchObject({ amount: null, daily: { state: 'UNSET' } });
  });

  it('un coût d’arrêt dans une autre devise ne s’additionne pas ; retiré, il laisse place à celui de la classe', async () => {
    const org = await company();
    const truck = await truckOf(org);
    await rate(org, { classId: truck.classId }, '10000');
    await rate(org, { assetCode: truck.code }, '80', '2026-02-01', 'EUR');
    const caseId = await caseOn(org, truck);
    expect(await priced(org, caseId, [spending('Pièces', '1000'), stopped('2')])).toMatchObject({ estimatedCost: '1000.00', costs: { net: null, lines: [{}, { amount: null, daily: { state: 'KNOWN', currency: 'EUR' } }] } });
    await rate(org, { assetCode: truck.code }, null, '2026-03-01');
    expect(await priced(org, caseId, [spending('Pièces', '1000'), stopped('2')])).toMatchObject({ estimatedCost: '1000.00', costs: { net: '21000.00', lines: [{}, { daily: { scope: 'CLASS' } }] } });
  });

  it('le risque de panne est dit, sans chiffre, pour un équipement qui roule et que l’option laisse ainsi', async () => {
    const org = await company();
    const truck = await truckOf(org);
    const caseId = await caseOn(org, truck);
    await add(org, caseId, { course: 'REPAIR' });
    await add(org, caseId, { course: 'POSTPONE' });
    await add(org, caseId, { kind: 'DO_NOTHING' });
    const { options, subjectNow } = await read(org, caseId);
    expect(options.map(({ breakdownRisk }) => breakdownRisk)).toEqual([false, true, true]);
    expect(subjectNow).toEqual({ stoppedSince: null, daily: { state: 'UNSET' } });
    // Un dossier sans équipement n'a ni arrêt ni risque de panne.
    const place = await caseOn(org, null);
    await add(org, place, { kind: 'DO_NOTHING', costs: [spending('Loyer', '40000')] });
    expect(await read(org, place)).toMatchObject({ subjectNow: null, options: [{ breakdownRisk: false, estimatedCost: '40000.00' }] });
  });

  it('refuse des journées d’arrêt absentes, en double ou sans équipement, un total saisi en plus des lignes et un choix sur « ne rien faire »', async () => {
    const org = await company();
    const caseId = await caseOn(org, await truckOf(org));
    const place = await caseOn(org, null);
    const tries = (id: DecisionCaseId, option: Partial<NewOption>) => refusal(() => add(org, id, option));
    expect(await tries(caseId, { costs: [spending('Pièces', '1')] })).toBe('decision.cost_stop');
    expect(await tries(caseId, { costs: [stopped('1'), stopped('2')] })).toBe('decision.cost_stop');
    expect(await tries(place, { costs: [stopped('1')] })).toBe('decision.cost_stop');
    expect(await tries(caseId, { costs: [stopped('1')], estimatedCost: '5' })).toBe('decision.cost_lines');
    expect(await tries(caseId, { kind: 'DO_NOTHING', course: 'POSTPONE' })).toBe('decision.cost_lines');
  });

  it('en SQL direct : la base refuse une ligne mal formée et ignore le montant qu’une saisie prétendrait', async () => {
    const org = await company();
    const truck = await truckOf(org);
    await rate(org, { classId: truck.classId }, '10000');
    const caseId = await caseOn(org, truck);
    const insert = (lines: unknown, columns = '', values = '') =>
      directly(
        org, org.boss,
        `INSERT INTO decision.decision_option (tenant_id, case_id, kind, summary, consequences, added_by, cost_lines${columns})
         VALUES ($1, $2, 'ACT', 'Option', 'Suite', $3, $4${values}) RETURNING estimated_cost, net_cost, cost_lines`,
        [org.tenant, caseId, org.boss.id, JSON.stringify(lines)],
      );
    for (const lines of [
      {}, [], [{ kind: 'STOP' }], [{ kind: 'STOP', days: 3 }], [{ kind: 'STOP', days: '-1' }], [{ kind: 'AUTRE' }], ['STOP'], [null],
      [stopped('1'), { kind: 'EXPENSE', label: 'Pièces' }], [stopped('1'), { kind: 'EXPENSE', label: ' ', amount: '1' }], [stopped('1'), { kind: 'EXPENSE', label: 'Pièces', amount: 1 }],
      [stopped('1'), { kind: 'EXPENSE', label: 'Pièces', amount: '-1' }], [stopped('1'), { kind: 'EXPENSE', label: 'Pièces', amount: 'NaN' }],
      [stopped('1'), ...Array.from({ length: listLimits.optionCosts }, () => spending('Pièces', '1'))], [stopped('1'), spending('P'.repeat(textLimits.title + 1), '1')],
    ]) expect(await refusal(() => insert(lines)), JSON.stringify(lines)).toBe('decision_option_lines');
    expect(await insert([{ ...stopped('2'), amount: '1', daily: { amount: '1', currency: 'DZD' } }, spending('Rien', '0')])).toMatchObject([{ estimated_cost: '0.00', net_cost: '20000.00' }]);
    // Les plus grandes saisies que l'écran et l'API laissent passer, la base les prend aussi.
    expect(await insert([stopped('1'), ...Array.from({ length: listLimits.optionCosts - 1 }, () => spending('P'.repeat(textLimits.title), '1'))])).toHaveLength(1);
    expect(await refusal(() => insert([stopped('2')], ', net_cost', ', 1'))).toBe('42501');
    expect(await refusal(() => insert([stopped('2')], ', subject_stopped', ', false'))).toBe('42501');
  });
});

describe('droits et corrections', () => {
  it('le chef d’atelier chiffre une option sans lire le coût d’une journée d’arrêt ni le total qui en dépend', async () => {
    const org = await company();
    const truck = await truckOf(org);
    await rate(org, { classId: truck.classId }, '10000');
    const workshop = await memberWith(org.tenant, 'WORKSHOP_MANAGER', org.site);
    const caseId = await caseOn(org, truck);
    await add(org, caseId, { course: 'REPAIR', costs: [spending('Pièces', '1000'), stopped('3')] }, workshop);
    await add(org, caseId, { course: 'POSTPONE', costs: [spending('Location', '700'), stopped('0')] }, workshop);
    const seen = await read(org, caseId, workshop);
    expect(seen.options[0]).toMatchObject({
      estimatedCost: '1000.00', currency: 'DZD',
      costs: { hidden: true, net: null, lines: [{ label: 'Pièces', amount: '1000.00' }, { days: '3', amount: null, daily: { state: 'HIDDEN' } }] },
    });
    // Zéro journée : rien à masquer.
    expect(seen.options[1]).toMatchObject({ estimatedCost: '700.00', costs: { hidden: false, net: '700.00' } });
    expect(seen.subjectNow).toEqual({ stoppedSince: null, daily: { state: 'HIDDEN' } });
    expect(JSON.stringify(seen)).not.toContain('10000');
    expect(JSON.stringify(seen)).not.toContain('31000');
    expect((await read(org, caseId)).options[0]).toMatchObject({ estimatedCost: '1000.00', costs: { net: '31000.00', hidden: false } });
  });

  it('une option corrigée reste au dossier, ne compte plus pour soumettre et ne se choisit plus', async () => {
    const org = await company();
    const caseId = await caseOn(org, await truckOf(org));
    await add(org, caseId, { course: 'REPAIR' });
    const { id: wrong } = await lastOption(org, caseId);
    await add(org, caseId, { kind: 'DO_NOTHING' });
    // Corrigée par « ne rien faire » : il ne reste plus d'option d'agir.
    await add(org, caseId, { kind: 'DO_NOTHING', replacesId: wrong });
    expect((await read(org, caseId)).missing).toEqual(['OPTION']);
    const nothing = (await read(org, caseId)).options.filter(({ kind }) => kind === 'DO_NOTHING');
    await add(org, caseId, { kind: 'INSPECT', replacesId: nothing[0]?.id ?? null });
    await add(org, caseId, { kind: 'INSPECT', replacesId: nothing[1]?.id ?? null });
    expect((await read(org, caseId)).missing).toEqual(['DO_NOTHING']);
    await add(org, caseId, { kind: 'DO_NOTHING', costs: [stopped('0')] });
    expect(await refusal(() => add(org, caseId, { course: 'REPAIR', replacesId: wrong }))).toBe('decision.option_replaced');
    await add(org, caseId, { kind: 'INSPECT' });
    const { id: second } = await lastOption(org, caseId);
    await add(org, caseId, { kind: 'INSPECT', replacesId: second });
    const { options, missing } = await read(org, caseId);
    expect(missing).toEqual([]);
    expect(options.find(({ id }) => id === second)?.replacedBy).toBe(options.at(-1)?.id);
    await as(org, org.boss, (t, caller) => moveCase(t, caller, caseId, { to: 'PREPARED', reliability: 'LOW', ...strength }));
    const { version } = await read(org, caseId);
    const manager = await memberWith(org.tenant, 'EXECUTIVE');
    const choose = (optionId: DecisionOptionId) =>
      refusal(() => as(org, manager, (t, caller) => decideCase(t, caller, caseId, {
        kind: 'CHOICE', optionId, caseVersion: version, reason: 'Motif', expectedEffect: 'Effet', reviewOn: dayIn(30), baseline, action: firstAction(org.boss.id),
      })));
    expect(await choose(second)).toBe('decision.option_replaced');
    expect(await choose(options.at(-1)?.id as DecisionOptionId)).toBe('accepté');
    const { rows } = await admin.query<{ inputs: { format: string; versions: unknown; options: Record<string, unknown>[] } }>('SELECT inputs FROM decision.decision WHERE case_id = $1', [caseId]);
    expect(rows[0]?.inputs).toMatchObject({ format: 'case_inputs/7', versions: { calculations: [{ id: 'OPTION_COST', version: 1 }] } });
    expect(rows[0]?.inputs.options.at(-1)).toMatchObject({ kind: 'INSPECT', course: null, replacesId: second, costLines: null, netCost: null, subjectStopped: false });
  });

  it('une option d’un autre dossier ou d’un autre client ne se corrige pas d’ici', async () => {
    const [org, other] = [await company(), await company()];
    const truck = await truckOf(org);
    const caseId = await caseOn(org, truck);
    for (const from of [org, other]) {
      const elsewhere = await caseOn(from, null);
      await add(from, elsewhere, { course: 'REPAIR' });
      const { id } = await lastOption(from, elsewhere);
      expect(await refusal(() => add(org, caseId, { replacesId: id }))).toBe('decision.option_replaced');
    }
    expect(await refusal(() => read(other, caseId))).not.toBe('accepté');
    // Le coût d'une journée d'arrêt d'un autre client ne se lit pas par la fonction de la base.
    await rate(org, { classId: truck.classId }, '10000');
    const daily = (from: Company) => directly(from, from.boss, 'SELECT decision.daily_stop_cost($1, $2, current_date) AS daily', [org.tenant, truck.id]);
    expect(await daily(org)).toMatchObject([{ daily: { amount: '10000' } }]);
    expect(await daily(other)).toEqual([{ daily: null }]);
  });

  it('le plafond compare la dépense à engager : une reprise ne le contourne pas', async () => {
    const org = await company();
    // Un dossier garde les plafonds du jour où il s'ouvre.
    await as(org, org.boss, (t, caller) => setApprovalLimits(t, caller, { limits: [{ role: 'TENANT_ADMIN', amount: null }, { role: 'EXECUTIVE', amount: '500' }, { role: 'FLEET_MANAGER', amount: '100' }] }));
    const place = await caseOn(org, null);
    const manager = await memberWith(org.tenant, 'EXECUTIVE');
    await add(org, place, { kind: 'INSPECT', costs: [spending('Bureau neuf', '900'), back('Ancien bureau', '850')] });
    await add(org, place, { kind: 'INSPECT', costs: [spending('Peinture', '100')] });
    await add(org, place, { kind: 'INSPECT', costs: [back('Ancien bureau', '850')] });
    await add(org, place, { kind: 'DO_NOTHING' });
    await as(org, org.boss, (t, caller) => moveCase(t, caller, place, { to: 'PREPARED', reliability: 'LOW', ...strength }));
    const { version, options } = await read(org, place);
    const choose = (index: number) => refusal(() => as(org, manager, (t, caller) => decideCase(t, caller, place, {
      kind: 'CHOICE', optionId: options[index]?.id as DecisionOptionId, caseVersion: version, reason: 'Motif', expectedEffect: 'Effet', reviewOn: dayIn(30), baseline, action: firstAction(org.boss.id),
    })));
    expect(await choose(0)).toBe('decision.over_limit');
    // Une dépense oubliée n'est pas une dépense nulle.
    expect(await choose(2)).toBe('decision.cost_unknown');
    expect(await choose(1)).toBe('accepté');
  });
});

describe('coût réel à la revue', () => {
  it('compte les dépenses, les arrêts depuis la décision et ce qui est déclaré, puis l’écart avec le coût prévu', async () => {
    const org = await company();
    const truck = await truckOf(org);
    await rate(org, { classId: truck.classId }, '10000');
    const caseId = await decided(org, truck, [spending('Pièces', '100000'), back('Vieille boîte', '20000'), stopped('4')]);
    const bill = await spend(org, truck, '130000.50', dayIn(-10));
    // Commencé dix jours avant la décision : seuls les cinq jours d'après comptent.
    const long = await stop(org, truck, ago(40), ago(25));
    const planned = await stop(org, truck, ago(9), ago(8), ago(8));
    await stop(org, truck, ago(60), ago(50));
    const choices = await as(org, org.boss, (t, caller) => listCostChoices(t, caller, caseId, { limit: 50 }));
    expect(choices).toMatchObject({ truncated: false, readable: { expenses: true, stops: true }, expenses: [{ id: bill, amount: '130000.5', category: 'Pièces', proof: false }] });
    expect(choices.stops.map(({ downtimeId, days, amount }) => [downtimeId, days, amount])).toEqual([[planned, '1.00', '10000.00'], [long, '5.00', expect.stringMatching(/^(50000\.\d\d|49999\.\d\d)$/)]]);
    await review(org, caseId, { complete: true, lines: [expense(bill), downtime(planned), declared('Dépannage', '4999.50'), declared('Vieille boîte', '15000', true)] });
    // 130 000,50 + 10 000 + 4 999,50 − 15 000 = 130 000 ; prévu 100 000 + 40 000 − 20 000 = 120 000.
    const cost = await actual(org, caseId);
    expect(cost).toMatchObject({ state: 'READ', complete: true, total: '130000.00', currency: 'DZD', expected: '120000.00', gap: '10000.00', gapPercent: '8.3', gapBlocked: null });
    expect(cost?.state === 'READ' && cost.lines).toMatchObject([
      { kind: 'EXPENSE', expenseId: bill, spentOn: dayIn(-10), category: 'Pièces', amount: '130000.5', cancelled: false },
      { kind: 'STOP', downtimeId: planned, ongoing: false, planned: true, days: '1.00', amount: '10000.00' },
      { kind: 'DECLARED', recovered: false, label: 'Dépannage', amount: '4999.50' },
      { kind: 'DECLARED', recovered: true, label: 'Vieille boîte', amount: '15000.00' },
    ]);
    const { costs } = await as(org, org.boss, (t, caller) => listFollowUp(t, caller, { limit: 50 }));
    expect(costs).toMatchObject([{ actual: '130000.00', expected: '120000.00', gap: '10000.00', gapPercent: '8.3', currency: 'DZD', case: { id: caseId } }]);
  });

  it('pas d’écart quand il manque des lignes, quand un arrêt n’a pas de coût ou quand rien n’était prévu', async () => {
    const org = await company();
    const truck = await truckOf(org);
    const partial = await decided(org, truck, [spending('Pièces', '1000'), stopped('0')]);
    await review(org, partial, { complete: false, lines: [declared('Pièces', '400')] });
    expect(await actual(org, partial)).toMatchObject({ complete: false, total: '400.00', expected: '1000.00', gap: null, gapPercent: null, gapBlocked: 'PARTIAL' });
    const unset = await decided(org, truck, [spending('Pièces', '1000'), stopped('0')]);
    await review(org, unset, { complete: true, lines: [downtime(await stop(org, truck, ago(3), ago(2)))] });
    expect(await actual(org, unset)).toMatchObject({ total: null, expected: '1000.00', currency: 'DZD', gap: null, gapBlocked: 'UNKNOWN', lines: [{ days: '1.00', amount: null }] });
    const unknown = await decided(org, null, null);
    await review(org, unknown, { complete: true, lines: [] });
    // Tout est relevé et rien n'a été dépensé : zéro est ici un fait dit, pas une absence.
    expect(await actual(org, unknown)).toMatchObject({ total: '0.00', expected: null, gap: null });
    const whole = await decided(org, null, null, '0');
    await review(org, whole, { complete: true, lines: [declared('Imprévu', '50')] });
    expect(await actual(org, whole)).toMatchObject({ expected: '0.00', gap: '50.00', gapPercent: null });
    const silent = await decided(org, null, null, '10');
    await review(org, silent, null);
    expect(await actual(org, silent)).toEqual({ state: 'UNSAID' });
    const { costs } = await as(org, org.boss, (t, caller) => listFollowUp(t, caller, { limit: 50 }));
    expect(costs.map((one) => one.case.id)).toEqual([whole]);
  });

  it('refuse un enregistrement d’avant, d’ailleurs, annulé ou compté deux fois', async () => {
    const [org, other] = [await company(), await company()];
    const [truck, neighbour] = [await truckOf(org), await truckOf(org)];
    const caseId = await decided(org, truck, null);
    const good = await spend(org, truck, '10');
    const cancelled = await spend(org, truck, '20');
    await as(org, org.boss, (t, caller) => cancelExpense(t, caller, cancelled, 'Doublon'));
    const foreign = await truckOf(other);
    const lines: Record<string, ActualCostRequest['lines']> = {
      avant: [expense(await spend(org, truck, '30', dayIn(-40)))],
      annulée: [expense(cancelled)],
      ailleurs: [expense(await spend(org, neighbour, '40'))],
      autreClient: [expense(await spend(other, foreign, '50'))],
      double: [expense(good), expense(good)],
      arrêtAvant: [downtime(await stop(org, truck, ago(50), ago(45)))],
      arrêtAilleurs: [downtime(await stop(org, neighbour, ago(5), ago(4)))],
      arrêtAutreClient: [downtime(await stop(other, foreign, ago(5), ago(4)))],
    };
    for (const [name, cited] of Object.entries(lines)) expect(await refusal(() => review(org, caseId, { complete: false, lines: cited })), name).toBe('decision.cost_record');
    // La base seule tient les mêmes règles.
    const direct = (cited: unknown, state?: string | null) => directOutcome(org, caseId, cited, state);
    for (const [name, cited] of Object.entries(lines)) expect(await direct(cited), name).toBe('outcome_cost_record');
    // Le même enregistrement écrit autrement reste le même.
    const halt = await stop(org, truck, ago(5), ago(4));
    expect(await direct([expense(good), expense(`{${good}}` as ExpenseId)])).toBe('outcome_cost_record');
    expect(await direct([downtime(halt), { ...downtime(halt), expenseId: 'x' }])).toBe('outcome_cost_record');
    const many = (count: number, label = 'Pièces') => Array.from({ length: count }, () => ({ kind: 'EXPENSE', label, amount: '1' }));
    expect(await direct(many(listLimits.reviewCosts + 1))).toBe('outcome_cost_lines');
    expect(await direct(many(1, 'P'.repeat(textLimits.title + 1)))).toBe('outcome_cost_lines');
    expect(await direct([{ kind: 'EXPENSE', label: 'Pièces', amount: null }])).toBe('outcome_cost_lines');
    expect(await direct([{ kind: 'RECOVERY', label: '', amount: '1' }])).toBe('outcome_cost_lines');
    expect(await direct([], null)).toBe('outcome_cost_said');
    expect(await direct(many(listLimits.reviewCosts, 'P'.repeat(textLimits.title)))).toBe('accepté');
  });

  it('qui ne lit pas le coût d’un arrêt ne lit pas le coût réel qui le contient', async () => {
    const org = await company();
    const truck = await truckOf(org);
    await rate(org, { classId: truck.classId }, '10000');
    const workshop = await memberWith(org.tenant, 'WORKSHOP_MANAGER', org.site);
    const caseId = await decided(org, truck, [spending('Pièces', '1000'), stopped('1')]);
    const halt = await stop(org, truck, ago(3), ago(2));
    await review(org, caseId, { complete: true, lines: [downtime(halt)] });
    expect(await actual(org, caseId, workshop)).toEqual({ state: 'HIDDEN' });
    expect((await as(org, workshop, (t, caller) => listFollowUp(t, caller, { limit: 50 }))).costs).toEqual([]);
    expect((await as(org, org.boss, (t, caller) => listFollowUp(t, caller, { limit: 50 }))).costs).toHaveLength(1);
  });

  it('qui ne lit pas les dépenses d’un lieu ne lit pas le coût réel qui en cite une', async () => {
    const org = await company();
    const workshop = await memberWith(org.tenant, 'WORKSHOP_MANAGER', org.site);
    const caseId = await decided(org, null, [spending('Peinture', '1000')]);
    await review(org, caseId, { complete: true, lines: [declared('Peinture', '900')] });
    expect(await actual(org, caseId, workshop)).toMatchObject({ state: 'READ', total: '900.00' });
    // Un lieu n'a pas de journée d'arrêt : seule la dépense citée se masque.
    const second = await decided(org, null, [spending('Peinture', '1000')]);
    await review(org, second, { complete: true, lines: [expense(await spend(org, null, '1100'))] });
    expect(await actual(org, second)).toMatchObject({ total: '1100.00', gap: '100.00', lines: [{ category: 'Pièces', amount: '1100' }] });
    expect(await actual(org, second, workshop)).toEqual({ state: 'HIDDEN' });
    const seenBy = async (member: Member) => (await as(org, member, (t, caller) => listFollowUp(t, caller, { limit: 50 }))).costs.map((one) => one.case.id);
    expect(await seenBy(workshop)).toEqual([caseId]);
    expect(await seenBy(org.boss)).toEqual([second, caseId]);
  });

  it('qui ne lit pas tout ne compte pas ce qu’il ne lit pas, et ne dit pas le relevé complet', async () => {
    const org = await company();
    const truck = await truckOf(org);
    await rate(org, { classId: truck.classId }, '10000');
    const caseId = await decided(org, truck, [spending('Pièces', '1000'), stopped('1')]);
    const halt = await stop(org, truck, ago(3), ago(2));
    const bill = await spend(org, truck, '900');
    // Aucun rôle de départ ne revoit une décision sans lire ses coûts : le module tient la règle pour un rôle qui le ferait.
    const without = <T,>(permission: string, work: (t: TenantTransaction, caller: Caller) => Promise<T>) =>
      as(org, org.boss, (t, all) => {
        const caller: Caller = all;
        return work(t, {
          ...caller,
          can: (asked, node) => (asked === permission ? Promise.resolve(false) : caller.can(asked, node)),
          visibleNodes: (asked) => (asked === permission ? sql<OrgNodeId>`(SELECT NULL::uuid WHERE false)` : caller.visibleNodes(asked)),
        });
      });
    const listed = (permission: string) => without(permission, (t, caller) => listCostChoices(t, caller, caseId, { limit: 50 }));
    expect(await listed('downtime_cost.read')).toMatchObject({ readable: { expenses: true, stops: false }, expenses: [{ id: bill }], stops: [] });
    expect(await listed('expense.read')).toMatchObject({ readable: { expenses: false, stops: true }, expenses: [], stops: [{ downtimeId: halt }] });
    const tries = (permission: string, costs: ActualCostRequest) =>
      refusal(() => without(permission, (t, caller) => recordOutcome(t, caller, caseId, { result: 'CONFIRMED', observation: 'Il roule', resultId: null, nextReviewOn: dayIn(5), costs })));
    expect(await tries('downtime_cost.read', { complete: false, lines: [downtime(halt)] })).toBe('refusé');
    expect(await tries('expense.read', { complete: false, lines: [expense(bill)] })).toBe('decision.cost_record');
    for (const permission of ['downtime_cost.read', 'expense.read']) expect(await tries(permission, { complete: true, lines: [] }), permission).toBe('refusé');
    expect(await tries('downtime_cost.read', { complete: false, lines: [expense(bill)] })).toBe('accepté');
  });

  it('une dépense annulée après la revue se dit, retire l’écart, et le relevé suivant peut se refaire sans elle', async () => {
    const org = await company();
    const caseId = await decided(org, null, [spending('Peinture', '1000')]);
    const [bill, twin] = [await spend(org, null, '1000'), await spend(org, null, '1500')];
    await reviewThenWait(org, caseId, { complete: true, lines: [expense(bill), expense(twin)] });
    const listed = async () => (await as(org, org.boss, (t, caller) => listFollowUp(t, caller, { limit: 50 }))).costs.map(({ gap }) => gap);
    expect(await listed()).toEqual(['1500.00']);
    await as(org, org.boss, (t, caller) => cancelExpense(t, caller, twin, 'Doublon'));
    expect(await actual(org, caseId)).toMatchObject({ total: '2500.00', gap: null, gapPercent: null, gapBlocked: 'CANCELLED', lines: [{ cancelled: false }, { cancelled: true }] });
    expect(await listed()).toEqual([]);
    await reviewThenWait(org, caseId, { complete: true, lines: [expense(bill)] });
    expect(await actual(org, caseId)).toMatchObject({ gap: '0.00', gapBlocked: null });
    // Un relevé incomplet ne remplace pas, dans la liste, le dernier relevé complet.
    await review(org, caseId, { complete: false, lines: [] });
    expect(await listed()).toEqual(['0.00']);
  });

  it('un coût prévu d’un bloc ne se compare pas à un relevé qui compte des arrêts', async () => {
    const org = await company();
    const truck = await truckOf(org);
    await rate(org, { classId: truck.classId }, '10000');
    const caseId = await decided(org, truck, null, '1000');
    await reviewThenWait(org, caseId, { complete: true, lines: [declared('Pièces', '1000')] });
    expect(await actual(org, caseId)).toMatchObject({ expected: '1000.00', gap: '0.00' });
    await review(org, caseId, { complete: true, lines: [declared('Pièces', '1000'), downtime(await stop(org, truck, ago(3), ago(2)))] });
    expect(await actual(org, caseId)).toMatchObject({ total: '11000.00', expected: '1000.00', gap: null, gapBlocked: 'STOPS_NOT_PLANNED' });
  });

  it('une dépense ou un arrêt dans une autre devise ne s’additionne pas', async () => {
    const org = await company();
    const truck = await truckOf(org);
    await rate(org, { assetCode: truck.code }, '80', '2026-01-01', 'EUR');
    const [halt, bill] = [await stop(org, truck, ago(3), ago(2)), await spend(org, truck, '50', dayIn(0), 'EUR')];
    for (const line of [downtime(halt), expense(bill)]) {
      const caseId = await decided(org, truck, [spending('Pièces', '1000'), stopped('0')]);
      await review(org, caseId, { complete: true, lines: [declared('Pièces', '10'), line] });
      expect(await actual(org, caseId), line.kind).toMatchObject({ total: null, expected: '1000.00', gap: null, gapBlocked: 'UNKNOWN', lines: [{}, { currency: 'EUR' }] });
    }
    // Le coût change de devise pendant l'arrêt : les journées se comptent, le montant n'existe pas.
    const [from, to] = [new Date('2026-10-10T11:00:00Z'), new Date('2026-10-15T11:00:00Z')];
    await rate(org, { assetCode: truck.code }, '10000', '2026-10-12');
    expect(await directly(org, org.boss, 'SELECT days::text, amount::text, currency FROM decision.stop_cost($1, $2, $3, $4)', [org.tenant, truck.id, from, to])).toEqual([
      { days: '5.00', amount: null, currency: null },
    ]);
  });

  it('un contrat, sans équipement : le relevé compte les dépenses qui portent son code, et elles seules', async () => {
    const org = await company();
    const contractOf = (contract: string) =>
      as(org, org.boss, async (t, caller) => {
        const party = `CL-${contract}`;
        await createThirdParty(t, caller, { code: party, name: 'Société Fictive', customer: true, supplier: false, legalNature: 'COMPANY' });
        return createContract(t, caller, {
          code: contract, kind: 'CONTRACT', title: 'Transport de matériaux', nodeId: org.site, party: { side: 'CUSTOMER', code: party },
          startsOn: '2026-01-01', endsOn: '2027-12-31', agreedAmount: null, currency: null, signedOn: null, documentRef: null,
        });
      });
    const [mine, other] = [code('CT'), code('CT')];
    const contractId = await contractOf(mine);
    await contractOf(other);
    const caseId = await decided(org, { contractId }, [spending('Renfort', '1000')]);
    const [good, elsewhere, none] = [
      await spend(org, null, '1200', dayIn(0), null, mine), await spend(org, null, '70', dayIn(0), null, other), await spend(org, null, '80'),
    ];
    const { expenses, stops } = await as(org, org.boss, (t, caller) => listCostChoices(t, caller, caseId, { limit: 50 }));
    expect([expenses.map(({ id }) => id), stops]).toEqual([[good], []]);
    for (const wrong of [elsewhere, none]) {
      expect(await refusal(() => review(org, caseId, { complete: true, lines: [expense(wrong)] }))).toBe('decision.cost_record');
      expect(await directOutcome(org, caseId, [expense(wrong)])).toBe('outcome_cost_record');
    }
    await review(org, caseId, { complete: true, lines: [expense(good)] });
    expect(await actual(org, caseId)).toMatchObject({ total: '1200.00', expected: '1000.00', gap: '200.00', gapPercent: '20.0' });
  });

  it('pendant qu’une revue cite une dépense, personne ne l’annule', async () => {
    const org = await company();
    const caseId = await decided(org, null, null, '1000');
    const bill = await spend(org, null, '1000');
    const locked = await as(org, org.boss, async (t, caller) => {
      await recordOutcome(t, caller, caseId, { result: 'CONFIRMED', observation: 'Vu', resultId: null, nextReviewOn: null, costs: { complete: true, lines: [expense(bill)] } });
      return refusal(() => admin.query('SELECT 1 FROM assets.expense WHERE id = $1 FOR UPDATE NOWAIT', [bill]));
    });
    expect(locked).toBe('55P03');
  });

  it('un arrêt à cheval sur un changement de coût vaut ce que dit le calcul des jours d’arrêt', async () => {
    const org = await company();
    const truck = await truckOf(org);
    await rate(org, { classId: truck.classId }, '10000');
    await rate(org, { classId: truck.classId }, '16000', '2026-10-12');
    await rate(org, { assetCode: truck.code }, '20000.50', '2026-10-14');
    // Minuit à Alger est 23 h UTC la veille : du 10 octobre à midi au 15 octobre à midi.
    const [from, to] = [new Date('2026-10-10T11:00:00Z'), new Date('2026-10-15T11:00:00Z')];
    await history("UPDATE assets.asset SET lifecycle = 'ACTIVE', activated_at = '2026-08-01' WHERE id = $1", [truck.id]);
    await stop(org, truck, from, to);
    const [cost] = await directly(org, org.boss, 'SELECT days::text, amount::text, currency FROM decision.stop_cost($1, $2, $3, $4)', [org.tenant, truck.id, from, to]);
    // 1,5 × 10 000 + 2 × 16 000 + 1,5 × 20 000,50.
    expect(cost).toEqual({ days: '5.00', amount: '77000.75', currency: 'DZD' });
    const report = await as(org, org.boss, async (t, caller) => {
      const period = { from: new Date('2026-09-30T23:00:00Z'), to: new Date('2026-10-31T23:00:00Z') };
      const tracked = await listTracking(t, caller, { from: period.from, until: period.to });
      await availabilityOf(t, caller, { ...period, tracked });
      return downtimeCostsOf(t, caller, { ...period, tracked });
    });
    expect(report.total.costs).toEqual([{ currency: 'DZD', amount: '77000.75' }]);
  });
});
