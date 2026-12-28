// Ce que le téléphone garde pour travailler sans réseau (§9.6) : ce que la personne a lu, ses saisies, leurs photos et
// ses brouillons, dans IndexedDB. Tout est rangé par client et par appartenance : une autre personne connectée sur le
// même téléphone ne lit rien de cela, et une saisie ne part jamais sous le nom d'une autre.
import type { FieldResponse, MeResponse } from '@nexttransit/contracts';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { isSettled, sendHeld, type HeldEntry, type HeldStore, type Outcome, type Owner } from './outbox';
import { get, post } from './api';

/** Une personne chez un client, et ce qu'elle a lu au dernier passage du réseau. */
interface Holder extends Owner {
  /** Reconnaît la même personne à son retour. */
  email: string;
  read: Snapshot | null;
}
export interface Snapshot {
  data: FieldResponse;
  /** Heure de lecture, à l'horloge du téléphone. */
  readAt: string;
  /** Ce qu'il faut ajouter à l'horloge du téléphone pour avoir l'heure du serveur, en millisecondes. */
  clockGap: number;
}
/** Un formulaire commencé, ou une saisie refusée que la personne corrige. */
export interface Draft extends Owner {
  /** Le formulaire et ce qu'il vise : « DEFECT:<actif> ». */
  form: string;
  values: object;
  photos: Photo[];
  /** La saisie refusée que l'envoi remplacera. */
  replaces: string | null;
}
export interface Photo {
  name: string;
  bytes: ArrayBuffer;
}

interface FieldDatabase extends DBSchema {
  holders: { key: [string, string]; value: Holder };
  entries: { key: string; value: HeldEntry; indexes: { owner: [string, string] } };
  files: { key: string; value: ArrayBuffer };
  drafts: { key: [string, string, string]; value: Draft; indexes: { owner: [string, string] } };
  /** `device` : l'identifiant de cet appareil ; `current` : la personne dont la page montre les données. */
  settings: { key: 'device' | 'current'; value: string | Owner };
}

let opened: Promise<IDBPDatabase<FieldDatabase>> | null = null;
const database = () =>
  (opened ??= openDB<FieldDatabase>('nexttransit-field', 1, {
    upgrade(created) {
      created.createObjectStore('holders', { keyPath: ['tenantId', 'author'] });
      created.createObjectStore('entries', { keyPath: 'id' }).createIndex('owner', ['tenantId', 'author']);
      created.createObjectStore('files');
      created.createObjectStore('drafts', { keyPath: ['tenantId', 'author', 'form'] }).createIndex('owner', ['tenantId', 'author']);
      created.createObjectStore('settings');
    },
  }));

const keyOf = ({ tenantId, author }: Owner): [string, string] => [tenantId, author];
const sameOwner = (one: Owner | null, other: Owner | null) => one?.tenantId === other?.tenantId && one?.author === other?.author;

// ————— Prévenir les écrans, dans cet onglet et dans les autres —————

const changed = 'nexttransit-field-changed';
const others = () => new BroadcastChannel(changed);
function tell() {
  window.dispatchEvent(new Event(changed));
  const channel = others();
  channel.postMessage(null);
  channel.close();
}
/** Appelle `listener` à chaque changement de la file ; rend de quoi arrêter. */
export function onFieldChange(listener: () => void): () => void {
  const channel = others();
  channel.onmessage = listener;
  window.addEventListener(changed, listener);
  return () => {
    channel.close();
    window.removeEventListener(changed, listener);
  };
}

// ————— À qui sont les données —————

export async function currentOwner(): Promise<Owner | null> {
  const found = await (await database()).get('settings', 'current');
  return typeof found === 'object' ? found : null;
}
async function setCurrent(owner: Owner | null) {
  const db = await database();
  if (owner) await db.put('settings', owner, 'current');
  else await db.delete('settings', 'current');
}
/** Ce qui a été lu s'efface après la durée de vie d'une session, même sans réseau : un téléphone perdu finit par se vider. */
export async function snapshotOf(owner: Owner): Promise<Snapshot | null> {
  const holder = await (await database()).get('holders', keyOf(owner));
  if (!holder?.read) return null;
  if (Date.now() - Date.parse(holder.read.readAt) <= holder.read.data.keepDays * 86_400_000) return holder.read;
  await forgetRead(holder);
  return null;
}
export async function keepSnapshot(owner: Owner, email: string, data: FieldResponse): Promise<Snapshot> {
  const now = Date.now();
  const read = { data, readAt: new Date(now).toISOString(), clockGap: Date.parse(data.serverTime) - now };
  const transaction = (await database()).transaction(['settings', 'holders'], 'readwrite');
  const current = await transaction.objectStore('settings').get('current');
  // La personne s'est déconnectée pendant la lecture : rien ne revient sur le téléphone.
  if (typeof current === 'object' && sameOwner(current, owner)) await transaction.objectStore('holders').put({ ...owner, email, read });
  await transaction.done;
  // Sans cela, le navigateur peut effacer ces données quand la place manque. Il peut refuser : la page marche quand même.
  void navigator.storage.persist();
  return read;
}

async function forgetRead(holder: Holder) {
  await (await database()).put('holders', { ...holder, read: null });
}
/** Efface tout ce qui est à cette personne chez ce client, saisies non envoyées comprises. */
async function forgetAll(owner: Owner) {
  const db = await database();
  const transaction = db.transaction(['holders', 'entries', 'files', 'drafts', 'settings'], 'readwrite');
  const range = IDBKeyRange.only(keyOf(owner));
  for (const id of await transaction.objectStore('entries').index('owner').getAllKeys(range)) {
    await transaction.objectStore('entries').delete(id);
    await transaction.objectStore('files').delete(id);
  }
  for (const key of await transaction.objectStore('drafts').index('owner').getAllKeys(range)) await transaction.objectStore('drafts').delete(key);
  await transaction.objectStore('holders').delete(keyOf(owner));
  const current = await transaction.objectStore('settings').get('current');
  if (typeof current === 'object' && sameOwner(current, owner)) await transaction.objectStore('settings').delete('current');
  await transaction.done;
}

/**
 * Une personne est connectée : le téléphone passe à ses données, et efface celles des entreprises qu'elle a quittées.
 * Un accès suspendu n'efface que ce qui a été lu : ses saisies non envoyées attendent.
 */
export async function recognise(me: MeResponse): Promise<Owner | null> {
  const db = await database();
  for (const holder of await db.getAll('holders')) {
    if (holder.email !== me.email) continue;
    const tenant = me.tenants.find(({ tenantId }) => tenantId === holder.tenantId);
    if (!tenant) await forgetAll(holder);
    else if ((tenant.membershipStatus !== 'ACTIVE' || tenant.tenantStatus !== 'ACTIVE') && holder.read) await forgetRead(holder);
  }
  const author = me.active?.membershipId;
  const owner = me.active && author ? { tenantId: me.active.tenantId, author } : null;
  if (!sameOwner(await currentOwner(), owner)) {
    await setCurrent(owner);
    tell();
  }
  return owner;
}

/** La session a été fermée ailleurs (téléphone perdu, mot de passe changé) : ce qui a été lu s'efface, les saisies restent. */
export async function forgetWhatWasRead() {
  for (const holder of await (await database()).getAll('holders')) if (holder.read) await forgetRead(holder);
  tell();
}
/** La personne se déconnecte : rien d'elle ne reste ici, chez aucun client. */
export async function forgetPerson(email: string) {
  for (const holder of await (await database()).getAll('holders')) if (holder.email === email) await forgetAll(holder);
  await setCurrent(null);
  tell();
}
/** Saisies que la déconnexion de cette personne effacerait. */
export async function unsentOf(email: string): Promise<number> {
  const holders = (await (await database()).getAll('holders')).filter((one) => one.email === email);
  const counts = await Promise.all(holders.map(async (one) => (await entriesOf(one)).filter(({ state }) => state === 'WAITING' || state === 'REFUSED').length));
  return counts.reduce((sum, one) => sum + one, 0);
}
/** Saisies d'autres personnes qui attendent leur retour sur ce téléphone : leur nombre, jamais leur contenu. */
export async function waitingForOthers(owner: Owner | null): Promise<number> {
  return (await (await database()).getAll('entries')).filter((one) => one.state === 'WAITING' && !sameOwner(one, owner)).length;
}

// ————— Les saisies —————

export async function entriesOf(owner: Owner): Promise<HeldEntry[]> {
  const found = await (await database()).getAllFromIndex('entries', 'owner', keyOf(owner));
  return found.sort((one, other) => one.rank - other.rank);
}
export type NewEntry = Pick<HeldEntry, 'kind' | 'path' | 'body' | 'about'> & Partial<Pick<HeldEntry, 'id' | 'needs' | 'form'>> & { photo?: Photo };

/**
 * Garde des saisies d'un seul geste, avec leurs photos, et efface le brouillon : tout ou rien. Une saisie qui porte
 * l'identifiant d'une saisie refusée la remplace, à son rang et à son heure : celles qui l'attendent la retrouvent.
 */
export async function hold(owner: Owner, given: NewEntry[], draft: string) {
  const transaction = (await database()).transaction(['holders', 'entries', 'files', 'drafts'], 'readwrite', { durability: 'strict' });
  const holder = await transaction.objectStore('holders').get(keyOf(owner));
  // Déconnectée dans un autre onglet : la saisie n'aurait plus de place, l'écran le dit et garde le formulaire.
  if (!holder) throw new Error('Personne déconnectée de ce téléphone');
  const entries = transaction.objectStore('entries');
  let rank = Math.max(0, ...(await entries.getAll()).map((one) => one.rank));
  for (const { photo, id = crypto.randomUUID(), ...entry } of given) {
    rank += 1;
    const replaced = await entries.get(id);
    await entries.put({
      ...entry,
      id,
      rank: replaced?.rank ?? rank,
      ...owner,
      capturedAt: replaced?.capturedAt ?? new Date().toISOString(),
      clockGap: replaced ? replaced.clockGap : (holder.read?.clockGap ?? null),
      needs: entry.needs ?? [],
      ...(photo && { fileName: photo.name }),
      state: 'WAITING',
    });
    if (photo) await transaction.objectStore('files').put(photo.bytes, id);
  }
  for (const form of [draft, photosOf(draft)]) await transaction.objectStore('drafts').delete([...keyOf(owner), form]);
  await transaction.done;
  tell();
}

/** La saisie et toutes celles qui ne partiraient pas sans elle. */
export function withDependents(id: string, all: HeldEntry[]): HeldEntry[] {
  const chosen = new Set([id]);
  for (const one of all) if (one.needs.some(({ entry }) => chosen.has(entry))) chosen.add(one.id);
  return all.filter((one) => chosen.has(one.id));
}
const sending = 'nexttransit-field-sending';
/** Supprime des saisies. L'envoi en cours finit d'abord : il réécrirait une saisie supprimée. */
export async function dropEntries(ids: string[]) {
  await navigator.locks.request(sending, async () => {
    const transaction = (await database()).transaction(['entries', 'files'], 'readwrite');
    for (const id of ids) {
      await transaction.objectStore('entries').delete(id);
      await transaction.objectStore('files').delete(id);
    }
    await transaction.done;
  });
  tell();
}
/** Remet une saisie refusée dans la file, telle quelle. */
export async function retryEntry(entry: HeldEntry) {
  const waiting: HeldEntry = { ...entry, state: 'WAITING' };
  delete waiting.refusal;
  await rewrite(waiting);
  tell();
}
/** Les saisies reçues, déjà visibles dans ce qui vient d'être lu, ne servent plus, sauf si une autre les attend. */
export async function dropReceived(owner: Owner, { readAt }: Snapshot) {
  const all = await entriesOf(owner);
  const needed = new Set(all.filter((one) => !isSettled(one)).flatMap(({ needs }) => needs.map(({ entry }) => entry)));
  const old = all.filter((one) => isSettled(one) && !needed.has(one.id) && (one.receivedAt ?? readAt) < readAt);
  if (old.length > 0) await dropEntries(old.map(({ id }) => id));
}

/** Une saisie effacée pendant l'envoi, par une déconnexion, ne se réécrit pas. */
async function rewrite(entry: HeldEntry) {
  const transaction = (await database()).transaction('entries', 'readwrite');
  if ((await transaction.store.getKey(entry.id)) !== undefined) await transaction.store.put(entry);
  await transaction.done;
}
const store: HeldStore = {
  list: entriesOf,
  put: rewrite,
  file: async (id) => {
    const bytes = await (await database()).get('files', id);
    return bytes ? new Uint8Array(bytes) : null;
  },
  dropFile: async (id) => {
    await (await database()).delete('files', id);
  },
};

async function device(): Promise<string> {
  const db = await database();
  const known = await db.get('settings', 'device');
  if (typeof known === 'string') return known;
  const created = crypto.randomUUID();
  await db.put('settings', created, 'device');
  return created;
}

/** Envoie ce qui attend pour cette personne. `null` : un autre onglet s'en charge déjà. */
export function send(owner: Owner, partBytes: number): Promise<Outcome | null> {
  return navigator.locks.request(sending, { ifAvailable: true }, async (lock) => {
    if (!lock) return null;
    const outcome = await sendHeld(store, { get, post }, owner, { device: await device(), now: () => new Date(), partBytes });
    tell();
    return outcome;
  });
}

// ————— Les brouillons —————

/** Les photos d'un brouillon sont rangées à part : elles ne se réécrivent pas à chaque lettre tapée. */
export const photosOf = (form: string) => `${form}/photos`;
/** Les formulaires commencés et jamais envoyés, photos comprises. */
export async function draftsOf(owner: Owner): Promise<string[]> {
  const kept = await (await database()).getAllKeysFromIndex('drafts', 'owner', keyOf(owner));
  return [...new Set(kept.map(([, , form]) => form.replace(/\/photos$/, '')))];
}
export const draftOf = async (owner: Owner, form: string) => (await (await database()).get('drafts', [...keyOf(owner), form])) ?? null;
export async function keepDraft(draft: Draft) {
  const transaction = (await database()).transaction(['holders', 'drafts'], 'readwrite');
  // Déconnectée dans un autre onglet : ce qu'elle tape encore ici ne reste pas sur le téléphone.
  if (await transaction.objectStore('holders').getKey(keyOf(draft))) await transaction.objectStore('drafts').put(draft);
  await transaction.done;
}
export async function dropDraft(owner: Owner, form: string) {
  const db = await database();
  await Promise.all([form, photosOf(form)].map((one) => db.delete('drafts', [...keyOf(owner), one])));
}

/** Ce navigateur sait garder des saisies : il a une base, des verrous, et la page vient d'une adresse sûre. */
export const canHold = () => window.isSecureContext && 'indexedDB' in window && 'locks' in navigator;
