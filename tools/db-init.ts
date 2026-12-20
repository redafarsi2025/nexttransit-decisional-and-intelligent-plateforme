// Prépare la base locale : mots de passe, services Docker, rôles, migrations. Peut être relancé.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { composeFile, composeProjects, foreignProjectFaults } from './compose.ts';
import { loginRoles, migrate, prepareDatabase, root, type LoginRole } from './database.ts';

const foreign = foreignProjectFaults(composeProjects(), root);
if (foreign.length > 0) {
  console.error(foreign.join('\n'));
  console.error('Rien n’a été modifié. Lancer « pnpm db:init » depuis ce dossier, ou y retirer d’abord le projet.');
  process.exit(1);
}

const envFile = join(root, '.env');
const variableOf = (role: LoginRole) => `DATABASE_URL_${role.slice(3).toUpperCase()}`;

if (existsSync(envFile)) {
  console.log('.env existe déjà : ses mots de passe sont conservés.');
} else {
  const password = () => randomBytes(24).toString('hex');
  const valkey = password();
  const lines = [
    '# Créé par « pnpm db:init » pour ce poste seulement. Ignoré par Git.',
    `POSTGRES_PASSWORD=${password()}`,
    `VALKEY_PASSWORD=${valkey}`,
    `VALKEY_URL=redis://:${valkey}@127.0.0.1:6392`,
    ...loginRoles.map(
      (role) => `${variableOf(role)}=postgresql://${role}:${password()}@127.0.0.1:5442/nexttransit`,
    ),
  ];
  writeFileSync(envFile, `${lines.join('\n')}\n`, { mode: 0o600 });
  console.log('.env créé avec des mots de passe neufs.');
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
const adminUrl = `postgresql://postgres:${required('POSTGRES_PASSWORD')}@127.0.0.1:5442/postgres`;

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
console.log('Base prête : PostgreSQL sur 127.0.0.1:5442, Valkey sur 127.0.0.1:6392.');
