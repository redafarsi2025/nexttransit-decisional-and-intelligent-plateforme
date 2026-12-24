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

/** Ce qu'il faut pour répondre d'une action de ce dossier : la faire, et lire le dossier. */
export const ownerPermissions = (target: Target): NodePermission[] => [
  'decision_action.execute',
  'decision_case.read',
  ...(target.contractId === null ? [] : (['contract.read'] as const)),
];
