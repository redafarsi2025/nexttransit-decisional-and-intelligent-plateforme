// De la décision au résultat (§13.5, §14.13) : l'action, son responsable, sa preuve ; puis, à la date de revue, ce qu'il
// en est vraiment. « Action faite » et « résultat confirmé » sont deux faits à part. Les dates, les preuves admises, la
// comparaison au même indicateur et l'ordre des étapes sont tenus par la base ; le module contrôle les droits, traduit
// les refus, écrit les événements et inscrit au carnet la lecture des noms.
import { listLimits, textLimits, ongoing, type ActionProofsResponse, type ActualCostChoicesResponse, type ActualCostRequest, type FollowUp, type FollowUpResponse, type FollowUpShow, type HomeCardOf, type IndicatorCode, type IndicatorMeter, type RuleFinding } from '@nexttransit/contracts';
import {
  activeTenant,
  recordProcessing,
  sql,
  tenantTimeZone,
  type ActionProofKind,
  type OutcomeResult,
  type RawBuilder,
  type TenantTransaction,
} from '@nexttransit/database';
import {
  AccessDenied,
  type AttachmentId,
  type ContractId,
  type DecisionActionId,
  type DecisionCaseId,
  type DecisionId,
  type ExpenseId,
  type KpiResultId,
  type MembershipId,
  type WorkOrderId,
} from '@nexttransit/domain';
import { actualCosts, comparable, costChoices, costsReadable, dayOf, demandCosts, provingExpenses, type ActualCosts } from './actual-costs.js';
import { memberJson } from './alerts.js';
import { refuse, translated, type Caller, type Reader } from './caller.js';
import { allowed, caseSubject, forChange, lockCase, ownerPermissions, readableCase } from './case-access.js';
import { recordDecisionEvent } from './outbox.js';
import type { Target } from './places.js';
import { paragraph, reason, textLine } from './values.js';

/**
 * Chaque choix et sa suite : prochaine revue (NULL : suivi clos), dernier résultat, actions ouvertes et faites. L'étape se
 * lit d'ici, la même pour un dossier, la liste et les règles.
 */
const followed = sql`(
  SELECT d.tenant_id, d.case_id, d.id AS decision_id, d.decided_by, d.decided_at, last.result,
    CASE WHEN last.position IS NULL THEN d.review_on ELSE last.next_review_on END AS review_on,
    CASE WHEN last.position IS NOT NULL AND last.next_review_on IS NULL THEN 'CLOSED' WHEN acts.open THEN 'IN_ACTION'
      WHEN o.kind <> 'DO_NOTHING' AND NOT acts.done THEN 'TO_PLAN' ELSE 'TO_REVIEW' END AS stage
  FROM decision.decision d
  JOIN decision.decision_option o ON o.tenant_id = d.tenant_id AND o.id = d.option_id
  LEFT JOIN LATERAL (SELECT r.position, r.result, r.next_review_on FROM decision.outcome r
    WHERE r.tenant_id = d.tenant_id AND r.decision_id = d.id ORDER BY r.position DESC LIMIT 1) last ON true
  CROSS JOIN LATERAL (SELECT coalesce(bool_or(a.status = 'OPEN'), false) AS open, coalesce(bool_or(a.status = 'DONE'), false) AS done
    FROM decision.action a WHERE a.tenant_id = d.tenant_id AND a.decision_id = d.id) acts
  WHERE d.kind = 'CHOICE')`;

export interface NewAction {
  summary: string;
  ownerId: MembershipId;
  /** Dernier jour, « AAAA-MM-JJ », au calendrier du client. */
  dueOn: string;
}

/** Écrit une action d'une décision ; son responsable doit pouvoir la faire et lire le dossier. */
export async function insertAction(
  transaction: TenantTransaction,
  caller: Caller,
  target: Target,
  { caseId, decisionId }: { caseId: DecisionCaseId; decisionId: DecisionId },
  { summary, ownerId, dueOn }: NewAction,
): Promise<void> {
  if (!(await caller.membersWith(ownerPermissions(target), target.site)).includes(ownerId)) refuse('decision.action_owner');
  await translated(() =>
    transaction
      .insertInto('decision.action')
      .values({
        tenant_id: activeTenant,
        case_id: caseId,
        decision_id: decisionId,
        summary: textLine(summary, textLimits.title),
        owner_id: ownerId,
        due_on: dueOn,
        planned_by: caller.membershipId,
      })
      .execute(),
  );
  await collected(transaction, [ownerId]);
}

/** Qui répond, qui a dit quoi : une donnée personnelle (D-08), sa collecte s'inscrit au carnet. */
const collected = (transaction: TenantTransaction, subjectIds: MembershipId[]) =>
  recordProcessing(transaction, { operation: 'COLLECT', purpose: 'decision_record', subjectType: 'membership', subjectIds });

/** Le choix d'un dossier décidé ; il n'y en a qu'un. */
async function choiceOf(transaction: TenantTransaction, caseId: DecisionCaseId): Promise<{ id: DecisionId; baseline: string | null }> {
  const choice = await transaction
    .selectFrom('decision.decision')
    .select(['id', 'baseline_item_id as baseline'])
    .where('case_id', '=', caseId)
    .where('kind', '=', 'CHOICE')
    .executeTakeFirst();
  if (!choice) refuse('decision.not_decided');
  return choice;
}

/** Prévoit une autre action d'un dossier décidé (`decision_case.prepare` ou `decision_case.decide`). */
export async function planAction(transaction: TenantTransaction, caller: Caller, caseId: DecisionCaseId, action: NewAction): Promise<void> {
  const { target } = await lockCase(transaction, caseId);
  if (!(await allowed(caller, 'decision_case.prepare', target)) && !(await allowed(caller, 'decision_case.decide', target))) {
    throw new AccessDenied();
  }
  const { id: decisionId } = await choiceOf(transaction, caseId);
  await insertAction(transaction, caller, target, { caseId, decisionId }, action);
}

export type ActionProof =
  | { kind: 'WORK_ORDER'; workOrderId: WorkOrderId }
  | { kind: 'EXPENSE'; expenseId: ExpenseId }
  /** La fiche du contrat du dossier, changée depuis la décision. */
  | { kind: 'CONTRACT'; doneOn: string }
  /** Un fichier joint au dossier depuis la décision. */
  | { kind: 'FILE'; attachmentId: AttachmentId; doneOn: string }
  /** Une déclaration, sans enregistrement : elle se voit comme telle. */
  | { kind: 'STATEMENT'; statement: string; doneOn: string };
export type ActionChange = {
  /** La version de l'action que la personne a lue. */
  version: number;
  note?: string | null;
} & (
  | { to: 'DONE'; proof: ActionProof }
  | { to: 'REASSIGNED'; ownerId: MembershipId }
  | { to: 'RESCHEDULED'; dueOn: string }
  | { to: 'CANCELLED' }
);

/** L'action et son dossier, verrouillé ; refus d'accès si elle n'existe pas chez ce client. */
async function actionForChange(transaction: TenantTransaction, actionId: DecisionActionId) {
  const found = await transaction
    .selectFrom('decision.action')
    .select(['case_id as caseId', 'decision_id as decisionId'])
    .where('id', '=', actionId)
    .executeTakeFirst();
  if (!found) throw new AccessDenied();
  const { target } = await lockCase(transaction, found.caseId);
  // Relue après le verrou : un geste simultané se voit.
  const { owner_id, version } = await transaction
    .selectFrom('decision.action')
    .select(['owner_id', 'version'])
    .where('id', '=', actionId)
    .executeTakeFirstOrThrow();
  return { ...found, target, ownerId: owner_id, version };
}

/**
 * Dit une action faite avec sa preuve (son responsable, ou qui décide), la confie à une autre personne, la repousse ou
 * l'abandonne (qui décide seulement, avec un motif pour les deux derniers).
 */
export async function changeAction(
  transaction: TenantTransaction,
  caller: Caller,
  actionId: DecisionActionId,
  change: ActionChange,
): Promise<void> {
  const { caseId, decisionId, target, ownerId, version } = await actionForChange(transaction, actionId);
  const decides = await allowed(caller, 'decision_case.decide', target);
  const answers = ownerId === caller.membershipId && (await allowed(caller, 'decision_action.execute', target));
  if (!decides && !(change.to === 'DONE' && answers)) throw new AccessDenied();
  if (change.version !== version) refuse('decision.action_changed');
  const note = reason(change.note);
  if (note === null && (change.to === 'RESCHEDULED' || change.to === 'CANCELLED')) refuse('decision.reason_required');
  if (change.to === 'REASSIGNED' && change.ownerId === ownerId) refuse('decision.action_same');
  if (change.to === 'REASSIGNED' && !(await caller.membersWith(ownerPermissions(target), target.site)).includes(change.ownerId)) {
    refuse('decision.action_owner');
  }
  const proof = change.to === 'DONE' ? change.proof : null;
  if (proof !== null) await demandProof(transaction, caller, target, decisionId, proof);
  const { done_on: doneOn } = await translated(() =>
    transaction
      .updateTable('decision.action')
      .set({
        changed_by: caller.membershipId,
        note,
        ...(change.to === 'REASSIGNED' && { owner_id: change.ownerId }),
        ...(change.to === 'RESCHEDULED' && { due_on: change.dueOn }),
        ...(change.to === 'CANCELLED' && { status: 'CANCELLED' as const }),
        ...(proof !== null && {
          status: 'DONE' as const,
          proof_kind: proof.kind,
          work_order_id: proof.kind === 'WORK_ORDER' ? proof.workOrderId : null,
          expense_id: proof.kind === 'EXPENSE' ? proof.expenseId : null,
          contract_id: proof.kind === 'CONTRACT' ? target.contractId : null,
          attachment_id: proof.kind === 'FILE' ? proof.attachmentId : null,
          statement: proof.kind === 'STATEMENT' ? paragraph(proof.statement) : null,
          // Le jour d'un ordre ou d'une dépense vient de l'enregistrement : la base le pose.
          done_on: 'doneOn' in proof ? proof.doneOn : null,
        }),
      })
      .where('id', '=', actionId)
      .returning(sql<string | null>`to_char(done_on, 'YYYY-MM-DD')`.as('done_on'))
      .executeTakeFirstOrThrow(),
  );
  await collected(transaction, change.to === 'REASSIGNED' ? [caller.membershipId, change.ownerId] : [caller.membershipId]);
  if (proof !== null && doneOn !== null) {
    const { rows } = await sql<{ now: Date }>`SELECT statement_timestamp() AS now`.execute(transaction);
    await recordDecisionEvent(transaction, caller, {
      type: 'ActionValidated',
      aggregateType: 'action',
      aggregateId: actionId,
      affairId: caseId,
      version: version + 1,
      payload: { caseId, decisionId, validatedBy: caller.membershipId, doneOn, proof: proof.kind },
      occurredAt: rows[0]?.now ?? new Date(),
      target,
    });
  }
}

/** Les ordres signés depuis la décision, pour ce que vise le dossier, que la personne peut lire ; `provingExpenses` pour les dépenses. */
function provingOrders(reader: Reader, target: Target, decisionId: DecisionId) {
  return sql`maintenance.work_order w JOIN decision.decision d ON d.tenant_id = w.tenant_id AND d.id = ${decisionId}
    JOIN assets.asset s ON s.tenant_id = w.tenant_id AND s.id = w.asset_id
    JOIN org.operational_entity e ON e.tenant_id = s.tenant_id AND e.id = s.entity_id
    WHERE w.status = 'CLOSED' AND w.closed_at >= d.decided_at AND e.org_node_id IN ${reader.visibleNodes('asset.read')}
      AND ${target.assetId !== null ? sql`w.asset_id = ${target.assetId}` : target.contractId !== null ? sql`false` : sql`e.org_node_id IN (SELECT decision.places_under(w.tenant_id, ${target.site}))`}`;
}

/** Une preuve se cite seulement si la personne la lit ; la base vérifie ensuite qu'elle prouve bien l'action. */
async function demandProof(transaction: TenantTransaction, reader: Reader, target: Target, decisionId: DecisionId, proof: ActionProof): Promise<void> {
  if (proof.kind === 'CONTRACT' && target.contractId === null) refuse('decision.action_proof');
  // Un fichier du dossier : qui lit le dossier le lit, et la base vérifie qu'il est bien de ce dossier.
  if (proof.kind !== 'WORK_ORDER' && proof.kind !== 'EXPENSE') return;
  const { rows } = await sql`SELECT FROM ${
    proof.kind === 'WORK_ORDER'
      ? sql`${provingOrders(reader, target, decisionId)} AND w.id = ${proof.workOrderId}`
      : sql`${provingExpenses(reader, target, decisionId)} AND e.id = ${proof.expenseId}`
  }`.execute(transaction);
  if (rows.length === 0) refuse('decision.action_proof');
}

/** Les enregistrements que la personne peut citer pour dire cette action faite, du plus récent au plus ancien. */
export async function listProofs(
  transaction: TenantTransaction,
  caller: Caller,
  actionId: DecisionActionId,
  { limit }: { limit: number },
): Promise<ActionProofsResponse> {
  const { caseId, decisionId, target } = await actionForChange(transaction, actionId);
  if (!(await allowed(caller, 'decision_case.read', target))) throw new AccessDenied();
  const { rows: workOrders } = await sql<ActionProofsResponse['workOrders'][number]>`
    SELECT w.id, w.number, s.internal_code AS "assetCode", ${dayOf(sql`decision.local_day(w.tenant_id, w.closed_at)`)} AS "closedOn"
    FROM ${provingOrders(caller, target, decisionId)} ORDER BY w.closed_at DESC, w.id LIMIT ${limit}`.execute(transaction);
  const { rows: expenses } = await sql<ActionProofsResponse['expenses'][number]>`
    SELECT e.id, ${dayOf(sql`e.spent_on`)} AS "spentOn", (SELECT c.name FROM assets.expense_category c
      WHERE c.tenant_id = e.tenant_id AND c.id = e.category_id) AS category, trim_scale(e.amount)::text AS amount, e.currency
    FROM ${provingExpenses(caller, target, decisionId)} ORDER BY e.spent_on DESC, e.id DESC LIMIT ${limit}`.execute(transaction);
  const pricesHidden = !(await caller.can('expense.read', target.site));
  const { rows: files } = await sql<ActionProofsResponse['files'][number]>`
    SELECT f.id, f.file_name AS "fileName", f.nature, ${dayOf(sql`decision.local_day(f.tenant_id, f.created_at)`)} AS "addedOn"
    FROM evidence.attachment f JOIN decision.decision d ON d.tenant_id = f.tenant_id AND d.id = ${decisionId}
    WHERE f.case_id = ${caseId} AND f.withdrawn_at IS NULL AND f.created_at >= d.decided_at
      AND NOT (${pricesHidden}::boolean AND f.nature IN ('INVOICE', 'QUOTE'))
    ORDER BY f.created_at DESC, f.id DESC LIMIT ${limit}`.execute(transaction);
  const { rows } = await sql<Pick<ActionProofsResponse, 'contractChanged' | 'decidedOn' | 'today'>>`
    SELECT ${dayOf(sql`decision.local_day(d.tenant_id, d.decided_at)`)} AS "decidedOn", ${dayOf(sql`decision.today(d.tenant_id)`)} AS today,
      coalesce((SELECT decision.contract_changed(k, d.inputs -> 'contractNow') FROM commercial.contract k
        WHERE k.tenant_id = d.tenant_id AND k.id = ${target.contractId}), false) AS "contractChanged"
    FROM decision.decision d WHERE d.id = ${decisionId}`.execute(transaction);
  const [dates] = rows;
  if (!dates) throw new AccessDenied();
  return { workOrders, expenses, files, ...dates };
}

/**
 * Le dossier à revoir, verrouillé (`decision_case.decide`), et l'indicateur de sa référence : à recalculer sur le même
 * sujet, dans la même devise et la même unité, avant `recordOutcome`.
 */
export async function reviewTarget(
  transaction: TenantTransaction,
  caller: Caller,
  caseId: DecisionCaseId,
): Promise<{ target: Target; indicator: { code: IndicatorCode; currency: string | null; meter: IndicatorMeter | null } | null }> {
  const { target } = await forChange(transaction, caller, caseId, () => 'decision_case.decide');
  const { baseline } = await choiceOf(transaction, caseId);
  if (baseline === null) return { target, indicator: null };
  const { snapshot } = await transaction
    .selectFrom('decision.case_item')
    .select('snapshot')
    .where('id', '=', baseline)
    .executeTakeFirstOrThrow();
  return {
    target,
    indicator: {
      code: snapshot['code'] as IndicatorCode,
      currency: snapshot['currency'] as string | null,
      meter: snapshot['perUnit'] as IndicatorMeter | null,
    },
  };
}

export interface NewOutcome {
  result: OutcomeResult;
  observation: string;
  /** L'indicateur de référence, recalculé et figé par le registre ; `null` : pas de chiffre. */
  resultId: KpiResultId | null;
  distortions?: string | null;
  lesson?: string | null;
  /** Une autre revue ; `null` : le suivi se clôt. */
  nextReviewOn: string | null;
  /** Le coût réel depuis la décision ; absent ou `null` : pas relevé. */
  costs?: ActualCostRequest | null;
}

/** Ce que la personne qui revoit peut compter dans le coût réel : dépenses et arrêts depuis la décision (`decision_case.decide`). */
export async function listCostChoices(
  transaction: TenantTransaction,
  caller: Caller,
  caseId: DecisionCaseId,
  { limit }: { limit: number },
): Promise<Omit<ActualCostChoicesResponse, 'stops'> & { stops: (Omit<ActualCostChoicesResponse['stops'][number], 'since'> & { since: Date })[] }> {
  const { target } = await forChange(transaction, caller, caseId, () => 'decision_case.decide');
  return costChoices(transaction, caller, target, (await choiceOf(transaction, caseId)).id, limit);
}

/** Dit le résultat d'une décision à sa date de revue (`decision_case.decide`). Il ne se réécrit pas. */
export async function recordOutcome(transaction: TenantTransaction, caller: Caller, caseId: DecisionCaseId, outcome: NewOutcome): Promise<void> {
  const { target } = await forChange(transaction, caller, caseId, () => 'decision_case.decide');
  const { id: decisionId } = await choiceOf(transaction, caseId);
  const costs = outcome.costs ? await demandCosts(transaction, caller, target, decisionId, outcome.costs) : null;
  const text = (value: string | null | undefined, max: number) => (value === null || value === undefined ? null : paragraph(value, max));
  const row = await translated(() =>
    transaction
      .insertInto('decision.outcome')
      .values({
        tenant_id: activeTenant,
        case_id: caseId,
        decision_id: decisionId,
        result: outcome.result,
        observation: paragraph(outcome.observation),
        kpi_result_id: outcome.resultId,
        distortions: text(outcome.distortions, textLimits.text),
        lesson: text(outcome.lesson, textLimits.observation),
        next_review_on: outcome.nextReviewOn,
        reviewed_by: caller.membershipId,
        cost_lines: costs,
        cost_state: outcome.costs ? (outcome.costs.complete ? 'COMPLETE' : 'PARTIAL') : null,
      })
      .returning(['id', 'reviewed_at'])
      .executeTakeFirstOrThrow(),
  );
  await collected(transaction, [caller.membershipId]);
  await recordDecisionEvent(transaction, caller, {
    type: 'OutcomeRecorded',
    aggregateType: 'outcome',
    aggregateId: row.id,
    affairId: caseId,
    payload: { caseId, decisionId, result: outcome.result, reviewedBy: caller.membershipId, nextReviewOn: outcome.nextReviewOn },
    occurredAt: row.reviewed_at,
    target,
  });
}

// ————— Lecture —————

type ReadOutcome = Omit<FollowUp['outcomes'][number], 'measure' | 'reviewedAt' | 'cost'> & {
  cost: ActualCosts;
  /** Le registre le lit avec les droits de ses données : la valeur n'est pas rendue ici. */
  resultId: KpiResultId | null;
  reviewedAt: Date;
};
export type CaseFollowUp = Omit<FollowUp, 'outcomes'> & { outcomes: ReadOutcome[] };
interface ActionRow extends Omit<FollowUp['actions'][number], 'proof'> {
  proof_kind: ActionProofKind | null;
  work_order_id: WorkOrderId | null;
  contract_id: ContractId | null;
  statement: string | null;
  snapshot: Record<string, unknown> | null;
  /** La dépense qui prouve l'action a été annulée depuis ; `null` : la personne ne lit pas les dépenses de son lieu. */
  expense_cancelled: boolean | null;
  /** Le fichier du dossier qui prouve l'action, tel qu'il est aujourd'hui. */
  file: Omit<Extract<NonNullable<FollowUp['actions'][number]['proof']>, { kind: 'FILE' }>, 'kind'> | null;
}

const actionColumns = (reader: Reader) => sql`a.id, a.position, a.summary, ${memberJson(sql`a.owner_id`)} AS owner,
  a.owner_id IS NOT DISTINCT FROM ${reader.self} AS mine, ${dayOf(sql`a.due_on`)} AS "dueOn", a.status,
  a.status = 'OPEN' AND a.due_on < decision.today(a.tenant_id) AS overdue`;

/**
 * La suite d'un dossier que la personne lit déjà, et les membres qu'elle nomme, à inscrire au carnet par l'appelant ;
 * `null` tant qu'aucune option n'est choisie.
 */
export async function readFollowUp(
  transaction: TenantTransaction,
  reader: Reader,
  caseId: DecisionCaseId,
): Promise<{ followUp: CaseFollowUp; members: MembershipId[] } | null> {
  const { rows: stages } = await sql<Omit<CaseFollowUp, 'actions' | 'outcomes'>>`
    SELECT f.stage, ${dayOf(sql`f.review_on`)} AS "reviewOn", coalesce(f.review_on <= decision.today(f.tenant_id), false) AS "reviewDue",
      ${dayOf(sql`greatest(decision.local_day(f.tenant_id, f.decided_at), (SELECT max(a.done_on) FROM decision.action a
        WHERE a.tenant_id = f.tenant_id AND a.decision_id = f.decision_id))`)} AS "measureFrom", ${dayOf(sql`decision.today(f.tenant_id)`)} AS today
    FROM ${followed} f WHERE f.case_id = ${caseId}`.execute(transaction);
  const [stage] = stages;
  if (!stage) return null;
  const { rows: actions } = await sql<ActionRow>`
    SELECT ${actionColumns(reader)}, a.version, ${dayOf(sql`a.done_on`)} AS "doneOn", a.proof_kind, a.work_order_id, a.contract_id,
      a.statement, a.snapshot, (SELECT x.cancelled_at IS NOT NULL FROM assets.expense x WHERE x.tenant_id = a.tenant_id AND x.id = a.expense_id
        AND x.org_node_id IN ${reader.visibleNodes('expense.read')}) AS expense_cancelled,
      (SELECT json_build_object('attachmentId', f.id, 'fileName', f.file_name, 'nature', f.nature, 'withdrawn', f.withdrawn_at IS NOT NULL)
        FROM evidence.attachment f WHERE f.tenant_id = a.tenant_id AND f.id = a.attachment_id) AS file,
      (SELECT json_agg(json_build_object('kind', h.kind, 'at', h.at, 'actor', ${memberJson(sql`h.actor_id`)}, 'note', h.note,
          'owner', ${memberJson(sql`h.owner_id`)}, 'dueOn', ${dayOf(sql`h.due_on`)}) ORDER BY h.id)
        FROM decision.action_event h WHERE h.tenant_id = a.tenant_id AND h.action_id = a.id) AS history
    FROM decision.action a WHERE a.case_id = ${caseId} ORDER BY a.position`.execute(transaction);
  const { rows: outcomes } = await sql<Omit<ReadOutcome, 'cost'>>`
    SELECT r.position, r.result, r.observation, r.kpi_result_id AS "resultId", r.distortions, r.lesson,
      ${dayOf(sql`r.next_review_on`)} AS "nextReviewOn", ${memberJson(sql`r.reviewed_by`)} AS reviewer, r.reviewed_by = d.decided_by AS "byDecider",
      r.reviewed_at AS "reviewedAt"
    FROM decision.outcome r JOIN decision.decision d ON d.tenant_id = r.tenant_id AND d.id = r.decision_id
    WHERE r.case_id = ${caseId} ORDER BY r.position`.execute(transaction);
  const costs = await actualCosts(transaction, reader, caseId);
  const named = [
    ...actions.flatMap(({ owner, history }) => [owner, ...history.flatMap((event) => [event.actor, event.owner])]),
    ...outcomes.map(({ reviewer }) => reviewer),
  ];
  return {
    followUp: {
      ...stage,
      actions: actions.map(({ proof_kind, work_order_id, contract_id, statement, snapshot, expense_cancelled, file, ...action }) => ({
        ...action,
        proof: proofOf({ proof_kind, work_order_id, contract_id, statement, snapshot, expense_cancelled, file }),
      })),
      outcomes: outcomes.map((outcome) => ({ ...outcome, cost: costs.get(outcome.position) ?? { state: 'UNSAID' } })),
    },
    members: named.map(({ membershipId }) => membershipId),
  };
}

function proofOf(row: Pick<ActionRow, 'proof_kind' | 'work_order_id' | 'contract_id' | 'statement' | 'snapshot' | 'expense_cancelled' | 'file'>): FollowUp['actions'][number]['proof'] {
  // Un relevé figé par la base : sa forme dépend du genre de preuve (decision.guard_action).
  const facts = row.snapshot ?? {};
  switch (row.proof_kind) {
    case 'WORK_ORDER':
      return { kind: 'WORK_ORDER', workOrderId: row.work_order_id as WorkOrderId, number: facts['number'] as number };
    case 'EXPENSE':
      return { kind: 'EXPENSE', expense: row.expense_cancelled === null ? null : { ...(facts as { spentOn: string; amount: string; currency: string }), cancelled: row.expense_cancelled } };
    case 'CONTRACT':
      return { kind: 'CONTRACT', contractId: row.contract_id as ContractId, code: facts['code'] as string };
    case 'FILE':
      // La clé étrangère garantit la fiche ; elle reste, même retirée.
      return row.file && { kind: 'FILE', ...row.file };
    case 'STATEMENT':
      return { kind: 'STATEMENT', statement: row.statement ?? '' };
    case null:
      return null;
  }
}

/** Qui peut répondre d'une action de ce dossier, par son nom ; l'appelant inscrit la lecture au carnet. */
export async function ownersFor(
  transaction: TenantTransaction,
  { membersWith }: Pick<Reader, 'membersWith'>,
  target: Target,
): Promise<{ membershipId: MembershipId; name: string }[]> {
  const able = await membersWith(ownerPermissions(target), target.site);
  const { rows } = await sql<{ membershipId: MembershipId; name: string }>`
    SELECT m.membership_id AS "membershipId", m.display_name AS name FROM iam.tenant_member_view m
    WHERE m.status = 'ACTIVE' AND m.membership_id = ANY (${able}::uuid[]) ORDER BY m.display_name, m.membership_id`.execute(transaction);
  return rows;
}

const caseJson = sql`json_build_object('id', c.id, 'number', c.number, 'question', c.question, 'subject', ${caseSubject})`;

/** L'action ouverte « a » que la personne doit faire elle-même, sur un dossier « c » qu'elle lit. */
const awaitedAction = (reader: Reader) => sql<boolean>`(a.status = 'OPEN' AND a.owner_id = ${reader.self}
  AND (decision.case_place(c) IN ${reader.visibleNodes('decision_action.execute')} OR decision.case_place(c) IN ${reader.visibleNodes('decision_case.decide')}))`;
/** La décision suivie « f » dont la revue est arrivée, là où la personne peut la faire : une action encore ouverte l'empêche. */
const awaitedReview = (reader: Reader) => sql<boolean>`(f.stage NOT IN ('CLOSED', 'IN_ACTION') AND f.review_on <= decision.today(f.tenant_id)
  AND decision.case_place(c) IN ${reader.visibleNodes('decision_case.decide')})`;

/** Ce que le suivi des décisions attend de la personne, la date la plus ancienne d'abord : les lignes de `listFollowUp`, sans aucun nom. */
export async function awaitedFollowUp(
  transaction: TenantTransaction,
  reader: Reader,
  { limit }: { limit: number },
): Promise<Omit<HomeCardOf<'FOLLOW_UP'>, 'kind'>> {
  const readable = readableCase(reader);
  const { rows } = await sql<HomeCardOf<'FOLLOW_UP'>['lines'][number] & { actions: number; reviews: number }>`
    SELECT q.kind, q."caseId", q.number, q.text, q.subject, ${dayOf(sql`q.day`)} AS "dueOn", q.day < q.today AS overdue,
      (count(*) FILTER (WHERE q.kind = 'ACTION') OVER ())::integer AS actions, (count(*) FILTER (WHERE q.kind = 'REVIEW') OVER ())::integer AS reviews
    FROM (
      SELECT 'ACTION' AS kind, c.id AS "caseId", c.number, a.summary AS text, ${caseSubject} AS subject, a.due_on AS day, a.position, decision.today(c.tenant_id) AS today
      FROM decision.action a JOIN decision.control_case c ON c.tenant_id = a.tenant_id AND c.id = a.case_id
      WHERE ${awaitedAction(reader)} AND ${readable}
      UNION ALL
      SELECT 'REVIEW', c.id, c.number, c.question, ${caseSubject}, f.review_on, 0, decision.today(c.tenant_id)
      FROM ${followed} f JOIN decision.control_case c ON c.tenant_id = f.tenant_id AND c.id = f.case_id
      WHERE ${awaitedReview(reader)} AND ${readable}
    ) q ORDER BY q.day, q.number, q.kind, q.position LIMIT ${limit}`.execute(transaction);
  return {
    actions: rows[0]?.actions ?? 0,
    reviews: rows[0]?.reviews ?? 0,
    lines: rows.map(({ kind, caseId, number, text, subject, dueOn, overdue }) => ({ kind, caseId, number, text, subject, dueOn, overdue })),
  };
}

/** Le suivi de toutes les décisions que la personne peut lire : ce qui reste à faire, à revoir, et ce qu'on en a appris. */
export async function listFollowUp(
  transaction: TenantTransaction,
  reader: Reader,
  { show = 'all', limit }: { show?: FollowUpShow; limit: number },
): Promise<Row<FollowUpResponse>> {
  const readable = readableCase(reader);
  // Seules les deux listes de gestes se bornent à ce qui attend la personne ; les résultats restent ceux de tous.
  const only = (condition: RawBuilder<boolean>) => (show === 'waiting' ? sql`AND ${condition}` : sql``);
  const { rows: actions } = await sql<FollowUpResponse['actions'][number]>`
    SELECT ${actionColumns(reader)}, ${caseJson} AS case
    FROM decision.action a JOIN decision.control_case c ON c.tenant_id = a.tenant_id AND c.id = a.case_id
    WHERE a.status = 'OPEN' AND ${readable} ${only(awaitedAction(reader))}
    ORDER BY a.owner_id IS NOT DISTINCT FROM ${reader.self} DESC, a.due_on, a.id LIMIT ${limit + 1}`.execute(transaction);
  const { rows: reviews } = await sql<FollowUpResponse['reviews'][number]>`
    SELECT ${caseJson} AS case, f.stage, ${dayOf(sql`f.review_on`)} AS "reviewOn", f.review_on < decision.today(f.tenant_id) AS overdue
    FROM ${followed} f JOIN decision.control_case c ON c.tenant_id = f.tenant_id AND c.id = f.case_id
    WHERE f.stage <> 'CLOSED' AND ${readable} ${only(awaitedReview(reader))} ORDER BY f.review_on, c.number LIMIT ${limit + 1}`.execute(transaction);
  const { rows: results } = await sql<FollowUpResponse['results']>`
    SELECT (count(*) FILTER (WHERE f.result = 'CONFIRMED'))::integer AS confirmed,
      (count(*) FILTER (WHERE f.result = 'NOT_CONFIRMED'))::integer AS "notConfirmed",
      (count(*) FILTER (WHERE f.result = 'NOT_MEASURABLE'))::integer AS "notMeasurable"
    FROM ${followed} f JOIN decision.control_case c ON c.tenant_id = f.tenant_id AND c.id = f.case_id WHERE ${readable}`.execute(transaction);
  const { rows: lessons } = await sql<Row<FollowUpResponse>['lessons'][number]>`
    SELECT ${caseJson} AS case, r.result, r.lesson, r.reviewed_at AS "reviewedAt"
    FROM decision.outcome r JOIN decision.control_case c ON c.tenant_id = r.tenant_id AND c.id = r.case_id
    WHERE r.lesson IS NOT NULL AND ${readable} ORDER BY r.reviewed_at DESC, r.id DESC LIMIT ${listLimits.lessons}`.execute(transaction);
  // Le dernier relevé complet de chaque décision, quand l'option choisie avait un coût prévu dans la même devise.
  const { rows: costs } = await sql<FollowUpResponse['costs'][number]>`
    SELECT ${caseJson} AS case, last.actual, last.currency, last.expected, last.gap, last."gapPercent"
    FROM decision.control_case c CROSS JOIN LATERAL (
      SELECT r.reviewed_at, ${costsReadable(reader)} AS readable, m.* FROM decision.outcome r ${comparable}
      WHERE r.tenant_id = c.tenant_id AND r.case_id = c.id AND r.cost_state = 'COMPLETE'
      ORDER BY r.position DESC LIMIT 1) last
    WHERE last.gap IS NOT NULL AND last.readable AND ${readable} ORDER BY last.reviewed_at DESC, c.number DESC LIMIT ${listLimits.comparedCosts + 1}`.execute(transaction);
  // Des noms affichés : la consultation s'inscrit au carnet (loi 18-07), sauf celle de son propre nom.
  await recordProcessing(transaction, {
    operation: 'READ',
    purpose: 'decision_follow_up',
    subjectType: 'membership',
    subjectIds: [...new Set(actions.slice(0, limit).map(({ owner }) => owner.membershipId))].filter((one) => one !== reader.self),
  });
  return {
    actions: actions.slice(0, limit),
    reviews: reviews.slice(0, limit),
    results: results[0] ?? { confirmed: 0, notConfirmed: 0, notMeasurable: 0 },
    lessons,
    costs: costs.slice(0, listLimits.comparedCosts),
    truncated: { actions: actions.length > limit, reviews: reviews.length > limit, costs: costs.length > listLimits.comparedCosts },
  };
}
/** Les instants sortent en objets Date ; l'API les écrit en ISO. */
type Row<T extends FollowUpResponse> = Omit<T, 'lessons'> & { lessons: (Omit<T['lessons'][number], 'reviewedAt'> & { reviewedAt: Date })[] };

// ————— Règles DC-ACT-01 et DC-OUT-01 (annexe J) —————

interface Late {
  id: string;
  number: number;
  /** Le premier jour de retard. */
  day: string;
  entityId: string | null;
  nodeId: string | null;
  onContract: boolean;
  responsibleId: MembershipId;
}
const lateColumns = sql`c.number, c.org_node_id AS "nodeId", c.contract_id IS NOT NULL AS "onContract", coalesce(
  (SELECT s.entity_id FROM assets.asset s WHERE s.tenant_id = c.tenant_id AND s.id = c.asset_id),
  (SELECT k.entity_id FROM commercial.contract k WHERE k.tenant_id = c.tenant_id AND k.id = c.contract_id)) AS "entityId"`;
const findingOf = ({ id, day, entityId, nodeId, onContract, responsibleId }: Late) => ({
  recordId: id,
  periodKey: ongoing,
  subject: (entityId === null ? { nodeId } : { entityId }) as RuleFinding['subject'],
  ...(onContract && { permissions: ['contract.read'] as const }),
  responsibleId,
  window: { from: day, to: null },
});

/** DC-ACT-01 : une action décidée n'est pas faite, et son dernier jour est passé. */
export async function findOverdueActions(transaction: TenantTransaction): Promise<RuleFinding[]> {
  const timeZone = await tenantTimeZone(transaction);
  const { rows } = await sql<Late & { caseId: DecisionCaseId; position: number; dueOn: string }>`
    SELECT a.id, a.case_id AS "caseId", a.position, ${dayOf(sql`a.due_on`)} AS "dueOn", ${dayOf(sql`a.due_on + 1`)} AS day,
      a.owner_id AS "responsibleId", ${lateColumns}
    FROM decision.action a JOIN decision.control_case c ON c.tenant_id = a.tenant_id AND c.id = a.case_id
    WHERE a.status = 'OPEN' AND a.due_on < (statement_timestamp() AT TIME ZONE ${timeZone}::text)::date ORDER BY a.id`.execute(transaction);
  return rows.map((row) => ({
    ...findingOf(row),
    recordType: 'DECISION_ACTION',
    label: `${String(row.number)}/${String(row.position)}`,
    facts: { kind: 'ACTION_OVERDUE', caseId: row.caseId, number: row.number, position: row.position, dueOn: row.dueOn },
  }));
}

/** DC-OUT-01 : le jour de la revue est passé et personne n'a dit le résultat. */
export async function findOverdueReviews(transaction: TenantTransaction): Promise<RuleFinding[]> {
  const timeZone = await tenantTimeZone(transaction);
  const { rows } = await sql<Late & { reviewOn: string }>`
    SELECT c.id, ${dayOf(sql`f.review_on`)} AS "reviewOn", ${dayOf(sql`f.review_on + 1`)} AS day, f.decided_by AS "responsibleId", ${lateColumns}
    FROM ${followed} f JOIN decision.control_case c ON c.tenant_id = f.tenant_id AND c.id = f.case_id
    WHERE f.review_on < (statement_timestamp() AT TIME ZONE ${timeZone}::text)::date ORDER BY c.id`.execute(transaction);
  return rows.map((row) => ({
    ...findingOf(row),
    recordType: 'DECISION_CASE',
    label: String(row.number),
    facts: { kind: 'REVIEW_OVERDUE', number: row.number, reviewOn: row.reviewOn },
  }));
}
