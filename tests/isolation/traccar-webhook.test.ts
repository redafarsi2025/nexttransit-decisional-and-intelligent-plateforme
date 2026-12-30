// Réception Traccar : authentification machine, identité résolue côté serveur et pipeline commun en mode d'essai.
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Traccar } from '../../apps/workers/dist/traccar.js';
import { assignDevice, setPlatformMode, setTenantMode } from '../../tools/telemetry-settings.ts';
import { fleetOf } from './fleet.ts';
import { eventually, startProduct, type Product } from './product.ts';

let product: Product;
let admin: pg.Client;
const signed = { by: 'Exploitant fictif', reason: 'Essai automatique Traccar' };
const traccarId = 901;
let ident = '';

const traccar: Traccar = {
  devices: async () => [{ id: traccarId, uniqueId: ident }],
  positions: async () => [],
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
      headers: { origin: undefined, 'x-nexttransit-traccar-token': 'faux' },
    });
    expect(absent.status).toBe(401);
    expect(wrong.status).toBe(401);
  });

  it('vérifie le secret, résout le boîtier par l’API Traccar et ne garde que les champs autorisés', async () => {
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
    const { rows: deviceRows } = await admin.query<{ assigned_at: Date }>(
      'SELECT assigned_at FROM telemetry.device WHERE id = $1',
      [deviceId],
    );
    const assignedAt = deviceRows[0]?.assigned_at;
    if (!assignedAt) throw new Error('Attribution du boîtier absente');
    const measuredAt = new Date(Math.floor(assignedAt.getTime() / 1000) * 1000 + 1_000);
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
        'x-nexttransit-traccar-token': 'JetonTraccarFictifPourLesEssaisSeulement_0123456789',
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
