// Saisie sans réseau (mission 3.8, §9.6) : la vraie file d'envoi du téléphone contre la vraie API et la vraie base. Les
// neuf essais obligatoires, puis les règles tenues par la base, en SQL direct.
import { randomUUID } from 'node:crypto';
import { entryHeaders, fieldResponse, toSettleResponse, type FieldResponse, type ToSettleResponse } from '@nexttransit/contracts';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sendHeld, type HeldEntry, type HeldStore, type Phone, type Transport } from '../../apps/web/src/lib/outbox.js';
import { settings } from '@nexttransit/settings';
import { photoOf, startStorageOnly } from './files.ts';
import { call, fleetOf } from './fleet.ts';
import { startProduct, type Product } from './product.ts';
import { race } from './race.ts';
import { inTenant } from './two-tenants.ts';

let services: Awaited<ReturnType<typeof startStorageOnly>>;
let product: Product;
let admin: pg.Client;
let app: pg.Client;

type Person = { cookie: string; email: string; password: string };
interface Place {
  owner: Person;
  assetId: string;
}

beforeAll(async () => {
  services = await startStorageOnly();
  product = await startProduct(undefined, services.files);
  admin = await product.database.connect();
  app = await product.database.connect('nt_app');
}, 300_000);
afterAll(async () => {
  await (product as Product | undefined)?.stop();
  await (services as typeof services | undefined)?.stop();
});

async function placeOf(): Promise<Place> {
  const owner = await product.signUp();
  const { assetId } = await fleetOf(product, owner.cookie);
  await call(product, owner.cookie, 'POST', `/assets/${assetId}/activate`);
  return { owner, assetId };
}
const tenantOf = async ({ cookie }: Person) =>
  (await call<{ active: { tenantId: string } }>(product, cookie, 'GET', '/me')).active.tenantId;
const settling = async ({ cookie }: Person): Promise<ToSettleResponse> => toSettleResponse.parse(await call(product, cookie, 'GET', '/to-settle'));
interface Defect {
  id: string;
  description: string;
  status: string;
}
const defectsOf = async ({ owner, assetId }: Place) =>
  (await call<{ items: Defect[] }>(product, owner.cookie, 'GET', `/assets/${assetId}/defects`)).items;
const stopsOf = async ({ owner, assetId }: Place) =>
  (await call<{ items: { startedAt: string; endedAt: string | null }[] }>(product, owner.cookie, 'GET', `/assets/${assetId}/downtimes`)).items;

// ————— Un téléphone d'essai —————

/** Ce qui arrive à une demande sur le chemin : `LOST` n'atteint pas le serveur ; `UNANSWERED` l'atteint, sa réponse non. */
type Trouble = 'LOST' | 'UNANSWERED' | 'CLOSED';
class ClosedApplication extends Error {}

const partBytes = settings.field.partMinimumKibibytes * 1024;
/** Une photo de quatre morceaux. */
const longPhoto = () => photoOf(undefined, partBytes * 3);

/** Un téléphone : sa mémoire survit à la fermeture de l'application ; son réseau et son horloge se dérèglent. */
async function phoneOf(person: { cookie: string }, { clock = () => new Date() }: { clock?: () => Date } = {}) {
  const memory = new Map<string, string>();
  const files = new Map<string, Uint8Array>();
  const cached = fieldResponse.parse(await call(product, person.cookie, 'GET', '/field'));
  // Mesuré une fois, à la dernière lecture : c'est ce que le téléphone croit savoir de son horloge.
  const clockGap = Date.parse(cached.serverTime) - clock().getTime();
  const tenantId = await tenantOf(person as Person);
  const owner = { tenantId, author: cached.author };
  const device: Phone = { device: randomUUID(), now: clock, partBytes };
  const sent: string[] = [];
  const state = { cookie: person.cookie, trouble: null as ((method: string, path: string) => Trouble | null) | null, busy: null as ((path: string) => boolean) | null };

  const store: HeldStore = {
    list: ({ tenantId: tenant, author }) =>
      Promise.resolve(
        [...memory.values()]
          .map((text) => JSON.parse(text) as HeldEntry)
          .filter((one) => one.tenantId === tenant && one.author === author)
          .sort((one, other) => one.rank - other.rank),
      ),
    put: (entry) => {
      memory.set(entry.id, JSON.stringify(entry));
      return Promise.resolve();
    },
    file: (id) => Promise.resolve(files.get(id) ?? null),
    dropFile: (id) => {
      files.delete(id);
      return Promise.resolve();
    },
  };
  const carry = async (method: 'GET' | 'POST', path: string, body?: unknown, headers?: Record<string, string>) => {
    const trouble = state.trouble?.(method, path) ?? null;
    if (state.busy?.(path)) return { ok: false as const, status: 429, error: 'too_many_requests' as const };
    if (trouble === 'LOST') return { ok: false as const, status: 0, error: 'network' as const };
    sent.push(`${method} ${path.replace(/[0-9a-f-]{36}/g, ':id')}`);
    const answer = await product.send(method, path, { cookie: state.cookie, ...(body !== undefined && { body }), ...(headers && { headers }) });
    if (trouble === 'UNANSWERED') return { ok: false as const, status: 0, error: 'network' as const };
    if (trouble === 'CLOSED') throw new ClosedApplication();
    const data = (answer.text === '' ? null : answer.json()) as { error?: string; rule?: string } | null;
    if (answer.status < 300) return { ok: true as const, status: answer.status, data };
    return { ok: false as const, status: answer.status, error: data?.error ?? 'internal', ...(data?.rule !== undefined && { rule: data.rule }) };
  };
  const transport = {
    get: (path: string) => carry('GET', path),
    post: (path: string, body: unknown, headers?: Record<string, string>) => carry('POST', path, body, headers),
  } as unknown as Transport;

  let rank = 0;
  const keep = async (entry: Pick<HeldEntry, 'kind' | 'path' | 'body'> & Partial<HeldEntry>, file?: Buffer) => {
    rank += 1;
    const held: HeldEntry = {
      id: randomUUID(),
      rank,
      ...owner,
      capturedAt: clock().toISOString(),
      clockGap,
      needs: [],
      about: '',
      state: 'WAITING',
      ...entry,
    };
    if (file) files.set(held.id, file);
    await store.put(held);
    return held.id;
  };
  const read = (id: string) => JSON.parse(memory.get(id) ?? 'null') as HeldEntry;
  const asset = (id: string) => cached.assets.find((one) => one.id === id) as FieldResponse['assets'][number];
  return {
    cached,
    owner,
    files,
    sent,
    state,
    store,
    read,
    states: async () => (await store.list(owner)).map((one) => one.state),
    send: () => sendHeld(store, transport, owner, device),
    keep,
    breakdown: (assetId: string, description: string, more: Partial<HeldEntry> & { immobilize?: boolean } = {}) => {
      const { immobilize = false, ...rest } = more;
      return keep({
        kind: 'DEFECT',
        path: `/assets/${assetId}/defects`,
        body: { severity: 'HIGH', systemCode: null, description, observedAt: '2026-12-10T08:00', immobilize, seenStop: asset(assetId).stopVersion },
        ...rest,
      });
    },
    photo: (defect: string, bytes: Buffer) =>
      keep(
        {
          kind: 'PHOTO',
          path: '/attachments',
          body: { target: 'DEFECT', targetId: '', nature: 'PHOTO' },
          needs: [{ entry: defect, field: 'defectId', at: 'targetId' }],
          fileName: 'fuite.jpg',
        },
        bytes,
      ),
    move: (order: FieldResponse['workOrders'][number], to: string, needs: HeldEntry['needs'] = [], seen = { status: order.status, step: order.step }) =>
      keep({ kind: 'WORK_ORDER_STATUS', path: `/work-orders/${order.id}/status`, body: { to, reason: null, seen }, needs }),
  };
}
type TestPhone = Awaited<ReturnType<typeof phoneOf>>;
const attachmentsOf = async ({ owner }: Place, defectId: string) =>
  (await call<{ items: { sizeBytes: number }[] }>(product, owner.cookie, 'GET', `/attachments?target=DEFECT&targetId=${defectId}`)).items;
const resultOf = (phone: TestPhone, id: string) => phone.read(id).response as Record<string, unknown>;

/** Un ordre approuvé, prêt à commencer. */
async function approvedOrder({ owner, assetId }: Place) {
  const { workOrderId } = await call<{ workOrderId: string }>(product, owner.cookie, 'POST', `/assets/${assetId}/work-orders`, {
    kind: 'CORRECTIVE',
    description: 'Changer le joint',
    defectIds: [],
  });
  await call(product, owner.cookie, 'POST', `/work-orders/${workOrderId}/status`, { to: 'APPROVED', reason: null });
  return workOrderId;
}
const statusOf = async ({ owner }: Place, id: string) => (await call<{ status: string }>(product, owner.cookie, 'GET', `/work-orders/${id}`)).status;

// ————— Les neuf essais obligatoires —————

describe('les neuf essais obligatoires', () => {
  it('1. double envoi : la même saisie envoyée deux fois, même en même temps, ne crée rien de plus', async () => {
    const place = await placeOf();
    const body = { severity: 'HIGH', systemCode: null, description: 'Fuite', observedAt: '2026-12-10T08:00', immobilize: true };
    const send = (headers: Record<string, string>, content: unknown = body) =>
      product.send('POST', `/assets/${place.assetId}/defects`, { cookie: place.owner.cookie, body: content, headers });
    const key = randomUUID();
    const twice = await Promise.all([send({ [entryHeaders.key]: key }), send({ [entryHeaders.key]: key })]);
    expect(twice.map(({ status }) => status)).toEqual([201, 201]);
    expect(twice[0].json()).toEqual(twice[1].json());
    expect(twice.map(({ headers }) => headers['entry-already-received'] ?? null).sort()).toEqual(['1', null]);
    expect([(await defectsOf(place)).length, (await stopsOf(place)).length]).toEqual([1, 1]);
    // Le même identifiant avec un autre contenu n'est pas la même saisie.
    const changed = await send({ [entryHeaders.key]: key }, { ...body, description: 'Autre chose' });
    expect([changed.status, changed.json()]).toMatchObject([422, { rule: 'sync.entry_changed' }]);
    // Le même identifiant chez un autre client ne dit rien et ne gêne personne.
    const stranger = await placeOf();
    const other = await product.send('POST', `/assets/${stranger.assetId}/defects`, {
      cookie: stranger.owner.cookie,
      body,
      headers: { [entryHeaders.key]: key },
    });
    expect([other.status, other.headers['entry-already-received']]).toEqual([201, undefined]);
  });

  it('2. envois dans le désordre : une saisie attend celle dont elle a besoin, les autres passent', async () => {
    const place = await placeOf();
    const phone = await phoneOf(place.owner);
    // La photo est rangée avant la panne qu'elle prouve : elle ne part qu'après elle.
    const defect = randomUUID();
    const photo = await phone.photo(defect, photoOf());
    const reading = await phone.keep({ kind: 'READING', path: `/assets/${place.assetId}/readings`, body: { kind: 'KM', value: '1200', readAt: '2026-12-05T08:00' } });
    await phone.breakdown(place.assetId, 'Fuite d’huile', { id: defect });
    expect(await phone.send()).toBe('DONE');
    expect([phone.read(photo).state, phone.read(reading).state, phone.read(defect).state]).toEqual(['WAITING', 'RECEIVED', 'RECEIVED']);
    expect(await phone.send()).toBe('DONE');
    expect(phone.read(photo).state).toBe('RECEIVED');
    expect(await attachmentsOf(place, String(resultOf(phone, defect)['defectId']))).toHaveLength(1);
    // Un relevé plus ancien, arrivé après : gardé à sa date, il ne remplace pas le dernier.
    await phone.keep({ kind: 'READING', path: `/assets/${place.assetId}/readings`, body: { kind: 'KM', value: '1100', readAt: '2026-12-03T08:00' } });
    expect(await phone.send()).toBe('DONE');
    const { meters } = await call<{ meters: { kind: string; lastValue: string }[] }>(product, place.owner.cookie, 'GET', `/assets/${place.assetId}`);
    expect(meters.find(({ kind }) => kind === 'KM')?.lastValue).toMatch(/^1200/);
  });

  it('3. coupure au milieu d’une photo : l’envoi reprend au dernier morceau reçu', async () => {
    const place = await placeOf();
    const phone = await phoneOf(place.owner);
    const defect = await phone.breakdown(place.assetId, 'Pneu entaillé');
    const bytes = longPhoto();
    const photo = await phone.photo(defect, bytes);
    let parts = 0;
    phone.state.trouble = (method, path) => {
      if (method !== 'POST' || !path.endsWith('/parts')) return null;
      parts += 1;
      return parts === 3 ? 'LOST' : null;
    };
    expect(await phone.send()).toBe('OFFLINE');
    expect([phone.read(defect).state, phone.read(photo).state]).toEqual(['RECEIVED', 'WAITING']);
    phone.state.trouble = null;
    phone.sent.length = 0;
    expect(await phone.send()).toBe('DONE');
    // Deux morceaux étaient arrivés : ils ne repartent pas.
    expect(phone.sent.filter((one) => one.endsWith('/parts'))).toHaveLength(Math.ceil(bytes.length / partBytes) - 2);
    expect(phone.read(photo).state).toBe('RECEIVED');
    expect(phone.files.size).toBe(0);
    expect(await attachmentsOf(place, String(resultOf(phone, defect)['defectId']))).toHaveLength(1);
    // Les morceaux ne restent pas dans la base.
    expect((await admin.query('SELECT FROM ops.sync_upload_part WHERE upload_id = $1', [photo])).rowCount).toBe(0);
  });

  it('4. application fermée pendant l’envoi : rouverte, elle reprend sans rien perdre ni doubler', async () => {
    const place = await placeOf();
    const phone = await phoneOf(place.owner);
    const defect = await phone.breakdown(place.assetId, 'Phare cassé');
    const photo = await phone.photo(defect, photoOf());
    // Fermée juste après que le serveur a reçu la panne, avant que le téléphone ne l'écrive.
    phone.state.trouble = (_method, path) => (path.endsWith('/defects') ? 'CLOSED' : null);
    await expect(phone.send()).rejects.toBeInstanceOf(ClosedApplication);
    expect(phone.read(defect).state).toBe('WAITING');
    phone.state.trouble = null;
    expect(await phone.send()).toBe('DONE');
    expect([phone.read(defect).state, phone.read(photo).state]).toEqual(['RECEIVED', 'RECEIVED']);
    const defects = await defectsOf(place);
    expect(defects).toHaveLength(1);
    expect(await attachmentsOf(place, defects[0]?.id ?? '')).toHaveLength(1);
  });

  it('5. deux téléphones sur le même ordre : le second est à trancher, jamais appliqué tout seul', async () => {
    const place = await placeOf();
    const order = await approvedOrder(place);
    const [first, second] = [
      await phoneOf(await product.colleague(place.owner, 'TECHNICIAN')),
      await phoneOf(await product.colleague(place.owner, 'TECHNICIAN')),
    ];
    const seen = (phone: TestPhone) => phone.cached.workOrders.find(({ id }) => id === order) as FieldResponse['workOrders'][number];
    const started = await first.move(seen(first), 'IN_PROGRESS');
    // La suite s'appuie sur la réponse de la première : sa version n'est connue qu'à l'envoi.
    const waiting = await first.move(seen(first), 'WAITING_PARTS', [{ entry: started, field: 'step', at: 'seen.step' }], { status: 'IN_PROGRESS', step: 0 });
    const late = await second.move(seen(second), 'IN_PROGRESS');
    expect(await first.send()).toBe('DONE');
    expect([first.read(started).state, first.read(waiting).state]).toEqual(['RECEIVED', 'RECEIVED']);
    expect(await second.send()).toBe('DONE');
    expect(second.read(late).state).toBe('TO_SETTLE');
    expect(await statusOf(place, order)).toBe('WAITING_PARTS');
    const [conflict] = (await settling(place.owner)).conflicts;
    expect(conflict).toMatchObject({
      kind: 'WORK_ORDER_STATUS',
      workOrder: { id: order, requested: 'IN_PROGRESS', seen: 'APPROVED', found: 'WAITING_PARTS', status: 'WAITING_PARTS', canApply: true },
      canSettle: true,
    });
    const settle = (outcome: string) =>
      product.send('POST', `/field-conflicts/${conflict?.id ?? ''}/settle`, { cookie: place.owner.cookie, body: { outcome, startedAt: null } });
    expect((await settle('APPLIED')).status).toBe(204);
    expect(await statusOf(place, order)).toBe('IN_PROGRESS');
    // Tranché une fois : le choix ne se refait pas.
    expect((await settle('KEPT')).json()).toMatchObject({ rule: 'maintenance.already_settled' });
    expect((await settling(place.owner)).conflicts).toEqual([]);
  });

  it('un ordre annulé entre-temps : la version du terrain ne se propose plus, l’annulation se garde', async () => {
    const place = await placeOf();
    const order = await approvedOrder(place);
    const phone = await phoneOf(await product.colleague(place.owner, 'TECHNICIAN'));
    await phone.move(phone.cached.workOrders.find(({ id }) => id === order) as FieldResponse['workOrders'][number], 'IN_PROGRESS');
    await call(product, place.owner.cookie, 'POST', `/work-orders/${order}/status`, { to: 'CANCELLED', reason: 'Équipement vendu' });
    expect(await phone.send()).toBe('DONE');
    const [conflict] = (await settling(place.owner)).conflicts;
    expect(conflict).toMatchObject({ workOrder: { status: 'CANCELLED', canApply: false }, canSettle: true });
    const settle = (outcome: string) =>
      product.send('POST', `/field-conflicts/${conflict?.id ?? ''}/settle`, { cookie: place.owner.cookie, body: { outcome, startedAt: null } });
    expect((await settle('APPLIED')).json()).toMatchObject({ rule: 'maintenance.work_order_closed' });
    expect((await settle('KEPT')).status).toBe(204);
    expect([await statusOf(place, order), (await settling(place.owner)).conflicts]).toEqual(['CANCELLED', []]);
  });

  it('6. horloge fausse : l’heure du geste est juste, même avec une horloge en avance d’un an', async () => {
    const place = await placeOf();
    const year = 365 * 24 * 3_600_000;
    const hours = { back: 0 };
    const phone = await phoneOf(place.owner, { clock: () => new Date(Date.now() + year - hours.back) });
    // Saisie il y a deux heures, envoyée maintenant.
    hours.back = 2 * 3_600_000;
    const defect = await phone.breakdown(place.assetId, 'Moteur calé', { immobilize: true });
    hours.back = 0;
    expect(await phone.send()).toBe('DONE');
    expect(resultOf(phone, defect)).toMatchObject({ stop: 'STARTED' });
    const [stop] = await stopsOf(place);
    expect(Math.abs(Date.parse(stop?.startedAt ?? '') - (Date.now() - 2 * 3_600_000))).toBeLessThan(60_000);
    // Une heure écrite dans le futur est refusée ; la saisie reste sur le téléphone, à corriger.
    const future = await phone.breakdown(place.assetId, 'Feu arrière');
    await phone.store.put({ ...phone.read(future), body: { ...phone.read(future).body, observedAt: '2099-01-01T08:00' } });
    expect(await phone.send()).toBe('DONE');
    expect(phone.read(future)).toMatchObject({ state: 'REFUSED', refusal: { rule: 'maintenance.date_future' } });
  });

  it('horloge remise à l’heure pendant l’attente : la panne est gardée, l’heure de l’arrêt se vérifie', async () => {
    const day = 24 * 3_600_000;
    for (const drift of [-400 * day, 400 * day]) {
      const place = await placeOf();
      const wrong = { by: drift };
      const phone = await phoneOf(place.owner, { clock: () => new Date(Date.now() + wrong.by) });
      const defect = await phone.breakdown(place.assetId, 'Boîte bloquée', { immobilize: true });
      wrong.by = 0;
      expect(await phone.send()).toBe('DONE');
      expect(resultOf(phone, defect)).toMatchObject({ stop: 'TO_SETTLE', downtimeId: null });
      expect([(await defectsOf(place)).length, (await stopsOf(place)).length]).toEqual([1, 0]);
      const [conflict] = (await settling(place.owner)).conflicts;
      expect(conflict).toMatchObject({ kind: 'STOP', timeDoubtful: true });
      // L'écart mesuré avant le geste donne quand même la bonne heure à proposer.
      expect(Math.abs(Date.parse(conflict?.happenedAt ?? '') - Date.now())).toBeLessThan(60_000);
    }
  });

  it('un arrêt gardé trop longtemps, ou sans écart d’horloge connu, attend une personne', async () => {
    const late = await placeOf();
    const phone = await phoneOf(late.owner);
    // Une horloge juste, un geste vieux de plus que la durée permise.
    const old = new Date(Date.now() - (settings.field.heldDays + 1) * 24 * 3_600_000).toISOString();
    await phone.breakdown(late.assetId, 'Oubliée', { immobilize: true, capturedAt: old });
    expect(await phone.send()).toBe('DONE');
    expect((await settling(late.owner)).conflicts).toMatchObject([{ kind: 'STOP', timeDoubtful: true }]);
    const unknown = await placeOf();
    const other = await phoneOf(unknown.owner);
    await other.breakdown(unknown.assetId, 'Sans mesure', { immobilize: true, clockGap: null });
    expect(await other.send()).toBe('DONE');
    expect((await settling(unknown.owner)).conflicts).toMatchObject([{ timeDoubtful: true }]);
  });

  it('7. session expirée : rien ne s’efface, tout part après la reconnexion de la même personne', async () => {
    const place = await placeOf();
    const technician = await product.colleague(place.owner, 'TECHNICIAN');
    const phone = await phoneOf(technician);
    const defect = await phone.breakdown(place.assetId, 'Rétroviseur');
    await admin.query(`UPDATE iam.session SET last_seen_at = now() - interval '13 hours' WHERE user_id = (SELECT id FROM iam.user_identity WHERE email = $1)`, [
      technician.email,
    ]);
    const expired = await product.send('GET', '/me', { cookie: technician.cookie });
    expect([expired.status, expired.headers['session-revoked']]).toEqual([401, undefined]);
    expect(await phone.send()).toBe('SIGNED_OUT');
    expect(phone.read(defect).state).toBe('WAITING');
    // Un collègue se connecte sur le même téléphone : la saisie ne part pas sous son nom.
    phone.state.cookie = place.owner.cookie;
    expect(await phone.send()).toBe('SIGNED_OUT');
    expect([phone.read(defect).state, (await defectsOf(place)).length]).toEqual(['WAITING', 0]);
    phone.state.cookie = await product.logIn(technician.email, technician.password);
    expect(await phone.send()).toBe('DONE');
    expect(await defectsOf(place)).toMatchObject([{ description: 'Rétroviseur' }]);
  });

  it('8. droit retiré : le serveur refuse, la saisie reste visible avec sa raison, les autres passent', async () => {
    const place = await placeOf();
    const technician = await product.colleague(place.owner, 'TECHNICIAN');
    const phone = await phoneOf(technician);
    const members = await call<{ id: string; email: string; roles: { assignmentId: string }[] }[]>(product, place.owner.cookie, 'GET', '/members');
    const member = members.find(({ email }) => email === technician.email);
    const defect = await phone.breakdown(place.assetId, 'Klaxon');
    await phone.photo(defect, photoOf());
    // Il garde la lecture, il perd la saisie.
    await call(product, place.owner.cookie, 'POST', `/members/${member?.id ?? ''}/roles`, { role: 'AUDITOR', nodeId: null, validTo: null });
    await call(product, place.owner.cookie, 'POST', `/role-assignments/${member?.roles[0]?.assignmentId ?? ''}/end`);
    expect(await phone.send()).toBe('DONE');
    expect(await phone.states()).toEqual(['REFUSED', 'WAITING']);
    expect(phone.read(defect).refusal).toMatchObject({ status: 403, error: 'access_denied' });
    expect(await defectsOf(place)).toEqual([]);
    // Sorti de l'entreprise : plus rien n'entre, et ce que le téléphone lit en ligne non plus.
    await call(product, place.owner.cookie, 'POST', `/members/${member?.id ?? ''}/status`, { status: 'REVOKED' });
    expect((await product.send('GET', '/field', { cookie: technician.cookie })).status).toBe(403);
  });

  it('9. réponse arrivée trop tard : le téléphone renvoie, le serveur répond « déjà reçue »', async () => {
    const place = await placeOf();
    const phone = await phoneOf(place.owner);
    const defect = await phone.breakdown(place.assetId, 'Joint de culasse', { immobilize: true });
    const photo = await phone.photo(defect, photoOf());
    for (const lost of ['/defects', '/parts', '/attachments']) {
      phone.state.trouble = (_method, path) => (path.endsWith(lost) ? 'UNANSWERED' : null);
      expect(await phone.send()).toBe('OFFLINE');
    }
    phone.state.trouble = null;
    expect(await phone.send()).toBe('DONE');
    expect([phone.read(defect).state, phone.read(photo).state]).toEqual(['RECEIVED', 'RECEIVED']);
    const defects = await defectsOf(place);
    expect([defects.length, (await stopsOf(place)).length]).toEqual([1, 1]);
    expect(await attachmentsOf(place, defects[0]?.id ?? '')).toHaveLength(1);
    // Un seul fichier dans le stockage : le second envoi n'a rien laissé derrière lui.
    expect(await services.stored(phone.owner.tenantId)).toHaveLength(1);
  });
});

// ————— Arrêts, doublons, pannes du serveur —————

describe('un arrêt déclaré sans réseau', () => {
  it('déjà à l’arrêt : la panne est gardée, l’arrêt en cours aussi', async () => {
    const place = await placeOf();
    const phone = await phoneOf(place.owner);
    await phone.breakdown(place.assetId, 'Première', { immobilize: true });
    const second = await phone.breakdown(place.assetId, 'Seconde', { immobilize: true });
    expect(await phone.send()).toBe('DONE');
    expect(resultOf(phone, second)).toMatchObject({ stop: 'ALREADY', downtimeId: null });
    expect([(await defectsOf(place)).length, (await stopsOf(place)).length]).toEqual([2, 1]);
  });

  it('arrêté puis remis en service entre-temps : une personne choisit, avec l’heure du début', async () => {
    const place = await placeOf();
    const phone = await phoneOf(await product.colleague(place.owner, 'TECHNICIAN'));
    const defect = await phone.breakdown(place.assetId, 'Boîte bloquée', { immobilize: true });
    const { downtimeId } = await call<{ downtimeId: string }>(product, place.owner.cookie, 'POST', `/assets/${place.assetId}/downtimes`, {
      cause: 'BREAKDOWN',
      startedAt: '2026-12-10T08:00',
      plannedEndAt: null,
      note: 'Déclaré au bureau',
    });
    await call(product, place.owner.cookie, 'POST', `/downtimes/${downtimeId}/end`, { endedAt: '2026-12-10T10:00', note: null });
    expect(await phone.send()).toBe('DONE');
    expect(phone.read(defect).state).toBe('TO_SETTLE');
    expect(await stopsOf(place)).toHaveLength(1);
    const found = (await call<ToSettleResponse>(product, place.owner.cookie, 'GET', `/assets/${place.assetId}/to-settle`)).conflicts;
    expect(found).toMatchObject([{ kind: 'STOP', stop: { description: 'Boîte bloquée', stoppedSince: null }, canSettle: true }]);
    const settle = (startedAt: string) =>
      product.send('POST', `/field-conflicts/${found[0]?.id ?? ''}/settle`, { cookie: place.owner.cookie, body: { outcome: 'APPLIED', startedAt } });
    expect((await settle('2026-12-10T09:00')).json()).toMatchObject({ rule: 'maintenance.downtime_overlap' });
    expect((await settle('2026-12-10T11:00')).status).toBe(204);
    expect((await stopsOf(place)).filter(({ endedAt }) => endedAt === null)).toHaveLength(1);
  });
});

describe('la même panne signalée par deux personnes', () => {
  const report = async (place: Place, person: Person, systemCode: string | null, immobilize = false) =>
    call<{ defectId: string; maybeDouble: boolean }>(product, person.cookie, 'POST', `/assets/${place.assetId}/defects`, {
      severity: 'HIGH',
      systemCode,
      description: `Frein ${randomUUID()}`,
      observedAt: '2026-12-10T08:00',
      immobilize,
    });

  it('les deux restent ; une personne dit que c’est la même, une seule est rejetée', async () => {
    const place = await placeOf();
    const technician = await product.colleague(place.owner, 'TECHNICIAN');
    const first = await report(place, place.owner, 'BRAKES');
    const second = await report(place, technician, 'BRAKES', true);
    const elsewhere = await report(place, technician, 'ENGINE');
    expect([first, second, elsewhere].map(({ maybeDouble }) => maybeDouble)).toEqual([false, true, false]);
    const [double] = (await settling(place.owner)).doubles;
    expect(double).toMatchObject({ defect: { id: second.defectId }, other: { id: first.defectId }, canSettle: true });
    // Le technicien la voit, il ne trie pas.
    expect((await settling(technician)).doubles).toMatchObject([{ canSettle: false }]);
    const settle = (cookie: string, body: unknown) => product.send('POST', `/defect-doubles/${double?.id ?? ''}/settle`, { cookie, body });
    expect((await settle(technician.cookie, { verdict: 'DIFFERENT', reason: null })).status).toBe(403);
    expect((await settle(place.owner.cookie, { verdict: 'SAME', reason: 'Même panne' })).status).toBe(204);
    // Celle qui tient l'équipement à l'arrêt est gardée, même arrivée en second.
    const status = new Map((await defectsOf(place)).map((one) => [one.id, one.status]));
    expect([status.get(first.defectId), status.get(second.defectId)]).toEqual(['REJECTED', 'REPORTED']);
    expect((await settling(place.owner)).doubles).toEqual([]);
  });

  it('différentes : les deux restent, la question ne revient pas', async () => {
    const place = await placeOf();
    const technician = await product.colleague(place.owner, 'TECHNICIAN');
    await report(place, place.owner, null);
    await report(place, technician, null);
    const [double] = (await settling(place.owner)).doubles;
    await call(product, place.owner.cookie, 'POST', `/defect-doubles/${double?.id ?? ''}/settle`, { verdict: 'DIFFERENT', reason: null });
    expect((await defectsOf(place)).map(({ status }) => status)).toEqual(['REPORTED', 'REPORTED']);
    expect((await settling(place.owner)).doubles).toEqual([]);
  });

  it('deux signalements au même moment se voient', async () => {
    const place = await placeOf();
    const tenant = await tenantOf(place.owner);
    const technician = await product.colleague(place.owner, 'TECHNICIAN');
    const second = await race(
      admin,
      (hold) =>
        inTenant(app, tenant, async () => {
          await app.query(`SELECT pg_advisory_xact_lock(hashtextextended('maintenance.downtime_event:' || $1, 0))`, [place.assetId]);
          const { rows } = await app.query<{ id: string }>(
            `SELECT m.membership_id AS id FROM iam.tenant_member_view m WHERE m.email = $1`,
            [place.owner.email],
          );
          await app.query(
            `INSERT INTO maintenance.defect (tenant_id, asset_id, reported_severity, severity, description, observed_at, reported_by)
             VALUES ($1, $2, 'HIGH', 'HIGH', 'Première', now() - interval '1 hour', $3)`,
            [tenant, place.assetId, rows[0]?.id],
          );
          await hold();
        }),
      () => report(place, technician, null),
    );
    expect(second.maybeDouble).toBe(true);
  });
});

describe('ce qui demande le réseau, et ce qui n’arrête pas la file', () => {
  it('approuver ou annuler un ordre sans réseau est refusé', async () => {
    const place = await placeOf();
    const id = await approvedOrder(place);
    const move = (to: string, seen: { status: string; step: number }) =>
      product.send('POST', `/work-orders/${id}/status`, { cookie: place.owner.cookie, body: { to, reason: 'Essai', seen } });
    expect((await move('CANCELLED', { status: 'APPROVED', step: 1 })).json()).toMatchObject({ rule: 'maintenance.needs_network' });
    expect(await statusOf(place, id)).toBe('APPROVED');
  });

  it('des en-têtes incomplets sont refusés, sans rien écrire', async () => {
    const place = await placeOf();
    const answer = await product.send('POST', `/assets/${place.assetId}/readings`, {
      cookie: place.owner.cookie,
      body: { kind: 'KM', value: '1300', readAt: '2026-12-05T08:00' },
      headers: { [entryHeaders.key]: randomUUID(), [entryHeaders.device]: 'téléphone' },
    });
    expect(answer.status).toBe(400);
  });

  it('un morceau qui ne suit pas est refusé, un morceau déjà reçu ne s’écrit pas deux fois', async () => {
    const place = await placeOf();
    const upload = `/uploads/${randomUUID()}/parts`;
    const part = (startsAt: number) => product.send('POST', upload, { cookie: place.owner.cookie, body: { startsAt, content: 'AAAA' } });
    expect((await part(3)).json()).toMatchObject({ rule: 'sync.upload_gap' });
    expect((await part(0)).json()).toEqual({ received: 3 });
    // Le même morceau, renvoyé.
    expect((await part(0)).json()).toEqual({ received: 3 });
    const { rows } = await admin.query<{ count: number }>('SELECT count(*)::integer AS count FROM ops.sync_upload_part WHERE upload_id = $1', [
      upload.split('/')[2],
    ]);
    expect(rows).toEqual([{ count: 1 }]);
  });

  const partsFor = (person: Person) => {
    const send = (uploadId: string, startsAt: number, bytes: Buffer) =>
      product.send('POST', `/uploads/${uploadId}/parts`, { cookie: person.cookie, body: { startsAt, content: bytes.toString('base64') } });
    const kept = async (uploadId: string) =>
      (await admin.query<{ count: number }>('SELECT count(*)::integer AS count FROM ops.sync_upload_part WHERE upload_id = $1', [uploadId])).rows[0]?.count;
    return { send, kept };
  };

  it('des miettes ne s’accumulent pas : seul le dernier morceau est petit', async () => {
    const { owner } = await placeOf();
    const { send, kept } = partsFor(owner);
    const id = randomUUID();
    expect((await send(id, 0, Buffer.alloc(partBytes))).status).toBe(200);
    expect((await send(id, partBytes, Buffer.alloc(1))).status).toBe(200);
    expect((await send(id, partBytes + 1, Buffer.alloc(1))).json()).toMatchObject({ rule: 'sync.upload_part_small' });
    expect(await kept(id)).toBe(2);
  });

  it('un fichier trop lourd est refusé avant d’être entier', async () => {
    const { owner } = await placeOf();
    const { send, kept } = partsFor(owner);
    const tenant = await tenantOf(owner);
    const id = randomUUID();
    // Tout ce qui est permis est déjà arrivé, sauf un octet.
    await admin.query(
      `INSERT INTO ops.sync_upload_part (tenant_id, upload_id, created_by, starts_at, bytes)
       SELECT $1, $2, m.id, 0, decode(repeat('00', $3), 'hex') FROM iam.tenant_membership m WHERE m.tenant_id = $1`,
      [tenant, id, services.files.maxBytes - 1],
    );
    expect((await send(id, services.files.maxBytes - 1, Buffer.alloc(2))).json()).toMatchObject({ rule: 'sync.upload_too_large' });
    expect(await kept(id)).toBe(1);
  });

  it('trop de fichiers à demi envoyés : le suivant attend, et un envoi abandonné laisse sa place', async () => {
    const { owner } = await placeOf();
    const { send, kept } = partsFor(owner);
    const tenant = await tenantOf(owner);
    await admin.query(
      `INSERT INTO ops.sync_upload_part (tenant_id, upload_id, created_by, starts_at, bytes, created_at)
       SELECT $1, uuidv7(), m.id, 0, 'x', statement_timestamp() - interval '1 day'
       FROM iam.tenant_membership m, generate_series(1, $2) WHERE m.tenant_id = $1`,
      [tenant, settings.field.pendingFiles],
    );
    const id = randomUUID();
    expect((await send(id, 0, Buffer.alloc(1))).json()).toMatchObject({ rule: 'sync.uploads_full' });
    await admin.query('ALTER TABLE ops.sync_upload_part DISABLE TRIGGER USER');
    await admin.query(`UPDATE ops.sync_upload_part SET created_at = created_at - make_interval(days => $2) WHERE tenant_id = $1`, [tenant, settings.field.partKeepDays]);
    await admin.query('ALTER TABLE ops.sync_upload_part ENABLE TRIGGER USER');
    expect((await send(id, 0, Buffer.alloc(1))).status).toBe(200);
    const { rows } = await admin.query<{ count: number }>('SELECT count(*)::integer AS count FROM ops.sync_upload_part WHERE tenant_id = $1', [tenant]);
    expect([rows[0]?.count, await kept(id)]).toEqual([1, 1]);
  });

  it('qui ne peut rien joindre n’envoie aucun morceau', async () => {
    const { owner } = await placeOf();
    const { send, kept } = partsFor(await product.colleague(owner, 'AUDITOR'));
    const id = randomUUID();
    expect((await send(id, 0, Buffer.alloc(1))).status).toBe(403);
    expect(await kept(id)).toBe(0);
  });

  it('un fichier refusé pour de bon ne laisse aucun morceau', async () => {
    const place = await placeOf();
    const phone = await phoneOf(place.owner);
    const defect = await phone.breakdown(place.assetId, 'Rétroviseur cassé');
    const photo = await phone.photo(defect, Buffer.alloc(partBytes + 1, 'pas une photo'));
    expect(await phone.send()).toBe('DONE');
    expect(phone.read(photo).state).toBe('REFUSED');
    expect(await partsFor(place.owner).kept(photo)).toBe(0);
    // Le téléphone, lui, garde la photo : la personne choisit de la reprendre ou de la supprimer.
    expect(phone.files.has(photo)).toBe(true);
  });

  it('trop de photos en peu de temps : les pannes passent quand même', async () => {
    const place = await placeOf();
    const phone = await phoneOf(place.owner);
    const first = await phone.breakdown(place.assetId, 'Première');
    const photo = await phone.photo(first, photoOf());
    const second = await phone.breakdown(place.assetId, 'Seconde');
    phone.state.busy = (path) => path.endsWith('/parts');
    expect(await phone.send()).toBe('DONE');
    expect([first, photo, second].map((id) => phone.read(id).state)).toEqual(['RECEIVED', 'WAITING', 'RECEIVED']);
  });
});

// ————— Règles tenues par la base —————

describe('les règles de la base, en SQL direct', () => {
  const refused = async (work: () => Promise<unknown>) => {
    try {
      await work();
      return 'accepté';
    } catch (error) {
      return (error as { constraint?: string }).constraint ?? String(error);
    }
  };

  it('une réponse « à trancher » est signée par la personne et ne change plus', async () => {
    const place = await placeOf();
    const technician = await product.colleague(place.owner, 'TECHNICIAN');
    for (const person of [place.owner, technician]) {
      await call(product, person.cookie, 'POST', `/assets/${place.assetId}/defects`, {
        severity: 'LOW',
        description: 'Bruit',
        observedAt: '2026-12-10T08:00',
        immobilize: false,
      });
    }
    const [double] = (await settling(place.owner)).doubles;
    const tenant = await tenantOf(place.owner);
    const { rows } = await admin.query<{ id: string }>('SELECT id FROM iam.tenant_membership WHERE tenant_id = $1 ORDER BY id', [tenant]);
    const [one, other] = rows.map(({ id }) => id);
    const set = (actor: string | undefined, signer: string | undefined, verdict: string) =>
      refused(() =>
        inTenant(app, tenant, async () => {
          await app.query(`SELECT set_config('app.actor_kind', 'MEMBER', true), set_config('app.actor_id', $1, true)`, [actor]);
          await app.query('UPDATE maintenance.defect_double SET verdict = $2, settled_by = $3 WHERE id = $1', [double?.id, verdict, signer]);
        }),
      );
    expect(await set(one, other, 'DIFFERENT')).toBe('to_settle_actor');
    expect(await set(one, one, 'DIFFERENT')).toBe('accepté');
    expect(await set(one, one, 'SAME')).toBe('to_settle_done');
  });

  /** Un client avec deux personnes, une anomalie de chacune et un ordre : de quoi écrire toutes les lignes. */
  async function scene() {
    const place = await placeOf();
    const technician = await product.colleague(place.owner, 'TECHNICIAN');
    const defects: string[] = [];
    for (const [person, systemCode] of [[place.owner, 'BRAKES'], [technician, 'ENGINE']] as const) {
      const body = { severity: 'LOW', systemCode, description: 'Bruit', observedAt: '2026-12-10T08:00', immobilize: false };
      defects.push((await call<{ defectId: string }>(product, person.cookie, 'POST', `/assets/${place.assetId}/defects`, body)).defectId);
    }
    const order = await approvedOrder(place);
    const tenant = await tenantOf(place.owner);
    const { rows } = await admin.query<{ id: string }>('SELECT id FROM iam.tenant_membership WHERE tenant_id = $1 ORDER BY id', [tenant]);
    const [self, colleague] = rows.map(({ id }) => id) as [string, string];
    const insert = (table: string, row: Record<string, unknown>) =>
      refused(() =>
        inTenant(app, tenant, async () => {
          await app.query(`SELECT set_config('app.actor_kind', 'MEMBER', true), set_config('app.actor_id', $1, true)`, [self]);
          const names = Object.keys(row);
          await app.query(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map((_, index) => `$${String(index + 1)}`).join(', ')})`, Object.values(row));
        }),
      );
    return { tenant, assetId: place.assetId, defects: defects as [string, string], order, self, colleague, insert };
  }

  it('une saisie reçue porte le nom de qui l’envoie, et son appareil avec ses deux heures', async () => {
    const { tenant, self, colleague, insert } = await scene();
    const row = (more: object) => ({ tenant_id: tenant, id: randomUUID(), kind: 'DEFECT', request_sha256: '0'.repeat(64), created_by: self, ...more });
    expect(await insert('ops.sync_operation', row({}))).toBe('accepté');
    expect(await insert('ops.sync_operation', row({ created_by: colleague }))).toBe('sync_actor');
    expect(await insert('ops.sync_operation', row({ device_id: randomUUID() }))).toBe('sync_operation_device_check');
  });

  it('un morceau de fichier ne s’écrit qu’une fois à sa place, sous son propre nom', async () => {
    const { tenant, self, colleague, insert } = await scene();
    const row = { tenant_id: tenant, upload_id: randomUUID(), created_by: self, starts_at: 0, bytes: Buffer.from('x') };
    expect(await insert('ops.sync_upload_part', { ...row, created_by: colleague })).toBe('sync_actor');
    expect(await insert('ops.sync_upload_part', row)).toBe('accepté');
    expect(await insert('ops.sync_upload_part', row)).toBe('sync_upload_part_start_key');
  });

  it('un conflit dit de quoi il parle, au passé, sous le nom de son auteur, et naît sans réponse', async () => {
    const { tenant, assetId, defects, order, self, colleague, insert } = await scene();
    const table = 'maintenance.field_conflict';
    const stop = { tenant_id: tenant, kind: 'STOP', asset_id: assetId, defect_id: defects[0], happened_at: '2026-12-10T08:00Z', time_doubtful: false, reported_by: self };
    expect(await insert(table, stop)).toBe('accepté');
    expect(await insert(table, { ...stop, reported_by: colleague })).toBe('to_settle_reporter');
    expect(await insert(table, { ...stop, happened_at: '2099-01-01T00:00Z' })).toBe('field_conflict_happened_check');
    expect(await insert(table, { ...stop, work_order_id: order })).toBe('field_conflict_subject_check');
    expect(await insert(table, { ...stop, kind: 'WORK_ORDER_STATUS' })).toBe('field_conflict_subject_check');
    // L'application n'a pas le droit d'écrire la réponse en même temps ; la base le refuse même à qui l'aurait.
    const answered = `INSERT INTO maintenance.field_conflict (tenant_id, kind, asset_id, defect_id, happened_at, time_doubtful, reported_by, outcome, settled_by, settled_at)
      VALUES ($1, 'STOP', $2, $3, '2026-12-10T08:00Z', false, $4, 'KEPT', $4, now())`;
    expect(await refused(() => admin.query(answered, [tenant, assetId, defects[0], self]))).toBe('to_settle_new');
  });

  it('un double unit deux anomalies distinctes, une seule fois', async () => {
    const { tenant, assetId, defects, insert } = await scene();
    const table = 'maintenance.defect_double';
    const pair = { tenant_id: tenant, asset_id: assetId, defect_id: defects[1], other_id: defects[0] };
    expect(await insert(table, pair)).toBe('accepté');
    expect(await insert(table, { ...pair, other_id: defects[1] })).toBe('defect_double_pair_check');
    expect(await insert(table, pair)).toBe('defect_double_pair_key');
  });

  it('un accès support n’écrit aucune saisie', async () => {
    const place = await placeOf();
    const tenant = await tenantOf(place.owner);
    const { rows } = await admin.query<{ id: string }>('SELECT id FROM iam.tenant_membership WHERE tenant_id = $1', [tenant]);
    const support = (sql: string, values: unknown[]) =>
      refused(() =>
        inTenant(app, tenant, async () => {
          await app.query(`SELECT set_config('app.actor_kind', 'SUPPORT', true), set_config('app.actor_id', $1, true)`, [randomUUID()]);
          await app.query(sql, values);
        }),
      );
    const operation = `INSERT INTO ops.sync_operation (tenant_id, id, kind, request_sha256, created_by) VALUES ($1, $2, 'DEFECT', $3, $4)`;
    expect(await support(operation, [tenant, randomUUID(), '0'.repeat(64), rows[0]?.id])).toBe('sync_support');
    const part = `INSERT INTO ops.sync_upload_part (tenant_id, upload_id, created_by, starts_at, bytes) VALUES ($1, $2, $3, 0, 'x')`;
    expect(await support(part, [tenant, randomUUID(), rows[0]?.id])).toBe('sync_support');
    const defect = `/assets/${place.assetId}/defects`;
    const body = { severity: 'LOW', systemCode: null, description: 'Bruit', observedAt: '2026-12-10T08:00', immobilize: false };
    const { defectId } = await call<{ defectId: string }>(product, place.owner.cookie, 'POST', defect, body);
    const conflict = `INSERT INTO maintenance.field_conflict (tenant_id, kind, asset_id, defect_id, happened_at, time_doubtful, reported_by)
      VALUES ($1, 'STOP', $2, $3, '2026-12-10T08:00Z', false, $4)`;
    expect(await support(conflict, [tenant, place.assetId, defectId, rows[0]?.id])).toBe('to_settle_support');
  });
});
