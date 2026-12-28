// Inscription, connexion, sessions et mots de passe. Connexion de nt_auth, par les fonctions étroites seulement.
import { callAuthFunction, type Database, type Locale, type TokenPurpose } from '@nexttransit/database';
import { defaultLocale, type TenantId, type UserId } from '@nexttransit/domain';
import type { Actor } from './authorization.js';
import { durations } from './assumptions.js';
import { hashPassword, hashToken, newToken, verifyPassword } from './secrets.js';

/** Empreinte d'un mot de passe que personne ne connaît, comparée quand l'adresse n'a pas de compte. */
const unknownAccount = hashPassword(newToken());

export interface Login {
  token: string;
  /** Un second facteur est attendu : la session ne sert à rien d'autre avant le code. */
  pending: boolean;
}

/** Ouvre une session et rend son jeton. `null` pour tout refus, après le même calcul dans tous les cas. */
export async function login(auth: Database, email: string, password: string): Promise<Login | null> {
  const [credential] = await callAuthFunction(auth, 'iam.find_credential', email);
  const isValid = await verifyPassword(credential?.secret_hash ?? (await unknownAccount), password);
  if (!credential || !isValid) return null;
  const token = newToken();
  const [session] = await callAuthFunction(
    auth,
    'iam.open_session',
    credential.user_id,
    credential.secret_hash,
    hashToken(token),
    durations.sessionLifetime,
    durations.secondFactorPending,
  );
  return session ? { token, pending: session.pending } : null;
}

export interface Session {
  token: string;
  userId: UserId;
  email: string;
  displayName: string;
  /** Langue de la personne chez le client actif ; le français sans client (§31.3). */
  locale: Locale;
  secondFactor: {
    enabled: boolean;
    /** Le client actif exige un second facteur que cette session n'a pas vérifié : `access` reste `null`. */
    required: boolean;
  };
  /** Le client actif, s'il est toujours ouvert à cette personne. */
  access: { tenantId: TenantId; actor: Actor; locale: Locale } | null;
}

/** Relit tout en base : rien n'est gardé d'une requête à l'autre. */
export async function readSession(auth: Database, token: string): Promise<Session | null> {
  const [row] = await callAuthFunction(auth, 'iam.read_session', hashToken(token), durations.sessionIdle);
  if (!row) return null;
  const locale = row.locale ?? defaultLocale;
  const person = {
    token,
    userId: row.user_id,
    email: row.email,
    displayName: row.display_name,
    locale,
    secondFactor: { enabled: row.factor_enabled, required: row.factor_required },
  };
  if (row.access_kind === null) return { ...person, access: null };
  const actor: Actor =
    row.access_kind === 'MEMBER'
      ? { kind: 'MEMBER', membershipId: row.membership_id }
      : { kind: 'SUPPORT', userId: row.user_id };
  return { ...person, access: { tenantId: row.tenant_id, actor, locale } };
}

/** La session a-t-elle été fermée exprès ? Une session seulement expirée, ou un jeton inconnu, répond non. */
export async function wasRevoked(auth: Database, token: string): Promise<boolean> {
  const [row] = await callAuthFunction(auth, 'iam.session_revoked', hashToken(token));
  return row?.revoked === true;
}

export async function endSession(
  auth: Database,
  { token }: Session,
  { everywhere }: { everywhere: boolean },
): Promise<void> {
  await callAuthFunction(auth, 'iam.close_sessions', hashToken(token), everywhere);
}

/** Change de client actif, si la personne y a accès. */
export async function switchTenant(auth: Database, { token }: Session, tenantId: TenantId): Promise<boolean> {
  return (await callAuthFunction(auth, 'iam.switch_tenant', hashToken(token), tenantId)).length === 1;
}

/** Crée un jeton à envoyer à cette adresse ; `null` si un compte existe déjà, ou s'il n'y en a aucun à récupérer. */
export async function issueAccountToken(
  auth: Database,
  purpose: TokenPurpose,
  email: string,
): Promise<string | null> {
  const token = newToken();
  const lifetime = purpose === 'SIGNUP' ? durations.signupToken : durations.recoveryToken;
  const created = await callAuthFunction(
    auth,
    'iam.create_account_token',
    purpose,
    email,
    hashToken(token),
    lifetime,
  );
  return created.length === 1 ? token : null;
}

export interface NewAccount {
  displayName: string;
  password: string;
}
export interface NewOrganization {
  name: string;
  countryCode: string;
  timezone: string;
  currency: string;
}

/** Crée la personne, son entreprise et son rôle d'administrateur. `null` : jeton refusé. */
export async function completeSignup(
  auth: Database,
  token: string,
  account: NewAccount,
  organization: NewOrganization,
): Promise<TenantId | null> {
  const [created] = await callAuthFunction(
    auth,
    'iam.complete_signup',
    hashToken(token),
    account.displayName,
    await hashPassword(account.password),
    organization.name,
    organization.countryCode,
    organization.timezone,
    organization.currency,
  );
  return created?.tenant_id ?? null;
}

/** Pose un nouveau mot de passe, ferme toutes les sessions et rend l'adresse à prévenir. `null` : jeton refusé. */
export async function completeRecovery(
  auth: Database,
  token: string,
  password: string,
): Promise<string | null> {
  const [changed] = await callAuthFunction(
    auth,
    'iam.complete_recovery',
    hashToken(token),
    await hashPassword(password),
  );
  return changed?.email ?? null;
}

/** Demande le mot de passe actuel : une session volée ne suffit pas. Les autres sessions se ferment. */
export async function changePassword(
  auth: Database,
  session: Session,
  current: string,
  next: string,
): Promise<boolean> {
  const [credential] = await callAuthFunction(auth, 'iam.find_credential', session.email);
  if (!credential || !(await verifyPassword(credential.secret_hash, current))) return false;
  const changed = await callAuthFunction(
    auth,
    'iam.change_password',
    hashToken(session.token),
    credential.secret_hash,
    await hashPassword(next),
  );
  return changed.length === 1;
}
