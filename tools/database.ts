import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveBinary } from 'dbmate';
import pg from 'pg';
import { composeFile } from './compose.ts';

export const root = join(import.meta.dirname, '..');
export const databaseName = 'nexttransit';
export const loginRoles = [
  'nt_owner',
  'nt_app',
  'nt_worker',
  'nt_auth',
  'nt_publisher',
  'nt_backup',
] as const;
export type LoginRole = (typeof loginRoles)[number];

/** L'image figée d'un service, lue dans compose.yaml : une seule source pour le poste et les essais. */
export function imageOf(service: 'postgis/postgis' | 'valkey/valkey' | 'axllent/mailpit' | 'chrislusf/seaweedfs' | 'clamav/clamav'): string {
  const compose = readFileSync(composeFile(root), 'utf8');
  const image = new RegExp(`image: (${service}@sha256:[0-9a-f]{64})`).exec(compose)?.[1];
  if (!image) throw new Error(`Image ${service} introuvable ou non figée dans compose.yaml`);
  return image;
}

/** Exécute `work` avec une connexion, toujours refermée. */
export async function withClient<T>(
  url: string,
  work: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/**
 * Crée la base et les rôles, puis pose les mots de passe. Peut être relancé.
 * `adminUrl` désigne un superutilisateur sur la base `postgres`.
 */
export async function prepareDatabase(
  adminUrl: string,
  passwords: Record<LoginRole, string>,
): Promise<void> {
  await withClient(adminUrl, async (client) => {
    const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      databaseName,
    ]);
    // template0 : sans PostGIS, que l'image ajoute à sa propre base modèle.
    if (found.rowCount === 0) {
      await client.query(`CREATE DATABASE ${databaseName} TEMPLATE template0`);
    }
  });
  await withClient(databaseUrl(adminUrl), async (client) => {
    await client.query(readFileSync(join(root, 'database/roles.sql'), 'utf8'));
    for (const role of loginRoles) {
      await client.query(`ALTER ROLE ${role} PASSWORD ${client.escapeLiteral(passwords[role])}`);
    }
  });
}

/** La même adresse, sur la base du produit et, au besoin, avec un autre rôle. */
export function databaseUrl(adminUrl: string, role?: LoginRole | 'postgres', password?: string): string {
  const url = new URL(adminUrl);
  url.pathname = `/${databaseName}`;
  if (role) url.username = role;
  if (password) url.password = password;
  return url.href;
}

/** Applique, avec nt_owner, les migrations de tous les dossiers de database/migrations. */
export function migrate(ownerUrl: string): void {
  const migrations = join(root, 'database/migrations');
  const folders = readdirSync(migrations, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => ['--migrations-dir', join(migrations, entry.name)]);
  const url = new URL(ownerUrl);
  url.searchParams.set('sslmode', 'disable'); // réseau local du poste ou du conteneur d'essai
  execFileSync(resolveBinary(), [...folders, '--no-dump-schema', 'migrate'], {
    cwd: root,
    // Par l'environnement : une adresse en argument montrerait le mot de passe dans la liste des processus.
    env: { ...process.env, DATABASE_URL: url.href },
    stdio: 'inherit',
  });
}
