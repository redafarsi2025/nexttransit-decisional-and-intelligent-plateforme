// Mots de passe et jetons. Un jeton part une fois vers la personne ; seule son empreinte est gardée.
import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { passwordCost } from './assumptions.js';

/** Une lettre accentuée ou arabe peut s'écrire de deux façons selon le clavier : une seule est gardée. */
const normalize = (password: string) => password.normalize('NFKC');

export const hashPassword = (password: string): Promise<string> => hash(normalize(password), passwordCost);
export const verifyPassword = (secretHash: string, password: string): Promise<boolean> =>
  verify(secretHash, normalize(password));

export const newToken = (): string => randomBytes(32).toString('base64url');
export const hashToken = (token: string): Buffer => createHash('sha256').update(token).digest();
