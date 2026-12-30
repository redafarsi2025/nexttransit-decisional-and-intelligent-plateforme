// La réception, en deux temps : le message entre dans la boîte tel qu'il est arrivé, puis il est jugé. Le worker peut
// s'arrêter entre les deux sans rien perdre, et relire le même message n'ajoute rien.
import { activeTenant, recordProcessing, sql, type TenantTransaction } from '@nexttransit/database';
import type { ReceptionMode, TraccarForwardRequest } from '@nexttransit/contracts';
import type { DeviceId } from '@nexttransit/domain';
import { fixOf, readFlespiMessage, type ReceivedMessage } from './flespi.js';
import { readTraccarMessage } from './traccar.js';

/** Finalité inscrite au carnet de la loi 18-07. */
export const positionPurpose = 'vehicle_position';

export interface ReadDevice {
  id: DeviceId;
  ident: string;
  assignedAt: Date;
}

/** Le mode de Flespi qui vaut pour ce client : le plus restrictif du sien et de celui de la plateforme. */
export async function receptionMode(transaction: TenantTransaction): Promise<ReceptionMode> {
  const { rows } = await sql<{ mode: ReceptionMode }>`SELECT telemetry.flespi_mode(${activeTenant}) AS mode`.execute(transaction);
  return rows[0]?.mode ?? 'DISABLED';
}

/** Range les messages d'un boîtier dans la boîte de réception, et rend combien sont nouveaux. */
export async function receiveFlespiMessages(
  transaction: TenantTransaction,
  device: ReadDevice,
  messages: readonly Readonly<Record<string, unknown>>[],
): Promise<number> {
  const kept = messages
    .map(readFlespiMessage)
    .filter((message): message is ReceivedMessage => message !== null)
    // Le client et le boîtier viennent de notre attribution ; un message qui porte un autre numéro n'est pas à lui.
    .filter(({ measuredAt, payload }) => measuredAt >= device.assignedAt && (payload.ident === undefined || payload.ident === device.ident));
  if (kept.length === 0) return 0;
  const added = await transaction
    .insertInto('telemetry.telemetry_inbox')
    .values(
      kept.map(({ measuredAt, receivedAt, payload }) => ({
        tenant_id: activeTenant,
        device_id: device.id,
        source: 'FLESPI' as const,
        measured_at: measuredAt,
        received_at: receivedAt,
        payload: JSON.stringify(payload),
      })),
    )
    .onConflict((conflict) => conflict.constraint('telemetry_inbox_message_key').doNothing())
    .returning('id')
    .execute();
  return added.length;
}

/** Dépose les positions Traccar déjà réduites par le contrat du webhook ou par le client REST. */
export async function receiveTraccarMessages(
  transaction: TenantTransaction,
  device: ReadDevice,
  messages: readonly TraccarForwardRequest[],
): Promise<number> {
  const kept = messages
    .map((message) => readTraccarMessage(message, device.ident))
    .filter((message) => message.measuredAt >= device.assignedAt);
  if (kept.length === 0) return 0;
  const added = await transaction
    .insertInto('telemetry.telemetry_inbox')
    .values(
      kept.map(({ measuredAt, receivedAt, payload }) => ({
        tenant_id: activeTenant,
        device_id: device.id,
        source: 'TRACCAR' as const,
        measured_at: measuredAt,
        received_at: receivedAt,
        payload: JSON.stringify(payload),
      })),
    )
    .onConflict((conflict) => conflict.constraint('telemetry_inbox_message_key').doNothing())
    .returning('id')
    .execute();
  return added.length;
}

/**
 * Juge au plus `limit` messages en attente, et rend combien l'ont été. Une position se garde à la seconde : la même
 * mesure, reçue deux fois ou par deux sources, n'en fait qu'une.
 */
export async function judgeMessages(
  transaction: TenantTransaction,
  { clockToleranceMinutes, limit }: { clockToleranceMinutes: number; limit: number },
): Promise<number> {
  const { rows: pending } = await sql<{
    id: string;
    device_id: DeviceId;
    source: 'FLESPI' | 'TRACCAR';
    measured_at: Date;
    received_at: Date | null;
    payload: Record<string, unknown>;
    future: boolean;
    released: boolean;
  }>`
    SELECT i.id, i.device_id, i.source, i.measured_at, i.received_at, i.payload,
      i.measured_at > clock_timestamp() + make_interval(mins => ${clockToleranceMinutes}) AS future,
      d.released_at IS NOT NULL AND i.measured_at >= d.released_at AS released
    FROM telemetry.telemetry_inbox i
    JOIN telemetry.device d ON d.tenant_id = i.tenant_id AND d.id = i.device_id
    WHERE i.state = 'PENDING' ORDER BY i.measured_at, i.id LIMIT ${limit} FOR UPDATE OF i SKIP LOCKED`.execute(transaction);
  if (pending.length === 0) return 0;
  const open = (await receptionMode(transaction)) !== 'DISABLED';
  const judged = pending.map((message) => {
    const fix = fixOf(message.payload);
    if (!open || message.released) return { message, fix, rejection: 'CLOSED' as const };
    if (message.future) return { message, fix, rejection: 'FUTURE' as const };
    if (fix.kind === 'UNREADABLE') return { message, fix, rejection: 'UNREADABLE' as const };
    return { message, fix, rejection: null };
  });
  // Dans une même seconde, une position l'emporte sur un signe de vie, qu'ils arrivent ensemble ou non.
  const measures = Map.groupBy(
    judged.filter(({ rejection }) => rejection === null).map((one) => ({ ...one, second: Math.floor(one.message.measured_at.getTime() / 1000) * 1000 })),
    ({ message, second }) => `${message.device_id} ${String(second)}`,
  );
  if (measures.size > 0) {
    await transaction
      .insertInto('telemetry.gps_position')
      .values(
        [...measures.values()]
          .flatMap((same) => same.find(({ fix }) => fix.kind === 'PLACE') ?? same.slice(0, 1))
          .map(({ message, fix, second }) => ({
            tenant_id: activeTenant,
            device_id: message.device_id,
            source: message.source,
            measured_at: new Date(second),
            received_at: message.received_at,
            latitude: fix.kind === 'PLACE' ? fix.latitude.toFixed(6) : null,
            longitude: fix.kind === 'PLACE' ? fix.longitude.toFixed(6) : null,
          })),
      )
      .onConflict((conflict) =>
        conflict
          .constraint('gps_position_measure_key')
          .doUpdateSet((eb) => ({ latitude: eb.ref('excluded.latitude'), longitude: eb.ref('excluded.longitude'), received_at: eb.ref('excluded.received_at') }))
          .where('telemetry.gps_position.latitude', 'is', null)
          .where('excluded.latitude', 'is not', null),
      )
      .execute();
  }
  for (const [rejection, messages] of Map.groupBy(judged, (one) => one.rejection)) {
    await transaction
      .updateTable('telemetry.telemetry_inbox')
      .set({ state: rejection === null ? 'DONE' : 'REJECTED', rejection })
      .where('id', 'in', messages.map(({ message }) => message.id))
      .execute();
  }
  return pending.length;
}

/** Efface les messages bruts et les positions qui ont dépassé leur durée de conservation (§37.1). */
export async function eraseOldPositions(
  transaction: TenantTransaction,
  { rawKeepDays, positionKeepDays }: { rawKeepDays: number; positionKeepDays: number },
): Promise<void> {
  const { rows } = await sql<{ device_id: DeviceId }>`
    WITH raw AS (
      DELETE FROM telemetry.telemetry_inbox WHERE ingested_at < clock_timestamp() - make_interval(days => ${rawKeepDays}) RETURNING device_id
    ), erased AS (
      DELETE FROM telemetry.gps_position WHERE measured_at < clock_timestamp() - make_interval(days => ${positionKeepDays}) RETURNING device_id
    )
    SELECT device_id FROM raw UNION SELECT device_id FROM erased`.execute(transaction);
  await recordProcessing(transaction, {
    operation: 'ERASE',
    purpose: positionPurpose,
    subjectType: 'device',
    subjectIds: rows.map(({ device_id: id }) => id),
  });
}
