// La file des saisies gardées sur le téléphone (§9.6). Ce moteur ne connaît ni le navigateur ni la page : il lit et écrit
// par `HeldStore`, il envoie par `Transport`. Chaque saisie part avec son identifiant : la renvoyer ne crée rien de plus.
import { entryHeaders } from '@nexttransit/contracts';
import type { Answer } from './api.js';

export const heldKinds = ['DEFECT', 'READING', 'INSPECTION', 'WORK_ORDER_STATUS', 'LABOUR', 'PART', 'NO_PARTS', 'FINDING', 'PHOTO'] as const;
export type HeldKind = (typeof heldKinds)[number];
/** En attente ; reçue ; reçue mais à trancher ; refusée, avec sa raison. */
export type HeldState = 'WAITING' | 'RECEIVED' | 'TO_SETTLE' | 'REFUSED';

export interface HeldEntry {
  /** Créé sur le téléphone avant tout envoi : le serveur reconnaît la saisie à cela. */
  id: string;
  /** Rang de la saisie : l'envoi le suit. */
  rank: number;
  tenantId: string;
  /** L'appartenance de qui a saisi, même sur un téléphone partagé. */
  author: string;
  kind: HeldKind;
  path: string;
  body: Record<string, unknown>;
  /** Heure de l'horloge du téléphone, même fausse : le serveur ne croit que l'écart avec l'heure d'envoi. */
  capturedAt: string;
  /** Écart avec l'horloge du serveur mesuré avant la saisie, en millisecondes ; `null` : inconnu. Il révèle une horloge changée depuis. */
  clockGap: number | null;
  /**
   * Ce que la saisie attend d'une autre : la réponse `field` de la saisie `entry` se range dans le corps, à `at`
   * (« seen.step »). Tant que l'autre n'est pas reçue, celle-ci attend ; les suivantes partent.
   */
  needs: { entry: string; field: string; at: string }[];
  /** Avec un fichier : ses octets sont gardés à part, sous l'identifiant de la saisie. */
  fileName?: string;
  /** Ce que la personne avait rempli, pour corriger une saisie refusée. */
  form?: unknown;
  /** Pour la reconnaître dans la liste : l'équipement, l'ordre. */
  about: string;
  state: HeldState;
  /** Heure de la réponse, à l'horloge du téléphone. */
  receivedAt?: string;
  refusal?: Refusal;
  response?: unknown;
}
export type Refusal = Extract<Answer<never>, { ok: false }>;

export interface HeldStore {
  /** Toutes les saisies de cette personne chez ce client, dans l'ordre. */
  list: (owner: Owner) => Promise<HeldEntry[]>;
  /** Réécrit une saisie gardée ; effacée entre-temps, elle ne revient pas. */
  put: (entry: HeldEntry) => Promise<void>;
  file: (entryId: string) => Promise<Uint8Array | null>;
  dropFile: (entryId: string) => Promise<void>;
}
export interface Owner {
  tenantId: string;
  author: string;
}
export interface Transport {
  get: <T>(path: string) => Promise<Answer<T>>;
  post: <T>(path: string, body: unknown, headers?: Record<string, string>) => Promise<Answer<T>>;
}
export interface Phone {
  device: string;
  now: () => Date;
  /** Taille d'un morceau de fichier, dite par le serveur. */
  partBytes: number;
}

/** Tout est parti ; le serveur ne répond pas ; la personne doit se reconnecter. */
export type Outcome = 'DONE' | 'OFFLINE' | 'SIGNED_OUT';

/**
 * Ce que dit un refus. `STOP` : le serveur ne répond pas, rien d'autre ne passera. `LATER` : celle-ci seulement attendra.
 * `REFUSED` : renvoyée telle quelle, elle serait refusée de nouveau.
 */
function verdictOf({ status, error, rule }: Refusal, isFile: boolean): 'STOP' | 'SIGNED_OUT' | 'LATER' | 'REFUSED' {
  if (status === 401 || error === 'no_active_tenant' || error === 'second_factor_required') return 'SIGNED_OUT';
  // Une autre personne s'est connectée entre-temps : cette saisie attend la sienne.
  if (rule === 'sync.other_author') return 'SIGNED_OUT';
  // Un autre onglet envoie la même photo, ou trop de photos sont à moitié parties.
  if (rule === 'sync.upload_gap' || rule === 'sync.uploads_full') return 'LATER';
  // L'antivirus ou le stockage est en panne : les saisies sans fichier passent quand même.
  if (error === 'files_unavailable') return 'LATER';
  if (status === 500) return 'LATER';
  // Trop de photos en peu de temps : les pannes et les relevés passent quand même.
  if (status === 429 && isFile) return 'LATER';
  if (error === 'network' || status === 0 || status === 408 || status === 429 || status > 500) return 'STOP';
  return 'REFUSED';
}

/** Le corps, avec ce que les saisies précédentes ont rendu. */
function filled(entry: HeldEntry, known: Map<string, HeldEntry>): Record<string, unknown> {
  const body = structuredClone(entry.body);
  for (const { entry: before, field, at } of entry.needs) {
    const value = (known.get(before)?.response as Record<string, unknown> | undefined)?.[field];
    if (value === undefined) continue;
    const steps = at.split('.');
    const last = steps.pop() ?? at;
    let place = body;
    for (const step of steps) place = place[step] as Record<string, unknown>;
    place[last] = value;
  }
  return body;
}

export const isSettled = ({ state }: HeldEntry) => state === 'RECEIVED' || state === 'TO_SETTLE';
/** Le serveur garde la saisie, mais une personne doit choisir entre deux versions. */
const toSettle = (response: unknown) => {
  const { stop, outcome } = (response ?? {}) as { stop?: unknown; outcome?: unknown };
  return stop === 'TO_SETTLE' || outcome === 'TO_SETTLE';
};

export function base64(bytes: Uint8Array): string {
  let text = '';
  for (let start = 0; start < bytes.length; start += 0x8000) text += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(text);
}

/** Envoie la suite d'un fichier, depuis ce que le serveur a déjà. `null` : il l'a en entier. */
async function sendRest(uploadId: string, bytes: Uint8Array, start: number, { post }: Transport, { partBytes }: Phone): Promise<Refusal | null> {
  let received = start;
  while (received < bytes.length) {
    const part = bytes.subarray(received, received + partBytes);
    const answer = await post<{ received: number }>(`/uploads/${uploadId}/parts`, { startsAt: received, content: base64(part) });
    if (!answer.ok) return answer;
    // Un serveur qui n'avance pas ne doit pas faire tourner le téléphone sans fin.
    if (answer.data.received <= received) return { ok: false, status: 500, error: 'internal' };
    ({ received } = answer.data);
  }
  return null;
}

/**
 * Envoie ce qui attend, dans l'ordre de saisie. L'état s'écrit après chaque réponse : une coupure, ou l'application
 * fermée, reprend à la première saisie sans réponse. Une saisie refusée reste, avec sa raison, et n'arrête que celles
 * qui ont besoin d'elle.
 */
export async function sendHeld(store: HeldStore, transport: Transport, owner: Owner, phone: Phone): Promise<Outcome> {
  const entries = await store.list(owner);
  const known = new Map(entries.map((entry) => [entry.id, entry]));
  const settle = async (entry: HeldEntry, change: Partial<HeldEntry>) => {
    const next = { ...entry, ...change };
    known.set(entry.id, next);
    await store.put(next);
  };
  for (const { id } of entries) {
    const entry = known.get(id);
    if (entry?.state !== 'WAITING') continue;
    // Une saisie supprimée par la personne ne revient pas : celles qui en avaient besoin ne partiront jamais seules.
    const before = entry.needs.map((need) => known.get(need.entry));
    if (before.some((one) => one === undefined || !isSettled(one))) continue;
    const answer = await sendOne(entry, filled(entry, known), store, transport, phone);
    if (answer.ok) {
      const received = { state: toSettle(answer.data) ? 'TO_SETTLE' : 'RECEIVED', receivedAt: phone.now().toISOString(), response: answer.data } as const;
      await settle(entry, received);
      if (entry.fileName !== undefined) await store.dropFile(id);
      continue;
    }
    const verdict = verdictOf(answer, entry.fileName !== undefined);
    if (verdict === 'STOP') return 'OFFLINE';
    if (verdict === 'SIGNED_OUT') return 'SIGNED_OUT';
    if (verdict === 'REFUSED') await settle(entry, { state: 'REFUSED', refusal: answer });
  }
  return 'DONE';
}

async function sendOne(
  entry: HeldEntry,
  body: Record<string, unknown>,
  store: HeldStore,
  transport: Transport,
  phone: Phone,
): Promise<Answer<unknown>> {
  const headers = () => ({
    [entryHeaders.key]: entry.id,
    [entryHeaders.device]: phone.device,
    [entryHeaders.capturedAt]: entry.capturedAt,
    [entryHeaders.sentAt]: phone.now().toISOString(),
    [entryHeaders.author]: entry.author,
    ...(entry.clockGap !== null && { [entryHeaders.clockGap]: String(Math.round(entry.clockGap)) }),
  });
  if (entry.fileName === undefined) return transport.post(entry.path, body, headers());
  const bytes = await store.file(entry.id);
  if (bytes === null) return { ok: false, status: 422, error: 'rule_violated', rule: 'sync.upload_missing' };
  const attach = () => transport.post(entry.path, { ...body, uploadId: entry.id, fileName: entry.fileName }, headers());
  // Une réponse perdue : la photo est déjà jointe, ses morceaux sont effacés. Le demander d'abord évite de la renvoyer.
  const first = await transport.get<{ received: number }>(`/uploads/${entry.id}`);
  if (!first.ok) return first;
  if (first.data.received === 0) {
    const joined = await attach();
    if (joined.ok || joined.rule !== 'sync.upload_missing') return joined;
  }
  return (await sendRest(entry.id, bytes, first.data.received, transport, phone)) ?? attach();
}

/** Ce que la personne voit d'une saisie qui attend une autre, refusée ou supprimée. */
export function blockedBy(entry: HeldEntry, all: HeldEntry[]): HeldEntry | 'GONE' | null {
  for (const { entry: id } of entry.needs) {
    const before = all.find((one) => one.id === id);
    if (!before) return 'GONE';
    if (before.state === 'REFUSED') return before;
  }
  return null;
}
