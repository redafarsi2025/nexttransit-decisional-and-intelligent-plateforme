// Qui peut lire et changer un dossier : la même réponse pour l'instruction, la décision et son suivi.
import { sql, type DecisionCaseStatus, type RawBuilder, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type AssetId, type ContractId, type DecisionCaseId, type OrgNodeId } from '@nexttransit/domain';
import type { DecisionPermission, NodePermission, Reader } from './caller.js';
import { contractTarget, targetAt, targetOf, type Target } from './places.js';

/** Le droit demandé sur le lieu du dossier, et celui de lire la fiche s'il vise un contrat. */
export async function allowed(reader: Pick<Reader, 'can'>, permission: DecisionPermission, target: Target): Promise<boolean> {
  return (
    (await reader.can(permission, target.site)) &&
    (target.contractId === null || (await reader.can('contract.read', target.site)))
  );
}

/** Ce que vise un dossier ou une alerte : la base garantit un seul des trois. */
export async function targetFrom(
  transaction: TenantTransaction,
  found: { assetId: AssetId | null; contractId: ContractId | null; nodeId: OrgNodeId | null } | undefined,
): Promise<Target> {
  if (found?.assetId) return targetOf(transaction, found.assetId);
  if (found?.contractId) return contractTarget(transaction, found.contractId);
  if (found?.nodeId) return targetAt(transaction, found.nodeId);
  throw new AccessDenied();
}

/** Le dossier, verrouillé pour le changement, et ce qu'il vise. Ne vérifie aucun droit. */
export async function lockCase(
  transaction: TenantTransaction,
  caseId: DecisionCaseId,
): Promise<{ status: DecisionCaseStatus; target: Target }> {
  const found = await transaction
    .selectFrom('decision.control_case')
    .select(['asset_id as assetId', 'contract_id as contractId', 'org_node_id as nodeId', 'status'])
    .where('id', '=', caseId)
    .forNoKeyUpdate()
    .executeTakeFirst();
  if (!found) throw new AccessDenied();
  return { status: found.status, target: await targetFrom(transaction, found) };
}

/** Le dossier verrouillé ; refus d'accès sans la permission sur le lieu qu'il vise. */
export async function forChange(
  transaction: TenantTransaction,
  caller: Pick<Reader, 'can'>,
  caseId: DecisionCaseId,
  permission: (status: DecisionCaseStatus) => DecisionPermission,
): Promise<{ status: DecisionCaseStatus; target: Target }> {
  const found = await lockCase(transaction, caseId);
  if (!(await allowed(caller, permission(found.status), found.target))) throw new AccessDenied();
  return found;
}

/** Condition de lecture d'un dossier « c » dans une requête : son lieu, et la fiche de son contrat. */
export function readableCase(reader: Reader): RawBuilder<boolean> {
  return sql<boolean>`(decision.case_place(c) IN ${reader.visibleNodes('decision_case.read')}
    AND (c.contract_id IS NULL OR decision.case_place(c) IN ${reader.visibleNodes('contract.read')}))`;
}

/** Les gestes qu'un dossier « c » attend de la personne, parmi ceux qu'elle lit : en décider, ou l'instruire. */
export function awaitedCase(reader: Reader, gesture: 'decide' | 'prepare'): RawBuilder<boolean> {
  return gesture === 'decide'
    ? sql<boolean>`(c.status = 'PREPARED' AND decision.case_place(c) IN ${reader.visibleNodes('decision_case.decide')})`
    : sql<boolean>`(c.status IN ('OPEN', 'ABSTAINED') AND decision.case_place(c) IN ${reader.visibleNodes('decision_case.prepare')})`;
}

/** Les mêmes personnes que decision.guard_decision : celles qui ont instruit le dossier « c », une par ligne. */
export const instructors = sql`(SELECT c.opened_by AS id
  UNION SELECT i.added_by FROM decision.case_item i WHERE i.tenant_id = c.tenant_id AND i.case_id = c.id
  UNION SELECT o.added_by FROM decision.decision_option o WHERE o.tenant_id = c.tenant_id AND o.case_id = c.id
  UNION SELECT h.added_by FROM decision.case_hypothesis h WHERE h.tenant_id = c.tenant_id AND h.case_id = c.id
  UNION SELECT s.actor_id FROM decision.case_transition s
    WHERE s.tenant_id = c.tenant_id AND s.case_id = c.id AND s.to_status = 'PREPARED')`;

/** Ce que vise le dossier « c », en un mot : un code d'actif ou de contrat, ou le nom d'un lieu. */
export const caseSubject = sql`coalesce(
  (SELECT s.internal_code FROM assets.asset s WHERE s.tenant_id = c.tenant_id AND s.id = c.asset_id),
  (SELECT k.code FROM commercial.contract k WHERE k.tenant_id = c.tenant_id AND k.id = c.contract_id),
  (SELECT n.name FROM org.org_node n WHERE n.tenant_id = c.tenant_id AND n.id = c.org_node_id))`;

/** Ce qu'il faut pour répondre d'une action de ce dossier : la faire, et lire le dossier. */
export const ownerPermissions = (target: Target): NodePermission[] => [
  'decision_action.execute',
  'decision_case.read',
  ...(target.contractId === null ? [] : (['contract.read'] as const)),
];
