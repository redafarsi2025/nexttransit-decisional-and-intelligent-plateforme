import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server, type RequestListener } from 'node:http';
import { type AddressInfo } from 'node:net';
import { traccarForwardRequest, traccarForwardSignal, traccarInstant } from '@nexttransit/contracts';
import { readSettings, settings } from '@nexttransit/settings';
import { afterEach, describe, expect, it } from 'vitest';
import { openTraccar, TraccarFailure } from '../apps/workers/dist/traccar.js';

let server: Server | undefined;
let close: (() => Promise<void>) | undefined;

async function serve(handler: RequestListener) {
  server = createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server?.once('error', reject);
    server?.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address() as AddressInfo;
  close = () => new Promise<void>((resolve, reject) => {
    server?.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
  return `http://127.0.0.1:${String(address.port)}`;
}

afterEach(async () => {
  await close?.();
  server = undefined;
  close = undefined;
});

describe('Traccar contract and REST client', () => {
  it('accepts the compact timezone offset used by Traccar 6.x and strips device/attribute fields', () => {
    const value = '2020-11-19T14:41:22.000+0000';
    expect(traccarInstant.parse(value)).toBe(value);
    const parsed = traccarForwardRequest.parse({
      position: {
        deviceId: 4_294_967_296,
        fixTime: value,
        serverTime: '2020-11-19T14:41:23.315+0000',
        valid: true,
        latitude: 43.08864,
        longitude: -87.879163,
        speed: 58,
        attributes: { ignition: true, batteryLevel: 88 },
      },
      device: { id: 4_294_967_296, uniqueId: '123456789012345', name: 'Do not retain', phone: '000' },
      tenantId: '00000000-0000-0000-0000-000000000000',
    });
    expect(parsed).toEqual({
      position: {
        deviceId: 4_294_967_296,
        fixTime: value,
        serverTime: '2020-11-19T14:41:23.315+0000',
        valid: true,
        latitude: 43.08864,
        longitude: -87.879163,
      },
    });
    expect(traccarInstant.safeParse('not-a-date').success).toBe(false);
    expect(traccarInstant.safeParse('2020-11-19').success).toBe(false);
  });

  it('stores only a Traccar device/time signal for the wake-up queue', () => {
    expect(traccarForwardSignal.parse({
      traccarDeviceId: 4_294_967_296,
      fixTime: '2020-11-19T14:41:22.000+0000',
    })).toEqual({
      traccarDeviceId: 4_294_967_296,
      fixTime: '2020-11-19T14:41:22.000+0000',
    });
    expect(traccarForwardSignal.safeParse({
      traccarDeviceId: 4_294_967_296,
      fixTime: '2020-11-19T14:41:22.000+0000',
      latitude: 43.08,
      longitude: -0.87,
    }).success).toBe(false);
  });

  it('authenticates REST calls, reads bounded fields, and discards sensitive response fields', async () => {
    const token = randomBytes(32).toString('base64url');
    const headers: string[] = [];
    const paths: string[] = [];
    const url = await serve((request, response) => {
      headers.push(String(request.headers.authorization));
      paths.push(request.url ?? '');
      response.setHeader('content-type', 'application/json');
      if (request.url?.startsWith('/api/devices?')) {
        response.end(JSON.stringify([{ id: 4_294_967_296, uniqueId: '123456789012345', name: 'Private name', phone: '000', attributes: { personal: true } }]));
      } else if (request.url?.startsWith('/api/positions?')) {
        response.end(JSON.stringify([{
          deviceId: 4_294_967_296,
          fixTime: '2020-11-19T14:41:22.000+0000',
          serverTime: '2020-11-19T14:41:23.315+0000',
          valid: true,
          latitude: 43.08864,
          longitude: -87.879163,
          speed: 58,
          attributes: { ignition: true },
        }]));
      } else {
        response.statusCode = 404;
        response.end('{}');
      }
    });
    const traccar = openTraccar({ url, token });
    if (!traccar) throw new Error('Client Traccar non ouvert');
    expect(await traccar.devices()).toEqual([{ id: 4_294_967_296, uniqueId: '123456789012345' }]);
    const positions = await traccar.positions(4_294_967_296, new Date('2020-11-19T00:00:00Z'), new Date('2020-11-20T00:00:00Z'));
    expect(positions).toEqual([{
      deviceId: 4_294_967_296,
      fixTime: '2020-11-19T14:41:22.000+0000',
      serverTime: '2020-11-19T14:41:23.315+0000',
      valid: true,
      latitude: 43.08864,
      longitude: -87.879163,
    }]);
    expect(headers).toEqual([`Bearer ${token}`, `Bearer ${token}`]);
    expect(paths[0]).toContain('excludeAttributes=true');
    expect(paths[0]).not.toContain('all=true');
    expect(paths[0]).toContain('limit=');
    expect(paths[0]).toContain('offset=0');
    expect(paths[1]).toContain('deviceId=4294967296');
    expect(paths[1]).toContain('from=');
    expect(paths[1]).toContain('to=');
    expect(paths[1]).not.toContain('limit=');
    expect(paths[1]).not.toContain('offset=');
    expect(JSON.stringify(positions)).not.toMatch(/Private name|phone|speed|attributes|ignition/);
  });

  it('subdivides a Traccar history window when report.maxPositions saturates the response', async () => {
    const token = randomBytes(32).toString('base64url');
    const from = new Date('2020-11-19T00:00:00.000Z');
    const to = new Date('2020-11-20T00:00:00.000Z');
    const middle = from.getTime() + Math.floor((to.getTime() - from.getTime()) / 2);
    const calls: { from: number; to: number; url: string }[] = [];
    const maximum = settings.telemetry.traccarMaxPositionsPerQuery;
    const url = await serve((request, response) => {
      const address = new URL(request.url ?? '/', 'http://traccar.test');
      const start = Date.parse(address.searchParams.get('from') ?? '');
      const end = Date.parse(address.searchParams.get('to') ?? '');
      calls.push({ from: start, to: end, url: request.url ?? '' });
      response.setHeader('content-type', 'application/json');
      if (start === from.getTime() && end === to.getTime()) {
        response.end(JSON.stringify(Array.from({ length: maximum }, (_, index) => ({
          deviceId: 77,
          fixTime: new Date(from.getTime() + index).toISOString(),
          valid: true,
          latitude: 35.6987,
          longitude: -0.6349,
        }))));
      } else {
        const measuredAt = start === from.getTime() ? from.getTime() + 1_000 : middle + 2_000;
        const fixes = [{
          deviceId: 77,
          fixTime: new Date(measuredAt).toISOString(),
          valid: true,
          latitude: 35.6987,
          longitude: -0.6349,
        }];
        if (start === from.getTime()) {
          const first = fixes[0];
          if (!first) throw new Error('Position de test absente');
          fixes.push({ ...first, longitude: -0.6350 });
        }
        response.end(JSON.stringify(fixes));
      }
    });
    const traccar = openTraccar({ url, token });
    if (!traccar) throw new Error('Client Traccar non ouvert');
    const positions = await traccar.positions(77, from, to);
    expect(calls).toHaveLength(3);
    expect(calls[0]).toMatchObject({ from: from.getTime(), to: to.getTime() });
    expect(calls[1]?.to).toBe(middle);
    expect(calls[2]?.from).toBe(middle + 1);
    expect(calls.every(({ url: query }) => !query.includes('limit=') && !query.includes('offset='))).toBe(true);
    expect(positions.map(({ fixTime }) => fixTime)).toEqual([
      new Date(from.getTime() + 1_000).toISOString(),
      new Date(from.getTime() + 1_000).toISOString(),
      new Date(middle + 2_000).toISOString(),
    ]);
    expect(positions[0]?.longitude).not.toBe(positions[1]?.longitude);
  });

  it('refuses a Traccar history window that remains saturated at minimum precision', async () => {
    const url = await serve((_request, response) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify(Array.from({ length: settings.telemetry.traccarMaxPositionsPerQuery }, (_, index) => ({
        deviceId: 77,
        fixTime: new Date(Date.UTC(2020, 0, 1) + index).toISOString(),
        valid: true,
        latitude: 35.6987,
        longitude: -0.6349,
      }))));
    });
    const traccar = openTraccar({ url, token: randomBytes(32).toString('base64url') });
    if (!traccar) throw new Error('Client Traccar non ouvert');
    await expect(traccar.positions(
      77,
      new Date('2020-01-01T00:00:00.000Z'),
      new Date('2020-01-01T00:00:01.000Z'),
    )).rejects.toThrow('plage temporelle toujours saturée');
  });

  it('keeps the non-TLS local host allow-list within its platform ceiling', () => {
    const invalid = structuredClone(settings);
    invalid.telemetry.traccarLocalHosts = Array.from(
      { length: invalid.telemetry.traccarLocalHostsMaximum + 1 },
      () => 'localhost',
    );
    const directory = mkdtempSync(join(tmpdir(), 'nexttransit-settings-'));
    const file = join(directory, 'platform.json');
    try {
      writeFileSync(file, JSON.stringify(invalid), 'utf8');
      expect(() => readSettings(file)).toThrow('trop d’hôtes locaux sans TLS');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('refuses insecure remote URLs and hides HTTP response bodies and tokens in failures', async () => {
    expect(openTraccar({ url: undefined, token: undefined })).toBeNull();
    const configuredToken = randomBytes(32).toString('base64url');
    expect(() => openTraccar({ url: undefined, token: configuredToken })).toThrow('TRACCAR_URL est absente');
    expect(() => openTraccar({ url: 'http://traccar.example.invalid', token: configuredToken })).toThrow('https');
    expect(() => openTraccar({ url: `https://${['traccar-user', 'invalid-credential'].join(':')}@traccar.example.invalid`, token: configuredToken })).toThrow('identifiant');

    const token = randomBytes(32).toString('base64url');
    const url = await serve((_request, response) => {
      response.statusCode = 503;
      response.end(`upstream body contains ${token}`);
    });
    const traccar = openTraccar({ url, token });
    if (!traccar) throw new Error('Client Traccar non ouvert');
    const failure = await traccar.devices().then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(TraccarFailure);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).not.toContain(token);
  });

  it('refuses an invalid device id or an inverted time window before making a request', async () => {
    const url = await serve((_request, response) => {
      response.statusCode = 500;
      response.end('{}');
    });
    const traccar = openTraccar({ url, token: randomBytes(32).toString('base64url') });
    if (!traccar) throw new Error('Client Traccar non ouvert');
    await expect(traccar.positions(0, new Date('2020-01-02'), new Date('2020-01-01'))).rejects.toThrow('fenêtre de lecture invalide');
  });
});
