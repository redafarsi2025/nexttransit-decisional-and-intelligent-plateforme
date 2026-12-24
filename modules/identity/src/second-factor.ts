// Second facteur : TOTP (RFC 6238) et codes de secours. Connexion de nt_auth, par les fonctions étroites seulement.
// Le secret est chiffré ici, avec une clé que la base ne connaît pas.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { callAuthFunction, type Database } from '@nexttransit/database';
import { productName, type UserId } from '@nexttransit/domain';
import type { Session } from './accounts.js';
import { durations, secondFactor } from './assumptions.js';
import { hashToken, newToken, verifyPassword } from './secrets.js';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Base32 sans remplissage (RFC 4648), la forme que lisent les applications d'authentification. */
export function toBase32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let text = '';
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      text += alphabet[(value >>> (bits - 5)) & 31] ?? '';
      bits -= 5;
    }
  }
  if (bits > 0) text += alphabet[(value << (5 - bits)) & 31] ?? '';
  return text;
}

/** L'inverse de `toBase32` ; `null` pour un texte qui n'en est pas. */
export function fromBase32(text: string): Buffer | null {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const character of text) {
    const index = alphabet.indexOf(character);
    if (index === -1) return null;
    value = ((value << 5) | index) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** Le code à `digits` chiffres d'un compteur (RFC 4226, HMAC-SHA1). */
export function hotp(secret: Buffer, counter: number, digits: number = secondFactor.digits): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', secret).update(message).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 0xf;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, '0');
}

/** La période de 30 secondes d'un instant, en millisecondes. */
export const stepAt = (time: number): number => Math.floor(time / 1000 / secondFactor.period);

/**
 * La période d'un code juste, dans la fenêtre permise ; `null` sinon. Toutes les périodes sont comparées,
 * à durée constante : le temps de réponse ne dit pas laquelle était juste.
 */
export function matchCode(secret: Buffer, code: string, now: number = Date.now()): number | null {
  if (!new RegExp(`^\\d{${String(secondFactor.digits)}}$`).test(code)) return null;
  const current = stepAt(now);
  let found: number | null = null;
  for (let offset = -secondFactor.window; offset <= secondFactor.window; offset++) {
    const step = current + offset;
    if (timingSafeEqual(Buffer.from(hotp(secret, step)), Buffer.from(code))) found = step;
  }
  return found;
}

declare const keyBrand: unique symbol;
/** Clé de chiffrement des secrets, lue une fois dans l'environnement. */
export interface SecondFactorKey {
  readonly [keyBrand]: true;
  seal: (userId: UserId, secret: Buffer) => Buffer;
  /** `null` : autre clé, autre personne ou donnée altérée. */
  open: (userId: UserId, sealed: Buffer) => Buffer | null;
}

const keyVersion = 1;
/** Les données associées lient le secret à une personne : recopié sur un autre compte, il ne s'ouvre pas. */
const boundTo = (userId: UserId) => Buffer.from(`nexttransit:second-factor:v${String(keyVersion)}:${userId}`);

/** 32 octets en base64url. Toute autre valeur arrête le démarrage. */
export function secondFactorKey(encoded: string): SecondFactorKey {
  const key = Buffer.from(encoded, 'base64url');
  if (key.length !== 32 || key.toString('base64url') !== encoded) {
    throw new Error('SECOND_FACTOR_KEY : 32 octets en base64url attendus');
  }
  return {
    seal: (userId, secret) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(boundTo(userId));
      const sealed = Buffer.concat([cipher.update(secret), cipher.final()]);
      return Buffer.concat([Buffer.from([keyVersion]), iv, cipher.getAuthTag(), sealed]);
    },
    open: (userId, sealed) => {
      if (sealed[0] !== keyVersion || sealed.length < 30) return null;
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(1, 13)).setAAD(boundTo(userId));
        decipher.setAuthTag(sealed.subarray(13, 29));
        return Buffer.concat([decipher.update(sealed.subarray(29)), decipher.final()]);
      } catch {
        return null;
      }
    },
  } as SecondFactorKey;
}

/** 80 bits par code, en base32, par groupes de quatre. Seule l'empreinte est gardée. */
export function newRecoveryCodes(): string[] {
  return Array.from({ length: secondFactor.recoveryCodes }, () =>
    (toBase32(randomBytes(10)).match(/.{4}/g) ?? []).join('-'),
  );
}
const hashRecoveryCode = (normalized: string) => createHash('sha256').update(normalized).digest();

type Code = { step: number; codeHash: null } | { step: null; codeHash: Buffer };
/** Un code à 6 chiffres ou un code de secours, tel que saisi : espaces, tirets et minuscules permis. */
function readCode(secret: Buffer, input: string): Code | null {
  const compact = input.replace(/[\s-]/g, '').toUpperCase();
  if (/^[A-Z2-7]{16}$/.test(compact)) return { step: null, codeHash: hashRecoveryCode(compact) };
  const step = matchCode(secret, compact);
  return step === null ? null : { step, codeHash: null };
}

/** Le secret et la personne d'une session, si elle a un facteur. */
async function factorOf(auth: Database, key: SecondFactorKey, token: string) {
  const [factor] = await callAuthFunction(auth, 'iam.read_second_factor', hashToken(token));
  if (!factor) return null;
  const secret = key.open(factor.user_id, factor.secret_encrypted);
  return secret && { ...factor, secret };
}

/** Le mot de passe de la personne de la session, vérifié ; rend son empreinte. */
async function checkedPassword(auth: Database, session: Session, password: string): Promise<string | null> {
  const [credential] = await callAuthFunction(auth, 'iam.find_credential', session.email);
  if (!credential || credential.user_id !== session.userId) return null;
  return (await verifyPassword(credential.secret_hash, password)) ? credential.secret_hash : null;
}

export interface SecondFactorSetup {
  /** La clé à saisir dans l'application, en base32. */
  secret: string;
  /** Le lien `otpauth://` qui l'ouvre sur un téléphone. */
  uri: string;
}

/** Pose un nouveau secret, à confirmer par un code. `null` : un facteur est déjà actif. */
export async function startSecondFactor(
  auth: Database,
  key: SecondFactorKey,
  session: Session,
): Promise<SecondFactorSetup | null> {
  const secret = randomBytes(secondFactor.secretBytes);
  const sealed = key.seal(session.userId, secret);
  const [started] = await callAuthFunction(auth, 'iam.start_second_factor', hashToken(session.token), sealed);
  if (!started) return null;
  const { digits, period } = secondFactor;
  const encoded = toBase32(secret);
  const label = encodeURIComponent(`${productName}:${session.email}`);
  const query = new URLSearchParams({
    secret: encoded,
    issuer: productName,
    algorithm: 'SHA1',
    digits: String(digits),
    period: String(period),
  });
  return { secret: encoded, uri: `otpauth://totp/${label}?${query.toString()}` };
}

/**
 * Confirme le secret posé, avec le mot de passe et un code à 6 chiffres. Rend les codes de secours, à montrer
 * une seule fois, l'adresse à prévenir et le nouveau jeton de la session. `null` pour tout refus.
 */
export async function confirmSecondFactor(
  auth: Database,
  key: SecondFactorKey,
  session: Session,
  password: string,
  code: string,
): Promise<{ recoveryCodes: string[]; email: string; token: string } | null> {
  const passwordHash = await checkedPassword(auth, session, password);
  const factor = await factorOf(auth, key, session.token);
  if (!passwordHash || !factor || factor.confirmed || factor.pending) return null;
  const step = matchCode(factor.secret, code.replace(/\s/g, ''));
  if (step === null) return null;
  const recoveryCodes = newRecoveryCodes();
  const token = newToken();
  const [confirmed] = await callAuthFunction(
    auth,
    'iam.confirm_second_factor',
    hashToken(session.token),
    hashToken(token),
    passwordHash,
    factor.secret_encrypted,
    step,
    recoveryCodes.map((one) => hashRecoveryCode(one.replaceAll('-', ''))),
  );
  return confirmed ? { recoveryCodes, email: confirmed.email, token } : null;
}

/** La personne d'une session qui attend son code, pour compter ses tentatives. */
export async function findPendingLogin(auth: Database, token: string): Promise<UserId | null> {
  const [factor] = await callAuthFunction(auth, 'iam.read_second_factor', hashToken(token));
  return factor?.pending && factor.confirmed ? factor.user_id : null;
}

/**
 * Termine une connexion qui attend son code. Rend le nouveau jeton de la session : l'ancien ne vaut plus rien.
 * `null` pour tout refus.
 */
export async function completeLogin(
  auth: Database,
  key: SecondFactorKey,
  token: string,
  code: string,
): Promise<string | null> {
  const factor = await factorOf(auth, key, token);
  if (!factor?.pending) return null;
  const read = readCode(factor.secret, code);
  if (!read) return null;
  const next = newToken();
  const [verified] = await callAuthFunction(
    auth,
    'iam.verify_second_factor',
    hashToken(token),
    hashToken(next),
    factor.secret_encrypted,
    read.step,
    read.codeHash,
    durations.sessionLifetime,
  );
  return verified ? next : null;
}

/** Retire le facteur, avec le mot de passe et un code. Rend l'adresse à prévenir ; `null` pour tout refus. */
export async function removeSecondFactor(
  auth: Database,
  key: SecondFactorKey,
  session: Session,
  password: string,
  code: string,
): Promise<string | null> {
  const passwordHash = await checkedPassword(auth, session, password);
  const factor = await factorOf(auth, key, session.token);
  if (!passwordHash || !factor?.confirmed) return null;
  const read = readCode(factor.secret, code);
  if (!read) return null;
  const [removed] = await callAuthFunction(
    auth,
    'iam.remove_second_factor',
    hashToken(session.token),
    passwordHash,
    factor.secret_encrypted,
    read.step,
    read.codeHash,
  );
  return removed?.email ?? null;
}
