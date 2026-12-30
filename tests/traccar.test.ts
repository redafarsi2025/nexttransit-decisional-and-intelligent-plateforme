import { randomBytes } from 'node:crypto';
import { createServer, type Server, type RequestListener } from 'node:http';
import { type AddressInfo } from 'node:net';
import { traccarForwardRequest, traccarForwardSignal, traccarInstant } from '@nexttransit/contracts';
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
  close = () => new Promise<void>((resolve, reject) => server?.close((error) => (error ? reject(error) : resolve())));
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

  it('authenticates REST calls, paginates with bounded fields, and discards sensitive response fields', async () => {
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
    expect(paths[1]).toContain('limit=');
    expect(paths[1]).toContain('offset=0');
    expect(JSON.stringify(positions)).not.toMatch(/Private name|phone|speed|attributes|ignition/);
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
