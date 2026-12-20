// Essai de données à deux clients, à reprendre pour chaque table d'un client.
import pg from 'pg';

export type Operation = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE';

export interface TenantTableCase {
  /** « schéma.table » */
  table: string;
  /** Ce que le rôle doit pouvoir faire sur les lignes de son client ; le reste doit lui être refusé. */
  operations: Operation[];
  /** Une colonne que le rôle peut modifier. */
  updatable?: string;
  /** Insère une ligne pour ce client et rend son `id`. */
  insert: (client: pg.Client, tenantId: string) => Promise<string>;
  /** Insère pour ce client une ligne qui vise `parentId` ; à donner si la table vise une table d'un client. */
  insertChild?: (client: pg.Client, tenantId: string, parentId: string) => Promise<unknown>;
  /** Insère la ligne visée par `insertChild`. Par défaut, une ligne de la table elle-même. */
  insertParent?: (client: pg.Client, tenantId: string) => Promise<string>;
}

async function transaction<T>(
  client: pg.Client,
  tenantId: string | undefined,
  end: 'COMMIT' | 'ROLLBACK',
  work: () => Promise<T>,
): Promise<T> {
  await client.query('BEGIN');
  try {
    if (tenantId) await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const result = await work();
    await client.query(end);
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

/** Exécute `work` pour un client, comme l'application : le contexte ne vaut que pour la transaction. */
export const inTenant = <T>(client: pg.Client, tenantId: string, work: () => Promise<T>) =>
  transaction(client, tenantId, 'COMMIT', work);

/**
 * Essaie de franchir la limite entre les clients `a` et `b`, et rend ce qui ne va pas. Liste vide : conforme.
 * `owner` est une connexion de nt_owner, qui prépare les lignes. `role` est une connexion neuve du rôle essayé.
 */
export async function tenantLeaks(
  owner: pg.Client,
  role: pg.Client,
  [a, b]: readonly [string, string],
  subject: TenantTableCase,
): Promise<string[]> {
  const { table, insert } = subject;
  const faults: string[] = [];
  const rowOfA = await inTenant(owner, a, () => insert(owner, a));
  const rowOfB = await inTenant(owner, b, () => insert(owner, b));

  /** Nombre de lignes touchées, ou code d'erreur de PostgreSQL. Rien n'est gardé. */
  const attempt = async (tenantId: string | undefined, work: () => Promise<unknown>) => {
    try {
      return await transaction(role, tenantId, 'ROLLBACK', work);
    } catch (error) {
      if (error instanceof pg.DatabaseError) return error.code;
      throw error;
    }
  };
  const count = async (sql: string, values: string[] = []) => (await role.query(sql, values)).rowCount;
  const expectResult = (label: string, expected: unknown, result: unknown) => {
    if (result !== expected) {
      faults.push(`${table} : ${label} : ${String(expected)} attendu, ${String(result)} obtenu`);
    }
  };

  const column = subject.updatable ?? 'tenant_id';
  const sql = {
    SELECT: `SELECT id FROM ${table} WHERE id = $1`,
    UPDATE: `UPDATE ${table} SET ${column} = ${column} WHERE id = $1`,
    DELETE: `DELETE FROM ${table} WHERE id = $1`,
  };
  const refused = '42501'; // droit absent, ou ligne refusée par la politique
  const can = (operation: Operation) => subject.operations.includes(operation);
  const readsNothing = can('SELECT') ? 0 : refused;

  // Connexion neuve : aucun client n'a encore été posé.
  expectResult('lecture sans contexte', readsNothing, await attempt(undefined, () => count(`SELECT id FROM ${table}`)));
  expectResult('écriture sans contexte', refused, await attempt(undefined, () => insert(role, a)));

  for (const operation of ['SELECT', 'UPDATE', 'DELETE'] as const) {
    const run = (row: string) => attempt(a, () => count(sql[operation], [row]));
    expectResult(`${operation} de sa ligne`, can(operation) ? 1 : refused, await run(rowOfA));
    expectResult(`${operation} d'une ligne de l'autre client`, can(operation) ? 0 : refused, await run(rowOfB));
  }
  if (can('SELECT')) {
    const foreign = `SELECT id FROM ${table} WHERE tenant_id IS DISTINCT FROM $1`;
    expectResult("lignes visibles d'un autre client", 0, await attempt(a, () => count(foreign, [a])));
  }
  const insertFor = (tenantId: string) => attempt(a, async () => {
      await insert(role, tenantId);
    });
  expectResult('INSERT pour son client', can('INSERT') ? undefined : refused, await insertFor(a));
  expectResult("INSERT pour l'autre client", refused, await insertFor(b));
  const move = `UPDATE ${table} SET tenant_id = $2 WHERE id = $1`;
  expectResult("déplacement vers l'autre client", refused, await attempt(a, () => count(move, [rowOfA, b])));

  const { insertChild, insertParent = insert } = subject;
  if (insertChild) {
    // Avec nt_owner, qui a tous les droits : seule la clé étrangère peut refuser.
    const child = async (parentId: string) => {
      try {
        await transaction(owner, a, 'ROLLBACK', () => insertChild(owner, a, parentId));
        return 'accepté';
      } catch (error) {
        if (error instanceof pg.DatabaseError) return error.code;
        throw error;
      }
    };
    const parentOfA = await inTenant(owner, a, () => insertParent(owner, a));
    const parentOfB = await inTenant(owner, b, () => insertParent(owner, b));
    expectResult('clé étrangère vers son client', 'accepté', await child(parentOfA));
    expectResult("clé étrangère vers l'autre client", '23503', await child(parentOfB));
  }

  // PostgreSQL garde une valeur vide sur la connexion après une transaction terminée.
  await inTenant(role, a, () => role.query('SELECT 1'));
  expectResult(
    'lecture après une transaction terminée',
    readsNothing,
    await attempt(undefined, () => count(`SELECT id FROM ${table}`)),
  );
  return faults;
}
