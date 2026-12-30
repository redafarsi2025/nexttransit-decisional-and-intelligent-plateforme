// Positions GPS reçues de Flespi (mission 3.44, partie 1) : un faux Flespi, le worker réel, l'API réelle et la base
// réelle. Gate G4 (doublon, désordre, trou, boîtier inconnu, deux clients), S-21 (modes), boîtier déplacé, verrou, carnet.
import { randomUUID } from 'node:crypto';
import { devicesResponse, errorResponse, positionsResponse, trackResponse } from '@nexttransit/contracts';
import { settings } from '@nexttransit/settings';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openFlespi, type Flespi } from '../../apps/workers/dist/flespi.js';
import { positionRounds, readPositions } from '../../apps/workers/dist/positions.js';
import type { Traccar } from '../../apps/workers/dist/traccar.js';
import { checkFlespiToken } from '../../tools/flespi-token.ts';
import { assignDevice, findTenants, releaseDevice, setPlatformMode, setTenantMode, telemetryState } from '../../tools/telemetry-settings.ts';
import { fakeMessage, startFakeFlespi, type FakeDevice, type FakeFlespi } from './flespi.ts';
import { call, fleetOf, type Fleet } from './fleet.ts';
import { startProduct, type Product } from './product.ts';
import { inTenant } from './two-tenants.ts';

let product: Product;
let admin: pg.Client;
let owner: pg.Client;
let app: pg.Client;
let worker: pg.Client;
let fake: FakeFlespi;
let flespi: Flespi;
const signed = { by: 'Exploitant fictif', reason: 'Essai automatique' };
const minute = 60_000;
const hour = 60 * minute;

beforeAll(async () => {
  product = await startProduct();
  admin = await product.database.connect();
  owner = await product.database.connect('nt_owner');
  app = await product.database.connect('nt_app');
  worker = await product.database.connect('nt_worker');
  fake = await startFakeFlespi('JetonFictifPourLesEssais');
  const opened = openFlespi({ url: fake.url, token: fake.token });
  if (!opened) throw new Error('Flespi non ouvert');
  flespi = opened;
});
afterAll(async () => {
  await (fake as FakeFlespi | undefined)?.stop();
  await (product as Product | undefined)?.stop();
});
beforeEach(async () => {
  await setPlatformMode(admin, 'TEST_ONLY', signed);
  Object.assign(fake.state, { status: 200, body: null, wideToken: false });
});

/** Écrit sans les déclencheurs : pour dater dans le passé ce que la base date elle-même. */
async function rewrite(sql: string, values: unknown[]): Promise<void> {
  await admin.query('BEGIN');
  await admin.query("SET LOCAL session_replication_role = 'replica'");
  await admin.query(sql, values);
  await admin.query('COMMIT');
}
async function verdict(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
    return 'accepté';
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return constraint ?? code ?? String(error);
  }
}
const refusalOf = ({ status, json }: Awaited<ReturnType<Product['send']>>) => {
  const { error, rule } = errorResponse.parse(json());
  return `${String(status)} ${rule ?? error}`;
};
/** L'heure du client (Alger, UTC+1 toute l'année), comme l'écran l'envoie. */
const local = (at: Date) => new Date(at.getTime() + hour).toISOString().slice(0, 16);
const ago = (milliseconds: number) => new Date(Math.floor((Date.now() - milliseconds) / 1000) * 1000);
const newIdent = () => `99${String(Math.floor(Math.random() * 1e13)).padStart(13, '0')}`;
const oran = { latitude: 35.6987, longitude: -0.6349 };
const setif = { latitude: 36.1898, longitude: 5.4108 };

interface Client {
  cookie: string;
  tenant: string;
  fleet: Fleet;
}
/** Un client fictif, son parc d'un véhicule, et la réception ouverte. */
async function clientOf({ open = true } = {}): Promise<Client> {
  const { cookie, email } = await product.signUp();
  const fleet = await fleetOf(product, cookie);
  const { rows } = await admin.query<{ tenant_id: string }>(
    'SELECT m.tenant_id FROM iam.tenant_membership m JOIN iam.user_identity u ON u.id = m.user_id WHERE u.email = $1',
    [email],
  );
  const tenant = rows[0]?.tenant_id ?? '';
  if (open) await setTenantMode(admin, tenant, { ...signed, fictitious: true, mode: 'TEST_ONLY' });
  return { cookie, tenant, fleet };
}
/** Un boîtier déclaré chez Flespi et attribué à ce client depuis quelques heures. */
async function deviceOf(client: Client, hours = 48): Promise<{ id: string; ident: string; source: FakeDevice }> {
  const ident = newIdent();
  const source = fake.device(ident);
  const id = await assignDevice(admin, client.tenant, ident, signed);
  await rewrite("UPDATE telemetry.device SET assigned_at = assigned_at - make_interval(hours => $2) WHERE id = $1", [id, hours]);
  return { id, ident, source };
}
const codeOf = async (assetId: string) =>
  (await admin.query<{ code: string }>('SELECT internal_code AS code FROM assets.asset WHERE id = $1', [assetId])).rows[0]?.code ?? '';
const attach = async ({ cookie }: Client, deviceId: string, assetId: string, from: Date) =>
  (await call<{ mappingId: string }>(product, cookie, 'POST', `/devices/${deviceId}/mappings`, { assetCode: await codeOf(assetId), from: local(from) })).mappingId;
const read = (catchUp = false) => readPositions(product.services.jobs, flespi, null, { catchUp });
const positionsOf = async (cookie: string) => positionsResponse.parse(await call(product, cookie, 'GET', '/positions'));
const vehicleOf = async (cookie: string, assetId: string) => (await positionsOf(cookie)).vehicles.find((one) => one.assetId === assetId);
const trackOf = async (cookie: string, assetId: string, at: Date) =>
  trackResponse.parse(await call(product, cookie, 'GET', `/positions/assets/${assetId}/track?day=${local(at).slice(0, 10)}`));
const rowsOf = async (deviceId: string) =>
  (
    await admin.query<{ measured_at: Date; latitude: string | null; trial: boolean }>(
      'SELECT measured_at, latitude, trial FROM telemetry.gps_position WHERE device_id = $1 ORDER BY measured_at',
      [deviceId],
    )
  ).rows;
/** Tous les trajets, sans se soucier de minuit : hier et aujourd'hui. */
const pointsOf = async (cookie: string, assetId: string) => {
  const days = [...new Set([48, 24, 0].map((hours) => local(ago(hours * hour)).slice(0, 10)))];
  const tracks = await Promise.all(days.map((day) => call(product, cookie, 'GET', `/positions/assets/${assetId}/track?day=${day}`)));
  return tracks.flatMap((track) => trackResponse.parse(track).points);
};
/** Un autre véhicule du même site. */
const otherVehicle = async ({ cookie, fleet }: Client) =>
  (
    await call<{ assetId: string }>(product, cookie, 'POST', '/assets', {
      siteNodeId: fleet.site,
      classId: fleet.classId,
      internalCode: `CAM-${randomUUID().slice(0, 8)}`,
      identifiers: { REGISTRATION: randomUUID().slice(0, 12), CHASSIS: null, SERIAL_NUMBER: null },
      make: null,
      model: null,
      modelYear: null,
      commissionedOn: null,
      readings: [],
    })
  ).assetId;

describe('réception (Gate G4)', () => {
  it('une position reçue se montre avec son heure, sa source et la marque « essai » ; jamais de vitesse', async () => {
    const client = await clientOf();
    const { id, ident, source } = await deviceOf(client);
    await attach(client, id, client.fleet.assetId, ago(24 * hour));
    expect(await vehicleOf(client.cookie, client.fleet.assetId)).toMatchObject({ position: null, lastSignalAt: null, detachedAt: null });
    const at = ago(3 * minute);
    source.messages.push(fakeMessage(ident, at, oran));
    await read();
    expect(await vehicleOf(client.cookie, client.fleet.assetId)).toMatchObject({
      code: client.fleet.internalCode.toUpperCase(),
      site: { id: client.fleet.site },
      lastSignalAt: at.toISOString(),
      position: { ...oran, measuredAt: at.toISOString(), source: 'FLESPI', trial: true },
    });
    const { rows } = await admin.query<{ payload: object; received_at: Date }>('SELECT payload, received_at FROM telemetry.telemetry_inbox WHERE device_id = $1', [id]);
    expect(rows[0]?.received_at).toEqual(new Date(at.getTime() + 1000));
    expect(Object.keys(rows[0]?.payload ?? {}).sort()).toEqual(['ident', 'position.latitude', 'position.longitude', 'position.valid', 'rest.timestamp', 'timestamp']);
    expect(fake.requests.join('\n')).not.toContain('speed');
    const { rows: columns } = await admin.query("SELECT FROM information_schema.columns WHERE table_schema = 'telemetry' AND column_name ~ 'speed|vitesse'");
    expect(columns).toHaveLength(0);
  });

  it('doublon : relire les mêmes messages, ou deux mesures d’une même seconde, n’ajoute rien', async () => {
    const client = await clientOf();
    const { id, ident, source } = await deviceOf(client);
    const at = ago(10 * minute);
    source.messages.push(fakeMessage(ident, at, null), fakeMessage(ident, new Date(at.getTime() + 400), oran), fakeMessage(ident, new Date(at.getTime() + 60_000), setif));
    await read(true);
    await read(true);
    await read();
    const kept = await rowsOf(id);
    // Dans la même seconde, la position l'emporte sur le signe de vie.
    expect(kept.map(({ latitude }) => latitude)).toEqual(['35.698700', '36.189800']);
  });

  it('même heure exacte : la position reste, avant ou après le signe de vie, dans le même passage ou au suivant', async () => {
    const client = await clientOf();
    const { id, ident, source } = await deviceOf(client);
    const at = (minutes: number) => ago(minutes * minute);
    const [together, reversed, later] = [at(12), at(10), at(8)];
    source.messages.push(fakeMessage(ident, together, null), fakeMessage(ident, together, oran));
    source.messages.push(fakeMessage(ident, reversed, setif), fakeMessage(ident, reversed, null), fakeMessage(ident, later, null));
    await read(true);
    expect((await rowsOf(id)).map(({ latitude }) => latitude)).toEqual(['35.698700', '36.189800', null]);
    // La position arrive au passage suivant : elle complète le signe de vie déjà rangé. Une autre ne la remplace pas.
    source.messages.push(fakeMessage(ident, later, oran));
    await read(true);
    source.messages.push(fakeMessage(ident, later, setif), fakeMessage(ident, together, null, { 'position.valid': false }));
    await read(true);
    expect((await rowsOf(id)).map(({ latitude }) => latitude)).toEqual(['35.698700', '36.189800', '35.698700']);
  });

  it('désordre et retard : le trajet suit l’heure des mesures, et une vieille position ne remplace pas la dernière', async () => {
    const client = await clientOf();
    const { id, ident, source } = await deviceOf(client);
    await attach(client, id, client.fleet.assetId, ago(24 * hour));
    source.messages.push(fakeMessage(ident, ago(4 * minute), setif));
    await read();
    // Arrivés après, mesurés avant : la reprise courte ne les voit pas, la relecture longue les trouve.
    source.messages.push(fakeMessage(ident, ago(3 * hour), oran), fakeMessage(ident, ago(2 * hour), oran));
    await read();
    expect(await rowsOf(id)).toHaveLength(1);
    await read(true);
    expect(await vehicleOf(client.cookie, client.fleet.assetId)).toMatchObject({ position: setif });
    const times = (await pointsOf(client.cookie, client.fleet.assetId)).map(({ measuredAt }) => measuredAt);
    expect(times).toHaveLength(3);
    expect(times).toEqual(times.toSorted());
  });

  it('trou : le trajet s’interrompt après un silence, et un signal sans satellite ne crée aucune position', async () => {
    const client = await clientOf();
    const { id, ident, source } = await deviceOf(client);
    await attach(client, id, client.fleet.assetId, ago(24 * hour));
    // Un jour entier déjà passé : l'essai ne dépend pas de l'heure où il tourne.
    const noon = new Date(`${local(ago(24 * hour)).slice(0, 10)}T11:00:00Z`);
    await rewrite("UPDATE telemetry.device SET assigned_at = $2 WHERE id = $1", [id, ago(60 * hour)]);
    await rewrite("UPDATE telemetry.device_mapping SET valid_from = $2 WHERE device_id = $1", [id, ago(60 * hour)]);
    const after = (minutes: number) => new Date(noon.getTime() + minutes * minute);
    const silence = settings.telemetry.silenceMinutes;
    source.messages.push(
      fakeMessage(ident, after(0), oran),
      fakeMessage(ident, after(silence), oran),
      fakeMessage(ident, after(silence + 2), null),
      fakeMessage(ident, after(silence + 4), { latitude: 0, longitude: 0 }),
      fakeMessage(ident, after(silence + 5), oran, { 'position.valid': false }),
      fakeMessage(ident, after(silence * 2 + 1), setif),
    );
    await read(true);
    const track = await trackOf(client.cookie, client.fleet.assetId, noon);
    expect(track).toMatchObject({ received: 3, silenceMinutes: silence });
    expect(track.points.map(({ measuredAt, afterGap }) => [measuredAt, afterGap])).toEqual([
      [after(0).toISOString(), false],
      [after(silence).toISOString(), false],
      [after(silence * 2 + 1).toISOString(), true],
    ]);
    expect((await rowsOf(id)).filter(({ latitude }) => latitude === null)).toHaveLength(3);
  });

  it('boîtier inconnu : mis à part sans sa position, vu d’aucun client, puis lu une fois attribué', async () => {
    const client = await clientOf();
    const ident = newIdent();
    const source = fake.device(ident);
    source.messages.push(fakeMessage(ident, ago(minute), oran));
    await read();
    expect((await telemetryState(admin)).unknown.map((one) => one.ident)).toContain(ident);
    expect(fake.requests.filter((request) => request.includes(`/devices/${String(source.id)}/`))).toEqual([]);
    expect(await verdict(() => inTenant(app, client.tenant, () => app.query('SELECT FROM telemetry.unknown_device')))).toBe('42501');
    expect(await verdict(() => worker.query('SELECT FROM telemetry.unknown_device'))).toBe('42501');
    const id = await assignDevice(admin, client.tenant, ident, signed);
    await read();
    expect((await telemetryState(admin)).unknown.map((one) => one.ident)).not.toContain(ident);
    // Mesurée avant l'attribution : elle n'est à personne chez nous.
    expect(await rowsOf(id)).toEqual([]);
  });

  it('écarte un message sans heure, du futur, illisible ou d’un autre numéro, et garde les bons', async () => {
    const client = await clientOf();
    const { id, ident, source } = await deviceOf(client);
    const [good, bad] = [ago(5 * minute), ago(6 * minute)];
    source.messages.push(
      fakeMessage(ident, good, oran),
      fakeMessage(ident, new Date(Date.now() + (settings.telemetry.clockToleranceMinutes + 5) * minute), setif),
      { ...fakeMessage(ident, bad, null), 'position.latitude': 95, 'position.longitude': 3 },
      { ...fakeMessage(ident, ago(7 * minute), null), 'position.latitude': '36', 'position.longitude': 3 },
      fakeMessage('un-autre-numero', ago(8 * minute), setif),
      // Un texte à la place d'un oui ou d'un non : la position n'est pas sûre, et le texte n'est pas gardé.
      fakeMessage(ident, ago(9 * minute), oran, { 'position.valid': 'x'.repeat(100_000) }),
    );
    await read(true);
    expect((await rowsOf(id)).map(({ latitude }) => latitude)).toEqual(['35.698700']);
    const { rows } = await admin.query<{ rejection: string }>("SELECT rejection FROM telemetry.telemetry_inbox WHERE device_id = $1 AND state = 'REJECTED' ORDER BY 1", [id]);
    expect(rows.map(({ rejection }) => rejection)).toEqual(['FUTURE', 'UNREADABLE', 'UNREADABLE', 'UNREADABLE']);
    const read2 = await import('../../modules/telemetry/dist/flespi.js');
    for (const timestamp of [undefined, null, 'hier', -5, 0, Number.NaN, 1e18]) expect(read2.readFlespiMessage({ timestamp })).toBeNull();
  });

  it('un texte que la base refuse n’arrête ni la page, ni les autres boîtiers', async () => {
    const client = await clientOf();
    const [strange, other] = [await deviceOf(client), await deviceOf(client)];
    const half = '\ud83d';
    for (const [index, text] of ['\u0000', half, `${'a'.repeat(63)}\ud83d\ude9a`].entries()) {
      strange.source.messages.push(
        fakeMessage(strange.ident, ago((20 - index) * minute), oran, { 'position.valid': text, 'server.timestamp': text }),
        fakeMessage(text, ago((15 - index) * minute), oran),
      );
    }
    strange.source.messages.push(fakeMessage(strange.ident, ago(minute), setif));
    other.source.messages.push(fakeMessage(other.ident, ago(minute), oran));
    // Chez Flespi, des boîtiers au numéro absent, impossible ou trop long.
    for (const ident of [null, '\u0000', half, 'x'.repeat(65)]) fake.device(ident);
    await read(true);
    expect((await rowsOf(strange.id)).map(({ latitude }) => latitude)).toEqual(['36.189800']);
    expect(await rowsOf(other.id)).toHaveLength(1);
  });

  it('lit page après page', async () => {
    const client = await clientOf();
    const { id, ident, source } = await deviceOf(client);
    const count = settings.telemetry.pageMessages * 2 + 7;
    const start = ago(5 * hour).getTime();
    for (let index = 0; index < count; index += 1) source.messages.push(fakeMessage(ident, new Date(start + index * 1000), oran));
    await read();
    expect(await rowsOf(id)).toHaveLength(count);
    // Le dessin d'un jour écarte des points, et dit combien ont été reçus.
    await attach(client, id, client.fleet.assetId, ago(24 * hour));
    const { points, received } = await trackOf(client.cookie, client.fleet.assetId, new Date(start + 10 * minute));
    expect(received).toBeGreaterThan(points.length);
    expect(points.length).toBeLessThanOrEqual(settings.telemetry.trackPoints + 2);
  });
});

describe('boîtier déplacé', () => {
  it('garde deux périodes ; une position en retard va au véhicule qui le portait à l’heure de la mesure', async () => {
    const client = await clientOf();
    const { id, ident, source } = await deviceOf(client);
    const second = await otherVehicle(client);
    await attach(client, id, client.fleet.assetId, ago(24 * hour));
    source.messages.push(fakeMessage(ident, ago(5 * hour), oran));
    await read(true);
    const moved = ago(2 * hour);
    await attach(client, id, second, moved);
    source.messages.push(fakeMessage(ident, ago(hour), setif));
    await read();
    // Mesurée avant le changement, reçue après.
    source.messages.push(fakeMessage(ident, ago(3 * hour), oran));
    await read(true);
    expect((await pointsOf(client.cookie, client.fleet.assetId)).map(({ latitude }) => latitude)).toEqual([oran.latitude, oran.latitude]);
    expect((await pointsOf(client.cookie, second)).map(({ latitude }) => latitude)).toEqual([setif.latitude]);
    expect(await vehicleOf(client.cookie, second)).toMatchObject({ detachedAt: null, position: setif });
    const old = await vehicleOf(client.cookie, client.fleet.assetId);
    expect(old).toMatchObject({ position: oran });
    expect(old?.detachedAt?.slice(0, 16)).toBe(moved.toISOString().slice(0, 16));
    const { devices } = devicesResponse.parse(await call(product, client.cookie, 'GET', '/devices'));
    expect(devices).toMatchObject([{ id, ident, periods: [{ assetId: second, to: null }, { assetId: client.fleet.assetId }] }]);
  });

  it('refuse deux boîtiers à la fois sur un véhicule, une date future ou d’avant l’attribution, et une seconde fin', async () => {
    const client = await clientOf();
    const [first, other] = [await deviceOf(client), await deviceOf(client)];
    const { assetId } = client.fleet;
    const post = (url: string, body: unknown) => product.send('POST', url, { cookie: client.cookie, body });
    const put = async (device: string, from: Date, asset = assetId) => post(`/devices/${device}/mappings`, { assetCode: await codeOf(asset), from: local(from) });
    expect(refusalOf(await put(first.id, ago(-hour)))).toBe('422 telemetry.mapping_future');
    expect(refusalOf(await put(first.id, ago(49 * hour)))).toBe('422 telemetry.mapping_before');
    const mapping = await attach(client, first.id, assetId, ago(10 * hour));
    expect(refusalOf(await put(first.id, ago(hour)))).toBe('422 telemetry.mapping_same');
    expect(refusalOf(await put(other.id, ago(hour)))).toBe('422 telemetry.mapping_overlap');
    expect(refusalOf(await put(first.id, ago(11 * hour), await otherVehicle(client)))).toBe('422 telemetry.mapping_order');
    expect(refusalOf(await post(`/device-mappings/${mapping}/end`, { at: local(ago(-hour)) }))).toBe('422 telemetry.mapping_future');
    expect((await post(`/device-mappings/${mapping}/end`, { at: local(ago(5 * hour)) })).status).toBe(204);
    expect(refusalOf(await post(`/device-mappings/${mapping}/end`, { at: null }))).toBe('422 telemetry.mapping_ended');
    // La place est libre après la fin, pas avant.
    expect(refusalOf(await put(other.id, ago(6 * hour)))).toBe('422 telemetry.mapping_overlap');
    const wrong = await attach(client, other.id, assetId, ago(4 * hour));
    // Une erreur de véhicule s'annule : la période ne compte plus, et la place se reprend à la même heure.
    expect((await post(`/device-mappings/${wrong}/end`, { at: null })).status).toBe(204);
    await attach(client, first.id, assetId, ago(4 * hour));
    // Une période fermée ne se réécrit pas, même hors de l'écran.
    const change = (sql: string) => verdict(() => inTenant(app, client.tenant, () => app.query(sql, [mapping])));
    expect(await change('UPDATE telemetry.device_mapping SET valid_to = now() WHERE id = $1')).toBe('device_mapping_ended');
    expect(await change('UPDATE telemetry.device_mapping SET asset_id = asset_id WHERE id = $1')).toBe('42501');
  });
});

describe('deux clients', () => {
  it('chacun ne voit que ses boîtiers et ses positions, même avec les identifiants de l’autre', async () => {
    const [one, two] = [await clientOf(), await clientOf()];
    const [mine, theirs] = [await deviceOf(one), await deviceOf(two)];
    await attach(one, mine.id, one.fleet.assetId, ago(24 * hour));
    const mapping = await attach(two, theirs.id, two.fleet.assetId, ago(24 * hour));
    mine.source.messages.push(fakeMessage(mine.ident, ago(minute), oran));
    theirs.source.messages.push(fakeMessage(theirs.ident, ago(minute), setif));
    await read();
    expect((await positionsOf(one.cookie)).vehicles).toMatchObject([{ assetId: one.fleet.assetId, position: oran }]);
    expect((await positionsOf(two.cookie)).vehicles).toMatchObject([{ assetId: two.fleet.assetId, position: setif }]);
    const day = local(new Date()).slice(0, 10);
    const attempts = await Promise.all([
      product.send('GET', `/positions/assets/${two.fleet.assetId}/track?day=${day}`, { cookie: one.cookie }),
      product.send('POST', `/devices/${theirs.id}/mappings`, { cookie: one.cookie, body: { assetCode: await codeOf(one.fleet.assetId), from: local(ago(minute)) } }),
      product.send('POST', `/devices/${mine.id}/mappings`, { cookie: one.cookie, body: { assetCode: await codeOf(await otherVehicle(two)), from: local(ago(minute)) } }),
      product.send('POST', `/device-mappings/${mapping}/end`, { cookie: one.cookie, body: { at: null } }),
    ]);
    expect(attempts.map(({ status }) => status)).toEqual([403, 403, 422, 403]);
    expect(refusalOf(attempts[2])).toBe('422 telemetry.asset_unknown');
    // Le numéro d'un autre ne se prend pas : seul l'exploitant attribue, et un numéro n'a qu'un client.
    expect(await verdict(() => assignDevice(admin, one.tenant, theirs.ident, signed))).toBe('device_ident_key');
    expect(await verdict(() => inTenant(app, one.tenant, () => app.query("INSERT INTO telemetry.device (tenant_id, ident) VALUES ($1, 'x')", [one.tenant])))).toBe('42501');
  });

  it('un boîtier rendu puis attribué à un autre ne lui apporte rien d’avant, et l’ancien garde son trajet', async () => {
    const [one, two] = [await clientOf(), await clientOf()];
    const { id, ident, source } = await deviceOf(one);
    await attach(one, id, one.fleet.assetId, ago(24 * hour));
    source.messages.push(fakeMessage(ident, ago(hour), oran));
    await read(true);
    expect(await releaseDevice(admin, one.tenant, ident, signed)).toBe(true);
    expect(await releaseDevice(admin, one.tenant, ident, signed)).toBe(false);
    const next = await assignDevice(admin, two.tenant, ident, signed);
    source.messages.push(fakeMessage(ident, new Date(), setif), fakeMessage(ident, ago(30 * minute), oran));
    await read(true);
    expect(await rowsOf(next)).toMatchObject([{ latitude: '36.189800' }]);
    expect(await rowsOf(id)).toMatchObject([{ latitude: '35.698700' }]);
    expect((await vehicleOf(one.cookie, one.fleet.assetId))?.detachedAt).not.toBeNull();
  });

  it('après une panne, la relecture d’un jour ne se refait pas à chaque passage, et rien ne se perd', async () => {
    const client = await clientOf();
    const { id, ident, source } = await deviceOf(client);
    source.messages.push(fakeMessage(ident, ago(3 * minute), oran));
    await read();
    const round = positionRounds(product.services.jobs, flespi, null);
    const start = Date.now();
    const starts = () =>
      fake.requests
        .filter((request) => request.includes(`/devices/${String(source.id)}/`))
        .map((request) => (JSON.parse(new URL(request.split(' ')[1] ?? '', fake.url).searchParams.get('data') ?? '{}') as { from: number }).from * 1000);
    fake.state.status = 503;
    await expect(round(new Date(start))).rejects.toThrow('réponse 503');
    fake.state.status = 200;
    source.messages.push(fakeMessage(ident, ago(minute), setif));
    const beforeCatchUp = starts().length;
    await round(new Date(start + 30_000));
    const [longAfterFailure] = starts().slice(beforeCatchUp);
    expect(longAfterFailure).toBeLessThan(start - (settings.telemetry.catchUpHours - 2) * hour);
    expect(await rowsOf(id)).toHaveLength(2);

    const beforeShort = starts().length;
    await round(new Date(start + 60_000));
    const [short] = starts().slice(beforeShort);
    expect(short).toBeGreaterThan(start - (3 + settings.telemetry.overlapMinutes + 1) * minute);

    const long = starts().length;
    await round(new Date(start + settings.telemetry.catchUpEveryMinutes * minute + 30_000));
    expect(starts()[long]).toBeLessThan(start - (settings.telemetry.catchUpHours - 2) * hour);
  });

  it('continue à interroger un boîtier actif attribué depuis plus longtemps que la conservation brute', async () => {
    const client = await clientOf();
    const { id, ident } = await deviceOf(client);
    await rewrite("UPDATE telemetry.device SET assigned_at = assigned_at - interval '60 days' WHERE id = $1", [id]);
    const at = ago(3 * minute);
    let requested = false;
    const primary: Traccar = {
      devices: () => Promise.resolve([{ id: 9878, uniqueId: ident }]),
      positions: (_deviceId, from, to) => {
        requested = true;
        expect(from.getTime()).toBeGreaterThan(Date.now() - (settings.telemetry.rawKeepDays + 1) * 24 * hour);
        expect(to.getTime()).toBeGreaterThan(at.getTime());
        return Promise.resolve([{
          deviceId: 9878,
          fixTime: at.toISOString(),
          valid: true,
          latitude: oran.latitude,
          longitude: oran.longitude,
        }]);
      },
    };

    await readPositions(product.services.jobs, null, primary, { catchUp: false });
    expect(requested).toBe(true);
    expect(await rowsOf(id)).toMatchObject([{ latitude: '35.698700', trial: true }]);
  });

  it('ne rattache pas au précédent client une position à la borne de retrait du boîtier', async () => {
    const previous = await clientOf();
    const next = await clientOf();
    const ident = newIdent();
    const oldDeviceId = await assignDevice(admin, previous.tenant, ident, signed);
    await rewrite("UPDATE telemetry.device SET assigned_at = assigned_at - interval '2 days' WHERE id = $1", [oldDeviceId]);
    expect(await releaseDevice(admin, previous.tenant, ident, signed)).toBe(true);
    const newDeviceId = await assignDevice(admin, next.tenant, ident, signed);

    const releasedAt = (await admin.query<{ released_at: Date }>(
      'SELECT released_at FROM telemetry.device WHERE id = $1',
      [oldDeviceId],
    )).rows[0]?.released_at;
    const assignedAt = (await admin.query<{ assigned_at: Date }>(
      'SELECT assigned_at FROM telemetry.device WHERE id = $1',
      [newDeviceId],
    )).rows[0]?.assigned_at;
    if (!releasedAt || !assignedAt || assignedAt <= releasedAt) {
      throw new Error('Les deux périodes d’attribution fictives ne sont pas ordonnées');
    }

    // Les positions GPS sont conservées à la seconde entière. Aligner aussi les périodes
    // fictives sur des secondes passées pour tester exactement la borne [assigned_at, released_at).
    const releaseBoundary = new Date(Math.floor((Date.now() - 60_000) / 1000) * 1000);
    const assignmentStart = new Date(releaseBoundary.getTime() + 10_000);
    await rewrite('UPDATE telemetry.device SET released_at = $2 WHERE id = $1', [oldDeviceId, releaseBoundary]);
    await rewrite('UPDATE telemetry.device SET assigned_at = $2 WHERE id = $1', [newDeviceId, assignmentStart]);

    const oldMeasuredAt = new Date(releaseBoundary.getTime() - 30_000);
    const boundaryMeasuredAt = releaseBoundary;
    const newMeasuredAt = new Date(assignmentStart.getTime() + 30_000);
    const readings = [oldMeasuredAt, boundaryMeasuredAt, newMeasuredAt];
    const traccarId = 9879;
    const primary: Traccar = {
      devices: () => Promise.resolve([{ id: traccarId, uniqueId: ident }]),
      positions: (_deviceId, from, to) => Promise.resolve(readings
        .filter((measuredAt) => measuredAt >= from && measuredAt <= to)
        .map((measuredAt) => ({
          deviceId: traccarId,
          fixTime: measuredAt.toISOString(),
          valid: true,
          latitude: measuredAt.getTime() === oldMeasuredAt.getTime() ? oran.latitude : setif.latitude,
          longitude: measuredAt.getTime() === oldMeasuredAt.getTime() ? oran.longitude : setif.longitude,
        }))),
    };

    await readPositions(product.services.jobs, null, primary, { catchUp: false });
    const oldRows = await rowsOf(oldDeviceId);
    const newRows = await rowsOf(newDeviceId);
    expect(oldRows.map(({ measured_at }) => measured_at.toISOString())).toEqual([oldMeasuredAt.toISOString()]);
    expect(newRows.map(({ measured_at }) => measured_at.toISOString())).toEqual([newMeasuredAt.toISOString()]);
    expect([...oldRows, ...newRows].some(({ measured_at }) => measured_at.toISOString() === boundaryMeasuredAt.toISOString())).toBe(false);
  });

  it('une même seconde Traccar/Flespi ne crée qu’une position canonique', async () => {
    const client = await clientOf();
    const { id, ident, source } = await deviceOf(client);
    const at = ago(4 * minute);
    source.messages.push(fakeMessage(ident, at, setif));
    const flespiRequestsBefore = fake.requests.length;
    const primary: Traccar = {
      devices: () => Promise.resolve([{ id: 9876, uniqueId: ident }]),
      positions: () => Promise.resolve([{
        deviceId: 9876,
        fixTime: at.toISOString(),
        serverTime: new Date(at.getTime() + 1_000).toISOString(),
        valid: true,
        latitude: oran.latitude,
        longitude: oran.longitude,
      }]),
    };

    await readPositions(product.services.jobs, flespi, primary, { catchUp: false });
    expect(fake.requests).toHaveLength(flespiRequestsBefore);
    await readPositions(product.services.jobs, flespi, null, { catchUp: false });

    const kept = await rowsOf(id);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ latitude: '35.698700', trial: true });
    const { rows: inbox } = await admin.query<{ source: string }>(
      'SELECT source FROM telemetry.telemetry_inbox WHERE device_id = $1 AND measured_at = $2 ORDER BY source',
      [id, at],
    );
    expect(inbox.map(({ source: one }) => one).sort()).toEqual(['FLESPI', 'TRACCAR']);
    const { rows: position } = await admin.query<{ source: string }>(
      'SELECT source FROM telemetry.gps_position WHERE device_id = $1 AND measured_at = $2',
      [id, at],
    );
    expect(position).toEqual([{ source: 'TRACCAR' }]);
  });

  it('Traccar en panne bascule sur Flespi sans faire échouer le passage si le secours réussit', async () => {
    const client = await clientOf();
    const { id, ident, source } = await deviceOf(client);
    const at = ago(2 * minute);
    source.messages.push(fakeMessage(ident, at, oran));
    const unavailable: Traccar = {
      devices: () => Promise.reject(new Error('panne fictive Traccar')),
      positions: () => Promise.resolve([]),
    };

    await expect(readPositions(product.services.jobs, flespi, unavailable, { catchUp: false })).resolves.toBeUndefined();
    expect(await rowsOf(id)).toMatchObject([{ latitude: '35.698700', trial: true }]);
    expect(fake.requests.length).toBeGreaterThan(0);
  });

  it('un client en panne n’arrête pas les autres', async () => {
    const [one, two] = [await clientOf(), await clientOf()];
    const [broken, fine] = [await deviceOf(one), await deviceOf(two)];
    for (const { ident, source } of [broken, fine]) source.messages.push(fakeMessage(ident, ago(minute), oran));
    const partial: Flespi = {
      devices: () => flespi.devices(),
      messages: (device, from) => (device.ident === broken.ident ? Promise.reject(new Error('panne fictive')) : flespi.messages(device, from)),
    };
    await expect(readPositions(product.services.jobs, partial, null, { catchUp: false })).rejects.toThrow('panne fictive');
    expect(await rowsOf(broken.id)).toEqual([]);
    expect(await rowsOf(fine.id)).toHaveLength(1);
  });
});

describe('modes et verrou (S-21, loi 18-07)', () => {
  it('éteinte pour la plateforme, Flespi n’est jamais appelée, et plus rien ne se montre', async () => {
    const client = await clientOf();
    const { id, ident, source } = await deviceOf(client);
    await attach(client, id, client.fleet.assetId, ago(24 * hour));
    source.messages.push(fakeMessage(ident, ago(5 * minute), oran));
    await read();
    await setPlatformMode(admin, 'DISABLED', signed);
    source.messages.push(fakeMessage(ident, ago(minute), setif));
    const before = fake.requests.length;
    await read(true);
    expect(fake.requests).toHaveLength(before);
    expect(await rowsOf(id)).toHaveLength(1);
    expect(await positionsOf(client.cookie)).toMatchObject({ mode: 'DISABLED', vehicles: [] });
    expect(devicesResponse.parse(await call(product, client.cookie, 'GET', '/devices'))).toMatchObject({ mode: 'DISABLED', devices: [{ id, lastSignalAt: null }] });
    expect((await product.send('GET', `/positions/assets/${client.fleet.assetId}/track?day=${local(new Date()).slice(0, 10)}`, { cookie: client.cookie })).status).toBe(403);
  });

  it('éteinte pour un client, ses boîtiers ne sont pas lus ; un message déjà reçu est écarté', async () => {
    const client = await clientOf();
    const { id, ident, source } = await deviceOf(client);
    source.messages.push(fakeMessage(ident, ago(minute), oran));
    await inTenant(worker, client.tenant, () =>
      worker.query("INSERT INTO telemetry.telemetry_inbox (tenant_id, device_id, source, measured_at, payload) VALUES ($1, $2, 'FLESPI', now(), '{}')", [client.tenant, id]),
    );
    await setTenantMode(admin, client.tenant, { ...signed, fictitious: true, mode: 'DISABLED' });
    const before = fake.requests.length;
    await read(true);
    expect(fake.requests.slice(before).filter((request) => request.includes(`/devices/${String(source.id)}/`))).toEqual([]);
    const { rows } = await admin.query('SELECT state, rejection FROM telemetry.telemetry_inbox WHERE device_id = $1', [id]);
    expect(rows).toEqual([{ state: 'REJECTED', rejection: 'CLOSED' }]);
    expect(await rowsOf(id)).toEqual([]);
  });

  it('un vrai client est refusé par la base, partout : réglage, boîte de réception et position', async () => {
    const client = await clientOf({ open: false });
    const { id } = await deviceOf(client);
    expect(await verdict(() => setTenantMode(admin, client.tenant, { ...signed, fictitious: false, mode: 'TEST_ONLY' }))).toBe('tenant_setting_real_tenant');
    const push = (table: string, columns: string, values: string) =>
      verdict(() =>
        inTenant(worker, client.tenant, () =>
          worker.query(`INSERT INTO telemetry.${table} (tenant_id, device_id, source, measured_at, ${columns}) VALUES ($1, $2, 'FLESPI', date_trunc('second', now()), ${values})`, [client.tenant, id]),
        ),
      );
    const inbox = () => push('telemetry_inbox', 'payload', "'{}'");
    const position = () => push('gps_position', 'latitude, longitude', '36, 3');
    expect([await inbox(), await position()]).toEqual(['telemetry_closed', 'telemetry_closed']);
    await setTenantMode(admin, client.tenant, { ...signed, fictitious: false, mode: 'DISABLED' });
    expect([await inbox(), await position()]).toEqual(['telemetry_closed', 'telemetry_closed']);
    // Le même client, suspendu : fermé aussi, même déclaré fictif.
    await setTenantMode(admin, client.tenant, { ...signed, fictitious: true, mode: 'TEST_ONLY' });
    expect([await inbox(), await position()]).toEqual(['accepté', 'accepté']);
    await rewrite("UPDATE iam.tenant SET status = 'SUSPENDED' WHERE tenant_id = $1", [client.tenant]);
    expect([await inbox(), await position()]).toEqual(['telemetry_closed', 'telemetry_closed']);
  });

  it('chaque changement garde son auteur, son motif et l’ancien mode, et ne se réécrit pas ; aucun client ne le fait', async () => {
    const client = await clientOf();
    await setTenantMode(admin, client.tenant, { ...signed, fictitious: true, mode: 'DISABLED' });
    const { rows } = await admin.query('SELECT flespi_mode, previous_mode, reason, changed_by FROM telemetry.tenant_setting WHERE tenant_id = $1 ORDER BY at', [client.tenant]);
    expect(rows).toEqual([
      { flespi_mode: 'TEST_ONLY', previous_mode: 'DISABLED', reason: signed.reason, changed_by: signed.by },
      { flespi_mode: 'DISABLED', previous_mode: 'TEST_ONLY', reason: signed.reason, changed_by: signed.by },
    ]);
    const { rows: audited } = await admin.query("SELECT FROM ops.audit_log WHERE tenant_id = $1 AND object_type = 'telemetry.tenant_setting'", [client.tenant]);
    expect(audited).toHaveLength(2);
    await setPlatformMode(admin, 'DISABLED', signed);
    const { rows: [last] } = await admin.query<Record<string, string>>('SELECT flespi_mode, previous_mode, changed_by FROM telemetry.platform_setting ORDER BY at DESC LIMIT 1');
    expect(last).toEqual({ flespi_mode: 'DISABLED', previous_mode: 'TEST_ONLY', changed_by: signed.by });
    for (const table of ['platform_setting', 'tenant_setting']) {
      expect(await verdict(() => inTenant(owner, client.tenant, () => owner.query(`DELETE FROM telemetry.${table}`)))).toBe('append_only');
      for (const role of [app, worker]) {
        expect(await verdict(() => inTenant(role, client.tenant, () => role.query(`INSERT INTO telemetry.${table} (flespi_mode) VALUES ('TEST_ONLY')`)))).toBe('42501');
        // Qui a réglé et pourquoi ne se lit que sur le serveur.
        expect(await verdict(() => inTenant(role, client.tenant, () => role.query(`SELECT changed_by FROM telemetry.${table}`)))).toBe('42501');
      }
    }
    expect((await findTenants(admin, client.tenant)).map(({ id }) => id)).toEqual([client.tenant]);
  });

  it('le nom et les motifs de l’exploitant restent dans leur table, pas dans le journal du client', async () => {
    const client = await clientOf();
    const { ident } = await deviceOf(client);
    await releaseDevice(admin, client.tenant, ident, signed);
    const { rows } = await admin.query<{ line: string }>("SELECT l::text AS line FROM ops.audit_log l WHERE tenant_id = $1 AND object_type LIKE 'telemetry.%'", [client.tenant]);
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const { line } of rows) for (const word of [signed.by, signed.reason]) expect(line).not.toContain(word);
  });

  it('une position d’essai ne change ni compteur, ni alerte, ni indicateur', async () => {
    const client = await clientOf();
    const { id, ident, source } = await deviceOf(client);
    await attach(client, id, client.fleet.assetId, ago(24 * hour));
    const counts = async () => {
      const { rows } = await admin.query<{ name: string }>(
        `SELECT format('%I.%I', table_schema, table_name) AS name FROM information_schema.columns
         WHERE column_name = 'tenant_id' AND table_schema IN ('assets', 'maintenance', 'decision', 'kpi', 'events') ORDER BY 1`,
      );
      const tables = rows.filter(({ name }) => !['assets.asset_stay', 'assets.meter_points', 'decision.rule_run'].includes(name));
      return Promise.all(tables.map(async ({ name }) => [name, (await admin.query<{ n: string }>(`SELECT count(*) AS n FROM ${name} WHERE tenant_id = $1`, [client.tenant])).rows[0]?.n]));
    };
    const before = await counts();
    source.messages.push(fakeMessage(ident, ago(hour), oran), fakeMessage(ident, ago(minute), setif));
    await read(true);
    expect(await rowsOf(id)).toHaveLength(2);
    expect(await counts()).toEqual(before);
  });
});

describe('droits et carnet', () => {
  it('voir les positions et gérer les boîtiers sont deux droits, bornés au site', async () => {
    const client = await clientOf();
    const { id, ident, source } = await deviceOf(client);
    await attach(client, id, client.fleet.assetId, ago(24 * hour));
    source.messages.push(fakeMessage(ident, ago(minute), oran));
    await read();
    const day = local(new Date()).slice(0, 10);
    const statuses = async (cookie: string) =>
      (await Promise.all(['/positions', `/positions/assets/${client.fleet.assetId}/track?day=${day}`, '/devices'].map((url) => product.send('GET', url, { cookie })))).map(({ status }) => status);
    for (const role of ['EXECUTIVE', 'WORKSHOP_MANAGER', 'TECHNICIAN', 'OPERATOR', 'AUDITOR']) {
      expect(await statuses((await product.colleague(client, role)).cookie), role).toEqual([403, 403, 403]);
    }
    const manager = await product.colleague(client, 'FLEET_MANAGER');
    expect(await statuses(manager.cookie)).toEqual([200, 200, 200]);
    // Un responsable d'un autre site n'y voit ni le véhicule, ni son boîtier.
    const { nodeId } = await call<{ nodeId: string }>(product, client.cookie, 'POST', '/organization/sites', { parentId: client.fleet.entity.nodeId, code: 'AUTRE', name: 'Autre site' });
    const elsewhere = await product.colleague(client, 'FLEET_MANAGER', nodeId);
    expect((await positionsOf(elsewhere.cookie)).vehicles).toEqual([]);
    expect(devicesResponse.parse(await call(product, elsewhere.cookie, 'GET', '/devices')).devices).toEqual([]);
    expect(await statuses(elsewhere.cookie)).toEqual([200, 403, 200]);
    const take = await product.send('POST', `/devices/${id}/mappings`, { cookie: elsewhere.cookie, body: { assetCode: await codeOf(client.fleet.assetId), from: local(ago(minute)) } });
    expect(refusalOf(take)).toBe('422 telemetry.asset_unknown');
    // Un jour à venir, ou qui n'existe pas.
    for (const wrong of ['2999-01-01', '2026-02-31', '']) {
      expect(refusalOf(await product.send('GET', `/positions/assets/${client.fleet.assetId}/track?day=${wrong}`, { cookie: manager.cookie }))).toBe('400 invalid_request');
    }
  });

  it('chaque lecture est au carnet, une fois par personne, véhicule et fenêtre', async () => {
    const client = await clientOf();
    const { id } = await deviceOf(client);
    await attach(client, id, client.fleet.assetId, ago(24 * hour));
    const manager = await product.colleague(client, 'FLEET_MANAGER');
    const lines = async () =>
      (
        await admin.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM privacy.processing_activity_log
           WHERE tenant_id = $1 AND purpose IN ('vehicle_position', 'vehicle_track') AND operation = 'READ' AND subject_type = 'asset' AND subject_id = $2 AND actor_kind = 'MEMBER'
           GROUP BY actor_id ORDER BY 1`,
          [client.tenant, client.fleet.assetId],
        )
      ).rows.map(({ n }) => n);
    expect(await lines()).toEqual([]);
    await positionsOf(client.cookie);
    await positionsOf(client.cookie);
    expect(await lines()).toEqual([1]);
    await trackOf(manager.cookie, client.fleet.assetId, new Date());
    expect(await lines()).toEqual([1, 1]);
    // La fenêtre passée, la lecture suivante s'inscrit de nouveau.
    await rewrite('UPDATE privacy.processing_activity_log SET at = at - make_interval(mins => $2) WHERE tenant_id = $1', [client.tenant, settings.telemetry.readLogMinutes]);
    await positionsOf(client.cookie);
    expect(await lines()).toEqual([1, 2]);
    // Un trajet n'est pas la dernière position, et chaque jour lu compte.
    const days = [ago(24 * hour), ago(48 * hour)];
    for (const day of [...days, ...days]) await trackOf(manager.cookie, client.fleet.assetId, day);
    await positionsOf(manager.cookie);
    const { rows } = await admin.query<{ purpose: string; day: string | null }>(
      `SELECT purpose, covered_day::text AS day FROM privacy.processing_activity_log l
       WHERE tenant_id = $1 AND subject_id = $2 AND operation = 'READ' AND at > clock_timestamp() - make_interval(mins => $3)
         AND actor_id <> (SELECT a.actor_id FROM privacy.processing_activity_log a WHERE a.tenant_id = $1 AND a.purpose = 'vehicle_position' AND a.subject_id = $2 ORDER BY a.at LIMIT 1)
       ORDER BY 1, 2`,
      [client.tenant, client.fleet.assetId, settings.telemetry.readLogMinutes],
    );
    expect(rows).toEqual([
      { purpose: 'vehicle_position', day: null },
      ...days.map((day) => ({ purpose: 'vehicle_track', day: local(day).slice(0, 10) })).toReversed(),
    ]);
  });

  it('efface le message brut et les positions à la fin de leur durée, même chez un client suspendu', async () => {
    const client = await clientOf();
    const { id, ident, source } = await deviceOf(client);
    source.messages.push(fakeMessage(ident, ago(hour), oran), fakeMessage(ident, ago(minute), setif));
    await read(true);
    const { rawKeepDays, positionKeepDays } = settings.telemetry;
    await rewrite('UPDATE telemetry.telemetry_inbox SET ingested_at = ingested_at - make_interval(days => $2) WHERE device_id = $1', [id, rawKeepDays]);
    await rewrite("UPDATE telemetry.gps_position SET measured_at = measured_at - make_interval(days => $2) WHERE device_id = $1 AND latitude < 36", [id, positionKeepDays]);
    await rewrite("UPDATE iam.tenant SET status = 'SUSPENDED' WHERE tenant_id = $1", [client.tenant]);
    await read(true);
    expect(await rowsOf(id)).toMatchObject([{ latitude: '36.189800' }]);
    const count = async (sql: string) => (await admin.query(sql, [id])).rowCount;
    expect(await count('SELECT FROM telemetry.telemetry_inbox WHERE device_id = $1')).toBe(0);
    expect(await count("SELECT FROM privacy.processing_activity_log WHERE subject_id = $1 AND operation = 'ERASE' AND subject_type = 'device'")).toBe(1);
  });
});

describe('règles tenues par la base, en SQL direct', () => {
  it('une période de boîtier a son vrai auteur, et un accès support n’en écrit aucune', async () => {
    const client = await clientOf();
    const { id } = await deviceOf(client);
    const { rows } = await admin.query<{ id: string }>('SELECT id FROM iam.tenant_membership WHERE tenant_id = $1', [client.tenant]);
    const author = rows[0]?.id;
    const colleague = await product.colleague(client, 'FLEET_MANAGER');
    const { rows: others } = await admin.query<{ id: string }>(
      'SELECT m.id FROM iam.tenant_membership m JOIN iam.user_identity u ON u.id = m.user_id WHERE m.tenant_id = $1 AND u.email = $2',
      [client.tenant, colleague.email],
    );
    const other = others[0]?.id;
    const as = (kind: string, actor: string | undefined, sql: string, values: unknown[]) =>
      verdict(() =>
        inTenant(app, client.tenant, async () => {
          await app.query("SELECT set_config('app.actor_kind', $1, true), set_config('app.actor_id', $2, true)", [kind, actor]);
          await app.query(sql, values);
        }),
      );
    const insert = 'INSERT INTO telemetry.device_mapping (tenant_id, device_id, asset_id, valid_from, created_by) VALUES ($1, $2, $3, $4, $5)';
    const values = [client.tenant, id, client.fleet.assetId, ago(hour), author];
    expect(await as('SUPPORT', author, insert, values)).toBe('device_mapping_support');
    expect(await as('MEMBER', other, insert, values)).toBe('device_mapping_actor');
    expect(await as('MEMBER', author, insert, values)).toBe('accepté');
    const end = 'UPDATE telemetry.device_mapping SET valid_to = clock_timestamp(), ended_by = $2 WHERE device_id = $1';
    expect(await as('SUPPORT', author, end, [id, author])).toBe('device_mapping_support');
    expect(await as('MEMBER', author, end, [id, other])).toBe('device_mapping_actor');
    expect(await as('MEMBER', author, end, [id, author])).toBe('accepté');
  });

  it('un message ou une position hors du temps où le boîtier est au client est refusé', async () => {
    const client = await clientOf();
    const { id, ident } = await deviceOf(client, 2);
    const push = (table: 'telemetry_inbox' | 'gps_position', at: Date) =>
      verdict(() =>
        inTenant(worker, client.tenant, () =>
          worker.query(
            table === 'gps_position'
              ? "INSERT INTO telemetry.gps_position (tenant_id, device_id, source, measured_at) VALUES ($1, $2, 'FLESPI', $3)"
              : "INSERT INTO telemetry.telemetry_inbox (tenant_id, device_id, source, measured_at, payload) VALUES ($1, $2, 'FLESPI', $3, '{}')",
            [client.tenant, id, at],
          ),
        ),
      );
    for (const table of ['telemetry_inbox', 'gps_position'] as const) {
      expect(await push(table, ago(3 * hour)), table).toBe('telemetry_device_period');
      expect(await push(table, ago(hour)), table).toBe('accepté');
    }
    await releaseDevice(admin, client.tenant, ident, signed);
    for (const table of ['telemetry_inbox', 'gps_position'] as const) {
      expect(await push(table, new Date(Math.ceil(Date.now() / 1000) * 1000 + 1000)), table).toBe('telemetry_device_period');
      expect(await push(table, ago(30 * minute)), table).toBe('accepté');
    }
  });

  it('une position est à la seconde, sur la Terre, complète, pas dans le futur, et ne se réécrit pas', async () => {
    const client = await clientOf();
    const { id } = await deviceOf(client);
    const push = (at: string, latitude: number | null, longitude: number | null) =>
      verdict(() =>
        inTenant(worker, client.tenant, () =>
          worker.query(
            `INSERT INTO telemetry.gps_position (tenant_id, device_id, source, measured_at, latitude, longitude) VALUES ($1, $2, 'FLESPI', date_trunc('second', now()) + $3::interval, $4, $5)`,
            [client.tenant, id, at, latitude, longitude],
          ),
        ),
      );
    expect(await push('-1.5 seconds', 36, 3)).toBe('gps_position_whole_second');
    expect(await push('-2 seconds', 36, null)).toBe('gps_position_both');
    expect(await push('-3 seconds', 90.1, 3)).toBe('gps_position_range');
    expect(await push('-4 seconds', 36, -180.1)).toBe('gps_position_range');
    expect(await push('2 hours', 36, 3)).toBe('gps_position_future');
    expect(await push('-5 seconds', 36, 3)).toBe('accepté');
    expect(await push('-6 seconds', null, null)).toBe('accepté');
    const change = (sql: string) => verdict(() => inTenant(worker, client.tenant, () => worker.query(`UPDATE telemetry.gps_position SET ${sql} AND device_id = $1`, [id])));
    expect(await change('latitude = 35 WHERE latitude IS NOT NULL')).toBe('gps_position_known');
    expect(await change('received_at = now() WHERE latitude IS NULL')).toBe('gps_position_known');
    expect(await change('latitude = 35, longitude = 1 WHERE latitude IS NULL')).toBe('accepté');
    expect(await change('measured_at = now() WHERE latitude IS NOT NULL')).toBe('42501');
  });

  it('un message brut est borné, et ne se juge qu’une fois', async () => {
    const client = await clientOf();
    const { id } = await deviceOf(client);
    const push = (payload: object) =>
      verdict(() =>
        inTenant(worker, client.tenant, () =>
          worker.query("INSERT INTO telemetry.telemetry_inbox (tenant_id, device_id, source, measured_at, payload) VALUES ($1, $2, 'FLESPI', now(), $3)", [client.tenant, id, payload]),
        ),
      );
    expect(await push({ ident: 'x'.repeat(4096) })).toBe('telemetry_inbox_payload_size');
    expect(await push({})).toBe('accepté');
    const judge = () => verdict(() => inTenant(worker, client.tenant, () => worker.query("UPDATE telemetry.telemetry_inbox SET state = 'DONE' WHERE device_id = $1", [id])));
    expect([await judge(), await judge()]).toEqual(['accepté', 'telemetry_inbox_judged']);
  });
});

describe('abus des fonctions étroites', () => {
  it('elles ne rendent aucune position, et seulement des boîtiers à lire', async () => {
    const [open, real] = [await clientOf(), await clientOf({ open: false })];
    const [mine, closed] = [await deviceOf(open), await deviceOf(real)];
    const { rows, fields } = await worker.query<{ device_id: string }>('SELECT * FROM telemetry.flespi_devices()');
    expect(fields.map(({ name }) => name)).toEqual(['tenant_id', 'device_id', 'ident', 'assigned_at', 'last_measured_at']);
    const ids = rows.map(({ device_id: id }) => id);
    expect(ids).toContain(mine.id);
    expect(ids).not.toContain(closed.id);
    const { rows: tenants, fields: columns } = await worker.query<{ tenant_id: string }>('SELECT * FROM telemetry.tenants_with_devices()');
    expect(columns.map(({ name }) => name)).toEqual(['tenant_id']);
    expect(tenants.map(({ tenant_id: id }) => id)).toEqual(expect.arrayContaining([open.tenant, real.tenant]));
    for (const call of ['telemetry.flespi_devices()', 'telemetry.tenants_with_devices()', "telemetry.note_unknown_devices('{x}', 1)"]) {
      expect(await verdict(() => app.query(`SELECT * FROM ${call}`)), call).toBe('42501');
    }
  });

  it('mettre un numéro à part ne dit pas s’il est à quelqu’un, et ne touche pas à son boîtier', async () => {
    const client = await clientOf();
    const { ident } = await deviceOf(client);
    const note = (idents: string[]) => worker.query('SELECT * FROM telemetry.note_unknown_devices($1, 30)', [idents]);
    const [known, unknown] = [await note([ident]), await note(["x'; DROP TABLE telemetry.device; --", 'y'.repeat(65)])];
    expect([known.rowCount, unknown.rowCount]).toEqual([0, 0]);
    const seen = (await telemetryState(admin)).unknown.map((one) => one.ident);
    expect(seen).toContain("x'; DROP TABLE telemetry.device; --");
    expect(seen).not.toContain(ident);
    expect(seen).not.toContain('y'.repeat(65));
  });

  it('le carnet refuse un appel sans client, une fenêtre trop longue, ou un acteur d’ailleurs', async () => {
    const [one, two] = [await clientOf(), await clientOf()];
    const sql = (minutes: number) => `SELECT privacy.record_repeated_reading('vehicle_position', 'asset', ARRAY['${randomUUID()}']::uuid[], ${String(minutes)}, NULL)`;
    expect(await verdict(() => app.query(sql(5)))).toBe('processing_reading');
    for (const minutes of [0, 61]) expect(await verdict(() => inTenant(app, one.tenant, () => app.query(sql(minutes))))).toBe('processing_reading');
    const { rows } = await admin.query<{ id: string }>('SELECT id FROM iam.tenant_membership WHERE tenant_id = $1', [two.tenant]);
    const stranger = () =>
      inTenant(app, one.tenant, async () => {
        await app.query("SELECT set_config('app.actor_kind', 'MEMBER', true), set_config('app.actor_id', $1, true)", [rows[0]?.id]);
        await app.query(sql(5));
      });
    expect(await verdict(stranger)).toBe('known_actor');
    expect(await verdict(() => worker.query(sql(5)))).toBe('42501');
  });
});

describe('lecture chez Flespi', () => {
  it('sans jeton, rien ; jamais en clair hors de cette machine ; et aucune erreur ne montre le jeton', async () => {
    expect(openFlespi({ url: fake.url, token: undefined })).toBeNull();
    expect(openFlespi({ url: fake.url, token: '' })).toBeNull();
    expect(() => openFlespi({ url: 'http://flespi.example.invalid', token: 'x' })).toThrow('https');
    expect(() => openFlespi({ url: undefined, token: 'x' })).toThrow('FLESPI_URL');
    const failure = async () => {
      try {
        await flespi.devices();
        return 'accepté';
      } catch (error) {
        return `${String(error)} ${String((error as Error).stack)} ${JSON.stringify(error)}`;
      }
    };
    for (const [change, expected] of [
      [{ status: 503 }, 'réponse 503'],
      [{ status: 200, body: `{"${fake.token}` }, 'réponse illisible'],
      [{ status: 200, body: `{"result":[{"id":"${fake.token}"}]}` }, 'réponse inattendue'],
      [{ status: 200, body: `"${'x'.repeat(settings.telemetry.responseMaxMebibytes * 1024 * 1024)}"` }, 'réponse trop longue'],
    ] as const) {
      Object.assign(fake.state, change);
      const text = await failure();
      expect(text).toContain(expected);
      expect(text).not.toContain(fake.token);
    }
    const nobody = openFlespi({ url: 'http://127.0.0.1:1', token: fake.token });
    await expect(nobody?.devices()).rejects.toThrow('Flespi : service injoignable');
  });

  it('un jeton qui lit le compte, ou qui n’en est pas un, est refusé sans être montré', async () => {
    const refusal = async (token: string) => {
      try {
        return await checkFlespiToken(fake.url, token);
      } catch (error) {
        expect(String(error)).not.toContain(token);
        return String(error);
      }
    };
    expect(await refusal(fake.token)).toBe((await flespi.devices()).length);
    fake.state.wideToken = true;
    expect(await refusal(fake.token)).toContain('trop de droits');
    expect(await refusal('trop court')).toContain('pas un jeton');
    expect(await refusal('UnAutreJetonFictifPourLesEssais')).toContain('réponse 401');
  });

  it('une panne de Flespi laisse le reste du passage se faire', async () => {
    const client = await clientOf();
    const { id } = await deviceOf(client);
    await inTenant(worker, client.tenant, () =>
      worker.query("INSERT INTO telemetry.telemetry_inbox (tenant_id, device_id, source, measured_at, payload) VALUES ($1, $2, 'FLESPI', now(), '{}')", [client.tenant, id]),
    );
    fake.state.status = 503;
    await expect(read()).rejects.toThrow('réponse 503');
    expect(await rowsOf(id)).toHaveLength(1);
  });
});
