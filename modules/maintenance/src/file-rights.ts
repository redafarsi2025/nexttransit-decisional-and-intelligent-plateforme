// Ce qu'une personne peut faire des fichiers joints à une anomalie, un ordre de travail ou une inspection (mission
// 3.36). Celui qui signale, répare ou mesure joint sa photo ; qui répond de l'enregistrement peut en retirer une autre.
import type { AttachmentRights } from '@nexttransit/contracts';
import type { TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type AssetId, type DefectId, type InspectionId, type WorkOrderId } from '@nexttransit/domain';
import type { MaintenancePermission, Reader } from './caller.js';
import { targetOf } from './places.js';

type Rights = Pick<Reader, 'can'>;

async function rightsAt(
  transaction: TenantTransaction,
  { can }: Rights,
  record: { asset_id: AssetId } | undefined,
  add: MaintenancePermission,
  manage: MaintenancePermission,
): Promise<AttachmentRights> {
  if (!record) throw new AccessDenied();
  const { site } = await targetOf(transaction, record.asset_id);
  const manages = await can(manage, site);
  return { read: await can('asset.read', site), add: manages || (await can(add, site)), manage: manages, prices: false };
}

export async function defectFileRights(transaction: TenantTransaction, reader: Rights, id: DefectId): Promise<AttachmentRights> {
  const defect = await transaction.selectFrom('maintenance.defect').select('asset_id').where('id', '=', id).executeTakeFirst();
  return rightsAt(transaction, reader, defect, 'defect.report', 'defect.triage');
}

export async function workOrderFileRights(transaction: TenantTransaction, reader: Rights, id: WorkOrderId): Promise<AttachmentRights> {
  const order = await transaction.selectFrom('maintenance.work_order').select('asset_id').where('id', '=', id).executeTakeFirst();
  return rightsAt(transaction, reader, order, 'work_order.execute', 'work_order.manage');
}

export async function inspectionFileRights(transaction: TenantTransaction, reader: Rights, id: InspectionId): Promise<AttachmentRights> {
  const inspection = await transaction.selectFrom('maintenance.inspection').select('asset_id').where('id', '=', id).executeTakeFirst();
  return rightsAt(transaction, reader, inspection, 'inspection.record', 'inspection_limit.manage');
}
