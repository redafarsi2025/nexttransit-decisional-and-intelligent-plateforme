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

export function readConfig(env: NodeJS.ProcessEnv): ApiConfig {
  const required = (name: string): string => {
    const value = env[name];
    if (!value) throw new Error(`${name} est absente : lancer « pnpm db:init »`);
    return value;
  };
  const positive = (name: string): number => {
    const value = Number(required(name));
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name} doit être un entier positif`);
    return value;
  };
  return {
    appDatabaseUrl: required('DATABASE_URL_APP'),
    authDatabaseUrl: required('DATABASE_URL_AUTH'),
    valkeyUrl: required('VALKEY_URL'),
    webOrigin: new URL(required('WEB_ORIGIN')).origin,
    secondFactorKey: required('SECOND_FACTOR_KEY'),
    importLimits: { maxBytes: positive('IMPORT_MAX_BYTES'), maxRows: positive('IMPORT_MAX_ROWS') },
  };
}
