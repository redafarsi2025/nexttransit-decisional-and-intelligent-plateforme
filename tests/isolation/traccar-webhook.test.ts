// Réception Traccar : authentification machine, identité résolue côté serveur et pipeline commun en mode d'essai.
import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Traccar } from '../../apps/workers/dist/traccar.js';
import { assignDevice, releaseDevice, setPlatformMode, setTenantMode } from '../../tools/telemetry-settings.ts';
import { fleetOf } from './fleet.ts';
import { eventually, startProduct, type Product } from './product.ts';

let product: Product;
let admin: pg.Client;
const signed = { by: 'Exploitant fictif', reason: 'Essai automatique Traccar' };
let traccarId = 4_294_967_296;
let ident = '';

let forwardedPosition: {
  deviceId: number;
  fixTime: string;
  serverTime?: string;
  valid: boolean;
  latitude: number;
  longitude: number;
} | null = null;

const traccar: Traccar = {
  devices: () => Promise.resolve([{ id: traccarId, uniqueId: ident }]),
  positions: (deviceId) => Promise.resolve(forwardedPosition?.deviceId === deviceId ? [forwardedPosition] : []),
};

beforeAll(async () => {
  product = await startProduct(undefined, undefined, null, traccar);
  admin = await product.database.connect();
});
afterAll(async () => {
  await (product as Product | undefined)?.stop();
});

describe('réception Traccar', () => {
  it('refuse les secrets absents ou faux, et n’exige pas Origin pour la route machine', async () => {
    const body = {
      position: {
        deviceId: traccarId,
        fixTime: new Date().toISOString(),
        valid: true,
        latitude: 35.6987,
        longitude: -0.6349,
      },
    };
    const absent = await product.send('POST', '/integrations/traccar/positions', {
      body,
      headers: { origin: undefined },
    });
    const wrong = await product.send('POST', '/integrations/traccar/positions', {
      body,
      headers: { origin: undefined, 'x-nexttransit-traccar-token': randomBytes(32).toString('base64url') },
    });
    expect(absent.status).toBe(401);
    expect(wrong.status).toBe(401);
  });


  it('résout une position tardive vers le client qui détenait le boîtier à son heure de mesure', async () => {
    traccarId += 1;
    const oldClient = await product.signUp();
    const oldRows = await admin.query<{ tenant_id: string }>(
      'SELECT m.tenant_id FROM iam.tenant_membership m JOIN iam.user_identity u ON u.id = m.user_id WHERE u.email = $1',
      [oldClient.email],
    );
    const oldTenant = oldRows.rows[0]?.tenant_id;
    if (!oldTenant) throw new Error('Ancien client fictif introuvable');

    const newClient = await product.signUp();
    const newRows = await admin.query<{ tenant_id: string }>(
      'SELECT m.tenant_id FROM iam.tenant_membership m JOIN iam.user_identity u ON u.id = m.user_id WHERE u.email = $1',
      [newClient.email],
    );
    const newTenant = newRows.rows[0]?.tenant_id;
    if (!newTenant) throw new Error('Nouveau client fictif introuvable');

    await setPlatformMode(admin, 'TEST_ONLY', signed);
    await setTenantMode(admin, oldTenant, { ...signed, fictitious: true, mode: 'TEST_ONLY' });
    await setTenantMode(admin, newTenant, { ...signed, fictitious: true, mode: 'TEST_ONLY' });

    ident = `98${String(Math.floor(Math.random() * 1e13)).padStart(13, '0')}`;
    const oldDeviceId = await assignDevice(admin, oldTenant, ident, signed);
    await admin.query('BEGIN');
    await admin.query("SET LOCAL session_replication_role = 'replica'");
    await admin.query("UPDATE telemetry.device SET assigned_at = assigned_at - interval '2 days' WHERE id = $1", [oldDeviceId]);
    await admin.query('COMMIT');

    expect(await releaseDevice(admin, oldTenant, ident, signed)).toBe(true);
    const newDeviceId = await assignDevice(admin, newTenant, ident, signed);
    const { rows: oldRowsAfterRelease } = await admin.query<{ released_at: Date }>(
      'SELECT released_at FROM telemetry.device WHERE id = $1',
      [oldDeviceId],
    );
    const releasedAt = oldRowsAfterRelease[0]?.released_at;
    if (!releasedAt) throw new Error('Fin de l’ancienne attribution absente');
    const measuredAt = new Date(Math.floor((releasedAt.getTime() - 30_000) / 1000) * 1000);
    forwardedPosition = { deviceId: traccarId, fixTime: measuredAt.toISOString(), serverTime: new Date().toISOString(), valid: true, latitude: 36.1898, longitude: 5.4108 };

    const accepted = await product.send('POST', '/integrations/traccar/positions', {
      body: {
        position: {
          deviceId: traccarId,
          fixTime: measuredAt.toISOString(),
          serverTime: new Date().toISOString(),
          valid: true,
          latitude: 36.1898,
          longitude: 5.4108,
        },
      },
      headers: {
        origin: undefined,
        'x-nexttransit-traccar-token': product.traccarForwardToken,
      },
    });
    expect(accepted.status).toBe(202);

    const oldPosition = await eventually('position tardive conservée chez son ancien client', async () => {
      const result = await admin.query<{ tenant_id: string; device_id: string; measured_at: Date }>(
        'SELECT tenant_id, device_id, measured_at FROM telemetry.gps_position WHERE device_id = $1',
        [oldDeviceId],
      );
      return result.rows[0];
    });
    expect(oldPosition.tenant_id).toBe(oldTenant);
    expect(oldPosition.device_id).toBe(oldDeviceId);
    expect(oldPosition.measured_at).toEqual(measuredAt);
    const { rows: newPositions } = await admin.query('SELECT FROM telemetry.gps_position WHERE device_id = $1', [newDeviceId]);
    expect(newPositions).toHaveLength(0);
  });

  it('vérifie le secret, résout le boîtier par l’API Traccar et ne garde que les champs autorisés', async () => {
    traccarId += 1;
    const { cookie, email } = await product.signUp();
    const fleet = await fleetOf(product, cookie);
    const { rows } = await admin.query<{ tenant_id: string }>(
      'SELECT m.tenant_id FROM iam.tenant_membership m JOIN iam.user_identity u ON u.id = m.user_id WHERE u.email = $1',
      [email],
    );
    const tenant = rows[0]?.tenant_id;
    if (!tenant) throw new Error('Client fictif introuvable');
    await setPlatformMode(admin, 'TEST_ONLY', signed);
    await setTenantMode(admin, tenant, { ...signed, fictitious: true, mode: 'TEST_ONLY' });

    ident = `99${String(Math.floor(Math.random() * 1e13)).padStart(13, '0')}`;
    const deviceId = await assignDevice(admin, tenant, ident, signed);
    // Un boîtier actif, attribué depuis longtemps, doit rester éligible à une position actuelle.
    await admin.query('BEGIN');
    await admin.query("SET LOCAL session_replication_role = 'replica'");
    await admin.query("UPDATE telemetry.device SET assigned_at = assigned_at - interval '60 days' WHERE id = $1", [deviceId]);
    await admin.query('COMMIT');
    const { rows: deviceRows } = await admin.query<{ assigned_at: Date }>(
      'SELECT assigned_at FROM telemetry.device WHERE id = $1',
      [deviceId],
    );
    const assignedAt = deviceRows[0]?.assigned_at;
    if (!assignedAt || assignedAt.getTime() > Date.now() - 31 * 24 * 60 * 60 * 1000) {
      throw new Error('Attribution ancienne du boîtier absente');
    }
    const measuredAt = new Date(Math.floor((Date.now() - 5 * 60_000) / 1000) * 1000);
    forwardedPosition = { deviceId: traccarId, fixTime: measuredAt.toISOString(), serverTime: new Date().toISOString(), valid: true, latitude: 35.6987, longitude: -0.6349 };
    const payload = {
      position: {
        deviceId: traccarId,
        fixTime: measuredAt.toISOString(),
        serverTime: new Date().toISOString(),
        valid: true,
        latitude: 35.6987,
        longitude: -0.6349,
        speed: 87.4,
        attributes: { alarm: true, ignition: true },
        name: 'Ne doit pas être gardé',
      },
      tenantId: '00000000-0000-0000-0000-000000000000',
      assetId: '00000000-0000-0000-0000-000000000000',
    };
    const accepted = await product.send('POST', '/integrations/traccar/positions', {
      body: payload,
      headers: {
        origin: undefined,
        'x-nexttransit-traccar-token': product.traccarForwardToken,
      },
    });
    expect(accepted.status).toBe(202);
    expect(accepted.json()).toEqual({ accepted: true });

    const position = await eventually('position Traccar jugée', async () => {
      const result = await admin.query<{
        tenant_id: string;
        device_id: string;
        source: string;
        measured_at: Date;
        latitude: string | null;
        longitude: string | null;
        trial: boolean;
      }>(
        'SELECT tenant_id, device_id, source, measured_at, latitude, longitude, trial FROM telemetry.gps_position WHERE device_id = $1',
        [deviceId],
      );
      return result.rows[0];
    });
    expect(position).toMatchObject({
      tenant_id: tenant,
      device_id: deviceId,
      source: 'TRACCAR',
      latitude: '35.698700',
      longitude: '-0.634900',
      trial: true,
    });
    const { rows: inbox } = await admin.query<{ payload: Record<string, unknown>; source: string }>(
      'SELECT payload, source FROM telemetry.telemetry_inbox WHERE device_id = $1',
      [deviceId],
    );
    expect(inbox).toHaveLength(1);
    expect(inbox[0]?.source).toBe('TRACCAR');
    expect(Object.keys(inbox[0]?.payload ?? {}).sort()).toEqual([
      'ident',
      'position.latitude',
      'position.longitude',
      'position.valid',
      'server.timestamp',
      'timestamp',
    ]);
    expect(JSON.stringify(inbox[0]?.payload)).not.toMatch(/speed|alarm|ignition|Ne doit pas être gardé|tenantId|assetId/i);

    // La ligne appartient au tenant résolu depuis IMEI, jamais à l'id fourni dans la requête.
    expect(position.tenant_id).toBe(tenant);
    expect(deviceId).not.toBe(fleet.assetId);
  });
});
