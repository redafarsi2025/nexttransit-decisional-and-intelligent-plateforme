// Ordre de travail et remise en service signée (§21, §30.9, annexe D « Ordre de travail », M-07, M-10). Le chemin,
// les éléments de clôture et la séparation des tâches sont tenus par la base ; le module refuse d'abord avec un code
// clair, écrit les événements et inscrit au carnet la lecture du temps des autres (donnée personnelle).
import { fieldMoves, textLimits, type FieldMove, type moveOutcomes } from '@nexttransit/contracts';
import {
  activeTenant,
  recordProcessing,
  sql,
  type CausalConfidence,
  type DefectSeverity,
  type DefectStatus,
  type ServiceCriterionKind,
  type TenantTransaction,
  type WorkOrderKind,
  type WorkOrderStatus,
} from '@nexttransit/database';
import { AccessDenied, type AssetId, type DefectId, type MembershipId, type ServicePlanId, type WorkOrderId } from '@nexttransit/domain';
import { randomUUID } from 'node:crypto';
import { refuse, translated, type Caller, type MaintenancePermission, type Reader } from './caller.js';
import { recordMaintenanceEvent, type MaintenanceEvent } from './outbox.js';
import { targetOf, type Target } from './places.js';
import { systemRefusals } from './systems.js';
import { description, pastInstant, reason, textLine } from './values.js';

export type WorkOrderMove = 'APPROVED' | 'WAITING_PARTS' | 'IN_PROGRESS' | 'TO_VERIFY' | 'CANCELLED';
export type ClosureElement = 'LABOUR' | 'PARTS' | 'FINDING';

/** Chemins de l'annexe D qu'une personne demande, et la permission de chacun. « Clos » vient de la signature. */
const moves: Record<string, MaintenancePermission> = {
  'PROPOSED>APPROVED': 'work_order.manage',
  'PROPOSED>CANCELLED': 'work_order.manage',
  'APPROVED>WAITING_PARTS': 'work_order.execute',
  'APPROVED>IN_PROGRESS': 'work_order.execute',
  'APPROVED>CANCELLED': 'work_order.manage',
  'WAITING_PARTS>IN_PROGRESS': 'work_order.execute',
  'WAITING_PARTS>CANCELLED': 'work_order.manage',
  'IN_PROGRESS>WAITING_PARTS': 'work_order.execute',
  'IN_PROGRESS>TO_VERIFY': 'work_order.execute',
  'IN_PROGRESS>CANCELLED': 'work_order.manage',
  // Vérification échouée : celui qui vérifie renvoie en cours, avec motif.
  'TO_VERIFY>IN_PROGRESS': 'work_order.release',
};

/** Ce chemin existe-t-il, sans motif à écrire ? Le terrain n'en donne pas. */
export const movesWithoutReason = (from: WorkOrderStatus, to: WorkOrderMove): boolean =>
  moves[`${from}>${to}`] !== undefined && to !== 'CANCELLED' && from !== 'TO_VERIFY';

const moveEvents: Record<WorkOrderMove, MaintenanceEvent['type']> = {
  APPROVED: 'WorkOrderApproved',
  WAITING_PARTS: 'WorkPaused',
  IN_PROGRESS: 'WorkStarted',
  TO_VERIFY: 'WorkSubmittedForVerification',
  CANCELLED: 'WorkOrderCancelled',
};

const refusals = {
  ...systemRefusals,
  work_order_closed: 'maintenance.work_order_closed',
  work_order_transition: 'maintenance.work_order_transition',
  work_order_incomplete: 'maintenance.work_order_incomplete',
  work_order_transition_justified: 'maintenance.reason_required',
  work_order_asset_retired: 'maintenance.asset_retired',
  work_order_parts_exist: 'maintenance.parts_exist',
  work_entry_status: 'maintenance.work_order_not_open',
  work_entry_no_parts: 'maintenance.no_parts_declared',
  work_entry_future: 'maintenance.date_future',
  labour_entry_order_check: 'maintenance.labour_end_before_start',
  labour_entry_duration_check: 'maintenance.labour_too_long',
  labour_entry_overlap: 'maintenance.labour_overlap',
  technical_release_status: 'maintenance.work_order_transition',
  technical_release_work_order_key: 'maintenance.work_order_closed',
  technical_release_own_work: 'maintenance.own_work',
  technical_release_needless_exception: 'maintenance.needless_exception',
  defect_transition: 'maintenance.defect_not_triaged',
  service_plan_not_applied: 'maintenance.plan_not_applied',
  work_order_service_plan_fkey: 'maintenance.plan_not_applied',
  work_order_service_ordered: 'maintenance.service_ordered',
  work_order_service_order: 'maintenance.service_order_kind',
} as const;

const open: readonly WorkOrderStatus[] = ['PROPOSED', 'APPROVED', 'WAITING_PARTS', 'IN_PROGRESS', 'TO_VERIFY'];

interface Locked {
  id: WorkOrderId;
  status: WorkOrderStatus;
  number: number;
  noPartsReason: string | null;
  target: Target;
}

/** L'ordre, verrouillé pour le changement, et son actif ; refus d'accès sans la permission sur son site. */
async function forChange(
  transaction: TenantTransaction,
  caller: Caller,
  workOrderId: WorkOrderId,
  permission: (status: WorkOrderStatus) => MaintenancePermission,
): Promise<Locked> {
  const order = await locked(transaction, caller, workOrderId, permission);
  if (!open.includes(order.status)) refuse('maintenance.work_order_closed');
  return order;
}

/** Le même, clos ou non. */
async function locked(
  transaction: TenantTransaction,
  caller: Caller,
  workOrderId: WorkOrderId,
  permission: (status: WorkOrderStatus) => MaintenancePermission,
): Promise<Locked> {
  const found = await transaction
    .selectFrom('maintenance.work_order')
    .select(['id', 'asset_id', 'status', 'number', 'no_parts_reason'])
    .where('id', '=', workOrderId)
    .forNoKeyUpdate()
    .executeTakeFirst();
  if (!found) throw new AccessDenied();
  const target = await targetOf(transaction, found.asset_id);
  if (!(await caller.can(permission(found.status), target.site))) throw new AccessDenied();
  return { id: found.id, status: found.status, number: found.number, noPartsReason: found.no_parts_reason, target };
}

function event(
  caller: Caller,
  order: Locked,
  type: MaintenanceEvent['type'],
  version: number,
  payload: MaintenanceEvent['payload'],
  occurredAt: Date,
  correlationId: string = randomUUID(),
): MaintenanceEvent {
  return {
    type,
    aggregateType: 'work_order',
    aggregateId: order.id,
    aggregateVersion: version,
    payload,
    occurredAt,
    actor: caller.userId,
    target: order.target,
    channel: caller.channel,
    correlationId,
  };
}

export interface NewWorkOrder {
  assetId: AssetId;
  kind: WorkOrderKind;
  description: string;
  /** Anomalies triées du même actif, rattachées à l'ordre. */
  defectIds: readonly DefectId[];
  /** Entretiens de l'actif que l'ordre traite en un seul arrêt ; seulement pour un ordre préventif. */
  servicePlanIds?: readonly ServicePlanId[] | undefined;
}

/** Propose un ordre de travail (`work_order.propose`), seul ou depuis des anomalies triées de l'actif. */
export async function proposeWorkOrder(
  transaction: TenantTransaction,
  caller: Caller,
  order: NewWorkOrder,
): Promise<{ workOrderId: WorkOrderId; number: number }> {
  const target = await targetOf(transaction, order.assetId);
  if (!(await caller.can('work_order.propose', target.site))) throw new AccessDenied();
  if (target.lifecycle === 'RETIRED') refuse('maintenance.asset_retired');
  const text = description(order.description);
  const ids = [...new Set(order.defectIds)];
  if (ids.length > 0) {
    const defects = await transaction
      .selectFrom('maintenance.defect')
      .select(['id', 'status'])
      .where('id', 'in', ids)
      .where('asset_id', '=', target.id)
      .forNoKeyUpdate()
      .execute();
    if (defects.length !== ids.length || defects.some(({ status }) => status !== 'TRIAGED')) {
      refuse('maintenance.defect_not_triaged');
    }
  }
  const row = await translated(
    () =>
      transaction
        .insertInto('maintenance.work_order')
        .values({
          tenant_id: activeTenant,
          asset_id: target.id,
          kind: order.kind,
          description: text,
          proposed_by: caller.membershipId,
        })
        .returning(['id', 'number', 'version', 'proposed_at'])
        .executeTakeFirstOrThrow(),
    refusals,
  );
  if (ids.length > 0) {
    await translated(
      () =>
        transaction
          .updateTable('maintenance.defect')
          .set({ status: 'LINKED', work_order_id: row.id })
          .where('id', 'in', ids)
          .execute(),
      refusals,
    );
  }
  const services = [...new Set(order.servicePlanIds ?? [])];
  if (services.length > 0) {
    await translated(
      () =>
        transaction
          .insertInto('maintenance.work_order_service')
          .values(services.map((plan) => ({ tenant_id: activeTenant, work_order_id: row.id, asset_id: target.id, plan_id: plan })))
          .execute(),
      refusals,
    );
  }
  const locked: Locked = { id: row.id, status: 'PROPOSED', number: row.number, noPartsReason: null, target };
  await recordMaintenanceEvent(
    transaction,
    event(
      caller,
      locked,
      'WorkOrderProposed',
      row.version,
      { assetId: target.id, number: row.number, kind: order.kind, defectIds: ids },
      row.proposed_at,
    ),
  );
  return { workOrderId: row.id, number: row.number };
}

/** Ce que la personne voyait sur son téléphone, sans réseau, et l'heure de son geste. */
export interface SeenOrder {
  status: WorkOrderStatus;
  /** Nombre de changements d'état. */
  step: number;
  happenedAt: Date;
  timeDoubtful: boolean;
}
export interface MoveResult {
  outcome: (typeof moveOutcomes)[number];
  step: number;
}

/** Nombre de changements d'état de l'ordre : sa version pour qui travaille sans réseau. */
async function stepOf(transaction: TenantTransaction, workOrderId: WorkOrderId): Promise<number> {
  const { step } = await transaction
    .selectFrom('maintenance.work_order_transition')
    .select(sql<number>`count(*)::integer`.as('step'))
    .where('work_order_id', '=', workOrderId)
    .executeTakeFirstOrThrow();
  return step;
}

const isFieldMove = (to: WorkOrderMove): to is FieldMove => (fieldMoves as readonly string[]).includes(to);

/**
 * Fait avancer l'ordre depuis ce que la personne voyait. S'il a changé entre-temps, rien n'est appliqué : les deux
 * versions attendent qu'une personne choisisse. Approuver, annuler et vérifier demandent le réseau.
 */
export async function moveSeenWorkOrder(
  transaction: TenantTransaction,
  caller: Caller,
  { workOrderId, to, reason: text, seen }: { workOrderId: WorkOrderId; to: WorkOrderMove; reason?: string | null; seen: SeenOrder },
): Promise<MoveResult> {
  if (!isFieldMove(to)) refuse('maintenance.needs_network');
  const order = await locked(transaction, caller, workOrderId, () => 'work_order.execute');
  const step = await stepOf(transaction, workOrderId);
  if (order.status === to) return { outcome: 'ALREADY', step };
  if (step === seen.step && order.status === seen.status) {
    if (moves[`${order.status}>${to}`] !== 'work_order.execute') refuse('maintenance.needs_network');
    return moveWorkOrder(transaction, caller, { workOrderId, to, reason: text ?? null });
  }
  await transaction
    .insertInto('maintenance.field_conflict')
    .values({
      tenant_id: activeTenant,
      kind: 'WORK_ORDER_STATUS',
      asset_id: order.target.id,
      defect_id: null,
      work_order_id: workOrderId,
      requested_status: to,
      seen_status: seen.status,
      found_status: order.status,
      happened_at: seen.happenedAt,
      time_doubtful: seen.timeDoubtful,
      reported_by: caller.membershipId,
    })
    .execute();
  return { outcome: 'TO_SETTLE', step };
}

/** Fait avancer l'ordre sur le chemin de l'annexe D. Annuler, ou renvoyer en cours, demande un motif. */
export async function moveWorkOrder(
  transaction: TenantTransaction,
  caller: Caller,
  { workOrderId, to, reason: text }: { workOrderId: WorkOrderId; to: WorkOrderMove; reason?: string | null },
): Promise<MoveResult> {
  // La permission dépend du chemin ; un chemin inconnu demande la plus haute, puis se refuse.
  const order = await forChange(transaction, caller, workOrderId, (from) => moves[`${from}>${to}`] ?? 'work_order.manage');
  const from = order.status;
  if (moves[`${from}>${to}`] === undefined) refuse('maintenance.work_order_transition');
  const why = reason(text);
  if (why === null && (to === 'CANCELLED' || from === 'TO_VERIFY')) refuse('maintenance.reason_required');
  if (to === 'TO_VERIFY' && (await missingFor(transaction, order)).length > 0) refuse('maintenance.work_order_incomplete');
  const row = await translated(
    () =>
      transaction
        .updateTable('maintenance.work_order')
        .set({ status: to, status_by: caller.membershipId, status_reason: why })
        .where('id', '=', workOrderId)
        .returning(['version'])
        .executeTakeFirstOrThrow(),
    refusals,
  );
  const payload =
    to === 'APPROVED' || to === 'TO_VERIFY' ? { assetId: order.target.id } : { assetId: order.target.id, from };
  await recordMaintenanceEvent(transaction, event(caller, order, moveEvents[to], row.version, payload, new Date()));
  return { outcome: 'DONE', step: await stepOf(transaction, workOrderId) };
}

async function missingFor(transaction: TenantTransaction, order: Locked): Promise<ClosureElement[]> {
  const { rows } = await sql<{ missing: ClosureElement[] }>`
    SELECT maintenance.work_order_missing(w.tenant_id, w.id) AS missing
    FROM maintenance.work_order w WHERE w.id = ${order.id}`.execute(transaction);
  return rows[0]?.missing ?? [];
}

/** La personne saisit son propre temps sur l'ordre (`work_order.execute`), pendant le travail. */
export async function recordLabour(
  transaction: TenantTransaction,
  caller: Caller,
  entry: { workOrderId: WorkOrderId; startedAt: Date; endedAt: Date },
): Promise<void> {
  const order = await forChange(transaction, caller, entry.workOrderId, () => 'work_order.execute');
  const startedAt = pastInstant(entry.startedAt);
  const endedAt = pastInstant(entry.endedAt);
  if (endedAt.getTime() <= startedAt.getTime()) refuse('maintenance.labour_end_before_start');
  if (order.status !== 'IN_PROGRESS' && order.status !== 'WAITING_PARTS') refuse('maintenance.work_order_not_open');
  await translated(
    () =>
      transaction
        .insertInto('maintenance.labour_entry')
        .values({
          tenant_id: activeTenant,
          work_order_id: order.id,
          started_at: startedAt,
          ended_at: endedAt,
          recorded_by: caller.membershipId,
        })
        .execute(),
    refusals,
  );
  // Le temps d'une personne est une donnée personnelle (schéma du noyau, partie 3.2) : sa collecte s'inscrit.
  await recordProcessing(transaction, {
    operation: 'COLLECT',
    purpose: 'work_order_execution',
    subjectType: 'membership',
    subjectIds: [caller.membershipId],
  });
}

/** Besoin de pièce, en approvisionnement manuel : aucun stock n'est créé (§21). */
export async function addPart(
  transaction: TenantTransaction,
  caller: Caller,
  part: { workOrderId: WorkOrderId; designation: string; quantity: string; supplier?: string | null },
): Promise<void> {
  const order = await forChange(transaction, caller, part.workOrderId, () => 'work_order.execute');
  if (order.noPartsReason !== null) refuse('maintenance.no_parts_declared');
  if (!(['APPROVED', 'WAITING_PARTS', 'IN_PROGRESS'] as WorkOrderStatus[]).includes(order.status)) {
    refuse('maintenance.work_order_not_open');
  }
  if (!/^\d{1,9}(\.\d{1,3})?$/.test(part.quantity) || !/[1-9]/.test(part.quantity)) refuse('maintenance.quantity_invalid');
  await translated(
    () =>
      transaction
        .insertInto('maintenance.part_requirement')
        .values({
          tenant_id: activeTenant,
          work_order_id: order.id,
          designation: textLine(part.designation, textLimits.title),
          quantity: part.quantity,
          supplier: part.supplier === null || part.supplier === undefined ? null : textLine(part.supplier, textLimits.title),
          recorded_by: caller.membershipId,
        })
        .execute(),
    refusals,
  );
}

/** Déclare qu'aucune pièce n'est nécessaire, avec son motif (M-07). Une fois, et seulement sans pièce saisie. */
export async function declareNoParts(
  transaction: TenantTransaction,
  caller: Caller,
  { workOrderId, reason: text }: { workOrderId: WorkOrderId; reason: string },
): Promise<void> {
  const order = await forChange(transaction, caller, workOrderId, () => 'work_order.execute');
  const why = reason(text) ?? refuse('maintenance.reason_required');
  if (order.noPartsReason !== null) refuse('maintenance.no_parts_declared');
  if (order.status !== 'IN_PROGRESS') refuse('maintenance.work_order_not_open');
  await translated(
    () =>
      transaction
        .updateTable('maintenance.work_order')
        .set({ no_parts_reason: why, no_parts_by: caller.membershipId })
        .where('id', '=', workOrderId)
        .execute(),
    refusals,
  );
}

/** Constat de réparation : la cause, la confiance qu'on lui donne (ARB-53) et le système réparé. */
export async function addFinding(
  transaction: TenantTransaction,
  caller: Caller,
  finding: { workOrderId: WorkOrderId; cause: string; confidence: CausalConfidence; systemCode?: string | null | undefined },
): Promise<void> {
  const order = await forChange(transaction, caller, finding.workOrderId, () => 'work_order.execute');
  if (order.status !== 'IN_PROGRESS' && order.status !== 'WAITING_PARTS') refuse('maintenance.work_order_not_open');
  await translated(
    () =>
      transaction
        .insertInto('maintenance.repair_finding')
        .values({
          tenant_id: activeTenant,
          work_order_id: order.id,
          cause: description(finding.cause),
          causal_confidence: finding.confidence,
          system_code: finding.systemCode ?? null,
          recorded_by: caller.membershipId,
        })
        .execute(),
    refusals,
  );
}

/**
 * Signe la remise en service (`work_order.release`) d'un ordre « À vérifier ». La base clôt l'ordre, résout ses
 * anomalies et termine la panne de l'actif si l'anomalie qui l'a causée est résolue, si aucune autre anomalie
 * critique n'y reste et si aucun autre ordre n'y est ouvert ; toute autre immobilisation reste ouverte. Celui qui a saisi du
 * temps sur l'ordre ne signe qu'avec un motif d'exception, gardé et visible (§30.9).
 */
export async function releaseWorkOrder(
  transaction: TenantTransaction,
  caller: Caller,
  release: { workOrderId: WorkOrderId; exceptionReason?: string | null; note?: string | null },
): Promise<void> {
  const order = await forChange(transaction, caller, release.workOrderId, () => 'work_order.release');
  if (order.status !== 'TO_VERIFY') refuse('maintenance.work_order_transition');
  const exception = reason(release.exceptionReason);
  const worked = await transaction
    .selectFrom('maintenance.labour_entry')
    .select('id')
    .where('work_order_id', '=', order.id)
    .where('recorded_by', '=', caller.membershipId)
    .executeTakeFirst();
  if (worked && exception === null) refuse('maintenance.own_work');
  if (!worked && exception !== null) refuse('maintenance.needless_exception');
  const downtime = await transaction
    .selectFrom('maintenance.downtime_event')
    .select(['id', 'planned', 'started_at'])
    .where('asset_id', '=', order.target.id)
    .where('ended_at', 'is', null)
    .executeTakeFirst();
  const signed = await translated(
    () =>
      transaction
        .insertInto('maintenance.technical_release')
        .values({
          tenant_id: activeTenant,
          work_order_id: order.id,
          signed_by: caller.membershipId,
          exception_reason: exception,
          note: reason(release.note),
        })
        .returning(['signed_at'])
        .executeTakeFirstOrThrow(),
    refusals,
  );
  const closed = await transaction
    .selectFrom('maintenance.work_order')
    .select(['version', 'closed_at'])
    .where('id', '=', order.id)
    .executeTakeFirstOrThrow();
  const correlationId = randomUUID();
  await recordMaintenanceEvent(
    transaction,
    event(caller, order, 'WorkOrderClosed', closed.version, { assetId: order.target.id, closedAt: signed.signed_at.toISOString() }, signed.signed_at, correlationId),
  );
  await recordMaintenanceEvent(
    transaction,
    event(
      caller,
      order,
      'VehicleReleased',
      closed.version,
      {
        assetId: order.target.id,
        workOrderId: order.id,
        signedBy: caller.membershipId,
        signedAt: signed.signed_at.toISOString(),
        withException: exception !== null,
      },
      signed.signed_at,
      correlationId,
    ),
  );
  if (downtime) {
    const ended = await transaction
      .selectFrom('maintenance.downtime_event')
      .select(['ended_at', 'version'])
      .where('id', '=', downtime.id)
      .executeTakeFirstOrThrow();
    if (ended.ended_at !== null) {
      await recordMaintenanceEvent(transaction, {
        type: 'DowntimeEnded',
        aggregateType: 'downtime_event',
        aggregateId: downtime.id,
        aggregateVersion: ended.version,
        payload: {
          assetId: order.target.id,
          planned: downtime.planned,
          startedAt: downtime.started_at.toISOString(),
          endedAt: ended.ended_at.toISOString(),
        },
        occurredAt: ended.ended_at,
        actor: caller.userId,
        target: order.target,
        channel: caller.channel,
        correlationId,
      });
    }
  }
}

export interface WorkOrderSummary {
  id: WorkOrderId;
  number: number;
  assetId: AssetId;
  kind: WorkOrderKind;
  description: string;
  status: WorkOrderStatus;
  proposedAt: Date;
  closedAt: Date | null;
}

const summaryColumns = [
  'w.id',
  'w.number',
  'w.asset_id',
  'w.kind',
  'w.description',
  'w.status',
  'w.proposed_at',
  'w.closed_at',
] as const;

function summaryOf(row: {
  id: WorkOrderId;
  number: number;
  asset_id: AssetId;
  kind: WorkOrderKind;
  description: string;
  status: WorkOrderStatus;
  proposed_at: Date;
  closed_at: Date | null;
}): WorkOrderSummary {
  return {
    id: row.id,
    number: row.number,
    assetId: row.asset_id,
    kind: row.kind,
    description: row.description,
    status: row.status,
    proposedAt: row.proposed_at,
    closedAt: row.closed_at,
  };
}

/** Les ordres visibles, avec l'actif et son site : lire l'actif suffit. */
function visible(transaction: TenantTransaction, reader: Reader) {
  return transaction
    .selectFrom('maintenance.work_order as w')
    .innerJoin('assets.asset as a', (join) => join.onRef('a.tenant_id', '=', 'w.tenant_id').onRef('a.id', '=', 'w.asset_id'))
    .innerJoin('org.operational_entity as e', (join) =>
      join.onRef('e.tenant_id', '=', 'a.tenant_id').onRef('e.id', '=', 'a.entity_id'),
    )
    .where('e.org_node_id', 'in', reader.visibleNodes('asset.read'));
}

/** Ordres d'un actif, du plus récent au plus ancien. */
export async function listWorkOrders(
  transaction: TenantTransaction,
  reader: Reader,
  assetId: AssetId,
  { limit }: { limit: number },
): Promise<WorkOrderSummary[]> {
  const rows = await visible(transaction, reader)
    .select(summaryColumns)
    .where('w.asset_id', '=', assetId)
    .orderBy('w.proposed_at', 'desc')
    .orderBy('w.id', 'desc')
    .limit(limit)
    .execute();
  return rows.map(summaryOf);
}

export interface WorkOrderDetail extends WorkOrderSummary {
  assetCode: string;
  proposedByMe: boolean;
  noPartsReason: string | null;
  defects: {
    id: DefectId;
    severity: DefectSeverity;
    status: DefectStatus;
    systemCode: string | null;
    description: string;
  }[];
  /** Entretiens que l'ordre traite, et les compteurs que leurs plans suivent. */
  services: { planId: ServicePlanId; name: string; work: string; kinds: ServiceCriterionKind[] }[];
  history: { fromStatus: WorkOrderStatus | null; toStatus: WorkOrderStatus; at: Date; reason: string | null; byMe: boolean }[];
  /** `null` : réservé à l'atelier, et la personne qui lit n'en est pas. */
  labour: { startedAt: Date; endedAt: Date; byMe: boolean }[] | null;
  parts: { designation: string; quantity: string; supplier: string | null; at: Date }[];
  findings: { cause: string; confidence: CausalConfidence; systemCode: string | null; at: Date }[];
  missing: ClosureElement[];
  workedByMe: boolean;
  release: { signedAt: Date; byMe: boolean; exceptionReason: string | null; note: string | null } | null;
}

/**
 * Un ordre et tout ce qui le compose. Le temps passé, donnée personnelle, ne se lit que par l'atelier du site
 * (`work_order_labour.read`, décision du 23/12/2026). Sa lecture est inscrite au carnet (loi 18-07).
 */
export async function readWorkOrder(
  transaction: TenantTransaction,
  reader: Reader,
  workOrderId: WorkOrderId,
): Promise<WorkOrderDetail> {
  const row = await visible(transaction, reader)
    .select(summaryColumns)
    .select(['a.internal_code', 'e.org_node_id', 'w.proposed_by', 'w.no_parts_reason'])
    .select(sql<ClosureElement[]>`maintenance.work_order_missing(w.tenant_id, w.id)`.as('missing'))
    .where('w.id', '=', workOrderId)
    .executeTakeFirst();
  if (!row) throw new AccessDenied();
  const workshop = await reader.can('work_order_labour.read', row.org_node_id);
  const [defects, history, labour, parts, findings, release, services] = await Promise.all([
    transaction
      .selectFrom('maintenance.defect')
      .select(['id', 'severity', 'status', 'system_code', 'description'])
      .where('work_order_id', '=', workOrderId)
      .orderBy('reported_at')
      .orderBy('id')
      .execute(),
    transaction
      .selectFrom('maintenance.work_order_transition')
      .select(['from_status', 'to_status', 'at', 'reason', 'actor_id'])
      .where('work_order_id', '=', workOrderId)
      .orderBy('at')
      .orderBy('id')
      .execute(),
    transaction
      .selectFrom('maintenance.labour_entry')
      .select(['started_at', 'ended_at', 'recorded_by'])
      .where('work_order_id', '=', workOrderId)
      // Hors de l'atelier, seul le temps de la personne est lu, pour savoir si elle a travaillé sur l'ordre.
      .$if(!workshop, (query) => query.where('recorded_by', '=', reader.self))
      .orderBy('started_at')
      .orderBy('id')
      .execute(),
    transaction
      .selectFrom('maintenance.part_requirement')
      .select(['designation', 'quantity', 'supplier', 'created_at'])
      .where('work_order_id', '=', workOrderId)
      .orderBy('created_at')
      .orderBy('id')
      .execute(),
    transaction
      .selectFrom('maintenance.repair_finding')
      .select(['cause', 'causal_confidence', 'system_code', 'created_at'])
      .where('work_order_id', '=', workOrderId)
      .orderBy('created_at')
      .orderBy('id')
      .execute(),
    transaction
      .selectFrom('maintenance.technical_release')
      .select(['signed_at', 'signed_by', 'exception_reason', 'note'])
      .where('work_order_id', '=', workOrderId)
      .executeTakeFirst(),
    sql<WorkOrderDetail['services'][number]>`
      SELECT s.plan_id AS "planId", s.plan_name AS name, s.plan_work AS work, ARRAY(
        SELECT c.kind FROM maintenance.service_plan_criterion c
        WHERE c.tenant_id = s.tenant_id AND c.plan_id = s.plan_id AND c.plan_version = s.plan_version
        ORDER BY array_position(ARRAY['KM', 'HOURS', 'CYCLES', 'DAYS'], c.kind)) AS kinds
      FROM maintenance.work_order_service s
      WHERE s.work_order_id = ${workOrderId} ORDER BY lower(s.plan_name), s.plan_id`.execute(transaction),
  ]);
  const others = [...new Set(labour.map(({ recorded_by }) => recorded_by))].filter((id) => id !== reader.self);
  await recordProcessing(transaction, {
    operation: 'READ',
    purpose: 'work_order_follow_up',
    subjectType: 'membership',
    subjectIds: others,
  });
  const me = (id: MembershipId) => id === reader.self;
  return {
    ...summaryOf(row),
    assetCode: row.internal_code,
    proposedByMe: me(row.proposed_by),
    noPartsReason: row.no_parts_reason,
    defects: defects.map((one) => ({
      id: one.id,
      severity: one.severity,
      status: one.status,
      systemCode: one.system_code,
      description: one.description,
    })),
    services: services.rows,
    history: history.map((one) => ({
      fromStatus: one.from_status,
      toStatus: one.to_status,
      at: one.at,
      reason: one.reason,
      byMe: me(one.actor_id),
    })),
    labour: workshop
      ? labour.map((one) => ({ startedAt: one.started_at, endedAt: one.ended_at, byMe: me(one.recorded_by) }))
      : null,
    parts: parts.map((one) => ({
      designation: one.designation,
      quantity: one.quantity,
      supplier: one.supplier,
      at: one.created_at,
    })),
    findings: findings.map((one) => ({
      cause: one.cause,
      confidence: one.causal_confidence,
      systemCode: one.system_code,
      at: one.created_at,
    })),
    missing: row.missing,
    workedByMe: labour.some(({ recorded_by }) => me(recorded_by)),
    release: release
      ? {
          signedAt: release.signed_at,
          byMe: me(release.signed_by),
          exceptionReason: release.exception_reason,
          note: release.note,
        }
      : null,
  };
}
