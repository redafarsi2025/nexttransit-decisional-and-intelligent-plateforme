// Les boîtiers d'un client, et les équipements qui les ont portés. L'exploitant attribue le boîtier au client ; le client
// dit seulement sur quel équipement il est posé, et depuis quand.
import type { Device } from '@nexttransit/contracts';
import { activeTenant, sql, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, normalizeCode, type AssetId, type DeviceId, type DeviceMappingId, type OrgNodeId } from '@nexttransit/domain';
import { refuse, translated, type Caller, type Reader } from './caller.js';

/** Les boîtiers libres, et ceux dont la personne gère l'équipement. Aucune position. */
export async function listDevices(transaction: TenantTransaction, reader: Reader): Promise<Device[]> {
  const managed = reader.visibleNodes('device.manage');
  const { rows } = await sql<{ [K in keyof Device]: K extends 'assignedAt' ? Date : K extends 'lastSignalAt' ? Date | null : Device[K] }>`
    SELECT d.id, d.ident, d.assigned_at AS "assignedAt",
      (SELECT max(p.measured_at) FROM telemetry.gps_position p WHERE p.tenant_id = d.tenant_id AND p.device_id = d.id) AS "lastSignalAt",
      coalesce((
        SELECT json_agg(json_build_object('id', m.id, 'assetId', a.id, 'assetCode', a.internal_code, 'from', m.valid_from, 'to', m.valid_to)
          ORDER BY m.valid_to IS NOT NULL, m.valid_from DESC, m.created_at DESC)
        FROM telemetry.device_mapping m
        JOIN assets.asset a ON a.tenant_id = m.tenant_id AND a.id = m.asset_id
        JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
        WHERE m.tenant_id = d.tenant_id AND m.device_id = d.id AND e.org_node_id IN ${managed}
      ), '[]') AS periods
    FROM telemetry.device d
    WHERE d.released_at IS NULL AND EXISTS (SELECT FROM ${managed} AS node) AND NOT EXISTS (
      SELECT FROM telemetry.device_mapping m
      JOIN assets.asset a ON a.tenant_id = m.tenant_id AND a.id = m.asset_id
      JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
      WHERE m.tenant_id = d.tenant_id AND m.device_id = d.id AND m.valid_to IS NULL AND e.org_node_id NOT IN ${managed}
    )
    ORDER BY d.ident, d.id`.execute(transaction);
  return rows.map(({ assignedAt, lastSignalAt, ...device }) => ({
    ...device,
    assignedAt: assignedAt.toISOString(),
    lastSignalAt: lastSignalAt?.toISOString() ?? null,
  }));
}

/** L'équipement, verrouillé, si la personne en gère les boîtiers. */
async function managedAsset(transaction: TenantTransaction, caller: Caller, id: AssetId): Promise<{ retired: boolean }> {
  const { rows } = await sql<{ site: OrgNodeId; retired: boolean }>`
    SELECT e.org_node_id AS site, a.lifecycle = 'RETIRED' AS retired FROM assets.asset a
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE a.id = ${id}`.execute(transaction);
  const [asset] = rows;
  if (!asset || !(await caller.can('device.manage', asset.site))) throw new AccessDenied();
  return asset;
}

const close = (transaction: TenantTransaction, caller: Caller, id: DeviceMappingId, at: Date) =>
  translated(() =>
    transaction.updateTable('telemetry.device_mapping').set({ valid_to: at, ended_by: caller.membershipId }).where('id', '=', id).execute(),
  );

/** Pose un boîtier sur un équipement. S'il était sur un autre, cette période se ferme à la même heure. */
export async function attachDevice(
  transaction: TenantTransaction,
  caller: Caller,
  deviceId: DeviceId,
  { assetCode, from }: { assetCode: string; from: Date },
): Promise<DeviceMappingId> {
  // Inconnu ou hors de portée : la même réponse, pour ne pas dire ce qui existe ailleurs.
  const { rows } = await sql<{ id: AssetId }>`
    SELECT a.id FROM assets.asset a
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE a.internal_code = ${normalizeCode(assetCode)} AND e.org_node_id IN ${caller.visibleNodes('device.manage')}`.execute(transaction);
  const assetId = rows[0]?.id ?? refuse('telemetry.asset_unknown');
  const { retired } = await managedAsset(transaction, caller, assetId);
  if (retired) refuse('telemetry.asset_retired');
  const device = await transaction.selectFrom('telemetry.device').select('released_at').where('id', '=', deviceId).executeTakeFirst();
  if (!device) throw new AccessDenied();
  const current = await transaction
    .selectFrom('telemetry.device_mapping')
    .select(['id', 'asset_id'])
    .where('device_id', '=', deviceId)
    .where('valid_to', 'is', null)
    .executeTakeFirst();
  if (current) {
    if (current.asset_id === assetId) refuse('telemetry.mapping_same');
    await managedAsset(transaction, caller, current.asset_id);
    await close(transaction, caller, current.id, from);
  }
  const { id } = await translated(() =>
    transaction
      .insertInto('telemetry.device_mapping')
      .values({ tenant_id: activeTenant, device_id: deviceId, asset_id: assetId, valid_from: from, created_by: caller.membershipId })
      .returning('id')
      .executeTakeFirstOrThrow(),
  );
  return id;
}

/** Retire un boîtier de son équipement. `at` à `null` : il n'y a jamais été, la période est annulée. */
export async function detachDevice(transaction: TenantTransaction, caller: Caller, id: DeviceMappingId, at: Date | null): Promise<void> {
  const mapping = await transaction.selectFrom('telemetry.device_mapping').select(['asset_id', 'valid_from', 'valid_to']).where('id', '=', id).executeTakeFirst();
  if (!mapping) throw new AccessDenied();
  await managedAsset(transaction, caller, mapping.asset_id);
  if (mapping.valid_to) refuse('telemetry.mapping_ended');
  await close(transaction, caller, id, at ?? mapping.valid_from);
}
