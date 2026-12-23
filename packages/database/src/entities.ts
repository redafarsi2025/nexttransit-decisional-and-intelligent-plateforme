// Entités opérationnelles (ARB-19) : ce à quoi chaque module rattache ses objets (un actif « est » une entité).
// Commune à tous les modules : elle s'écrit ici, jamais dans un module (database/owners.json).
import type { MembershipId, OperationalEntityId, OrgNodeId } from '@nexttransit/domain';
import { sql } from 'kysely';
import { activeTenant, type TenantTransaction } from './tenant.js';

export interface NewOperationalEntity {
  /** Code stable en majuscules (`ASSET`) ; son libellé vient d'un référentiel traduit. */
  entityType: string;
  /** Le seul nœud qui en répond. */
  orgNodeId: OrgNodeId;
  /** Nom lisible donné par le client, par exemple l'identifiant interne d'un actif. */
  label: string;
  createdBy: MembershipId;
}

/** Crée l'entité dans la transaction du client. Le droit d'agir sur le nœud est vérifié par le module appelant. */
export async function createOperationalEntity(
  transaction: TenantTransaction,
  { entityType, orgNodeId, label, createdBy }: NewOperationalEntity,
): Promise<OperationalEntityId> {
  const { id } = await transaction
    .insertInto('org.operational_entity')
    .values({
      tenant_id: activeTenant,
      entity_type: entityType,
      org_node_id: orgNodeId,
      label,
      created_by: createdBy,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

/** Rattache l'entité à un autre nœud. Le droit d'agir sur les deux nœuds est vérifié par le module appelant. */
export async function moveOperationalEntity(
  transaction: TenantTransaction,
  id: OperationalEntityId,
  orgNodeId: OrgNodeId,
): Promise<void> {
  await transaction
    .updateTable('org.operational_entity')
    .set({ org_node_id: orgNodeId, version: sql`version + 1` })
    .where('id', '=', id)
    .execute();
}
