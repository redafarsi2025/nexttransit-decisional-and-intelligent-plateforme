// Un faux Flespi, sur cette machine : il répond comme l'API réelle (https://flespi.io/gw/api.json, lue le 28/12/2026),
// avec des boîtiers et des positions fictifs.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export type FakeMessage = Record<string, unknown> & { timestamp: number };
export interface FakeDevice {
  id: number;
  ident: string | null;
  messages: FakeMessage[];
}

export async function startFakeFlespi(token: string, port = 0) {
  const devices: FakeDevice[] = [];
  const requests: string[] = [];
  /** Statut rendu à la place de la réponse, pour essayer une panne. */
  const state = { status: 200, body: null as string | null, wideToken: false };
  const answerTo = ({ pathname, searchParams }: URL, authorization: string | undefined): [status: number, content: unknown] => {
    if (authorization !== `FlespiToken ${token}`) return [401, { result: [], errors: [{ code: 3, reason: 'wrong token' }] }];
    if (state.status !== 200) return [state.status, { result: [], errors: [{ code: 1, reason: token }] }];
    if (state.body !== null) return [200, state.body];
    if (pathname === '/platform/customer') return [state.wideToken ? 200 : 403, { result: [], errors: [] }];
    if (pathname === '/gw/devices/all') return [200, { result: devices.map(({ id, ident }) => ({ id, configuration: ident === null ? {} : { ident } })) }];
    const id = Number(/^\/gw\/devices\/(\d+)\/messages$/.exec(pathname)?.[1]);
    const device = devices.find((one) => one.id === id);
    if (!device) return [400, { result: [], errors: [{ code: 1, reason: 'unknown device' }] }];
    const { from = 0, count = Infinity, fields = '' } = JSON.parse(searchParams.get('data') ?? '{}') as { from?: number; count?: number; fields?: string };
    const wanted = new Set(fields.split(','));
    const found = device.messages.filter(({ timestamp }) => timestamp >= from).sort((a, b) => a.timestamp - b.timestamp);
    return [200, { result: found.slice(0, count).map((message) => Object.fromEntries(Object.entries(message).filter(([name]) => wanted.has(name)))) }];
  };
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    requests.push(`${request.method ?? ''} ${url.pathname}${url.search}`);
    const [status, content] = answerTo(url, request.headers.authorization);
    response.writeHead(status, { 'content-type': 'application/json' }).end(typeof content === 'string' ? content : JSON.stringify(content));
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  return {
    url,
    token,
    state,
    requests,
    /** Déclare un boîtier chez Flespi. */
    device(ident: string | null): FakeDevice {
      const device = { id: devices.length + 1, ident, messages: [] };
      devices.push(device);
      return device;
    },
    stop: () => new Promise<void>((resolve) => { server.close(() => { resolve(); }); server.closeAllConnections(); }),
  };
}
export type FakeFlespi = Awaited<ReturnType<typeof startFakeFlespi>>;

/** Un message comme en envoie TrackBox, vitesse comprise : elle ne doit jamais arriver chez nous. */
export const fakeMessage = (ident: string, at: Date, place: { latitude: number; longitude: number } | null, more: Record<string, unknown> = {}): FakeMessage => ({
  ident,
  timestamp: at.getTime() / 1000,
  'rest.timestamp': at.getTime() / 1000 + 1,
  'position.speed': 87,
  peer: '192.0.2.10:4000',
  ...(place && { 'position.latitude': place.latitude, 'position.longitude': place.longitude, 'position.valid': true }),
  ...more,
});
