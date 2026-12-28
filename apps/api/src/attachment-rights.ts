// À quel module appartient l'enregistrement qu'un fichier prouve, et qui y a droit. L'application réunit ; aucun module
// n'en connaît un autre.
import { documentFileRights, expenseFileRights } from '@nexttransit/assets';
import { contractFileRights } from '@nexttransit/commercial';
import type { AttachmentRights, AttachmentTarget, AttachmentTargetKind } from '@nexttransit/contracts';
import type { TenantTransaction } from '@nexttransit/database';
import { caseFileRights } from '@nexttransit/decision';
import type { AssetDocumentId, ContractId, DecisionCaseId, DefectId, ExpenseId, InspectionId, WorkOrderId } from '@nexttransit/domain';
import type { Caller as EvidenceCaller, Reader as EvidenceReader } from '@nexttransit/evidence';
import type { Actor, Session } from '@nexttransit/identity';
import { defectFileRights, inspectionFileRights, workOrderFileRights } from '@nexttransit/maintenance';
import { readers, writers } from './callers.js';

type Readers = ReturnType<typeof readers>;
const rights: Record<AttachmentTargetKind, (transaction: TenantTransaction, reader: Readers, id: string) => Promise<AttachmentRights>> = {
  EXPENSE: (transaction, { assets }, id) => expenseFileRights(transaction, assets, id as ExpenseId),
  CONTRACT: (transaction, { contracts }, id) => contractFileRights(transaction, contracts, id as ContractId),
  ASSET_DOCUMENT: (transaction, { assets }, id) => documentFileRights(transaction, assets, id as AssetDocumentId),
  DEFECT: (transaction, { maintenance }, id) => defectFileRights(transaction, maintenance, id as DefectId),
  WORK_ORDER: (transaction, { maintenance }, id) => workOrderFileRights(transaction, maintenance, id as WorkOrderId),
  INSPECTION: (transaction, { maintenance }, id) => inspectionFileRights(transaction, maintenance, id as InspectionId),
  CASE: (transaction, { decisions }, id) => caseFileRights(transaction, decisions, id as DecisionCaseId),
};

export function evidenceReader(transaction: TenantTransaction, actor: Actor): EvidenceReader {
  const reader = readers(transaction, actor);
  return {
    self: reader.decisions.self,
    rightsOn: ({ kind, id }: AttachmentTarget) => rights[kind](transaction, reader, id),
  };
}

/** Un accès support lit, il n'écrit pas : `writers` le refuse. */
export function evidenceCaller(transaction: TenantTransaction, actor: Actor, session: Session): EvidenceCaller {
  return { ...evidenceReader(transaction, actor), self: writers(transaction, actor, session).assets.membershipId };
}
