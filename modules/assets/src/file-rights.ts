// Ce qu'une personne peut faire des fichiers joints à une dépense ou au document d'un équipement (mission 3.36) : les
// mêmes droits que sur l'enregistrement lui-même.
import type { AttachmentRights } from '@nexttransit/contracts';
import type { TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type AssetDocumentId, type ExpenseId, type OrgNodeId } from '@nexttransit/domain';
import type { AssetPermission, Reader } from './caller.js';
import { assetPlace } from './places.js';

type Rights = Pick<Reader, 'can'>;

async function rightsAt({ can }: Rights, node: OrgNodeId, read: AssetPermission, manage: AssetPermission): Promise<AttachmentRights> {
  const manages = await can(manage, node);
  return { read: await can(read, node), add: manages, manage: manages, prices: true };
}

export async function expenseFileRights(transaction: TenantTransaction, reader: Rights, id: ExpenseId): Promise<AttachmentRights> {
  const expense = await transaction.selectFrom('assets.expense').select('org_node_id').where('id', '=', id).executeTakeFirst();
  if (!expense) throw new AccessDenied();
  return rightsAt(reader, expense.org_node_id, 'expense.read', 'expense.manage');
}

export async function documentFileRights(transaction: TenantTransaction, reader: Rights, id: AssetDocumentId): Promise<AttachmentRights> {
  const document = await transaction.selectFrom('assets.asset_document').select('asset_id').where('id', '=', id).executeTakeFirst();
  if (!document) throw new AccessDenied();
  const { site } = await assetPlace(transaction, document.asset_id);
  return rightsAt(reader, site, 'asset.read', 'asset.manage');
}
