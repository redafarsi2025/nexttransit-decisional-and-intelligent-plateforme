import { isIP } from 'node:net';

export interface ApiConfig {
  /** Connexion de nt_app. */
  appDatabaseUrl: string;
  /** Connexion de nt_auth. */
  authDatabaseUrl: string;
  valkeyUrl: string;
  /** Adresse du site, seule origine permise pour une requête qui modifie. */
  webOrigin: string;
  /** Clé de chiffrement des secrets du second facteur : 32 octets en base64url. */
  secondFactorKey: string;
  /** Limites techniques d'un fichier importé, sans valeur par défaut dans le code : `.env` les donne. */
  importLimits: { maxBytes: number; maxRows: number };
  /** Liste explicite des relais de confiance autorisés à transmettre `X-Forwarded-For`. `false` par défaut. */
  trustProxy: string[] | false;
}

type Env = NodeJS.ProcessEnv;

function required(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} est absente : lancer « pnpm db:init »`);
  return value;
}

function positive(env: Env, name: string): number {
  const value = Number(required(env, name));
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name} doit être un entier positif`);
  return value;
}

function isValidProxyEntry(entry: string): boolean {
  const slash = entry.indexOf('/');
  if (slash === -1) return isIP(entry) !== 0;
  const address = entry.slice(0, slash);
  const rawPrefix = entry.slice(slash + 1);
  if (!/^\d+$/.test(rawPrefix)) return false;
  const family = isIP(address);
  if (family === 0) return false;
  const prefix = Number(rawPrefix);
  const maxPrefix = family === 4 ? 32 : 128;
  // Un masque /0 ferait confiance à tout Internet : refusé explicitement.
  return prefix >= 1 && prefix <= maxPrefix;
}

/**
 * Lit `TRUST_PROXY` (adresses IP ou blocs CIDR séparés par des virgules).
 * Refuse `true`, `*` et tout masque `/0` pour empêcher la falsification de `X-Forwarded-For`.
 *
 * Nommer l'adresse par laquelle l'API est jointe (celle du serveur Next quand il relaie `/api`), et tout relais
 * entre le premier et elle. Jamais un bloc qui contient des clients : leur en-tête inventé serait cru.
 * Next recopie l'en-tête reçu sans rien y ajouter : ce réglage n'est donc sûr que si un relais placé devant écrit
 * lui-même l'adresse, et si personne n'atteint Next ni l'API sans passer par lui.
 * Avec un relais nommé, Fastify croit aussi `X-Forwarded-Host` et `X-Forwarded-Proto` : ne jamais s'y fier ici.
 */
export function parseTrustProxy(value: string | undefined): string[] | false {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '') return false;
  const entries = trimmed.split(',').map((item) => item.trim());
  for (const entry of entries) {
    if (!entry || !isValidProxyEntry(entry)) {
      throw new Error(
        `TRUST_PROXY invalide (« ${entry} ») : donner des adresses IP ou CIDR valides séparés par des virgules (ni true, ni *, ni /0)`,
      );
    }
  }
  return entries;
}

export function readConfig(env: Env): ApiConfig {
  return {
    appDatabaseUrl: required(env, 'DATABASE_URL_APP'),
    authDatabaseUrl: required(env, 'DATABASE_URL_AUTH'),
    valkeyUrl: required(env, 'VALKEY_URL'),
    webOrigin: new URL(required(env, 'WEB_ORIGIN')).origin,
    secondFactorKey: required(env, 'SECOND_FACTOR_KEY'),
    importLimits: { maxBytes: positive(env, 'IMPORT_MAX_BYTES'), maxRows: positive(env, 'IMPORT_MAX_ROWS') },
    trustProxy: parseTrustProxy(env['TRUST_PROXY']),
  };
}

/** Où l'API écoute. Une adresse IP plutôt que « localhost », qui peut désigner ::1 sous Windows. */
export const readListenAddress = (env: Env) => ({ host: required(env, 'API_HOST'), port: positive(env, 'API_PORT') });
