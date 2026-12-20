// Essai de données à deux clients sur une table modèle, puis preuve que l'essai voit une fuite.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { root } from '../../tools/database.ts';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { inTenant, tenantLeaks, type TenantTableCase } from './two-tenants.ts';

let database: ProductDatabase;
let owner: pg.Client;
const tenants = [randomUUID(), randomUUID()] as const;

beforeAll(async () => {
  database = await startProductDatabase();
  owner = await database.connect('nt_owner');
});

afterAll(async () => {
  // Absente si le démarrage a échoué ; il a alors déjà arrêté son conteneur.
  await (database as ProductDatabase | undefined)?.stop();
});

const expression = "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid";
const foreignKey = (table: string) => `FOREIGN KEY (tenant_id, parent_id) REFERENCES ${table} (tenant_id, id)`;

/** Crée pour de vrai une table modèle. Chaque option permet d'y glisser une faute. */
async function createTable(
  table: string,
  { policy = expression, reference = foreignKey(table), rights = 'SELECT, INSERT, UPDATE, DELETE' } = {},
): Promise<TenantTableCase> {
  await owner.query(`
    CREATE TABLE ${table} (
      id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id uuid NOT NULL, parent_id uuid, note text,
      UNIQUE (tenant_id, id), ${reference}
    );
    ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
    ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;
    CREATE POLICY tenant_isolation ON ${table} USING (${policy}) WITH CHECK (${policy});
    GRANT ${rights} ON ${table} TO nt_app, nt_worker;`);
  const add = async (client: pg.Client, tenantId: string, parentId: string | null) => {
    const id = randomUUID();
    const values = [id, tenantId, parentId];
    await client.query(`INSERT INTO ${table} (id, tenant_id, parent_id) VALUES ($1, $2, $3)`, values);
    return id;
  };
  return {
    table,
    operations: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    insert: (client, tenantId) => add(client, tenantId, null),
    insertChild: add,
  };
}

describe('essai à deux clients', () => {
  it('aucune fuite sur une table conforme, pour nt_app et nt_worker', async () => {
    const subject = await createTable('org.conforme');
    for (const role of ['nt_app', 'nt_worker'] as const) {
      expect(await tenantLeaks(owner, await database.connect(role), tenants, subject), role).toEqual([]);
    }
  });

  it('un rôle qui peut seulement ajouter et lire ne modifie ni ne supprime', async () => {
    const subject = await createTable('org.journal', { rights: 'SELECT, INSERT' });
    const leaks = (operations: TenantTableCase['operations']) =>
      database.connect('nt_app').then((app) => tenantLeaks(owner, app, tenants, { ...subject, operations }));
    expect(await leaks(['SELECT', 'INSERT'])).toEqual([]);
    expect(await leaks(['SELECT', 'INSERT', 'DELETE'])).toContain(
      'org.journal : DELETE de sa ligne : 1 attendu, 42501 obtenu',
    );
  });

  it('voit chaque fuite quand la politique laisse tout passer', async () => {
    const subject = await createTable('org.ouverte', { policy: 'true' });
    const leaks = await tenantLeaks(owner, await database.connect('nt_app'), tenants, subject);
    expect(leaks.map((leak) => leak.split(' : ')[1])).toEqual([
      'lecture sans contexte',
      'écriture sans contexte',
      "SELECT d'une ligne de l'autre client",
      "UPDATE d'une ligne de l'autre client",
      "DELETE d'une ligne de l'autre client",
      "lignes visibles d'un autre client",
      "INSERT pour l'autre client",
      "déplacement vers l'autre client",
      'lecture après une transaction terminée',
    ]);
  });

  it('voit une politique sans NULLIF : la lecture échoue après une transaction terminée', async () => {
    const policy = "tenant_id = current_setting('app.tenant_id', true)::uuid";
    const subject = await createTable('org.sans_nullif', { policy });
    expect(await tenantLeaks(owner, await database.connect('nt_app'), tenants, subject)).toEqual([
      'org.sans_nullif : lecture après une transaction terminée : 0 attendu, 22P02 obtenu',
    ]);
  });

  it("voit une clé étrangère qui atteint l'autre client", async () => {
    const reference = 'FOREIGN KEY (parent_id) REFERENCES org.cle_simple (id)';
    const subject = await createTable('org.cle_simple', { reference });
    expect(await tenantLeaks(owner, await database.connect('nt_app'), tenants, subject)).toEqual([
      "org.cle_simple : clé étrangère vers l'autre client : 23503 attendu, accepté obtenu",
    ]);
  });
});

describe('rattrapage de données dans une migration', () => {
  it('touche toutes les lignes avec la façon décrite dans database/README.md, et aucune sans elle', async () => {
    const subject = await createTable('org.exemple');
    for (const tenant of tenants) await inTenant(owner, tenant, () => subject.insert(owner, tenant));
    const naive = await owner.query("UPDATE org.exemple SET note = 'x' WHERE note IS NULL");
    expect(naive.rowCount).toBe(0);

    const readme = readFileSync(join(root, 'database/README.md'), 'utf8');
    const recipe = /```sql\n([^`]+)```/.exec(readme.replaceAll('\r\n', '\n'))?.[1];
    if (!recipe) throw new Error('Exemple SQL absent de database/README.md');
    await owner.query(`BEGIN; ${recipe}; COMMIT`); // dbmate ouvre la même transaction

    const admin = await database.connect();
    const { rows } = await admin.query(
      'SELECT count(*)::int AS total, count(note)::int AS filled FROM org.exemple',
    );
    expect(rows).toEqual([{ total: 2, filled: 2 }]);
    const { rows: state } = await admin.query(
      "SELECT relrowsecurity AND relforcerowsecurity AS forced FROM pg_class WHERE oid = 'org.exemple'::regclass",
    );
    expect(state).toEqual([{ forced: true }]);
  });
});
