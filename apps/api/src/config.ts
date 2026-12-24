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

export function readConfig(env: Env): ApiConfig {
  return {
    appDatabaseUrl: required(env, 'DATABASE_URL_APP'),
    authDatabaseUrl: required(env, 'DATABASE_URL_AUTH'),
    valkeyUrl: required(env, 'VALKEY_URL'),
    webOrigin: new URL(required(env, 'WEB_ORIGIN')).origin,
    secondFactorKey: required(env, 'SECOND_FACTOR_KEY'),
    importLimits: { maxBytes: positive(env, 'IMPORT_MAX_BYTES'), maxRows: positive(env, 'IMPORT_MAX_ROWS') },
  };
}

/** Où l'API écoute. Une adresse IP plutôt que « localhost », qui peut désigner ::1 sous Windows. */
export const readListenAddress = (env: Env) => ({ host: required(env, 'API_HOST'), port: positive(env, 'API_PORT') });
