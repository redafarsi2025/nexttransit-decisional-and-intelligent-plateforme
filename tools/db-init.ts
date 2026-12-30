// Prépare la base locale : mots de passe, services Docker, rôles, migrations. Peut être relancé.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { composeFile, composeProjects, foreignProjectFaults } from './compose.ts';
import { loginRoles, migrate, prepareDatabase, root, type LoginRole } from './database.ts';

const foreign = foreignProjectFaults(composeProjects(), root);
if (foreign.length > 0) {
  console.error(foreign.join('\n'));
  console.error('Rien n’a été modifié. Lancer « pnpm db:init » depuis ce dossier, ou y retirer d’abord le projet.');
  process.exit(1);
}

/** Adresses du poste : les seules écrites dans le dépôt, avec les ports de infra/compose/compose.yaml. */
const addresses = JSON.parse(readFileSync(join(root, 'infra/local-addresses.json'), 'utf8')) as Record<
  'web' | 'api' | 'smtp' | 'mailbox' | 'postgres' | 'valkey' | 'files' | 'antivirus' | 'flespi',
  string
>;
const api = new URL(addresses.api);

const envFile = join(root, '.env');
const variableOf = (role: LoginRole) => `DATABASE_URL_${role.slice(3).toUpperCase()}`;

// Réglages du poste, sans secret. Les e-mails restent dans la boîte d'essai locale.
const localSettings = {
  WEB_ORIGIN: addresses.web,
  API_HOST: api.hostname,
  API_PORT: api.port,
  SMTP_URL: addresses.smtp,
  MAIL_FROM: 'ne-pas-repondre@nexttransit.invalid',
  // Limites techniques d'un fichier importé, pour le poste : HYPOTHÈSE, à fixer par Redha pour la production.
  IMPORT_MAX_BYTES: '5242880',
  IMPORT_MAX_ROWS: '10000',
  FILES_URL: addresses.files,
  ANTIVIRUS_ADDRESS: addresses.antivirus,
  // Le jeton, lui, se saisit par « pnpm gps token » ; sans jeton, Flespi n'est jamais appelée.
  FLESPI_URL: addresses.flespi,
  // Traccar local, isolé : son REST est lié à 127.0.0.1 et son push reste désactivé tant que l'API n'est pas joignable.
  TRACCAR_URL: 'http://127.0.0.1:8182',
  TRACCAR_FORWARD_URL: '',
};

if (existsSync(envFile)) {
  console.log('.env existe déjà : ses mots de passe sont conservés.');
} else {
  const password = () => randomBytes(24).toString('hex');
  const valkey = password();
  const lines = [
    '# Créé par « pnpm db:init » pour ce poste seulement. Ignoré par Git.',
    `POSTGRES_PASSWORD=${password()}`,
    `VALKEY_PASSWORD=${valkey}`,
    `VALKEY_URL=redis://:${valkey}@${addresses.valkey}`,
    ...loginRoles.map(
      (role) => `${variableOf(role)}=postgresql://${role}:${password()}@${addresses.postgres}/nexttransit`,
    ),
  ];
  writeFileSync(envFile, `${lines.join('\n')}\n`, { mode: 0o600 });
  console.log('.env créé avec des mots de passe neufs.');
}
const present = parseEnv(readFileSync(envFile, 'utf8'));
for (const [name, value] of Object.entries(localSettings)) {
  if (present[name] === undefined) appendFileSync(envFile, `${name}=${value}\n`);
}
// Ajoutées à un .env plus ancien qu'elles. Changer la clé du second facteur rend illisibles les facteurs existants ;
// changer celle des liens ferme seulement les liens en cours.
const laterSecrets = {
  SECOND_FACTOR_KEY: () => randomBytes(32).toString('base64url'),
  FILES_ACCESS_KEY: () => randomBytes(10).toString('hex'),
  FILES_SECRET_KEY: () => randomBytes(24).toString('hex'),
  FILE_LINK_KEY: () => randomBytes(32).toString('base64url'),
  TRACCAR_FORWARD_TOKEN: () => randomBytes(32).toString('base64url'),
  TRACCAR_DB_PASSWORD: () => randomBytes(32).toString('hex'),
};
for (const [name, make] of Object.entries(laterSecrets)) {
  if (present[name] === undefined) appendFileSync(envFile, `${name}=${make()}\n`);
}
process.loadEnvFile(envFile);

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} manque dans .env`);
  return value;
};

execFileSync(
  'docker',
  ['compose', '--env-file', envFile, '-f', composeFile(root), 'up', '-d', '--wait'],
  { stdio: 'inherit' },
);

const passwords = Object.fromEntries(
  loginRoles.map((role) => [role, new URL(required(variableOf(role))).password]),
) as Record<LoginRole, string>;
const adminUrl = `postgresql://postgres:${required('POSTGRES_PASSWORD')}@${addresses.postgres}/postgres`;

try {
  await prepareDatabase(adminUrl, passwords);
} catch (error) {
  // 28P01 : mot de passe refusé. Le volume date d'un ancien .env.
  if ((error as { code?: string }).code === '28P01') {
    throw new Error(
      'La base existe avec un autre mot de passe. Remettre l’ancien .env, ou supprimer le volume nexttransit_postgres si ses données ne servent plus.',
      { cause: error },
    );
  }
  throw error;
}
migrate(required('DATABASE_URL_OWNER'));
console.log(`Base prête : PostgreSQL sur ${addresses.postgres}, Valkey sur ${addresses.valkey}, e-mails sur ${addresses.mailbox}.`);
