// Le produit entier pour les essais : base et Valkey neufs, l'API réelle et le worker des e-mails réel.
import { randomBytes, randomUUID } from 'node:crypto';
import { openDatabase } from '@nexttransit/database';
import { GenericContainer, Wait } from 'testcontainers';
import { createApp } from '../../apps/api/dist/app.js';
import { Backend } from '../../apps/api/dist/backend.js';
import { Limits } from '../../apps/api/dist/limits.js';
import type { MailServices } from '../../apps/workers/dist/mail-job.js';
import type { MailMessage, MailSender } from '../../apps/workers/dist/mail-sender.js';
import type { Traccar } from '../../apps/workers/dist/traccar.js';
import { startWorker } from '../../apps/workers/dist/worker.js';
import { fromBase32, hotp, stepAt } from '../../modules/identity/dist/second-factor.js';
import { imageOf } from '../../tools/database.ts';
import { startProductDatabase } from './database.ts';
import { noFileServices } from './files.ts';

export const webOrigin = 'http://127.0.0.1:3100';
export const newEmail = () => `${randomUUID()}@essai.invalid`;
export const newSecret = () => randomBytes(12).toString('hex');
/** Une clé de chiffrement des seconds facteurs, propre à chaque produit lancé. */
export const newSecondFactorKey = () => randomBytes(32).toString('base64url');
/** Le code TOTP d'un secret en base32, pour la période courante décalée de `offset`. */
export const codeFor = (secret: string, offset = 0) => hotp(fromBase32(secret) ?? Buffer.alloc(0), stepAt(Date.now()) + offset);
let networks = 0;
/**
 * Une adresse IP réservée aux essais (RFC 2544), jamais rendue deux fois : tirée au hasard, elle retombait parfois sur
 * celle d'un autre essai, avec ses tentatives déjà comptées.
 */
export const newNetwork = () => {
  networks += 1;
  if (networks >= 65_536) throw new Error('Plus d’adresse pour les essais');
  return `198.18.${String(networks >> 8)}.${String(networks & 255)}`;
};

export async function startValkey() {
  const password = newSecret();
  const container = await new GenericContainer(imageOf('valkey/valkey'))
    .withCommand(['valkey-server', '--requirepass', password])
    .withExposedPorts(6379)
    .withWaitStrategy(Wait.forLogMessage('Ready to accept connections'))
    .start();
  return { container, url: `redis://:${password}@127.0.0.1:${String(container.getMappedPort(6379))}` };
}

/** Attend ce que `read` cherche, jusqu'à dix secondes. */
export async function eventually<T>(what: string, read: () => Promise<T | undefined> | T | undefined): Promise<T> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const found = await read();
    if (found !== undefined) return found;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Jamais arrivé : ${what}`);
}

/** Boîte en mémoire : rien ne sort de l'essai. */
function memoryMailbox() {
  const messages: MailMessage[] = [];
  /** Adresses que la boîte refuse, comme un serveur qui cite l'adresse dans son erreur. */
  const refused = new Set<string>();
  const sender: MailSender = {
    send: (message) => {
      if (refused.has(message.to)) {
        return Promise.reject(Object.assign(new Error(`Refus de ${message.to}`), { code: 'EENVELOPE' }));
      }
      messages.push(message);
      return Promise.resolve();
    },
  };
  /** Prend le plus ancien message encore là pour cette adresse. */
  const take = (email: string) =>
    eventually('un e-mail', () => {
      const index = messages.findIndex(({ to }) => to === email);
      return index === -1 ? undefined : messages.splice(index, 1)[0];
    });
  return { messages, refused, sender, take };
}

export const tokenIn = (text: string): string => {
  const token = /#([\w-]{43})(?:\s|$)/.exec(text)?.[1];
  if (!token) throw new Error("Aucun jeton dans l'e-mail");
  return token;
};

export interface Sent {
  body?: unknown;
  cookie?: string;
  headers?: Record<string, string | undefined>;
  ip?: string;
}

/** Relais de confiance des essais. `newNetwork`, en 198.18, ne la donne jamais. */
export const trustedRelay = '192.0.2.1';

/** Limites d'un fichier importé pour les essais : petites, pour essayer le refus sans gros fichier. */
export const importLimits = { maxBytes: 64 * 1024, maxRows: 500 };

/** Sans `files`, aucun fichier ne peut se joindre : ni stockage ni antivirus n'écoutent. */
export async function startProduct(
  sender?: MailSender,
  files = noFileServices(),
  mapFile: string | null = null,
  traccar: Traccar | null = null,
) {
  const [database, valkey] = await Promise.all([startProductDatabase(), startValkey()]);
  const traccarForwardToken = randomBytes(32).toString('base64url');
  const app = await createApp({
    appDatabaseUrl: database.urlOf('nt_app'),
    authDatabaseUrl: database.urlOf('nt_auth'),
    valkeyUrl: valkey.url,
    webOrigin,
    secondFactorKey: newSecondFactorKey(),
    traccarForwardToken,
    importLimits,
    trustProxy: [trustedRelay],
    files,
    mapFile,
  });
  const routes: { method: string; url: string }[] = [];
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRoute', ({ method, url }) => {
      for (const one of [method].flat()) routes.push({ method: one, url });
    });
  await app.init();

  const mailbox = memoryMailbox();
  const open = (role: 'nt_worker' | 'nt_auth') =>
    openDatabase(database.urlOf(role), {
      maxConnections: 2,
      onError: (error) => {
        throw error;
      },
    });
  const services: MailServices & { traccar: Traccar | null } = {
    jobs: open('nt_worker'),
    auth: open('nt_auth'),
    sender: sender ?? mailbox.sender,
    webOrigin,
    traccar,
  };
  const worker = await startWorker(valkey.url, services);
  let working = true;
  const stopWorker = async () => {
    if (working) await worker.stop();
    working = false;
  };

  /** Envoie comme le fait le site : bonne origine et JSON, sauf mention contraire. */
  async function send(method: string, url: string, { body, cookie, headers, ip }: Sent = {}) {
    const changes = !['GET', 'HEAD'].includes(method);
    const all: Record<string, string | undefined> = {
      ...(changes && { origin: webOrigin, 'content-type': 'application/json' }),
      ...(cookie !== undefined && { cookie }),
      ...headers,
    };
    const response = await app.inject({
      method: method as 'GET',
      url,
      remoteAddress: ip ?? newNetwork(),
      headers: Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)),
      ...(changes && { payload: typeof body === 'string' ? body : JSON.stringify(body ?? {}) }),
    });
    return {
      status: response.statusCode,
      headers: response.headers as Record<string, string | string[] | number | undefined>,
      text: response.body,
      json: () => response.json<unknown>(),
    };
  }

  const cookieOf = (headers: Record<string, unknown>) => String(headers['set-cookie']).split(';')[0] ?? '';
  /** Codes de secours des comptes créés par `signUp`, pour les connexions qui demandent le second facteur. */
  const spareCodes = new Map<string, string[]>();

  /** Connexion par mot de passe. Avec un second facteur actif, `code` donne le code demandé ensuite. */
  async function logIn(email: string, password: string, ip?: string, code?: () => string): Promise<string> {
    const { status, headers } = await send('POST', '/session/open', {
      body: { email, password },
      ...(ip !== undefined && { ip }),
    });
    const spare = spareCodes.get(email);
    if (status === 202 && (code ?? spare)) {
      const verified = await send('POST', '/session/second-factor', {
        cookie: cookieOf(headers),
        ...(ip !== undefined && { ip }),
        body: { code: code ? code() : spare?.pop() },
      });
      if (verified.status !== 204) throw new Error(`Code refusé : ${String(verified.status)}`);
      return cookieOf(verified.headers);
    }
    if (status !== 204) throw new Error(`Connexion refusée : ${String(status)}`);
    return cookieOf(headers);
  }

  /** Active le second facteur de la session ; rend la clé, les codes de secours et le nouveau cookie. */
  async function enableSecondFactor(cookie: string, password: string) {
    const setup = await send('POST', '/me/second-factor/setup', { cookie });
    if (setup.status !== 201) throw new Error(`Activation refusée : ${String(setup.status)}`);
    const { secret } = setup.json() as { secret: string };
    const confirmed = await send('POST', '/me/second-factor/confirm', {
      cookie,
      body: { password, code: codeFor(secret) },
    });
    if (confirmed.status !== 201) throw new Error(`Confirmation refusée : ${String(confirmed.status)}`);
    const { recoveryCodes } = confirmed.json() as { recoveryCodes: string[] };
    return { secret, recoveryCodes, cookie: cookieOf(confirmed.headers) };
  }

  const organization = {
    name: 'Entreprise fictive',
    countryCode: 'DZ',
    timezone: 'Africa/Algiers',
    currency: 'DZD',
  };
  /** Inscription complète par l'API et l'e-mail reçu, puis connexion. */
  async function signUp(more: { timezone?: string; countryCode?: string } = {}) {
    const [email, password] = [newEmail(), newSecret()];
    await send('POST', '/signup/request', { body: { email } });
    const token = tokenIn((await mailbox.take(email)).text);
    const body = { token, account: { displayName: 'Personne fictive', password }, organization: { ...organization, ...more } };
    const { status } = await send('POST', '/signup/complete', { body });
    if (status !== 201) throw new Error(`Inscription refusée : ${String(status)}`);
    // L'administrateur est privilégié : sans second facteur, il n'entre pas chez son client.
    const { secret, recoveryCodes, cookie } = await enableSecondFactor(await logIn(email, password), password);
    spareCodes.set(email, [...recoveryCodes]);
    await mailbox.take(email); // « second facteur activé »
    return { email, password, cookie, secret, recoveryCodes };
  }

  /** Un collègue invité par `admin`, entré et connecté ; `nodeId` borne son rôle à un lieu. */
  async function colleague(admin: { cookie: string }, role: string, nodeId: string | null = null) {
    const [email, password] = [newEmail(), newSecret()];
    const invited = await send('POST', '/invitations', { cookie: admin.cookie, body: { email, role, nodeId } });
    if (invited.status >= 300) throw new Error(`Invitation non créée : ${String(invited.status)}`);
    const token = tokenIn((await mailbox.take(email)).text);
    const body = { token, account: { displayName: 'Collègue', password } };
    const { status } = await send('POST', '/invitations/accept', { body });
    if (status !== 204) throw new Error(`Invitation refusée : ${String(status)}`);
    return { email, password, cookie: await logIn(email, password) };
  }

  /** Les compteurs de tentatives écrits dans Valkey, avec les secondes qui leur restent. */
  const counters = async () => {
    const { valkey: client } = app.get(Backend);
    const keys = await client.keys('limit:*');
    return Promise.all(keys.map(async (key) => ({ key, seconds: await client.ttl(key) })));
  };

  const stop = async () => {
    await stopWorker();
    await app.close();
    await Promise.all([services.jobs.close(), services.auth.close()]);
    await Promise.all([database.stop(), valkey.container.stop()]);
  };
  return {
    database,
    traccarForwardToken,
    valkey,
    limits: app.get(Limits),
    /** Ce que l'API prête aux fichiers : un essai y remplace un service pour le faire tomber. */
    files: app.get(Backend).files,
    /** La réponse brute, octets compris. */
    open: async (cookie: string, url: string) => {
      const answer = await app.inject({ method: 'GET', url, remoteAddress: newNetwork(), headers: { cookie } });
      return { status: answer.statusCode, headers: answer.headers, bytes: answer.rawPayload, text: answer.body };
    },
    counters,
    services,
    routes,
    mailbox,
    organization,
    send,
    logIn,
    enableSecondFactor,
    signUp,
    colleague,
    stopWorker,
    stop,
  };
}
export type Product = Awaited<ReturnType<typeof startProduct>>;
