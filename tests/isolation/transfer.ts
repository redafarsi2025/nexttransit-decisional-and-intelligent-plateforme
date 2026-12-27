import type { AssetId, MembershipId, OrgNodeId, TenantId } from '@nexttransit/domain';
import type pg from 'pg';

/** Un transfert passé, parti la veille : la base refuse d'écrire l'histoire après coup, d'où l'écriture sans déclencheur. */
export async function pastTransfer(
  admin: pg.Client,
  { tenant, asset, from, to, by, arrivedAt, departedAt = new Date(arrivedAt.getTime() - 86_400_000) }: { tenant: TenantId; asset: AssetId; from: OrgNodeId; to: OrgNodeId; by: MembershipId; arrivedAt: Date; departedAt?: Date },
): Promise<void> {
  await admin.query('BEGIN');
  try {
    await admin.query('SET LOCAL session_replication_role = replica');
    await admin.query(
      `INSERT INTO assets.asset_movement (tenant_id, asset_id, from_node_id, to_node_id, departed_at, created_by, arrived_at, received_at, received_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $6)`,
      [tenant, asset, from, to, departedAt, by, arrivedAt],
    );
    await admin.query('UPDATE org.operational_entity SET org_node_id = $2 WHERE id = (SELECT entity_id FROM assets.asset WHERE id = $1)', [asset, to]);
    await admin.query('COMMIT');
  } catch (error) {
    await admin.query('ROLLBACK');
    throw error;
  }
}
