// Transferts (§20, M-02) : un départ, puis une arrivée confirmée par le site qui reçoit. Tant qu'elle ne l'est pas,
// l'équipement est « en route » et reste rattaché à son site de départ. Son cycle de vie ne change pas.
import { activeTenant, moveOperationalEntity, sql, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type AssetId, type AssetMovementId, type OrgNodeId } from '@nexttransit/domain';
import { randomUUID } from 'node:crypto';
import { refuse, translated, type AssetRefusal, type Caller } from './caller.js';
import { recordAssetEvent } from './outbox.js';
import { assetPlace, placeOf } from './places.js';

const refusals: Record<string, AssetRefusal> = {
  asset_movement_open_key: 'assets.movement_open',
  asset_movement_same_site: 'assets.movement_same_site',
  asset_movement_site: 'assets.not_a_site',
  asset_movement_order: 'assets.movement_order',
  asset_movement_arrival_order: 'assets.arrival_order',
  asset_movement_ended: 'assets.movement_ended',
  custody_future: 'assets.custody_future',
  custody_asset_retired: 'assets.asset_retired',
};

/** Le lieu visé, s'il est lisible par la personne : son type, et s'il est fermé, lui ou un lieu qui le contient. */
export async function visiblePlace(
  transaction: TenantTransaction,
  caller: Caller,
  node: OrgNodeId,
): Promise<{ type: string; closed: boolean }> {
  const { rows } = await sql<{ type: string; closed: boolean }>`
    WITH RECURSIVE line AS (
      SELECT n.tenant_id, n.parent_id, n.valid_to FROM org.org_node n WHERE n.id = ${node}
      UNION ALL
      SELECT n.tenant_id, n.parent_id, n.valid_to
      FROM line JOIN org.org_node n ON n.tenant_id = line.tenant_id AND n.id = line.parent_id
    )
    SELECT n.type, EXISTS (SELECT FROM line WHERE valid_to <= statement_timestamp()) AS closed
    FROM org.org_node n WHERE n.id = ${node} AND n.id IN ${caller.visibleNodes('asset.read')}`.execute(transaction);
  if (!rows[0]) throw new AccessDenied();
  return rows[0];
}

interface Step {
  id: AssetMovementId;
  from: OrgNodeId;
  to: OrgNodeId;
  at: Date;
}

async function record(transaction: TenantTransaction, caller: Caller, step: 'DEPARTED' | 'ARRIVED' | 'CANCELLED', { id, from, to, at }: Step) {
  const site = step === 'ARRIVED' ? to : from;
  const place = await placeOf(transaction, site);
  await recordAssetEvent(transaction, {
    type: 'AssetTransferred',
    aggregateType: 'asset_movement',
    aggregateId: id,
    aggregateVersion: step === 'DEPARTED' ? 1 : 2,
    payload: { movementId: id, step, fromSiteId: from, toSiteId: to, at: at.toISOString() },
    occurredAt: at,
    actor: caller.userId,
    legalEntityId: place?.legalEntityId ?? null,
    site,
    provenance: { channel: caller.channel, correlationId: randomUUID() },
  });
}

/** Déclare un départ. Il faut gérer le parc du site de départ, et voir le site d'arrivée. */
export async function startMovement(
  transaction: TenantTransaction,
  caller: Caller,
  assetId: AssetId,
  { to, departedAt, reason }: { to: OrgNodeId; departedAt: Date; reason: string | null },
): Promise<AssetMovementId> {
  const asset = await assetPlace(transaction, assetId, true);
  if (!(await caller.can('asset.manage', asset.site))) throw new AccessDenied();
  const destination = await visiblePlace(transaction, caller, to);
  if (destination.type !== 'SITE') refuse('assets.not_a_site');
  if (destination.closed) refuse('assets.site_closed');
  const { id } = await translated(
    () =>
      transaction
        .insertInto('assets.asset_movement')
        .values({
          tenant_id: activeTenant,
          asset_id: assetId,
          from_node_id: asset.site,
          to_node_id: to,
          departed_at: departedAt,
          reason,
          created_by: caller.membershipId,
        })
        .returning('id')
        .executeTakeFirstOrThrow(),
    refusals,
  );
  await record(transaction, caller, 'DEPARTED', { id, from: asset.site, to, at: departedAt });
  return id;
}

/** Le transfert, une fois son équipement verrouillé : deux personnes ne le terminent pas en même temps. */
async function lockedMovement(transaction: TenantTransaction, id: AssetMovementId) {
  const movement = await transaction
    .selectFrom('assets.asset_movement as m')
    .innerJoin('assets.asset as a', (join) => join.onRef('a.tenant_id', '=', 'm.tenant_id').onRef('a.id', '=', 'm.asset_id'))
    .select(['m.asset_id', 'm.from_node_id', 'm.to_node_id', 'a.entity_id'])
    .where('m.id', '=', id)
    .executeTakeFirst();
  if (!movement) throw new AccessDenied();
  await assetPlace(transaction, movement.asset_id, true);
  return movement;
}

/**
 * Confirme l'arrivée : le site qui reçoit le fait. L'équipement change alors de site, et qui l'avait ne l'a plus ; une
 * nouvelle affectation dit à qui il est confié sur place.
 */
export async function confirmArrival(transaction: TenantTransaction, caller: Caller, id: AssetMovementId, arrivedAt: Date): Promise<void> {
  const movement = await lockedMovement(transaction, id);
  if (!(await caller.can('asset.manage', movement.to_node_id))) throw new AccessDenied();
  await translated(
    () =>
      transaction
        .updateTable('assets.asset_movement')
        .set({ arrived_at: arrivedAt, received_by: caller.membershipId })
        .where('id', '=', id)
        .execute(),
    refusals,
  );
  await transaction
    .updateTable('assets.asset_assignment')
    .set({ ends_at: arrivedAt, ended_by: caller.membershipId })
    .where('asset_id', '=', movement.asset_id)
    .where('ends_at', 'is', null)
    .where('voided_at', 'is', null)
    .execute();
  await moveOperationalEntity(transaction, movement.entity_id, movement.to_node_id);
  await record(transaction, caller, 'ARRIVED', { id, from: movement.from_node_id, to: movement.to_node_id, at: arrivedAt });
}

/** Le départ n'a pas eu lieu, ou l'équipement est revenu : il est toujours sur son site de départ. */
export async function cancelMovement(transaction: TenantTransaction, caller: Caller, id: AssetMovementId, reason: string): Promise<void> {
  const movement = await lockedMovement(transaction, id);
  if (!(await caller.can('asset.manage', movement.from_node_id))) throw new AccessDenied();
  await translated(
    () =>
      transaction
        .updateTable('assets.asset_movement')
        .set({ cancelled_by: caller.membershipId, cancel_reason: reason })
        .where('id', '=', id)
        .execute(),
    refusals,
  );
  await record(transaction, caller, 'CANCELLED', { id, from: movement.from_node_id, to: movement.to_node_id, at: new Date() });
}
