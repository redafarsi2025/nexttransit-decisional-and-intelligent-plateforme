// Ce qu'une personne peut faire des fichiers joints à un contrat (mission 3.36) : les mêmes droits que sur sa fiche.
import type { AttachmentRights } from '@nexttransit/contracts';
import type { TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type ContractId } from '@nexttransit/domain';
import type { Reader } from './caller.js';

export async function contractFileRights(transaction: TenantTransaction, { can }: Pick<Reader, 'can'>, id: ContractId): Promise<AttachmentRights> {
  const contract = await transaction
    .selectFrom('commercial.contract as c')
    .innerJoin('org.operational_entity as e', (join) => join.onRef('e.tenant_id', '=', 'c.tenant_id').onRef('e.id', '=', 'c.entity_id'))
    .select('e.org_node_id')
    .where('c.id', '=', id)
    .executeTakeFirst();
  if (!contract) throw new AccessDenied();
  const manages = await can('contract.manage', contract.org_node_id);
  return { read: await can('contract.read', contract.org_node_id), add: manages, manage: manages, prices: true };
}
