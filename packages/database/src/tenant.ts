// La seule façon d'ouvrir une transaction d'un client (document maître, §30.2).
import { AccessDenied, RuleViolation, type TenantId, type UserId } from '@nexttransit/domain';
import { Kysely, PostgresDialect, sql, type RawBuilder, type Transaction } from 'kysely';
import pg from 'pg';
import type { Schema, TenantStatus } from './schema.js';

/**
 * Des connexions à la base, pour un seul rôle. Elle ne sait rien exécuter elle-même :
 * il faut `withTenant`, ou une fonction de connexion.
 */
export interface Database {
  close: () => Promise<void>;
}
export type TenantTransaction = Transaction<Schema>;

const connections = new WeakMap<Database, Kysely<Schema>>();

function connectionsOf(database: Database): Kysely<Schema> {
  const found = connections.get(database);
  if (!found) throw new Error("Base inconnue : l'ouvrir avec openDatabase");
  return found;
}

export function openDatabase(
  url: string,
  options: { maxConnections: number; onError: (error: Error) => void },
): Database {
  const pool = new pg.Pool({ connectionString: url, max: options.maxConnections });
  // Sans cet abonnement, la coupure d'une connexion au repos arrêterait le processus.
  pool.on('error', options.onError);
  const kysely = new Kysely<Schema>({ dialect: new PostgresDialect({ pool }) });
  const database: Database = { close: () => kysely.destroy() };
  connections.set(database, kysely);
  return database;
}

/** Le client de la transaction, pour remplir `tenant_id` sans le recevoir de l'appelant. */
export const activeTenant: RawBuilder<TenantId> = sql`current_setting('app.tenant_id')::uuid`;

/**
 * Met les changements d'accès et d'organisation d'un client l'un après l'autre. À appeler avant de vérifier
 * un droit : sinon, celui qui vient de le perdre s'en servirait dans une transaction ouverte au même moment.
 */
export async function lockTenant(transaction: TenantTransaction): Promise<void> {
  await transaction.selectFrom('iam.tenant').select('id').forNoKeyUpdate().execute();
}

/** Le message de PostgreSQL cite les valeurs refusées : seul le nom de la règle, ou le code d'erreur, sort. */
function withoutData(error: unknown): unknown {
  if (!(error instanceof pg.DatabaseError)) return error;
  if (error.code?.startsWith('22')) return new RuleViolation(error.code); // valeur mal formée
  if (!error.code?.startsWith('23')) return error;
  // Clé étrangère : l'objet visé n'existe pas chez ce client. Même réponse que pour un accès interdit.
  if (error.code === '23503') return new AccessDenied();
  return new RuleViolation(error.constraint ?? [error.table, error.column].join('.'));
}

/**
 * Exécute `work` pour un client, dans une transaction. Le client vient de l'accès vérifié ou de la tâche
 * vérifiée, jamais d'une requête. Le contexte s'éteint avec la transaction : la connexion revient nue.
 */
export async function withTenant<T>(
  database: Database,
  tenantId: TenantId,
  work: (transaction: TenantTransaction) => Promise<T>,
): Promise<T> {
  const transaction = connectionsOf(database)
    .transaction()
    // Écrit en clair : le verrou de iam.keep_tenant_admin compte sur ce niveau.
    .setIsolationLevel('read committed');
  try {
    return await transaction.execute(async (open) => {
      await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(open);
      return work(open);
    });
  } catch (error) {
    throw withoutData(error);
  }
}

/** Fonctions étroites de nt_auth, seules utilisables avant que le client soit connu. */
export interface AuthFunctions {
  'iam.list_memberships': {
    parameters: [userId: UserId];
    row: {
      tenant_id: TenantId;
      tenant_name: string;
      tenant_status: TenantStatus;
      membership_status: 'ACTIVE' | 'SUSPENDED';
    };
  };
  'iam.resolve_access': {
    parameters: [userId: UserId, tenantId: TenantId];
    row: { kind: 'MEMBER' | 'SUPPORT'; membership_id: string | null };
  };
}

export async function callAuthFunction<Name extends keyof AuthFunctions>(
  database: Database,
  name: Name,
  ...parameters: AuthFunctions[Name]['parameters']
): Promise<AuthFunctions[Name]['row'][]> {
  const call = sql<AuthFunctions[Name]['row']>`SELECT * FROM ${sql.table(name)}(${sql.join(parameters)})`;
  return (await call.execute(connectionsOf(database))).rows;
}
