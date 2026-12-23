// Base du produit dans un conteneur neuf, pour les essais d'isolation.
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { GenericContainer, Wait } from 'testcontainers';
import {
  databaseUrl,
  imageOf,
  loginRoles,
  migrate,
  prepareDatabase,
  type LoginRole,
} from '../../tools/database.ts';

export interface ProductDatabase {
  /** Connexion réelle du rôle, ou du superutilisateur sans rôle. Fermée par `stop`. */
  connect: (role?: LoginRole | 'nt_definer') => Promise<pg.Client>;
  /** Adresse pour ouvrir la base comme le fait l'application. */
  urlOf: (role: LoginRole | 'postgres') => string;
  stop: () => Promise<void>;
}

export async function startProductDatabase(): Promise<ProductDatabase> {
  const password = randomBytes(12).toString('hex');
  const container = await new GenericContainer(imageOf('postgis/postgis'))
    .withEnvironment({ POSTGRES_PASSWORD: password })
    .withExposedPorts(5432)
    // Deux fois : l'image redémarre PostgreSQL après son initialisation.
    .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
    .start();
  const clients: pg.Client[] = [];
  const stop = async () => {
    await Promise.allSettled(clients.map((client) => client.end()));
    await container.stop();
  };
  try {
    const port = String(container.getMappedPort(5432));
    const adminUrl = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`;
    const passwords = Object.fromEntries(loginRoles.map((role) => [role, password])) as Record<
      LoginRole,
      string
    >;
    await prepareDatabase(adminUrl, passwords);
    await prepareDatabase(adminUrl, passwords); // relancer ne doit rien casser
    migrate(databaseUrl(adminUrl, 'nt_owner', password));
    const connect = async (role?: LoginRole | 'nt_definer') => {
      const url = new URL(databaseUrl(adminUrl));
      if (role) url.username = role;
      const client = new pg.Client({ connectionString: url.href });
      await client.connect();
      clients.push(client);
      return client;
    };
    return { connect, urlOf: (role) => databaseUrl(adminUrl, role, password), stop };
  } catch (error) {
    await stop(); // le conteneur s'arrête même si une migration échoue
    throw error;
  }
}
