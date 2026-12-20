// Mots de passe et jetons. Un jeton part une fois vers la personne ; seule son empreinte est gardée.
import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

/** Minimum de l'OWASP pour Argon2id, l'algorithme par défaut de ce paquet ; la base refuse tout autre. */
const cost = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

/** Une lettre accentuée ou arabe peut s'écrire de deux façons selon le clavier : une seule est gardée. */
const normalize = (password: string) => password.normalize('NFKC');

export const hashPassword = (password: string): Promise<string> => hash(normalize(password), cost);
export const verifyPassword = (secretHash: string, password: string): Promise<boolean> =>
  verify(secretHash, normalize(password));

export const newToken = (): string => randomBytes(32).toString('base64url');
export const hashToken = (token: string): Buffer => createHash('sha256').update(token).digest();
