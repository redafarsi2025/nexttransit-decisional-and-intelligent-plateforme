// Second facteur, au niveau des modules et de la base, puis par l'API réelle : qui doit l'avoir, ce que permet
// une session qui attend le code, l'activation, les codes de secours, le retrait, les limites et les journaux.
import { randomBytes, randomUUID } from 'node:crypto';
import { errorResponse, meResponse, recoveryCodesResponse, secondFactorSetupResponse } from '@nexttransit/contracts';
import { callAuthFunction, openDatabase, type Database } from '@nexttransit/database';
import type { TenantId, UserId } from '@nexttransit/domain';
import {
  changePassword,
  completeLogin,
  completeRecovery,
  completeSignup,
  confirmSecondFactor,
  durations,
  issueAccountToken,
  login,
  quotas,
  readSession,
  removeSecondFactor,
  secondFactorKey,
  startSecondFactor,
  switchTenant,
  type Session,
} from '@nexttransit/identity';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fromBase32, hotp, stepAt } from '../../modules/identity/dist/second-factor.js';
import { hashPassword, hashToken } from '../../modules/identity/dist/secrets.js';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture } from './fixture.ts';
import { codeFor, newNetwork, startProduct, type Product } from './product.ts';

let database: ProductDatabase;
let owner: pg.Client;
let auth: Database;
let make: ReturnType<typeof fixture>;
const key = secondFactorKey(randomBytes(32).toString('base64url'));

beforeAll(async () => {
  database = await startProductDatabase();
  owner = await database.connect('nt_owner');
  make = fixture(await database.connect('nt_owner'));
  auth = openDatabase(database.urlOf('nt_auth'), {
    maxConnections: 4,
    onError: (error) => {
      throw error;
    },
  });
});
afterAll(async () => {
  await (auth as Database | undefined)?.close();
  await (database as ProductDatabase | undefined)?.stop();
});

const newSecret = () => randomBytes(12).toString('hex');
const organization = { name: 'Entreprise fictive', countryCode: 'DZ', timezone: 'Africa/Algiers', currency: 'DZD' };
const now = () => stepAt(Date.now());

/** Ouvre une session et la relit. `null` si la session attend son code. */
async function open(email: string, password: string) {
  const opened = await login(auth, email, password);
  if (!opened) throw new Error('Connexion refusée');
  return { ...opened, session: await readSession(auth, opened.token) };
}

/** Un administrateur inscrit comme une personne le ferait, connecté, sans second facteur. */
async function admin() {
  const [email, password] = [`${randomUUID()}@essai.invalid`, newSecret()];
  const token = (await issueAccountToken(auth, 'SIGNUP', email)) ?? '';
  const tenantId = await completeSignup(auth, token, { displayName: 'Personne fictive', password }, organization);
  if (!tenantId) throw new Error('Inscription refusée');
  const { session } = await open(email, password);
  if (!session) throw new Error('Session absente');
  return { email, password, tenantId, session };
}

/** Une personne du client avec ce rôle, et un mot de passe. */
async function memberWith(tenantId: TenantId, role: string) {
  const member = await make.member(tenantId);
  await make.role(tenantId, member.id, role, null);
  return { ...(await withPassword(member.userId)), membershipId: member.id };
}
async function withPassword(userId: UserId) {
  const password = newSecret();
  await owner.query('INSERT INTO iam.credential (user_id, secret_hash) VALUES ($1, $2)', [
    userId,
    await hashPassword(password),
  ]);
  const { rows } = await owner.query<{ email: string }>('SELECT email FROM iam.user_identity WHERE id = $1', [userId]);
  return { userId, email: rows[0]?.email ?? '', password };
}

/** Active le facteur de la session ; rend le secret, les codes de secours et le nouveau jeton de la session. */
async function enable(session: Session, password: string) {
  const setup = await startSecondFactor(auth, key, session);
  const secret = fromBase32(setup?.secret ?? '') ?? Buffer.alloc(0);
  const done = await confirmSecondFactor(auth, key, session, password, hotp(secret, now()));
  if (!done) throw new Error('Activation refusée');
  return { secret, recoveryCodes: done.recoveryCodes, token: done.token };
}

/** Un administrateur avec son facteur actif, dans une session vérifiée. */
async function protectedAdmin() {
  const person = await admin();
  const factor = await enable(person.session, person.password);
  const session = await readSession(auth, factor.token);
  if (!session?.access) throw new Error('Accès absent');
  return { ...person, ...factor, session };
}

describe('qui doit avoir un second facteur', () => {
  it("un administrateur sans facteur garde sa session mais n'entre pas chez son client", async () => {
    const { session } = await admin();
    expect(session).toMatchObject({ access: null, locale: 'fr', secondFactor: { enabled: false, required: true } });
  });

  it.each(['AUDITOR', 'TECHNICIAN', 'FLEET_MANAGER'])('un rôle sans permission privilégiée (%s) entre sans facteur', async (role) => {
    const { tenantId } = await admin();
    const person = await memberWith(tenantId, role);
    const { session, pending } = await open(person.email, person.password);
    expect(pending).toBe(false);
    expect(session).toMatchObject({ access: { tenantId }, secondFactor: { enabled: false, required: false } });
  });

  it('donner un rôle privilégié bloque la session suivante requête, sans la fermer', async () => {
    const { tenantId } = await admin();
    const person = await memberWith(tenantId, 'AUDITOR');
    const { token } = await open(person.email, person.password);
    await make.role(tenantId, person.membershipId, 'TENANT_ADMIN', null);
    expect(await readSession(auth, token)).toMatchObject({ access: null, secondFactor: { required: true } });
    const { rowCount } = await owner.query(
      `UPDATE iam.permission SET privileged = false WHERE privileged`,
    );
    expect(rowCount).toBe(5); // la marque est dans la base, pas dans le code
    try {
      expect((await readSession(auth, token))?.access?.tenantId).toBe(tenantId);
    } finally {
      await owner.query(
        `UPDATE iam.permission SET privileged = true
         WHERE code IN ('organization.manage', 'member.manage', 'role.assign', 'settings.manage', 'support.grant')`,
      );
    }
  });

  it('un rôle privilégié pas encore commencé ne bloque rien ; terminé non plus', async () => {
    const { tenantId } = await admin();
    const person = await memberWith(tenantId, 'AUDITOR');
    await make.role(tenantId, person.membershipId, 'TENANT_ADMIN', null, { from: 1 });
    await make.role(tenantId, person.membershipId, 'TENANT_ADMIN', null, { from: -3, to: -1 });
    expect((await open(person.email, person.password)).session?.access?.tenantId).toBe(tenantId);
  });

  it('un accès support exige toujours le second facteur', async () => {
    const owner = await protectedAdmin();
    const helper = await withPassword(await make.user());
    const membership = owner.session.access?.actor;
    if (membership?.kind !== 'MEMBER') throw new Error('Membre attendu');
    await make.support(owner.tenantId, membership.membershipId, null, { userId: helper.userId });
    const { session } = await open(helper.email, helper.password);
    if (!session) throw new Error('Session absente');
    expect(await switchTenant(auth, session, owner.tenantId)).toBe(true);
    expect(await readSession(auth, session.token)).toMatchObject({ access: null, secondFactor: { required: true } });
    const { token } = await enable(session, helper.password);
    expect((await readSession(auth, token))?.access).toMatchObject({ actor: { kind: 'SUPPORT' } });
  });
});

describe('activer le facteur', () => {
  it('ouvre le client, ferme les autres sessions, et la connexion suivante attend le code', async () => {
    const person = await admin();
    const other = await open(person.email, person.password);
    const { token } = await enable(person.session, person.password);
    expect(await readSession(auth, token)).toMatchObject({
      access: { tenantId: person.tenantId },
      secondFactor: { enabled: true, required: false },
    });
    expect(await readSession(auth, other.token)).toBeNull();
    const next = await open(person.email, person.password);
    expect(next).toMatchObject({ pending: true, session: null });
  });

  it('demande le mot de passe et un code juste, de la bonne période', async () => {
    const person = await admin();
    const setup = await startSecondFactor(auth, key, person.session);
    const secret = fromBase32(setup?.secret ?? '') ?? Buffer.alloc(0);
    expect(setup?.uri).toMatch(/^otpauth:\/\/totp\/NextTransit%3A.+\?secret=[A-Z2-7]{32}&issuer=NextTransit&/);
    const confirm = (password: string, code: string) => confirmSecondFactor(auth, key, person.session, password, code);
    expect(await confirm(newSecret(), hotp(secret, now()))).toBeNull();
    expect(await confirm(person.password, hotp(secret, now() + 2))).toBeNull();
    expect(await confirm(person.password, hotp(randomBytes(20), now()))).toBeNull();
    expect(await confirm(person.password, 'ABCD-EFGH-IJKL-MNOP')).toBeNull(); // pas de code de secours ici
    expect((await readSession(auth, person.session.token))?.secondFactor.enabled).toBe(false);
    expect(await confirm(person.password, hotp(secret, now()))).not.toBeNull();
  });

  it('un facteur actif ne se remplace pas ; un facteur non confirmé, si', async () => {
    const person = await admin();
    const first = await startSecondFactor(auth, key, person.session);
    const second = await startSecondFactor(auth, key, person.session);
    const stale = fromBase32(first?.secret ?? '') ?? Buffer.alloc(0);
    expect(await confirmSecondFactor(auth, key, person.session, person.password, hotp(stale, now()))).toBeNull();
    const fresh = fromBase32(second?.secret ?? '') ?? Buffer.alloc(0);
    const done = await confirmSecondFactor(auth, key, person.session, person.password, hotp(fresh, now()));
    const session = await readSession(auth, done?.token ?? '');
    if (!session) throw new Error('Session absente');
    expect(await startSecondFactor(auth, key, session)).toBeNull();
  });

  it("le jeton change à l'activation : un cookie volé avant n'ouvre pas le client après", async () => {
    const person = await admin();
    const stolen = person.session.token;
    const { token } = await enable(person.session, person.password);
    expect(token).not.toBe(stolen);
    expect(await readSession(auth, stolen)).toBeNull();
    expect((await readSession(auth, token))?.access?.tenantId).toBe(person.tenantId);
  });

  it('une session qui attend son code ne pose ni ne confirme un facteur, même non confirmé', async () => {
    const person = await admin();
    const setup = await startSecondFactor(auth, key, person.session); // facteur posé, pas confirmé
    const secret = fromBase32(setup?.secret ?? '') ?? Buffer.alloc(0);
    // La connexion suivante ne demande pas de code (facteur non confirmé) ; on force l'attente en base.
    const { token } = await open(person.email, person.password);
    await owner.query(`UPDATE iam.session SET factor_status = 'PENDING' WHERE token_hash = $1`, [hashToken(token)]);
    const waiting = { ...person.session, token };
    expect(await startSecondFactor(auth, key, waiting)).toBeNull();
    expect(await confirmSecondFactor(auth, key, waiting, person.password, hotp(secret, now()))).toBeNull();
    // Même appelée en direct avec les bonnes empreintes, la base refuse.
    const { rows } = await owner.query<{ secret_hash: string; secret_encrypted: Buffer }>(
      `SELECT c.secret_hash, f.secret_encrypted FROM iam.credential c JOIN iam.mfa_factor f USING (user_id)
       WHERE c.user_id = $1`,
      [person.session.userId],
    );
    const [stored] = rows;
    if (!stored) throw new Error('Facteur absent');
    expect(
      await callAuthFunction(auth, 'iam.confirm_second_factor', hashToken(token), hashToken(newSecret()),
        stored.secret_hash, stored.secret_encrypted, now(), [hashToken(newSecret())]),
    ).toEqual([]);
    expect((await readSession(auth, person.session.token))?.secondFactor.enabled).toBe(false);
  });

  it('nt_auth ne confirme pas un facteur sans le mot de passe ni le secret enregistrés', async () => {
    const person = await admin();
    const setup = await startSecondFactor(auth, key, person.session);
    const secret = fromBase32(setup?.secret ?? '') ?? Buffer.alloc(0);
    const { rows } = await owner.query<{ secret_hash: string; secret_encrypted: Buffer }>(
      `SELECT c.secret_hash, f.secret_encrypted FROM iam.credential c JOIN iam.mfa_factor f USING (user_id)
       WHERE c.user_id = $1`,
      [person.session.userId],
    );
    const [stored] = rows;
    if (!stored) throw new Error('Facteur absent');
    const confirm = (passwordHash: string, sealed: Buffer) =>
      callAuthFunction(auth, 'iam.confirm_second_factor', hashToken(person.session.token), hashToken(newSecret()),
        passwordHash, sealed, now(), [hashToken(newSecret())]);
    expect(await confirm(await hashPassword(person.password), stored.secret_encrypted)).toEqual([]);
    expect(await confirm(stored.secret_hash, key.seal(person.session.userId, secret))).toEqual([]);
    expect((await readSession(auth, person.session.token))?.secondFactor.enabled).toBe(false);
  });

  it('une session révoquée ou une autre personne ne pose rien sur ce compte', async () => {
    const [person, stranger] = [await admin(), await admin()];
    const setup = await startSecondFactor(auth, key, person.session);
    const secret = fromBase32(setup?.secret ?? '') ?? Buffer.alloc(0);
    // La session de l'une avec le mot de passe de l'autre : rien.
    expect(await confirmSecondFactor(auth, key, stranger.session, person.password, hotp(secret, now()))).toBeNull();
    const withOtherEmail = { ...stranger.session, email: person.email };
    expect(await confirmSecondFactor(auth, key, withOtherEmail, person.password, hotp(secret, now()))).toBeNull();
    await callAuthFunction(auth, 'iam.close_sessions', hashToken(person.session.token), false);
    expect(await startSecondFactor(auth, key, person.session)).toBeNull();
    expect(await confirmSecondFactor(auth, key, person.session, person.password, hotp(secret, now()))).toBeNull();
  });

  it('le secret est chiffré et lié à la personne : recopié sur un autre compte, il ne sert pas', async () => {
    const [victim, thief] = [await protectedAdmin(), await protectedAdmin()];
    const { rows } = await owner.query<{ secret_encrypted: Buffer }>(
      'SELECT secret_encrypted FROM iam.mfa_factor WHERE user_id = $1',
      [victim.session.userId],
    );
    const stored = rows[0]?.secret_encrypted ?? Buffer.alloc(0);
    expect(stored.includes(victim.secret)).toBe(false);
    await owner.query('UPDATE iam.mfa_factor SET secret_encrypted = $2 WHERE user_id = $1', [
      thief.session.userId,
      stored,
    ]);
    const pending = await open(thief.email, thief.password);
    expect(await completeLogin(auth, key, pending.token, hotp(victim.secret, now() + 1))).toBeNull();
    expect(await completeLogin(auth, key, pending.token, hotp(thief.secret, now() + 1))).toBeNull();
  });
});

describe('session en attente du code', () => {
  it('ne sert à rien : ni lecture, ni client, ni mot de passe, ni facteur', async () => {
    const person = await protectedAdmin();
    const { token, pending } = await open(person.email, person.password);
    expect(pending).toBe(true);
    const fake = { ...person.session, token };
    expect(await readSession(auth, token)).toBeNull();
    expect(await switchTenant(auth, fake, person.tenantId)).toBe(false);
    expect(await changePassword(auth, fake, person.password, newSecret())).toBe(false);
    expect(await startSecondFactor(auth, key, fake)).toBeNull();
    expect(await removeSecondFactor(auth, key, fake, person.password, hotp(person.secret, now() + 1))).toBeNull();
    expect(await callAuthFunction(auth, 'iam.change_password', hashToken(token), '', '')).toEqual([]);
  });

  it('le code juste change le jeton : l’ancien ne vaut plus rien', async () => {
    const person = await protectedAdmin();
    const { token } = await open(person.email, person.password);
    expect(await completeLogin(auth, key, token, '000000')).toBeNull();
    const next = await completeLogin(auth, key, token, hotp(person.secret, now() + 1));
    expect(next).not.toBeNull();
    expect(next).not.toBe(token);
    expect(await readSession(auth, token)).toBeNull();
    expect((await readSession(auth, next ?? ''))?.access?.tenantId).toBe(person.tenantId);
    expect(await completeLogin(auth, key, token, person.recoveryCodes[0] ?? '')).toBeNull();
  });

  it('un code ne sert qu’une fois, même dans deux sessions au même moment', async () => {
    const person = await protectedAdmin();
    const code = hotp(person.secret, now()); // déjà utilisé pour l'activation
    const first = await open(person.email, person.password);
    expect(await completeLogin(auth, key, first.token, code)).toBeNull();
    const fresh = hotp(person.secret, now() + 1);
    const [a, b] = [await open(person.email, person.password), await open(person.email, person.password)];
    const results = await Promise.all([completeLogin(auth, key, a.token, fresh), completeLogin(auth, key, b.token, fresh)]);
    expect(results.filter((one) => one !== null)).toHaveLength(1);
  });

  it(`attend ${String(durations.secondFactorPending / 60)} minutes au plus`, async () => {
    const person = await protectedAdmin();
    const { token } = await open(person.email, person.password);
    const { rows } = await owner.query<{ seconds: number }>(
      `SELECT extract(epoch FROM expires_at - created_at)::integer AS seconds FROM iam.session WHERE token_hash = $1`,
      [hashToken(token)],
    );
    expect(rows[0]?.seconds).toBe(durations.secondFactorPending);
    await owner.query(`UPDATE iam.session SET expires_at = now() - interval '1 second', created_at = now() - interval '1 hour'
      WHERE token_hash = $1`, [hashToken(token)]);
    expect(await completeLogin(auth, key, token, hotp(person.secret, now() + 1))).toBeNull();
  });

  it('un code de secours sert une fois, et pour son compte seulement', async () => {
    const [person, other] = [await protectedAdmin(), await protectedAdmin()];
    const [code = ''] = person.recoveryCodes;
    const typed = code.toLowerCase().replaceAll('-', ' ');
    const theirs = await open(other.email, other.password);
    expect(await completeLogin(auth, key, theirs.token, code)).toBeNull();
    const first = await open(person.email, person.password);
    expect(await completeLogin(auth, key, first.token, typed)).not.toBeNull();
    const second = await open(person.email, person.password);
    expect(await completeLogin(auth, key, second.token, code)).toBeNull();
    const { rows } = await owner.query<{ left: string }>(
      'SELECT count(*) AS left FROM iam.mfa_recovery_code WHERE user_id = $1 AND used_at IS NULL',
      [person.session.userId],
    );
    expect(Number(rows[0]?.left)).toBe(person.recoveryCodes.length - 1);
    const { rows: stored } = await owner.query<{ code_hash: Buffer }>(
      'SELECT code_hash FROM iam.mfa_recovery_code WHERE user_id = $1',
      [person.session.userId],
    );
    for (const { code_hash } of stored) expect(code_hash.toString('utf8')).not.toContain(code.slice(0, 4));
  });

  it('nt_auth ne termine pas une connexion sans le secret enregistré, ni avec deux preuves ou aucune', async () => {
    const person = await protectedAdmin();
    const { token } = await open(person.email, person.password);
    const verify = (sealed: Buffer, step: number | null, codeHash: Buffer | null) =>
      callAuthFunction(auth, 'iam.verify_second_factor', hashToken(token), hashToken(newSecret()), sealed, step, codeHash, 60);
    const { rows } = await owner.query<{ secret_encrypted: Buffer }>(
      'SELECT secret_encrypted FROM iam.mfa_factor WHERE user_id = $1',
      [person.session.userId],
    );
    const stored = rows[0]?.secret_encrypted ?? Buffer.alloc(0);
    expect(await verify(key.seal(person.session.userId, person.secret), now() + 1, null)).toEqual([]);
    expect(await verify(stored, null, null)).toEqual([]);
    expect(await verify(stored, now() + 1, hashToken('x'))).toEqual([]);
    expect(await verify(stored, null, hashToken('inconnu'))).toEqual([]);
  });
});

describe('retirer le facteur', () => {
  it('demande le mot de passe et un code, ferme les autres sessions, et rebloque le client', async () => {
    const person = await protectedAdmin();
    const pending = await open(person.email, person.password);
    const other = await completeLogin(auth, key, pending.token, person.recoveryCodes[0] ?? '');
    const code = hotp(person.secret, now() + 1);
    expect(await removeSecondFactor(auth, key, person.session, newSecret(), code)).toBeNull();
    expect(await removeSecondFactor(auth, key, person.session, person.password, '123456')).toBeNull();
    expect(await removeSecondFactor(auth, key, person.session, person.password, code)).toBe(person.email);
    expect(await readSession(auth, other ?? '')).toBeNull();
    expect(await readSession(auth, person.session.token)).toMatchObject({
      access: null,
      secondFactor: { enabled: false, required: true },
    });
    expect(await open(person.email, person.password)).toMatchObject({ pending: false });
    const { rows } = await owner.query('SELECT FROM iam.mfa_recovery_code WHERE user_id = $1', [person.session.userId]);
    expect(rows).toEqual([]);
  });

  it('nt_auth ne retire pas un facteur sans le mot de passe ni le secret enregistrés, ni sans preuve', async () => {
    const person = await protectedAdmin();
    const { rows } = await owner.query<{ secret_hash: string; secret_encrypted: Buffer }>(
      `SELECT c.secret_hash, f.secret_encrypted FROM iam.credential c JOIN iam.mfa_factor f USING (user_id)
       WHERE c.user_id = $1`,
      [person.session.userId],
    );
    const [stored] = rows;
    if (!stored) throw new Error('Facteur absent');
    const remove = (passwordHash: string, sealed: Buffer, step: number | null, codeHash: Buffer | null) =>
      callAuthFunction(auth, 'iam.remove_second_factor', hashToken(person.session.token), passwordHash, sealed, step,
        codeHash);
    const step = now() + 1;
    expect(await remove(await hashPassword(person.password), stored.secret_encrypted, step, null)).toEqual([]);
    expect(await remove(stored.secret_hash, key.seal(person.session.userId, person.secret), step, null)).toEqual([]);
    expect(await remove(stored.secret_hash, stored.secret_encrypted, null, null)).toEqual([]);
    expect(await remove(stored.secret_hash, stored.secret_encrypted, step, hashToken('x'))).toEqual([]);
    expect((await readSession(auth, person.session.token))?.secondFactor.enabled).toBe(true);
  });

  it('un code de secours suffit aussi, une session sans facteur vérifié ne retire rien', async () => {
    const person = await protectedAdmin();
    const [first = '', second = ''] = person.recoveryCodes;
    const unverified = { ...person.session, token: (await open(person.email, person.password)).token };
    expect(await removeSecondFactor(auth, key, unverified, person.password, first)).toBeNull();
    expect(await removeSecondFactor(auth, key, person.session, person.password, second)).toBe(person.email);
  });
});

it('retrouver son mot de passe par e-mail ne retire pas le facteur', async () => {
  const person = await protectedAdmin();
  const token = (await issueAccountToken(auth, 'RECOVERY', person.email)) ?? '';
  const password = newSecret();
  expect(await completeRecovery(auth, token, password)).toBe(person.email);
  expect(await open(person.email, password)).toMatchObject({ pending: true, session: null });
});

describe("par l'API", () => {
  let product: Product;
  const journal: string[] = [];
  beforeAll(async () => {
    for (const method of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => {
        journal.push(parts.map(String).join(' '));
      });
    }
    product = await startProduct();
  });
  afterAll(async () => {
    await (product as Product | undefined)?.stop();
    vi.restoreAllMocks();
  });
  const errorOf = ({ status, json }: Awaited<ReturnType<Product['send']>>) =>
    `${String(status)} ${errorResponse.parse(json()).error}`;
  const cookieOf = (headers: Record<string, unknown>) => String(headers['set-cookie']).split(';')[0] ?? '';

  it("un administrateur sans facteur ne voit rien du client, et l'API dit pourquoi", async () => {
    const [email, password] = [`${randomUUID()}@essai.invalid`, newSecret()];
    await product.send('POST', '/signup/request', { body: { email } });
    const { text } = await product.mailbox.take(email);
    const token = /#([\w-]{43})/.exec(text)?.[1];
    const body = { token, account: { displayName: 'Personne', password }, organization };
    expect((await product.send('POST', '/signup/complete', { body })).status).toBe(201);
    const cookie = await product.logIn(email, password);
    const me = meResponse.parse((await product.send('GET', '/me', { cookie })).json());
    expect(me).toMatchObject({ active: null, secondFactor: { enabled: false, required: true } });
    for (const url of ['/members', '/invitations']) {
      expect(errorOf(await product.send('GET', url, { cookie })), url).toBe('403 second_factor_required');
    }
    const invite = { cookie, body: { email: `${randomUUID()}@essai.invalid`, role: 'AUDITOR', nodeId: null } };
    expect(errorOf(await product.send('POST', '/invitations', invite))).toBe('403 second_factor_required');

    const setup = secondFactorSetupResponse.parse((await product.send('POST', '/me/second-factor/setup', { cookie })).json());
    const wrong = await product.send('POST', '/me/second-factor/confirm', { cookie, body: { password: newSecret(), code: codeFor(setup.secret) } });
    expect(errorOf(wrong)).toBe('403 invalid_credentials');
    const done = await product.send('POST', '/me/second-factor/confirm', { cookie, body: { password, code: codeFor(setup.secret) } });
    expect(done.status).toBe(201);
    const fresh = cookieOf(done.headers); // l'ancien cookie ne vaut plus rien
    expect(fresh).not.toBe(cookie);
    expect((await product.send('GET', '/me', { cookie })).status).toBe(401);
    const { recoveryCodes } = recoveryCodesResponse.parse(done.json());
    expect(recoveryCodes).toHaveLength(10);
    expect(errorOf(await product.send('POST', '/me/second-factor/setup', { cookie: fresh }))).toBe('409 second_factor_enabled');
    expect((await product.send('GET', '/members', { cookie: fresh })).status).toBe(200);
    expect((await product.mailbox.take(email)).subject).toBe('Second facteur activé sur votre compte NextTransit');
    // Ni la clé, ni un code de secours, ni l'adresse dans les journaux.
    for (const secret of [setup.secret, email, ...recoveryCodes]) {
      expect(journal.join('\n')).not.toContain(secret);
    }
  });

  it('la connexion attend le code ; le cookie en attente ne sert à rien, puis change', async () => {
    const person = await product.signUp();
    const opened = await product.send('POST', '/session/open', { body: { email: person.email, password: person.password } });
    expect(opened.status).toBe(202);
    const waiting = cookieOf(opened.headers);
    expect((await product.send('GET', '/me', { cookie: waiting })).status).toBe(401);
    expect(errorOf(await product.send('POST', '/session/second-factor', { cookie: waiting, body: { code: '000000' } }))).toBe('400 invalid_code');
    const verified = await product.send('POST', '/session/second-factor', {
      cookie: waiting,
      body: { code: codeFor(person.secret, 1) },
    });
    expect(verified.status).toBe(204);
    const cookie = cookieOf(verified.headers);
    expect(cookie).not.toBe(waiting);
    expect((await product.send('GET', '/members', { cookie })).status).toBe(200);
    expect((await product.send('GET', '/me', { cookie: waiting })).status).toBe(401);
    expect(errorOf(await product.send('POST', '/session/second-factor', { body: { code: '000000' } }))).toBe('401 unauthenticated');
  });

  it('dix codes faux bloquent le compte un quart d’heure, depuis tout réseau ; pas les autres comptes', async () => {
    const [person, other] = [await product.signUp(), await product.signUp()];
    const pendingCookie = async (who: { email: string; password: string }) =>
      cookieOf((await product.send('POST', '/session/open', { body: { email: who.email, password: who.password } })).headers);
    const cookie = await pendingCookie(person);
    for (let count = 0; count < quotas.secondFactor.subject; count += 1) {
      const answer = await product.send('POST', '/session/second-factor', { cookie, ip: newNetwork(), body: { code: '000000' } });
      expect(errorOf(answer)).toBe('400 invalid_code');
    }
    const blocked = await product.send('POST', '/session/second-factor', {
      cookie: await pendingCookie(person),
      ip: newNetwork(),
      body: { code: person.recoveryCodes[0] },
    });
    expect(errorOf(blocked)).toBe('429 too_many_requests');
    const theirs = await product.send('POST', '/session/second-factor', {
      cookie: await pendingCookie(other),
      body: { code: other.recoveryCodes[0] },
    });
    expect(theirs.status).toBe(204);
  });

  it('retirer le facteur prévient la personne', async () => {
    const person = await product.signUp();
    const remove = (password: string) =>
      product.send('POST', '/me/second-factor/remove', {
        cookie: person.cookie,
        body: { password, code: person.recoveryCodes[0] },
      });
    expect(errorOf(await remove(newSecret()))).toBe('403 invalid_credentials');
    expect((await remove(person.password)).status).toBe(204);
    expect((await product.mailbox.take(person.email)).subject).toBe('Second facteur retiré de votre compte NextTransit');
    expect(errorOf(await product.send('GET', '/members', { cookie: person.cookie }))).toBe('403 second_factor_required');
  });
});
