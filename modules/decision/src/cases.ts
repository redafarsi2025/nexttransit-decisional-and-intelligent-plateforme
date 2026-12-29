// Dossier et décision (§14.9, §14.10, §14.13, annexe D « Dossier de décision »). Le chemin, ce qu'il faut pour
// soumettre, la fiabilité, la séparation des tâches et l'empreinte des données d'entrée sont tenus par la base ; le
// module contrôle les droits, traduit les refus, écrit les événements et inscrit au carnet la lecture des décisions
// des autres (donnée personnelle D-08).
import {
  textLimits,
  type AlertDomain,
  type AlertOutcome,
  type AlertSeverity,
  type AlertStatus,
  type AlertVerdict,
  type DecisionCaseShow,
  type HomeCardOf,
  type OptionCostRequest,
  type OptionCosts,
  type OptionCourseCode,
  type RuleCode,
  type RuleFacts,
} from '@nexttransit/contracts';
import {
  activeTenant,
  recordProcessing,
  sql,
  type ContractKind,
  type DecisionCaseStatus,
  type DecisionKind,
  type DecisionOptionKind,
  type DecisionStrength,
  type DefectSeverity,
  type DefectStatus,
  type DowntimeCause,
  type EvidenceReliability,
  type TenantTransaction,
  type WorkOrderStatus,
} from '@nexttransit/database';
import {
  AccessDenied,
  type AlertId,
  type AssetId,
  type ContractId,
  type DecisionCaseId,
  type DecisionId,
  type DecisionOptionId,
  type DefectId,
  type DowntimeEventId,
  type KpiResultId,
  type MembershipId,
  type OrgNodeId,
  type WorkOrderId,
} from '@nexttransit/domain';
import { readableAlerts } from './alerts.js';
import { refuse, translated, type Caller, type DecisionPermission, type Reader } from './caller.js';
import { allowed, awaitedCase, caseSubject, forChange, instructors, readableCase, targetFrom } from './case-access.js';
import { insertAction, ownersFor, readFollowUp, type CaseFollowUp, type NewAction } from './follow-up.js';
import { costsFor, readSubjectNow, type SubjectState } from './option-costs.js';
import { recordDecisionEvent } from './outbox.js';
import { contractTarget, targetOf, type Target } from './places.js';
import { paragraph, reason, textLine } from './values.js';

/** États qu'une personne demande ; « Décidé » et « Abstention » viennent de la décision elle-même. */
export type CaseMove = 'PREPARED' | 'OPEN' | 'DROPPED';
export type MissingElement = 'EVIDENCE' | 'OPTION' | 'DO_NOTHING';

const moves: Record<string, DecisionPermission> = {
  'OPEN>PREPARED': 'decision_case.prepare',
  'OPEN>DROPPED': 'decision_case.decide',
  // Celui qui décide renvoie un dossier mal instruit.
  'PREPARED>OPEN': 'decision_case.decide',
  'PREPARED>DROPPED': 'decision_case.decide',
  'ABSTAINED>OPEN': 'decision_case.prepare',
  'ABSTAINED>DROPPED': 'decision_case.decide',
};

export interface NewCase {
  assetId: AssetId;
  /** L'anomalie triée qui pose la question ; la base en fait la première preuve. */
  defectId: DefectId;
  question: string;
  dueAt: Date;
}

/** Ouvre un dossier sur une anomalie triée (`decision_case.prepare`). Un seul dossier en cours par anomalie. */
export async function openCase(
  transaction: TenantTransaction,
  caller: Caller,
  { assetId, defectId, question, dueAt }: NewCase,
): Promise<{ caseId: DecisionCaseId; number: number }> {
  const target = await targetOf(transaction, assetId);
  if (!(await caller.can('decision_case.prepare', target.site))) throw new AccessDenied();
  return insertCase(transaction, caller, target, { question, dueAt }, { defectId });
}

export interface NewContractCase {
  contractId: ContractId;
  question: string;
  dueAt: Date;
}

/**
 * Ouvre un dossier sur un contrat ou un chantier ouvert (`decision_case.prepare` et `contract.read` sur son lieu). La
 * base fait de sa fiche la première preuve. Un seul dossier en cours par contrat.
 */
export async function openContractCase(
  transaction: TenantTransaction,
  caller: Caller,
  { contractId, question, dueAt }: NewContractCase,
): Promise<{ caseId: DecisionCaseId; number: number }> {
  const target = await contractTarget(transaction, contractId);
  if (!(await allowed(caller, 'decision_case.prepare', target))) throw new AccessDenied();
  return insertCase(transaction, caller, target, { question, dueAt }, {});
}

export interface NewAlertCase {
  alertId: AlertId;
  question: string;
  dueAt: Date;
  /** Alertes rapprochées à verser au dossier. */
  related: readonly AlertId[];
  /** Causes possibles, relues par la personne : des hypothèses. */
  causes: readonly string[];
  options: readonly NewOption[];
}

/**
 * « Décider » : ouvre un dossier sur ce que vise une alerte ouverte que la personne peut lire (`decision_case.prepare` sur son
 * lieu). La base verse l'alerte comme première preuve. Rien n'est décidé ni lancé ; l'alerte garde son responsable.
 */
export async function openAlertCase(
  transaction: TenantTransaction,
  caller: Caller,
  { alertId, question, dueAt, related, causes, options }: NewAlertCase,
): Promise<{ caseId: DecisionCaseId; number: number; target: Target }> {
  if (!(await readableAlerts(transaction, caller, [alertId])).has(alertId)) throw new AccessDenied();
  const { rows } = await sql<{ assetId: AssetId | null; contractId: ContractId | null; nodeId: OrgNodeId | null }>`
    SELECT s.id AS "assetId", k.id AS "contractId", coalesce(a.org_node_id, e.org_node_id) AS "nodeId" FROM decision.alert a
    LEFT JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    LEFT JOIN assets.asset s ON s.tenant_id = a.tenant_id AND s.entity_id = a.entity_id
    LEFT JOIN commercial.contract k ON k.tenant_id = a.tenant_id AND k.entity_id = a.entity_id
    WHERE a.id = ${alertId}`.execute(transaction);
  const target = await targetFrom(transaction, rows[0]);
  if (!(await allowed(caller, 'decision_case.prepare', target))) throw new AccessDenied();
  const { caseId, number } = await insertCase(transaction, caller, target, { question, dueAt }, { alertId });
  for (const one of new Set(related)) await addEvidence(transaction, caller, caseId, { kind: 'ALERT', alertId: one });
  for (const cause of causes) await addHypothesis(transaction, caller, caseId, cause);
  for (const option of options) await addOption(transaction, caller, caseId, option);
  return { caseId, number, target };
}

async function insertCase(
  transaction: TenantTransaction,
  caller: Caller,
  target: Target,
  { question, dueAt }: { question: string; dueAt: Date },
  { defectId, alertId }: { defectId?: DefectId; alertId?: AlertId },
): Promise<{ caseId: DecisionCaseId; number: number }> {
  const row = await translated(() =>
    transaction
      .insertInto('decision.control_case')
      .values({
        tenant_id: activeTenant,
        asset_id: target.assetId,
        contract_id: target.contractId,
        // Un seul des trois : un dossier sans actif ni contrat porte sur un lieu.
        org_node_id: target.entityId === null ? target.site : null,
        origin_defect_id: defectId ?? null,
        origin_alert_id: alertId ?? null,
        question: textLine(question),
        due_at: dueAt,
        opened_by: caller.membershipId,
      })
      .returning(['id', 'number', 'opened_at'])
      .executeTakeFirstOrThrow(),
  );
  await recordDecisionEvent(transaction, caller, {
    type: 'DecisionCaseOpened',
    aggregateType: 'control_case',
    aggregateId: row.id,
    affairId: row.id,
    payload: { ownerMembershipId: caller.membershipId, dueAt: dueAt.toISOString() },
    occurredAt: row.opened_at,
    target,
  });
  return { caseId: row.id, number: row.number };
}

export type NewEvidence =
  | { kind: 'DEFECT'; defectId: DefectId }
  | { kind: 'DOWNTIME'; downtimeId: DowntimeEventId }
  | { kind: 'STATEMENT'; statement: string }
  /** La fiche du contrat que vise le dossier, telle qu'elle est maintenant. */
  | { kind: 'CONTRACT' }
  /** Un résultat déjà figé par le registre des indicateurs, pour ce que vise le dossier (`evidenceTarget`). */
  | { kind: 'INDICATOR'; resultId: KpiResultId }
  /** Une alerte lisible, du même sujet ou rapprochée de l'alerte d'origine. */
  | { kind: 'ALERT'; alertId: AlertId };

/** Ce que vise un dossier que la personne instruit, verrouillé : de quoi calculer un indicateur sur le même sujet. */
export async function evidenceTarget(transaction: TenantTransaction, caller: Caller, caseId: DecisionCaseId): Promise<Target> {
  return (await forChange(transaction, caller, caseId, () => 'decision_case.prepare')).target;
}

/** Ajoute une preuve à un dossier ouvert. La base relève l'enregistrement tel qu'il est maintenant. */
export async function addEvidence(
  transaction: TenantTransaction,
  caller: Caller,
  caseId: DecisionCaseId,
  proof: NewEvidence,
): Promise<void> {
  const { target } = await forChange(transaction, caller, caseId, () => 'decision_case.prepare');
  // Comme l'enregistrement d'un autre actif : sans actif ou sans contrat, il n'y en a aucun à relever.
  if (target.assetId === null && (proof.kind === 'DEFECT' || proof.kind === 'DOWNTIME')) throw new AccessDenied();
  if (target.contractId === null && proof.kind === 'CONTRACT') throw new AccessDenied();
  if (proof.kind === 'ALERT' && !(await readableAlerts(transaction, caller, [proof.alertId])).has(proof.alertId)) {
    throw new AccessDenied();
  }
  await translated(() =>
    transaction
      .insertInto('decision.case_item')
      .values({
        tenant_id: activeTenant,
        case_id: caseId,
        asset_id: target.assetId,
        kind: proof.kind,
        defect_id: proof.kind === 'DEFECT' ? proof.defectId : null,
        downtime_id: proof.kind === 'DOWNTIME' ? proof.downtimeId : null,
        contract_id: proof.kind === 'CONTRACT' ? target.contractId : null,
        kpi_result_id: proof.kind === 'INDICATOR' ? proof.resultId : null,
        alert_id: proof.kind === 'ALERT' ? proof.alertId : null,
        statement: proof.kind === 'STATEMENT' ? paragraph(proof.statement) : null,
        added_by: caller.membershipId,
      })
      .execute(),
  );
}

/** Ajoute une cause possible à un dossier ouvert : une hypothèse, qui ne compte jamais comme preuve. */
export async function addHypothesis(
  transaction: TenantTransaction,
  caller: Caller,
  caseId: DecisionCaseId,
  statement: string,
): Promise<void> {
  await forChange(transaction, caller, caseId, () => 'decision_case.prepare');
  await translated(() =>
    transaction
      .insertInto('decision.case_hypothesis')
      .values({ tenant_id: activeTenant, case_id: caseId, statement: textLine(statement), added_by: caller.membershipId })
      .execute(),
  );
}

export interface NewOption {
  kind: DecisionOptionKind;
  summary: string;
  consequences: string;
  /** Décimale exacte en texte, dans la devise du client ; `null` : non estimé, jamais zéro. */
  estimatedCost: string | null;
  estimatedDelayHours: number | null;
  course?: OptionCourseCode | null;
  /** Lignes de coût : la base les chiffre et fait le total ; `estimatedCost` est alors `null`. */
  costs?: OptionCostRequest | null;
  /** L'option que celle-ci corrige. */
  replacesId?: DecisionOptionId | null;
}

/** Ajoute une option à un dossier ouvert. */
export async function addOption(
  transaction: TenantTransaction,
  caller: Caller,
  caseId: DecisionCaseId,
  option: NewOption,
): Promise<void> {
  await forChange(transaction, caller, caseId, () => 'decision_case.prepare');
  await translated(() =>
    transaction
      .insertInto('decision.decision_option')
      .values({
        tenant_id: activeTenant,
        case_id: caseId,
        kind: option.kind,
        summary: textLine(option.summary, textLimits.title),
        consequences: paragraph(option.consequences),
        estimated_cost: option.estimatedCost,
        estimated_delay_hours: option.estimatedDelayHours,
        course: option.course ?? null,
        cost_lines: option.costs ? JSON.stringify(option.costs.map((line) => ('label' in line ? { ...line, label: textLine(line.label, textLimits.title) } : line))) : null,
        replaces_id: option.replacesId ?? null,
        added_by: caller.membershipId,
      })
      .execute(),
  );
}

/** Soumet le dossier avec sa fiabilité et sa solidité, le renvoie, le reprend après une abstention, ou le classe sans suite. */
export async function moveCase(
  transaction: TenantTransaction,
  caller: Caller,
  caseId: DecisionCaseId,
  move: {
    to: CaseMove;
    reason?: string | null;
    reliability?: EvidenceReliability | null;
    /** Solidité de la décision, choisie et motivée par celui qui soumet (§7.5, ARB-61). */
    strength?: DecisionStrength | null;
    strengthReason?: string | null;
  },
): Promise<void> {
  // La permission dépend du chemin ; un chemin inconnu demande la plus haute, puis la base le refuse.
  await forChange(transaction, caller, caseId, (from) => moves[`${from}>${move.to}`] ?? 'decision_case.decide');
  const why = reason(move.reason);
  if (why === null && move.to !== 'PREPARED') refuse('decision.reason_required');
  if (move.to === 'PREPARED' && !move.reliability) refuse('decision.reliability_required');
  const strengthReason = reason(move.strengthReason);
  if (move.to === 'PREPARED' && (!move.strength || strengthReason === null)) refuse('decision.strength_required');
  await translated(() =>
    transaction
      .updateTable('decision.control_case')
      .set({
        status: move.to,
        status_by: caller.membershipId,
        status_reason: why,
        ...(move.to === 'PREPARED' && move.reliability && { reliability: move.reliability }),
        ...(move.to === 'PREPARED' && move.strength && strengthReason !== null && { strength: move.strength, strength_reason: strengthReason }),
      })
      .where('id', '=', caseId)
      .execute(),
  );
}

export type NewDecision = {
  /** La version du dossier que la personne a lue : un dossier changé entre-temps se relit d'abord. */
  caseVersion: number;
  reason: string;
  /** Date calendaire « AAAA-MM-JJ », au calendrier du client. */
  reviewOn: string;
  /** Obligatoire seulement si la personne a instruit le dossier (§15.4). */
  exceptionReason?: string | null;
} & (
  | {
      kind: 'CHOICE';
      optionId: DecisionOptionId;
      expectedEffect: string;
      /** Le point de départ : un indicateur calculé du dossier, ou la situation en mots. */
      baseline: { kind: 'INDICATOR'; itemId: string } | { kind: 'STATEMENT'; statement: string };
      confounders?: string | null;
      /** La première action ; `null` seulement pour « ne rien faire ». */
      action: NewAction | null;
    }
  | { kind: 'ABSTENTION' }
);

/**
 * Décide un dossier instruit (`decision_case.decide`) : choisit une option, ou s'abstient avec une date de revue. La
 * base fige les données d'entrée et leur empreinte (E-14), puis change l'état du dossier. Choisir d'agir ou d'inspecter
 * nomme tout de suite la première action, son responsable et sa date.
 */
export async function decideCase(
  transaction: TenantTransaction,
  caller: Caller,
  caseId: DecisionCaseId,
  choice: NewDecision,
): Promise<{ decisionId: DecisionId }> {
  const { target } = await forChange(transaction, caller, caseId, () => 'decision_case.decide');
  if (choice.kind === 'CHOICE') {
    const option = await transaction
      .selectFrom('decision.decision_option')
      .select('kind')
      .where('id', '=', choice.optionId)
      .where('case_id', '=', caseId)
      .executeTakeFirst();
    if (option?.kind === 'DO_NOTHING' && choice.action !== null) refuse('decision.action_needless');
    if (option && option.kind !== 'DO_NOTHING' && choice.action === null) refuse('decision.action_required');
  }
  const baseline = choice.kind === 'CHOICE' ? choice.baseline : null;
  const row = await translated(() =>
    transaction
      .insertInto('decision.decision')
      .values({
        tenant_id: activeTenant,
        case_id: caseId,
        kind: choice.kind,
        option_id: choice.kind === 'CHOICE' ? choice.optionId : null,
        reason: paragraph(choice.reason),
        expected_effect: choice.kind === 'CHOICE' ? paragraph(choice.expectedEffect) : null,
        review_on: choice.reviewOn,
        exception_reason: reason(choice.exceptionReason),
        baseline_item_id: baseline?.kind === 'INDICATOR' ? baseline.itemId : null,
        baseline_statement: baseline?.kind === 'STATEMENT' ? paragraph(baseline.statement, textLimits.observation) : null,
        confounders: choice.kind === 'CHOICE' && choice.confounders ? paragraph(choice.confounders) : null,
        decided_by: caller.membershipId,
        case_version: choice.caseVersion,
      })
      .returning(['id', 'decided_at', 'inputs_hash'])
      .executeTakeFirstOrThrow(),
  );
  // Qui décide, et pourquoi, est une donnée personnelle (D-08) : sa collecte s'inscrit.
  await recordProcessing(transaction, {
    operation: 'COLLECT',
    purpose: 'decision_record',
    subjectType: 'membership',
    subjectIds: [caller.membershipId],
  });
  // Une abstention n'approuve rien : le catalogue n'a pas d'événement pour elle, le journal d'audit la garde.
  if (choice.kind === 'CHOICE') {
    await recordDecisionEvent(transaction, caller, {
      type: 'DecisionApproved',
      aggregateType: 'decision',
      aggregateId: row.id,
      affairId: caseId,
      payload: { caseId, decidedBy: caller.membershipId, reviewOn: choice.reviewOn, inputsHash: row.inputs_hash },
      occurredAt: row.decided_at,
      target,
    });
    if (choice.action !== null) {
      await insertAction(transaction, caller, target, { caseId, decisionId: row.id }, choice.action);
    }
  }
  return { decisionId: row.id };
}

export interface CaseSummary {
  id: DecisionCaseId;
  number: number;
  /** `null` : le dossier porte sur une question sans actif (un achat, un contrat). */
  assetId: AssetId | null;
  assetCode: string | null;
  /** Le contrat ou le chantier que vise le dossier ; `null` : il vise autre chose. */
  contract: { id: ContractId; code: string; kind: ContractKind } | null;
  question: string;
  status: DecisionCaseStatus;
  dueAt: Date;
  openedAt: Date;
}

/** Les dossiers visibles : depuis le lieu de leur actif ou de leur contrat, ou depuis leur propre nœud. */
function visible(transaction: TenantTransaction, reader: Reader) {
  return transaction
    .selectFrom('decision.control_case as c')
    .leftJoin('assets.asset as a', (join) => join.onRef('a.tenant_id', '=', 'c.tenant_id').onRef('a.id', '=', 'c.asset_id'))
    .leftJoin('org.operational_entity as e', (join) =>
      join.onRef('e.tenant_id', '=', 'a.tenant_id').onRef('e.id', '=', 'a.entity_id'),
    )
    .leftJoin('commercial.contract as k', (join) =>
      join.onRef('k.tenant_id', '=', 'c.tenant_id').onRef('k.id', '=', 'c.contract_id'),
    )
    .leftJoin('org.operational_entity as ke', (join) =>
      join.onRef('ke.tenant_id', '=', 'k.tenant_id').onRef('ke.id', '=', 'k.entity_id'),
    )
    .select(
      sql<CaseSummary['contract']>`CASE WHEN k.id IS NOT NULL THEN
        json_build_object('id', k.id, 'code', k.code, 'kind', k.kind) END`.as('contract'),
    )
    .select([
      'c.id',
      'c.number',
      'c.asset_id as assetId',
      'a.internal_code as assetCode',
      'c.question',
      'c.status',
      'c.due_at as dueAt',
      'c.opened_at as openedAt',
    ])
    .where((eb) =>
      eb(eb.fn.coalesce('e.org_node_id', 'ke.org_node_id', 'c.org_node_id'), 'in', reader.visibleNodes('decision_case.read')),
    )
    .where((eb) => eb.or([eb('k.id', 'is', null), eb('ke.org_node_id', 'in', reader.visibleNodes('contract.read'))]));
}

/** Les dossiers en cours d'abord, le plus urgent en tête ; puis les dossiers finis, du plus récent au plus ancien. */
export function listCases(
  transaction: TenantTransaction,
  reader: Reader,
  { assetId, contractId, show = 'all', limit }: { assetId?: AssetId; contractId?: ContractId; show?: DecisionCaseShow; limit: number },
): Promise<CaseSummary[]> {
  const pending = sql<boolean>`c.status IN ('OPEN', 'PREPARED', 'ABSTAINED')`;
  let query = visible(transaction, reader)
    .orderBy(pending, 'desc')
    .orderBy(sql`CASE WHEN ${pending} THEN c.due_at END`)
    .orderBy('c.opened_at', 'desc')
    .orderBy('c.id', 'desc')
    .limit(limit);
  if (show !== 'all') query = query.where(awaitedCase(reader, show));
  if (assetId !== undefined) query = query.where('c.asset_id', '=', assetId);
  if (contractId !== undefined) query = query.where('c.contract_id', '=', contractId);
  return query.execute();
}

export type EvidenceDetail = { id: string; addedAt: Date; byMe: boolean; corroborated: boolean } & (
  | {
      kind: 'DEFECT';
      defectId: DefectId;
      severity: DefectSeverity;
      /** Gravité du signalement : le tri a pu la changer. */
      reportedSeverity: DefectSeverity;
      status: DefectStatus;
      description: string;
      observedAt: Date;
    }
  | {
      kind: 'DOWNTIME';
      downtimeId: DowntimeEventId;
      cause: DowntimeCause;
      planned: boolean;
      plannedEndAt: Date | null;
      note: string | null;
      startedAt: Date;
      endedAt: Date | null;
    }
  | { kind: 'STATEMENT'; statement: string }
  /** Le registre le lit avec les droits de ses données : la valeur n'est pas rendue ici. */
  | { kind: 'INDICATOR'; resultId: KpiResultId }
  | {
      kind: 'ALERT';
      alertId: AlertId;
      /** `null` : la personne n'a pas le droit de lire les données de cette alerte. */
      alert: {
        number: number;
        ruleCode: RuleCode;
        domain: AlertDomain;
        severity: AlertSeverity;
        status: AlertStatus;
        label: string | null;
        facts: RuleFacts | null;
        statement: string | null;
        window: { from: string; to: string | null };
        verdict: AlertVerdict | null;
        outcome: AlertOutcome | null;
      } | null;
    }
  | {
      kind: 'CONTRACT';
      contractId: ContractId;
      contractKind: ContractKind;
      code: string;
      title: string;
      side: 'CUSTOMER' | 'SUPPLIER' | null;
      /** Le tiers par son code seulement : son nom peut être celui d'une personne. */
      partyCode: string | null;
      startsOn: string | null;
      endsOn: string | null;
      agreedAmount: string | null;
      currency: string | null;
      signedOn: string | null;
      documentRef: string | null;
      closed: boolean;
    }
);

export interface CaseDetail extends CaseSummary {
  reliability: EvidenceReliability | null;
  /** `null` sur un dossier soumis : « non renseignée ». */
  strength: DecisionStrength | null;
  strengthReason: string | null;
  /** Jusqu'où la personne qui lit décide, avec les plafonds figés à l'ouverture ; `null` : aucun plafond. */
  approval: { limit: string | null; unlimited: boolean; currency: string } | null;
  /** À qui confier une action ici ; vide si la personne ne peut pas en prévoir. */
  owners: { membershipId: MembershipId; name: string }[];
  /** La suite d'un choix ; `null` tant que rien n'est décidé. */
  followUp: CaseFollowUp | null;
  /** À rendre avec la décision : elle porte sur cette version, et sur aucune autre. */
  version: number;
  /** L'équipement du dossier maintenant ; `null` : le dossier n'en vise pas. */
  subjectNow: SubjectState | null;
  /** L'anomalie d'origine telle qu'elle est maintenant, et l'ordre qui la traite ; `null` sans anomalie d'origine. */
  origin: {
    defectId: DefectId;
    severity: DefectSeverity;
    status: DefectStatus;
    workOrder: { id: WorkOrderId; number: number; status: WorkOrderStatus } | null;
  } | null;
  /** La fiche du contrat maintenant ; `changed` : depuis son dernier relevé dans le dossier. */
  contractNow: { confirmed: boolean; closed: boolean; changed: boolean } | null;
  /** L'alerte d'origine maintenant ; `null` : aucune, ou illisible pour la personne. */
  originAlert: { id: AlertId; number: number; status: AlertStatus; severity: AlertSeverity } | null;
  /** Causes possibles : des hypothèses, jamais comptées comme des preuves. */
  hypotheses: { id: string; statement: string; addedAt: Date; byMe: boolean }[];
  evidence: EvidenceDetail[];
  options: {
    id: DecisionOptionId;
    kind: DecisionOptionKind;
    summary: string;
    consequences: string;
    course: OptionCourseCode | null;
    estimatedCost: string | null;
    currency: string | null;
    estimatedDelayHours: number | null;
    /** Lignes de coût, avec les droits de la personne qui lit ; `null` : aucune. */
    costs: OptionCosts | null;
    /** L'équipement roulait et l'option le laisse ainsi : une panne reste possible, jamais chiffrée. */
    breakdownRisk: boolean;
    replacedBy: DecisionOptionId | null;
  }[];
  missing: MissingElement[];
  history: {
    fromStatus: DecisionCaseStatus | null;
    toStatus: DecisionCaseStatus;
    at: Date;
    reason: string | null;
    byMe: boolean;
  }[];
  /** La personne qui lit a instruit le dossier : elle ne décide qu'avec un motif d'exception. */
  preparedByMe: boolean;
  /** Abstentions et choix, du plus ancien au plus récent. */
  decisions: {
    kind: DecisionKind;
    optionId: DecisionOptionId | null;
    reason: string;
    expectedEffect: string | null;
    baseline: { kind: 'INDICATOR'; itemId: string } | { kind: 'STATEMENT'; statement: string } | null;
    confounders: string | null;
    reviewOn: string;
    exceptionReason: string | null;
    decidedAt: Date;
    byMe: boolean;
    inputsHash: string;
  }[];
}

/** Un dossier et tout ce qui le compose. La lecture des décisions des autres est inscrite au carnet (loi 18-07). */
export async function readCase(
  transaction: TenantTransaction,
  reader: Reader,
  caseId: DecisionCaseId,
): Promise<CaseDetail> {
  const row = await visible(transaction, reader)
    .leftJoin('maintenance.defect as d', (join) =>
      join.onRef('d.tenant_id', '=', 'c.tenant_id').onRef('d.id', '=', 'c.origin_defect_id'),
    )
    .leftJoin('maintenance.work_order as w', (join) =>
      join.onRef('w.tenant_id', '=', 'd.tenant_id').onRef('w.id', '=', 'd.work_order_id'),
    )
    .leftJoin('decision.alert as al', (join) =>
      join.onRef('al.tenant_id', '=', 'c.tenant_id').onRef('al.id', '=', 'c.origin_alert_id'),
    )
    .select(['al.id as alert_id', 'al.number as alert_number', 'al.status as alert_status', 'al.severity as alert_severity'])
    .select([
      'c.reliability',
      'c.strength',
      'c.strength_reason',
      'c.org_node_id as nodeId',
      'c.contract_id as contractId',
      'c.version',
      'c.opened_by',
      'd.id as defect_id',
      'd.severity as defect_severity',
      'd.status as defect_status',
      'w.id as order_id',
      'w.number as order_number',
      'w.status as order_status',
      'k.version as contract_version',
      'k.confirmed_at as contract_confirmed_at',
      'k.closed_at as contract_closed_at',
    ])
    .select(
      sql<CaseDetail['approval']>`(SELECT json_build_object('limit', CASE WHEN m.amount < 'Infinity' THEN m.amount::text END,
          'unlimited', coalesce(m.amount = 'Infinity', false), 'currency', p.currency)
        FROM decision.approval_policy p
        CROSS JOIN LATERAL (SELECT decision.member_limit(c.tenant_id, p.id, ${reader.self}::uuid, decision.case_place(c)) AS amount) m
        WHERE p.tenant_id = c.tenant_id AND p.id = c.approval_policy_id)`.as('approval'),
    )
    .select(sql<MissingElement[]>`decision.case_missing(c.tenant_id, c.id)`.as('missing'))
    .where('c.id', '=', caseId)
    .executeTakeFirst();
  if (!row) throw new AccessDenied();
  const [items, options, history, hypotheses, decisions] = await Promise.all([
    transaction.selectFrom('decision.case_item').selectAll().where('case_id', '=', caseId).orderBy('id').execute(),
    transaction.selectFrom('decision.decision_option').selectAll().where('case_id', '=', caseId).orderBy('id').execute(),
    transaction.selectFrom('decision.case_transition').selectAll().where('case_id', '=', caseId).orderBy('id').execute(),
    transaction.selectFrom('decision.case_hypothesis').selectAll().where('case_id', '=', caseId).orderBy('id').execute(),
    transaction
      .selectFrom('decision.decision')
      .select(['kind', 'option_id', 'reason', 'expected_effect', 'exception_reason', 'decided_at', 'decided_by', 'inputs_hash'])
      .select(['baseline_item_id', 'baseline_statement', 'confounders'])
      .select(sql<string>`to_char(review_on, 'YYYY-MM-DD')`.as('review_on'))
      .where('case_id', '=', caseId)
      .orderBy('id')
      .execute(),
  ]);
  // Une alerte se lit avec les droits de ses données, pas avec ceux du dossier.
  const readable = await readableAlerts(
    transaction,
    reader,
    items.flatMap(({ alert_id }) => (alert_id === null ? [] : [alert_id])),
  );
  const target = await targetFrom(transaction, row);
  // Décider demande une première action ; ensuite, qui instruit ou décide en prévoit d'autres.
  const plans =
    (row.status === 'PREPARED' || row.status === 'DECIDED') &&
    ((await allowed(reader, 'decision_case.decide', target)) ||
      (row.status === 'DECIDED' && (await allowed(reader, 'decision_case.prepare', target))));
  const owners = plans && reader.self !== null ? await ownersFor(transaction, reader, target) : [];
  const follow = row.status === 'DECIDED' ? await readFollowUp(transaction, reader, caseId) : null;
  // Le coût d'une journée d'arrêt a son propre droit : sans lui, un total qui en dépend reste masqué.
  const readsStops = await reader.can('downtime_cost.read', target.site);
  const me = (id: string) => id === reader.self;
  const instant = (value: unknown) => (typeof value === 'string' ? new Date(value) : null);
  const lastRecorded = Math.max(0, ...items.flatMap(({ kind, source_version }) => (kind === 'CONTRACT' ? [source_version ?? 0] : [])));
  await recordProcessing(transaction, {
    operation: 'READ',
    purpose: 'decision_follow_up',
    subjectType: 'membership',
    subjectIds: [
      ...new Set([
        row.opened_by,
        ...decisions.map(({ decided_by }) => decided_by),
        ...(follow?.members ?? []),
        ...owners.map(({ membershipId }) => membershipId),
      ]),
    ].filter((id) => !me(id)),
  });
  return {
    id: row.id,
    number: row.number,
    assetId: row.assetId,
    assetCode: row.assetCode,
    contract: row.contract,
    question: row.question,
    status: row.status,
    dueAt: row.dueAt,
    openedAt: row.openedAt,
    reliability: row.reliability,
    strength: row.strength,
    strengthReason: row.strength_reason,
    approval: row.approval,
    owners,
    followUp: follow?.followUp ?? null,
    version: row.version,
    subjectNow: target.assetId === null ? null : await readSubjectNow(transaction, target.assetId, readsStops),
    origin:
      row.defect_id !== null && row.defect_severity !== null && row.defect_status !== null
        ? {
            defectId: row.defect_id,
            severity: row.defect_severity,
            status: row.defect_status,
            workOrder:
              row.order_id !== null && row.order_number !== null && row.order_status !== null
                ? { id: row.order_id, number: row.order_number, status: row.order_status }
                : null,
          }
        : null,
    contractNow:
      row.contract_version === null
        ? null
        : {
            confirmed: row.contract_confirmed_at !== null,
            closed: row.contract_closed_at !== null,
            changed: row.contract_version !== lastRecorded,
          },
    originAlert:
      row.alert_id !== null && row.alert_number !== null && row.alert_status !== null && row.alert_severity !== null && readable.has(row.alert_id)
        ? { id: row.alert_id, number: row.alert_number, status: row.alert_status, severity: row.alert_severity }
        : null,
    hypotheses: hypotheses.map((one) => ({ id: one.id, statement: one.statement, addedAt: one.added_at, byMe: me(one.added_by) })),
    evidence: items.map((item) => {
      const common = { id: item.id, addedAt: item.added_at, byMe: me(item.added_by), corroborated: item.corroborated };
      // Un relevé figé par la base : sa forme dépend du genre de preuve (decision.guard_case_entry).
      const facts = item.snapshot;
      if (item.kind === 'DEFECT') {
        return {
          ...common,
          kind: 'DEFECT',
          defectId: item.defect_id as DefectId,
          severity: facts['severity'] as DefectSeverity,
          reportedSeverity: facts['reportedSeverity'] as DefectSeverity,
          status: facts['status'] as DefectStatus,
          description: facts['description'] as string,
          observedAt: new Date(facts['observedAt'] as string),
        };
      }
      if (item.kind === 'DOWNTIME') {
        return {
          ...common,
          kind: 'DOWNTIME',
          downtimeId: item.downtime_id as DowntimeEventId,
          cause: facts['cause'] as DowntimeCause,
          planned: facts['planned'] as boolean,
          plannedEndAt: instant(facts['plannedEndAt']),
          note: facts['note'] as string | null,
          startedAt: new Date(facts['startedAt'] as string),
          endedAt: instant(facts['endedAt']),
        };
      }
      if (item.kind === 'CONTRACT') {
        const text = (name: string) => facts[name] as string | null;
        return {
          ...common,
          kind: 'CONTRACT',
          contractId: item.contract_id as ContractId,
          contractKind: facts['kind'] as ContractKind,
          code: facts['code'] as string,
          title: facts['title'] as string,
          side: facts['side'] as 'CUSTOMER' | 'SUPPLIER' | null,
          partyCode: text('partyCode'),
          startsOn: text('startsOn'),
          endsOn: text('endsOn'),
          agreedAmount: text('agreedAmount'),
          currency: text('currency'),
          signedOn: text('signedOn'),
          documentRef: text('documentRef'),
          closed: facts['closed'] as boolean,
        };
      }
      if (item.kind === 'INDICATOR') return { ...common, kind: 'INDICATOR', resultId: item.kpi_result_id as KpiResultId };
      if (item.kind === 'ALERT') {
        const alertId = item.alert_id as AlertId;
        const statement = facts['statement'] as string | null;
        return {
          ...common,
          kind: 'ALERT',
          alertId,
          alert: readable.has(alertId)
            ? {
                number: facts['number'] as number,
                ruleCode: facts['ruleCode'] as RuleCode,
                domain: facts['domain'] as AlertDomain,
                severity: facts['severity'] as AlertSeverity,
                status: facts['status'] as AlertStatus,
                label: facts['label'] as string | null,
                facts: statement === null ? (facts['facts'] as RuleFacts) : null,
                statement,
                window: { from: facts['windowFrom'] as string, to: facts['windowTo'] as string | null },
                verdict: facts['verdict'] as AlertVerdict | null,
                outcome: facts['outcome'] as AlertOutcome | null,
              }
            : null,
        };
      }
      return { ...common, kind: 'STATEMENT', statement: item.statement ?? '' };
    }),
    options: options.map((option) => {
      const costs = option.cost_lines && costsFor(option.cost_lines, option.net_cost, readsStops);
      return {
        id: option.id,
        kind: option.kind,
        summary: option.summary,
        consequences: option.consequences,
        course: option.course,
        estimatedCost: option.estimated_cost,
        currency: option.currency,
        estimatedDelayHours: option.estimated_delay_hours,
        costs,
        breakdownRisk: option.subject_stopped === false && (option.course === 'POSTPONE' || option.kind === 'DO_NOTHING'),
        replacedBy: options.find(({ replaces_id }) => replaces_id === option.id)?.id ?? null,
      };
    }),
    missing: row.missing,
    history: history.map((change) => ({
      fromStatus: change.from_status,
      toStatus: change.to_status,
      at: change.at,
      reason: change.reason,
      byMe: me(change.actor_id),
    })),
    // La même règle que decision.guard_decision.
    preparedByMe:
      me(row.opened_by) ||
      items.some(({ added_by }) => me(added_by)) ||
      options.some(({ added_by }) => me(added_by)) ||
      hypotheses.some(({ added_by }) => me(added_by)) ||
      history.some(({ actor_id, to_status }) => to_status === 'PREPARED' && me(actor_id)),
    decisions: decisions.map((one) => ({
      kind: one.kind,
      optionId: one.option_id,
      reason: one.reason,
      expectedEffect: one.expected_effect,
      baseline:
        one.baseline_item_id !== null
          ? { kind: 'INDICATOR', itemId: one.baseline_item_id }
          : one.baseline_statement !== null
            ? { kind: 'STATEMENT', statement: one.baseline_statement }
            : null,
      confounders: one.confounders,
      reviewOn: one.review_on,
      exceptionReason: one.exception_reason,
      decidedAt: one.decided_at,
      byMe: me(one.decided_by),
      inputsHash: one.inputs_hash,
    })),
  };
}

/** Les dossiers qui attendent la personne (`listCases`, choix `decide` et `prepare`) : ceux à décider d'abord, sans aucun nom. */
export async function awaitedCases(
  transaction: TenantTransaction,
  reader: Reader,
  { limit }: { limit: number },
): Promise<{ toDecide: number; toPrepare: number; lines: AwaitedCase[] }> {
  const [decide, prepare] = [awaitedCase(reader, 'decide'), awaitedCase(reader, 'prepare')];
  const { rows } = await sql<AwaitedCase & { toDecide: number; toPrepare: number }>`
    SELECT c.id, c.number, c.question, ${caseSubject} AS subject, c.status, c.due_at AS "dueAt", c.due_at < statement_timestamp() AS late,
      c.status = 'PREPARED' AND EXISTS (SELECT FROM ${instructors} x WHERE x.id = ${reader.self}) AS prepared,
      (count(*) FILTER (WHERE ${decide}) OVER ())::integer AS "toDecide", (count(*) FILTER (WHERE ${prepare}) OVER ())::integer AS "toPrepare"
    FROM decision.control_case c WHERE ${readableCase(reader)} AND (${decide} OR ${prepare})
    ORDER BY c.status <> 'PREPARED', c.due_at, c.number LIMIT ${limit}`.execute(transaction);
  return {
    toDecide: rows[0]?.toDecide ?? 0,
    toPrepare: rows[0]?.toPrepare ?? 0,
    lines: rows.map(({ id, number, question, subject, status, dueAt, late, prepared }) => ({ id, number, question, subject, status, dueAt, late, prepared })),
  };
}
type AwaitedCase = Omit<HomeCardOf<'CASES'>['lines'][number], 'dueAt'> & { dueAt: Date };
