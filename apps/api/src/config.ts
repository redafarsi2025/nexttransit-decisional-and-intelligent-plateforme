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
}

export function readConfig(env: NodeJS.ProcessEnv): ApiConfig {
  const required = (name: string): string => {
    const value = env[name];
    if (!value) throw new Error(`${name} est absente : lancer « pnpm db:init »`);
    return value;
  };
  return {
    appDatabaseUrl: required('DATABASE_URL_APP'),
    authDatabaseUrl: required('DATABASE_URL_AUTH'),
    valkeyUrl: required('VALKEY_URL'),
    webOrigin: new URL(required('WEB_ORIGIN')).origin,
    secondFactorKey: required('SECOND_FACTOR_KEY'),
  };
}
