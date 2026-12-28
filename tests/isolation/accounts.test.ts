// Comptes, sessions et invitations, au niveau des modules et de la base : courses, jetons et élévation.
import { randomBytes, randomUUID } from 'node:crypto';
import { callAuthFunction, openDatabase, withTenant, type Database } from '@nexttransit/database';
import type { AssignableRole, MembershipId, OrgNodeId, TenantId, UserId } from '@nexttransit/domain';
import {
  acceptInvitation,
  cancelInvitation,
  changeMembershipStatus,
  changePassword,
  completeLogin,
  completeRecovery,
  completeSignup,
  confirmSecondFactor,
  durations,
  endRole,
  endSession,
  inviteMember,
  issueAccountToken,
  issueInvitationToken,
  listInvitations,
  listMembers,
  listMemberships,
  login,
  readSession,
  resolveAccess,
  secondFactorKey,
  startSecondFactor,
  switchTenant,
  type Actor,
} from '@nexttransit/identity';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fromBase32, hotp, stepAt } from '../../modules/identity/dist/second-factor.js';
import { hashPassword, hashToken } from '../../modules/identity/dist/secrets.js';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture } from './fixture.ts';
import { race } from './race.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let owner: pg.Client;
let observer: pg.Client;
let api: Database;
let auth: Database;
let jobs: Database;
let make: ReturnType<typeof fixture>;

beforeAll(async () => {
  database = await startProductDatabase();
  owner = await database.connect('nt_owner');
  observer = await database.connect();
  make = fixture(await database.connect('nt_owner'));
  const open = (role: 'nt_app' | 'nt_auth' | 'nt_worker') =>
    openDatabase(database.urlOf(role), {
      maxConnections: 4,
      onError: (error) => {
        throw error;
      },
    });
  api = open('nt_app');
  auth = open('nt_auth');
  jobs = open('nt_worker');
});
afterAll(async () => {
  for (const pool of [api, auth, jobs] as (Database | undefined)[]) await pool?.close();
  await (database as ProductDatabase | undefined)?.stop();
});

const newEmail = () => `${randomUUID()}@essai.invalid`;
const newSecret = () => randomBytes(12).toString('hex');
const organization = {
  name: 'Entreprise fictive',
  countryCode: 'DZ',
  timezone: 'Africa/Algiers',
  currency: 'DZD',
};

/** Clé de chiffrement des seconds facteurs pour ces essais. */
const key = secondFactorKey(randomBytes(32).toString('base64url'));

/**
 * Un compte créé comme le ferait une personne : jeton, inscription, connexion. L'administrateur est privilégié :
 * il active son second facteur, puis chaque connexion le demande, ici par un code de secours.
 */
async function signUp() {
  const [email, password] = [newEmail(), newSecret()];
  const token = (await issueAccountToken(auth, 'SIGNUP', email)) ?? '';
  const tenantId = await completeSignup(auth, token, { displayName: 'Personne fictive', password }, organization);
  if (!tenantId) throw new Error('Inscription refusée');
  const first = await login(auth, email, password);
  const blocked = first && (await readSession(auth, first.token));
  if (!first || !blocked?.secondFactor.required) throw new Error('Second facteur non exigé');
  const setup = await startSecondFactor(auth, key, blocked);
  const secret = fromBase32(setup?.secret ?? '') ?? Buffer.alloc(0);
  const enabled = await confirmSecondFactor(auth, key, blocked, password, hotp(secret, stepAt(Date.now())));
  if (!enabled) throw new Error('Second facteur refusé');
  const codes = [...enabled.recoveryCodes];
  const open = async (secretTyped = password) => {
    const opened = await login(auth, email, secretTyped);
    if (opened === null) return null;
    const verified = opened.pending ? await completeLogin(auth, key, opened.token, codes.pop() ?? '') : opened.token;
    return verified === null ? null : readSession(auth, verified);
  };
  const session = await readSession(auth, enabled.token);
  if (session?.access?.actor.kind !== 'MEMBER') throw new Error('Connexion refusée');
  return { email, password, tenantId, session, open, actor: session.access.actor };
}

/** Change une ligne comme le temps ou l'exploitation le ferait. */
const set = (table: string, change: string, where: string, value: unknown) =>
  owner.query(`UPDATE ${table} SET ${change} WHERE ${where} = $1`, [value]);

/** Garde ouverte une requête de nt_auth qui a déjà écrit, pendant qu'une autre demande arrive. */
async function whileOpen<T>(query: string, values: unknown[], second: () => Promise<T>): Promise<T> {
  const first = await database.connect('nt_auth');
  return race(
    observer,
    async (hold) => {
      await first.query('BEGIN');
      expect((await first.query(query, values)).rowCount).toBe(1);
      await hold();
      await first.query('COMMIT');
    },
    second,
  );
}

describe('droits de la base', () => {
  type LoginRole = 'nt_app' | 'nt_worker' | 'nt_auth' | 'nt_publisher';
  /** Une connexion par rôle : une requête refusée hors transaction ne la gâche pas. */
  const connections = new Map<LoginRole, Promise<pg.Client>>();
  async function direct(role: LoginRole, query: string) {
    const connection = connections.get(role) ?? database.connect(role);
    connections.set(role, connection);
    const client = await connection;
    try {
      await client.query(query);
      return 'accepté';
    } catch (error) {
      if (error instanceof pg.DatabaseError) return error.code;
      throw error;
    }
  }

  it.each(['credential', 'session', 'account_token', 'mfa_factor', 'mfa_recovery_code'])(
    "aucun rôle de connexion ne lit ni n'efface iam.%s",
    async (table) => {
      for (const role of ['nt_app', 'nt_worker', 'nt_auth', 'nt_publisher'] as const) {
        expect(await direct(role, `SELECT FROM iam.${table}`), role).toBe('42501');
        expect(await direct(role, `DELETE FROM iam.${table}`), role).toBe('42501');
      }
    },
  );

  it('seul nt_auth exécute une fonction de connexion', async () => {
    const { rows } = await observer.query<{ name: string; arity: number }>(
      `SELECT oid::regproc::text AS name, pronargs AS arity FROM pg_proc
       WHERE pronamespace = 'iam'::regnamespace AND prosecdef`,
    );
    expect(rows).toHaveLength(20);
    // Interne : appelée seulement par les fonctions du second facteur, jamais directement.
    const internal = ['iam.spend_second_factor'];
    for (const { name, arity } of rows) {
      const call = `SELECT ${name}(${Array(arity).fill('NULL').join(', ')})`;
      for (const role of ['nt_app', 'nt_worker', 'nt_publisher'] as const) {
        expect(await direct(role, call), `${role} ${name}`).toBe('42501');
      }
      if (internal.includes(name)) expect(await direct('nt_auth', call), name).toBe('42501');
      else expect(await direct('nt_auth', call), name).not.toBe('42501');
    }
  });

  it("nt_app ne lit ni ne choisit le jeton d'une invitation, et ne l'accepte pas lui-même", async () => {
    const tenant = await make.tenant();
    const app = await database.connect('nt_app');
    const attempt = async (query: string) => {
      try {
        await inTenant(app, tenant, () => app.query(query));
        return 'accepté';
      } catch (error) {
        return (error as pg.DatabaseError).code;
      }
    };
    expect(await attempt('SELECT token_hash FROM iam.invitation')).toBe('42501');
    expect(await attempt("UPDATE iam.invitation SET token_hash = ''")).toBe('42501');
    expect(await attempt('UPDATE iam.invitation SET accepted_at = now()')).toBe('42501');
    expect(await attempt('UPDATE iam.invitation SET cancelled_at = now()')).toBe('accepté');
  });

  it('refuse un mot de passe écrit en clair, et un jeton qui n’est pas une empreinte', async () => {
    const user = await make.user();
    const clear = owner.query('INSERT INTO iam.credential (user_id, secret_hash) VALUES ($1, $2)', [user, newSecret()]);
    await expect(clear).rejects.toMatchObject({ code: '23514' });
    const short = owner.query(
      "INSERT INTO iam.session (user_id, token_hash, expires_at) VALUES ($1, 'court', now() + interval '1 hour')",
      [user],
    );
    await expect(short).rejects.toMatchObject({ code: '23514', constraint: 'session_token_hash_check' });
  });

  it('un mot de passe est gardé en Argon2id, 19 Mio, 2 passages, 1 fil, et différent à chaque fois', async () => {
    const password = newSecret();
    const [first, second] = [await hashPassword(password), await hashPassword(password)];
    expect(first).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(first).not.toBe(second);
  });

  it("aucun jeton n'est gardé tel quel", async () => {
    const { session, email } = await signUp();
    const recovery = (await issueAccountToken(auth, 'RECOVERY', email)) ?? '';
    const { rows } = await owner.query<{ dump: string }>(
      `SELECT (SELECT string_agg(s::text, '') FROM iam.session s)
         || (SELECT string_agg(t::text, '') FROM iam.account_token t) AS dump`,
    );
    for (const token of [session.token, recovery]) {
      expect(rows[0]?.dump).toContain(hashToken(token).toString('hex'));
      expect(rows[0]?.dump).not.toContain(token);
      expect(rows[0]?.dump).not.toContain(Buffer.from(token).toString('hex'));
    }
  });
});

describe('inscription', () => {
  const finish = (token: string, more: Partial<typeof organization> = {}) =>
    completeSignup(auth, token, { displayName: 'Personne fictive', password: newSecret() }, { ...organization, ...more });
  const signupToken = async (email = newEmail()) => (await issueAccountToken(auth, 'SIGNUP', email)) ?? '';

  it('crée une personne, son entreprise et un administrateur, et rien avant la preuve de l’adresse', async () => {
    const email = newEmail();
    const token = await signupToken(email);
    const count = async () =>
      (await owner.query('SELECT FROM iam.user_identity WHERE email = $1', [email])).rowCount;
    expect(await count()).toBe(0);
    const tenant = (await finish(token)) as TenantId;
    expect(await count()).toBe(1);
    const { rows } = await inTenant(owner, tenant, () =>
      owner.query(`SELECT t.name, t.country_code, t.timezone, t.currency, t.default_locale, a.role_code, a.scope,
          a.valid_to, u.email_verified_at IS NOT NULL AS verified,
          (SELECT count(*)::int FROM org.org_node) AS nodes
        FROM iam.tenant t JOIN iam.tenant_membership m USING (tenant_id)
        JOIN iam.role_assignment a ON a.membership_id = m.id JOIN iam.user_identity u ON u.id = m.user_id`),
    );
    expect(rows).toEqual([
      {
        name: organization.name,
        country_code: 'DZ',
        timezone: 'Africa/Algiers',
        currency: 'DZD',
        default_locale: 'fr',
        role_code: 'TENANT_ADMIN',
        scope: 'TENANT',
        valid_to: null,
        verified: true,
        nodes: 0,
      },
    ]);
  });

  it('refuse un jeton inconnu, altéré, déjà utilisé, expiré ou fait pour la récupération', async () => {
    const first = newEmail();
    const used = await signupToken(first);
    expect(await finish(used)).not.toBeNull();
    // L'adresse redevient libre : le jeton, lui, reste utilisé.
    await set('iam.user_identity', `email = '${newEmail()}'`, 'email', first);
    const expired = await signupToken();
    const past = "created_at = now() - interval '2 days', expires_at = now()";
    await set('iam.account_token', past, 'token_hash', hashToken(expired));
    const valid = await signupToken();
    const altered = (valid.startsWith('A') ? 'B' : 'A') + valid.slice(1);
    const recovery = (await issueAccountToken(auth, 'RECOVERY', (await signUp()).email)) ?? '';
    for (const [title, token] of Object.entries({ used, expired, altered, recovery, unknown: newSecret() })) {
      expect(await finish(token), title).toBeNull();
    }
    expect(await finish(valid)).not.toBeNull();
  });

  it('un jeton dure 24 heures pour une inscription, 30 minutes pour une récupération', async () => {
    const tokens = [await signupToken(), (await issueAccountToken(auth, 'RECOVERY', (await signUp()).email)) ?? ''];
    const seconds = [];
    for (const token of tokens) {
      const { rows } = await owner.query<{ seconds: number }>(
        'SELECT extract(epoch FROM expires_at - created_at)::int AS seconds FROM iam.account_token WHERE token_hash = $1',
        [hashToken(token)],
      );
      seconds.push(rows[0]?.seconds);
    }
    expect(seconds).toEqual([24 * 3600, 30 * 60]);
  });

  it("un fuseau refusé n'use pas le jeton : la personne corrige", async () => {
    const token = await signupToken();
    const wrong = finish(token, { timezone: 'Africa/Alger' });
    await expect(wrong).rejects.toMatchObject({ rule: 'tenant_timezone_known' });
    expect(await finish(token)).not.toBeNull();
  });

  it('deux demandes pour la même adresse ne donnent qu’un compte', async () => {
    const email = newEmail();
    const [first, second] = [await signupToken(email), await signupToken(email.toUpperCase())];
    expect(await finish(first)).not.toBeNull();
    expect(await finish(second)).toBeNull();
    expect(await issueAccountToken(auth, 'SIGNUP', email)).toBeNull();
  });

  it.each([
    ['le même jeton', true],
    ['deux jetons de la même adresse', false],
  ])('deux inscriptions simultanées avec %s : une seule réussit', async (_title, same) => {
    const email = newEmail();
    const first = await signupToken(email);
    const second = same ? first : await signupToken(email);
    const result = await whileOpen(
      "SELECT FROM iam.complete_signup($1, 'Première', $2, 'Première', 'DZ', 'Africa/Algiers', 'DZD')",
      [hashToken(first), await hashPassword(newSecret())],
      () => finish(second),
    );
    expect(result).toBeNull();
  });
});

describe('connexion et sessions', () => {
  it('refuse un mauvais mot de passe, une adresse inconnue et une identité désactivée', async () => {
    const person = await signUp();
    expect(await person.open(newSecret())).toBeNull();
    expect(await login(auth, newEmail(), person.password)).toBeNull();
    expect(await login(auth, person.email.toUpperCase(), person.password)).not.toBeNull();
    await set('iam.user_identity', "status = 'DISABLED'", 'id', person.session.userId);
    expect(await person.open()).toBeNull();
    expect(await readSession(auth, person.session.token)).toBeNull();
  });

  it('un mot de passe accentué se reconnaît quelle que soit la façon de l’écrire', async () => {
    const email = newEmail();
    const token = (await issueAccountToken(auth, 'SIGNUP', email)) ?? '';
    const typed = `é${newSecret()}`;
    await completeSignup(auth, token, { displayName: 'X', password: typed.normalize('NFC') }, organization);
    expect(await login(auth, email, typed.normalize('NFD'))).not.toBeNull();
  });

  it('chaque connexion donne un jeton neuf', async () => {
    const person = await signUp();
    expect((await person.open())?.token).not.toBe(person.session.token);
  });

  it('une session vit 7 jours au plus, et chaque requête repousse la fin par inactivité', async () => {
    const { session } = await signUp();
    const hash = hashToken(session.token);
    await set('iam.session', "last_seen_at = now() - interval '11 hours 59 minutes'", 'token_hash', hash);
    expect(await readSession(auth, session.token)).not.toBeNull();
    const { rows } = await owner.query(
      `SELECT last_seen_at > now() - interval '1 minute' AS seen,
         extract(epoch FROM expires_at - created_at)::int AS lifetime FROM iam.session WHERE token_hash = $1`,
      [hash],
    );
    expect(rows).toEqual([{ seen: true, lifetime: 7 * 24 * 3600 }]);
  });

  it.each([
    ['7 jours après la connexion', "created_at = now() - interval '7 days', expires_at = now()"],
    ['après 12 heures sans activité', "last_seen_at = now() - interval '12 hours'"],
    ['une fois révoquée', 'revoked_at = now()'],
  ])('une session ne vaut plus %s', async (_title, change) => {
    const { session } = await signUp();
    expect(await readSession(auth, session.token)).not.toBeNull();
    await set('iam.session', change, 'token_hash', hashToken(session.token));
    expect(await readSession(auth, session.token)).toBeNull();
  });

  it('se déconnecter ferme une session, ou toutes celles de la personne, jamais celles d’une autre', async () => {
    const [person, other] = [await signUp(), await signUp()];
    const [second, third] = [await person.open(), await person.open()];
    if (!second || !third) throw new Error('Connexion refusée');
    const alive = async () => {
      const found = [];
      for (const { token } of [person.session, second, third, other.session]) {
        found.push((await readSession(auth, token)) !== null);
      }
      return found;
    };
    await endSession(auth, second, { everywhere: false });
    expect(await alive()).toEqual([true, false, true, true]);
    await endSession(auth, second, { everywhere: true }); // une session fermée ne ferme rien
    expect(await alive()).toEqual([true, false, true, true]);
    await endSession(auth, third, { everywhere: true });
    expect(await alive()).toEqual([false, false, false, true]);
  });

  it.each(['iam.tenant', 'iam.tenant_membership'])(
    'une suspension dans %s retire l’accès tout de suite, sans fermer la session',
    async (table) => {
      const { tenantId, session } = await signUp();
      const admin = await database.connect();
      // Le dernier administrateur ne peut pas être suspendu : ce déclencheur n'est pas le sujet ici.
      await admin.query('SET session_replication_role = replica');
      const become = (status: string) =>
        admin.query(`UPDATE ${table} SET status = $2 WHERE tenant_id = $1`, [tenantId, status]);
      await become('SUSPENDED');
      expect(await readSession(auth, session.token)).toMatchObject({ access: null });
      await become('ACTIVE');
      expect(await readSession(auth, session.token)).toMatchObject({ access: { tenantId } });
    },
  );

  it('change de client actif seulement vers un client où la personne entre', async () => {
    const [person, other] = [await signUp(), await signUp()];
    const { userId, token } = person.session;
    const [second, suspended, left] = [await make.tenant(), await make.tenant('SUSPENDED'), await make.tenant()];
    await make.member(second, { userId });
    await make.member(suspended, { userId });
    await make.member(left, { userId, status: 'REVOKED' });
    for (const tenant of [other.tenantId, suspended, left, randomUUID() as TenantId]) {
      expect(await switchTenant(auth, person.session, tenant)).toBe(false);
    }
    expect((await readSession(auth, token))?.access?.tenantId).toBe(person.tenantId);
    expect(await switchTenant(auth, person.session, second)).toBe(true);
    expect((await readSession(auth, token))?.access?.tenantId).toBe(second);
    expect((await person.open())?.access).toBeNull(); // plusieurs clients : la personne choisit
  });
});

describe('mot de passe', () => {
  const recoveryToken = async (email: string) => (await issueAccountToken(auth, 'RECOVERY', email)) ?? '';

  it('la récupération pose le nouveau, ferme toutes les sessions et annule les autres jetons', async () => {
    const person = await signUp();
    const [token, spare] = [await recoveryToken(person.email), await recoveryToken(person.email)];
    const next = newSecret();
    expect(await completeRecovery(auth, token, next)).toBe(person.email);
    expect(await readSession(auth, person.session.token)).toBeNull();
    expect(await person.open()).toBeNull();
    expect(await person.open(next)).not.toBeNull();
    for (const again of [token, spare]) expect(await completeRecovery(auth, again, newSecret())).toBeNull();
    expect(await person.open(next)).not.toBeNull();
  });

  it('refuse un jeton expiré, fait pour l’inscription, ou d’une identité désactivée', async () => {
    const [late, disabled] = [await signUp(), await signUp()];
    const expired = await recoveryToken(late.email);
    const past = "created_at = now() - interval '1 hour', expires_at = now()";
    await set('iam.account_token', past, 'token_hash', hashToken(expired));
    const signup = (await issueAccountToken(auth, 'SIGNUP', newEmail())) ?? '';
    const blocked = await recoveryToken(disabled.email);
    await set('iam.user_identity', "status = 'DISABLED'", 'id', disabled.session.userId);
    for (const [title, token] of Object.entries({ expired, signup, blocked })) {
      expect(await completeRecovery(auth, token, newSecret()), title).toBeNull();
    }
    for (const email of [disabled.email, newEmail()]) {
      expect(await issueAccountToken(auth, 'RECOVERY', email)).toBeNull();
    }
  });

  const recoverSql = 'SELECT FROM iam.complete_recovery($1, $2)';

  it('deux récupérations simultanées avec le même jeton : une seule réussit', async () => {
    const token = await recoveryToken((await signUp()).email);
    const result = await whileOpen(recoverSql, [hashToken(token), await hashPassword(newSecret())], () =>
      completeRecovery(auth, token, newSecret()),
    );
    expect(result).toBeNull();
  });

  it('une connexion avec l’ancien mot de passe, au moment où il change, n’ouvre rien', async () => {
    const person = await signUp();
    const token = await recoveryToken(person.email);
    const result = await whileOpen(recoverSql, [hashToken(token), await hashPassword(newSecret())], () =>
      login(auth, person.email, person.password),
    );
    expect(result).toBeNull();
  });

  it('le changer demande l’actuel, ferme les autres sessions et annule les récupérations en cours', async () => {
    const person = await signUp();
    const second = await person.open();
    const token = await recoveryToken(person.email);
    const next = newSecret();
    expect(await changePassword(auth, person.session, newSecret(), next)).toBe(false);
    expect(await person.open()).not.toBeNull();
    expect(await changePassword(auth, person.session, person.password, next)).toBe(true);
    expect(await readSession(auth, person.session.token)).not.toBeNull();
    expect(await readSession(auth, second?.token ?? '')).toBeNull();
    expect(await person.open()).toBeNull();
    expect(await person.open(next)).not.toBeNull();
    expect(await completeRecovery(auth, token, newSecret())).toBeNull();
  });

  it('une session fermée ne change pas le mot de passe, même avec l’actuel', async () => {
    const person = await signUp();
    await endSession(auth, person.session, { everywhere: false });
    expect(await changePassword(auth, person.session, person.password, newSecret())).toBe(false);
    expect(await person.open()).not.toBeNull();
  });
});

describe('invitation', () => {
  const as = <T>(tenant: TenantId, work: Parameters<typeof withTenant<T>>[2]) => withTenant(api, tenant, work);
  const invite = (
    tenant: TenantId,
    actor: Actor,
    email: string,
    role: AssignableRole = 'AUDITOR',
    node: OrgNodeId | null = null,
  ) => as(tenant, (transaction) => inviteMember(transaction, actor, { email, role, node }));
  /** Comme le worker à l'envoi. Chaîne vide si l'invitation n'attend plus de réponse. */
  const tokenOf = async (tenant: TenantId, id: string) =>
    (await withTenant(jobs, tenant, (transaction) => issueInvitationToken(transaction, id)))?.token ?? '';
  const invited = async (...parameters: Parameters<typeof invite>) =>
    tokenOf(parameters[0], await invite(...parameters));
  const newAccount = () => ({ displayName: 'Collègue', password: newSecret() });
  const accept = (token: string, userId: UserId | null = null, account?: ReturnType<typeof newAccount>) =>
    acceptInvitation({ auth, api }, token, userId, account);
  const memberWith = async (tenant: TenantId, role: string, node: OrgNodeId | null = null, hours?: number) => {
    const member = await make.member(tenant);
    const period = hours === undefined ? {} : { to: hours };
    return { ...member, assignment: await make.role(tenant, member.id, role, node, period) };
  };
  const setStatus = (tenant: TenantId, actor: Actor, id: MembershipId, status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED') =>
    as(tenant, (transaction) => changeMembershipStatus(transaction, actor, id, status));
  const find = async (tenant: TenantId, actor: Actor, email: string) => {
    const members = await as(tenant, (transaction) => listMembers(transaction, actor));
    const found = members.find((member) => member.email === email);
    if (!found) throw new Error('Membre absent');
    return found;
  };

  it('un nouveau compte entre avec le rôle invité, sur le nœud invité, et rien d’autre', async () => {
    const { tenantId, actor } = await signUp();
    const node = await make.node(tenantId, 'LEGAL_ENTITY');
    const email = newEmail();
    const token = await invited(tenantId, actor, email, 'FLEET_MANAGER', node.id);
    expect(await accept(token)).toBe('ACCOUNT_REQUIRED');
    const account = newAccount();
    expect(await accept(token, null, account)).toBe('ACCEPTED');
    expect(await find(tenantId, actor, email)).toMatchObject({
      status: 'ACTIVE',
      roles: [{ role: 'FLEET_MANAGER', nodeId: node.id, validTo: null }],
    });
    const session = await readSession(auth, (await login(auth, email, account.password))?.token ?? '');
    if (!session) throw new Error('Connexion refusée');
    expect(session.access?.tenantId).toBe(tenantId);
    expect(await listMemberships(auth, session.userId)).toHaveLength(1);
    expect(await accept(token, session.userId)).toBe('INVALID'); // déjà utilisée
    expect(await as(tenantId, (transaction) => listInvitations(transaction, actor))).toEqual([]);
  });

  it('une adresse qui a un compte doit être connectée avec ce compte', async () => {
    const [{ tenantId, actor }, guest, stranger] = [await signUp(), await signUp(), await signUp()];
    const token = await invited(tenantId, actor, guest.email.toUpperCase());
    expect(await accept(token)).toBe('LOGIN_REQUIRED');
    // Un nouveau mot de passe ne remplace pas celui du compte.
    expect(await accept(token, null, newAccount())).toBe('LOGIN_REQUIRED');
    expect(await guest.open()).not.toBeNull();
    expect(await accept(token, stranger.session.userId)).toBe('WRONG_ACCOUNT');
    expect(await accept(token, guest.session.userId)).toBe('ACCEPTED');
    expect(await listMemberships(auth, guest.session.userId)).toHaveLength(2);
    const forNobody = await invited(tenantId, actor, newEmail());
    expect(await accept(forNobody, stranger.session.userId, newAccount())).toBe('WRONG_ACCOUNT');
  });

  it('inviter demande member.manage sur tout le client, et de pouvoir donner ce rôle sans limite de temps', async () => {
    const { tenantId, actor } = await signUp();
    const node = await make.node(tenantId, 'LEGAL_ENTITY');
    await owner.query(`
      INSERT INTO iam.role VALUES ('ESSAI_INVITE'), ('ESSAI_DONNE');
      INSERT INTO iam.role_permission VALUES
        ('ESSAI_INVITE', 'member.manage'), ('ESSAI_DONNE', 'role.assign'),
        ('ESSAI_DONNE', 'organization.read'), ('ESSAI_DONNE', 'member.read'), ('ESSAI_DONNE', 'import.read'),
        ('ESSAI_DONNE', 'asset.read'), ('ESSAI_DONNE', 'decision_case.read'), ('ESSAI_DONNE', 'expense.read'), ('ESSAI_DONNE', 'fuel.read'),
        ('ESSAI_DONNE', 'contract.read'), ('ESSAI_DONNE', 'downtime_cost.read'), ('ESSAI_DONNE', 'alert.read')`);
    const refused = async (title: string, who: Actor, role: AssignableRole, on: OrgNodeId | null = null) => {
      await expect(invite(tenantId, who, newEmail(), role, on), title).rejects.toThrow('Accès refusé');
    };
    const both = await memberWith(tenantId, 'ESSAI_INVITE');
    await refused('gérer les membres sans donner de rôle', both.actor, 'TECHNICIAN');
    await make.role(tenantId, both.id, 'ESSAI_DONNE', null);
    expect(await invite(tenantId, both.actor, newEmail(), 'AUDITOR')).toBeTruthy();
    await refused('donner plus que ses droits', both.actor, 'TENANT_ADMIN');
    const giver = await memberWith(tenantId, 'ESSAI_DONNE');
    await refused('donner un rôle sans gérer les membres', giver.actor, 'AUDITOR');
    const regional = await memberWith(tenantId, 'TENANT_ADMIN', node.id);
    await refused('administrer un nœud seulement', regional.actor, 'AUDITOR', node.id);
    // Chacun des deux droits doit durer : l'un sans fin et l'autre pour une heure ne suffisent pas.
    const briefManager = await memberWith(tenantId, 'ESSAI_INVITE', null, 1);
    await make.role(tenantId, briefManager.id, 'ESSAI_DONNE', null);
    await refused('gérer les membres pour une heure', briefManager.actor, 'AUDITOR');
    const briefGiver = await memberWith(tenantId, 'ESSAI_DONNE', null, 1);
    await make.role(tenantId, briefGiver.id, 'ESSAI_INVITE', null);
    await refused('donner des rôles pour une heure', briefGiver.actor, 'AUDITOR');
    const closed = await make.node(tenantId, 'LEGAL_ENTITY', undefined, { from: -2, to: -1 });
    await refused('sur un nœud terminé', actor, 'AUDITOR', closed.id);
    const other = await signUp();
    await refused('depuis un autre client', other.actor, 'AUDITOR');
    const foreign = await make.node(other.tenantId, 'LEGAL_ENTITY');
    await refused("sur le nœud d'un autre client", actor, 'AUDITOR', foreign.id);
    const support = await make.support(tenantId, actor.membershipId, null);
    await refused('avec un accès support', support.actor, 'AUDITOR');
  });

  type Author = Awaited<ReturnType<typeof memberWith>>;
  it.each<[string, (tenant: TenantId, admin: Actor, author: Author) => Promise<unknown>]>([
    ['est suspendu', (tenant, admin, author) => setStatus(tenant, admin, author.id, 'SUSPENDED')],
    ['est révoqué', (tenant, admin, author) => setStatus(tenant, admin, author.id, 'REVOKED')],
    ['a perdu son rôle', (tenant, admin, author) => as(tenant, (t) => endRole(t, admin, author.assignment))],
    [
      'a une identité désactivée',
      (_tenant, _admin, author) => set('iam.user_identity', "status = 'DISABLED'", 'id', author.userId),
    ],
    [
      "n'a plus qu'un rôle temporaire",
      (tenant, _admin, author) =>
        inTenant(owner, tenant, () =>
          set('iam.role_assignment', "valid_to = now() + interval '1 hour'", 'id', author.assignment),
        ),
    ],
  ])('une invitation ne vaut plus quand son auteur %s', async (_title, weaken) => {
    const { tenantId, actor } = await signUp();
    const author = await memberWith(tenantId, 'TENANT_ADMIN');
    const token = await invited(tenantId, author.actor, newEmail(), 'TENANT_ADMIN');
    expect(await accept(token)).toBe('ACCOUNT_REQUIRED');
    await weaken(tenantId, actor, author);
    expect(await accept(token)).toBe('INVALID');
    expect(await accept(token, null, newAccount())).toBe('INVALID');
  });

  it('un rôle retiré à l’auteur au même moment ne sert plus, ni pour inviter, ni pour faire entrer', async () => {
    const { tenantId, actor } = await signUp();
    const whileEnding = async <T>(author: Author, second: () => Promise<T>) =>
      race(
        observer,
        (hold) =>
          as(tenantId, async (transaction) => {
            await endRole(transaction, actor, author.assignment);
            await hold();
          }),
        second,
      );
    const first = await memberWith(tenantId, 'TENANT_ADMIN');
    const token = await invited(tenantId, first.actor, newEmail(), 'TENANT_ADMIN');
    expect(await whileEnding(first, () => accept(token, null, newAccount()))).toBe('INVALID');
    const second = await memberWith(tenantId, 'TENANT_ADMIN');
    const late = whileEnding(second, () => invite(tenantId, second.actor, newEmail(), 'TENANT_ADMIN'));
    await expect(late).rejects.toThrow('Accès refusé');
  });

  it('deux acceptations simultanées : une seule réussit', async () => {
    const { tenantId, actor } = await signUp();
    const token = await invited(tenantId, actor, newEmail());
    const result = await whileOpen(
      "SELECT FROM iam.accept_invitation($1, NULL, 'Première', $2)",
      [hashToken(token), await hashPassword(newSecret())],
      () => accept(token, null, newAccount()),
    );
    expect(result).toBe('INVALID');
  });

  it('une inscription au même moment, pour l’adresse invitée, demande ensuite de se connecter', async () => {
    const { tenantId, actor } = await signUp();
    const email = newEmail();
    const token = await invited(tenantId, actor, email);
    const signup = (await issueAccountToken(auth, 'SIGNUP', email)) ?? '';
    const result = await whileOpen(
      "SELECT FROM iam.complete_signup($1, 'Première', $2, 'Première', 'DZ', 'Africa/Algiers', 'DZD')",
      [hashToken(signup), await hashPassword(newSecret())],
      () => accept(token, null, newAccount()),
    );
    expect(result).toBe('LOGIN_REQUIRED');
  });

  it('refuse une invitation expirée, annulée, inconnue ou d’un client suspendu', async () => {
    const { tenantId, actor } = await signUp();
    /** La fonction refuse seule, même sans le contrôle de l'application. */
    const refused = async (title: string, token: string) => {
      expect(await accept(token, null, newAccount()), title).toBe('INVALID');
      const secret = await hashPassword(newSecret());
      const alone = await callAuthFunction(auth, 'iam.accept_invitation', hashToken(token), null, 'X', secret);
      expect(alone, title).toEqual([]);
    };
    const expired = await invited(tenantId, actor, newEmail());
    const past = "created_at = now() - interval '7 days', expires_at = now()";
    await inTenant(owner, tenantId, () => set('iam.invitation', past, 'token_hash', hashToken(expired)));
    await refused('expirée', expired);
    const id = await invite(tenantId, actor, newEmail());
    const cancelled = await tokenOf(tenantId, id);
    await as(tenantId, (transaction) => cancelInvitation(transaction, actor, id));
    await refused('annulée', cancelled);
    expect(await tokenOf(tenantId, id)).toBe(''); // et ne reçoit plus de jeton
    await refused('inconnue', newSecret());
    const suspended = await invited(tenantId, actor, newEmail());
    await observer.query("UPDATE iam.tenant SET status = 'SUSPENDED' WHERE tenant_id = $1", [tenantId]);
    await refused('client suspendu', suspended);
  });

  it('un nouvel envoi remplace le jeton précédent, et la durée reste de 7 jours', async () => {
    const { tenantId, actor } = await signUp();
    const id = await invite(tenantId, actor, newEmail());
    const [first, second] = [await tokenOf(tenantId, id), await tokenOf(tenantId, id)];
    expect(await accept(first)).toBe('INVALID');
    expect(await accept(second)).toBe('ACCOUNT_REQUIRED');
    const { rows } = await inTenant(owner, tenantId, () =>
      owner.query('SELECT extract(epoch FROM expires_at - created_at)::int AS seconds FROM iam.invitation'),
    );
    expect(rows).toEqual([{ seconds: 7 * 24 * 3600 }]);
    expect(durations.invitation).toBe(7 * 24 * 3600);
  });

  it('un membre actif ou suspendu ne s’invite pas, et une invitation déjà partie ne le change pas', async () => {
    const [{ tenantId, actor }, guest] = [await signUp(), await signUp()];
    const token = await invited(tenantId, actor, guest.email, 'TENANT_ADMIN');
    const member = await make.member(tenantId, { userId: guest.session.userId });
    const unchanged = async () => {
      expect(await accept(token, guest.session.userId)).toBe('ALREADY_MEMBER');
      const again = invite(tenantId, actor, guest.email.toUpperCase());
      await expect(again).rejects.toMatchObject({ rule: 'invitation_already_member' });
      return find(tenantId, actor, guest.email);
    };
    expect(await unchanged()).toMatchObject({ status: 'ACTIVE', roles: [] });
    await setStatus(tenantId, actor, member.id, 'SUSPENDED');
    expect(await unchanged()).toMatchObject({ status: 'SUSPENDED', roles: [] });
    expect(await resolveAccess(auth, guest.session.userId, tenantId)).toBeNull();
  });

  it('un membre révoqué revient par une nouvelle invitation, sans ses anciens rôles', async () => {
    const [{ tenantId, actor }, guest] = [await signUp(), await signUp()];
    const { userId } = guest.session;
    expect(await accept(await invited(tenantId, actor, guest.email, 'TENANT_ADMIN'), userId)).toBe('ACCEPTED');
    const { id } = await find(tenantId, actor, guest.email);
    await setStatus(tenantId, actor, id, 'REVOKED');
    expect(await resolveAccess(auth, userId, tenantId)).toBeNull();
    expect(await accept(await invited(tenantId, actor, guest.email, 'AUDITOR'), userId)).toBe('ACCEPTED');
    const back = await find(tenantId, actor, guest.email);
    expect(back.id).toBe(id);
    expect(back.roles.map(({ role }) => role)).toEqual(['AUDITOR']);
  });

  it('une seconde invitation gardée de côté ne sert pas à revenir après une révocation', async () => {
    const [{ tenantId, actor }, guest] = [await signUp(), await signUp()];
    const kept = await invited(tenantId, actor, guest.email, 'TENANT_ADMIN');
    expect(await accept(await invited(tenantId, actor, guest.email), guest.session.userId)).toBe('ACCEPTED');
    await setStatus(tenantId, actor, (await find(tenantId, actor, guest.email)).id, 'REVOKED');
    expect(await accept(kept, guest.session.userId)).toBe('INVALID');
  });

  it('annuler une invitation demande les droits du rôle promis', async () => {
    const [{ tenantId, actor }, other] = [await signUp(), await signUp()];
    const id = await invite(tenantId, actor, newEmail(), 'TENANT_ADMIN');
    const cancel = (who: Actor, tenant = tenantId) =>
      as(tenant, (transaction) => cancelInvitation(transaction, who, id));
    const auditor = await memberWith(tenantId, 'AUDITOR');
    const { id: node } = await make.node(tenantId, 'LEGAL_ENTITY');
    const regional = await memberWith(tenantId, 'TENANT_ADMIN', node);
    await owner.query(`INSERT INTO iam.role VALUES ('ESSAI_MEMBRES');
      INSERT INTO iam.role_permission VALUES ('ESSAI_MEMBRES', 'member.manage')`);
    const manager = await memberWith(tenantId, 'ESSAI_MEMBRES');
    for (const who of [auditor.actor, regional.actor, manager.actor, other.actor]) {
      await expect(cancel(who)).rejects.toThrow('Accès refusé');
    }
    await expect(cancel(other.actor, other.tenantId)).rejects.toThrow('Accès refusé');
    // Gérer les membres se fait sur tout le client, même pour une invitation de sa propre région.
    const local = await invite(tenantId, actor, newEmail(), 'AUDITOR', node);
    const late = as(tenantId, (transaction) => cancelInvitation(transaction, regional.actor, local));
    await expect(late).rejects.toThrow('Accès refusé');
    await cancel(actor);
    await expect(cancel(actor)).rejects.toThrow('Accès refusé');
  });

  it('un rôle retiré au même moment ne sert plus pour annuler', async () => {
    const { tenantId, actor } = await signUp();
    const author = await memberWith(tenantId, 'TENANT_ADMIN');
    const id = await invite(tenantId, actor, newEmail());
    const late = race(
      observer,
      (hold) =>
        as(tenantId, async (transaction) => {
          await endRole(transaction, actor, author.assignment);
          await hold();
        }),
      () => as(tenantId, (transaction) => cancelInvitation(transaction, author.actor, id)),
    );
    await expect(late).rejects.toThrow('Accès refusé');
  });

  it('une invitation annulée ou acceptée ne se rouvre pas, même en SQL direct', async () => {
    const { tenantId, actor } = await signUp();
    const cancelled = await invite(tenantId, actor, newEmail());
    await as(tenantId, (transaction) => cancelInvitation(transaction, actor, cancelled));
    const accepted = await invite(tenantId, actor, newEmail());
    expect(await accept(await tokenOf(tenantId, accepted), null, newAccount())).not.toBe('INVALID');
    const app = await database.connect('nt_app');
    const change = async (assignment: string, id: string) => {
      try {
        await inTenant(app, tenantId, () => app.query(`UPDATE iam.invitation SET ${assignment} WHERE id = $1`, [id]));
        return 'accepté';
      } catch (error) {
        return (error as pg.DatabaseError).code;
      }
    };
    expect(await change('cancelled_at = NULL', cancelled)).toBe('23514');
    expect(await change('cancelled_at = now()', accepted)).toBe('23514');
    await app.end();
  });

  it('lister les membres et les invitations demande member.read sur tout le client', async () => {
    const { tenantId, actor } = await signUp();
    await invite(tenantId, actor, newEmail());
    const manager = await memberWith(tenantId, 'FLEET_MANAGER');
    const auditor = await memberWith(tenantId, 'AUDITOR');
    for (const list of [listMembers, listInvitations]) {
      await expect(as<unknown>(tenantId, (t) => list(t, manager.actor))).rejects.toThrow('Accès refusé');
      expect(await as<unknown>(tenantId, (t) => list(t, auditor.actor))).not.toHaveLength(0);
    }
  });
});
