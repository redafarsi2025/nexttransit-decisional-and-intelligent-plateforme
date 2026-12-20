// Contrôle d'isolation sur une base neuve, puis preuve que chaque règle refuse une faute.
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  isolationFaults,
  readDeclaration,
  type IsolationDeclaration,
} from '../../tools/checks/isolation.ts';
import {
  databaseUrl,
  imageOf,
  loginRoles,
  migrate,
  prepareDatabase,
  root,
  type LoginRole,
} from '../../tools/database.ts';

const password = randomBytes(12).toString('hex');
const declaration = readDeclaration(root);
let container: StartedTestContainer;
/** Rempli au fur et à mesure : le conteneur s'arrête même si une migration échoue. */
const cleanups: (() => Promise<unknown>)[] = [];
let adminUrl: string;
let admin: pg.Client;
/** Fautes de la base elle-même : signalées une fois, par le premier essai, et pas par tous les suivants. */
let productFaults: string[];

beforeAll(async () => {
  container = await new GenericContainer(imageOf('postgis/postgis'))
    .withEnvironment({ POSTGRES_PASSWORD: password })
    .withExposedPorts(5432)
    // Deux fois : l'image redémarre PostgreSQL après son initialisation.
    .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
    .start();
  cleanups.push(() => container.stop());
  adminUrl = `postgresql://postgres:${password}@127.0.0.1:${String(container.getMappedPort(5432))}/postgres`;
  const passwords = Object.fromEntries(loginRoles.map((role) => [role, password])) as Record<
    LoginRole,
    string
  >;
  await prepareDatabase(adminUrl, passwords);
  await prepareDatabase(adminUrl, passwords); // relancer ne doit rien casser
  migrate(databaseUrl(adminUrl, 'nt_owner', password));
  admin = new pg.Client({ connectionString: databaseUrl(adminUrl) });
  await admin.connect();
  cleanups.push(() => admin.end());
  productFaults = await isolationFaults(admin, declaration);
});

afterAll(async () => {
  for (const close of cleanups.reverse()) await close();
});

const expression = "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid";
const policy = (table: string) =>
  `CREATE POLICY tenant_isolation ON ${table} USING (${expression}) WITH CHECK (${expression});`;
const columns = 'id uuid NOT NULL DEFAULT uuidv7(), tenant_id uuid NOT NULL';
const secure = (table: string) =>
  `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY; ALTER TABLE ${table} FORCE ROW LEVEL SECURITY; ${policy(table)}`;
const good = (table: string, extra = '') =>
  `CREATE TABLE ${table} (${columns}, UNIQUE (tenant_id, id)${extra}); ${secure(table)}`;
const definer = (options: string) =>
  `CREATE FUNCTION iam.essai(p uuid) RETURNS uuid LANGUAGE sql SECURITY DEFINER ${options} AS 'SELECT p';`;
const giveToDefiner = `GRANT CREATE ON SCHEMA iam TO nt_definer;
  ALTER FUNCTION iam.essai(uuid) OWNER TO nt_definer;
  REVOKE CREATE ON SCHEMA iam FROM nt_definer;`;

const tenantTable: Partial<IsolationDeclaration> = { tables: { 'org.essai': 'TENANT_SCOPED' } };

/** Applique le SQL avec nt_owner dans une transaction annulée, et rend les fautes trouvées. */
async function faultsAfter(
  sql: string,
  extra: Partial<IsolationDeclaration> = {},
): Promise<string[]> {
  await admin.query('BEGIN');
  try {
    await admin.query(`SET LOCAL ROLE nt_owner; ${sql}; RESET ROLE`);
    const faults = await isolationFaults(admin, {
      tables: { ...declaration.tables, ...extra.tables },
      definerFunctions: [...declaration.definerFunctions, ...(extra.definerFunctions ?? [])],
    });
    return faults.filter((fault) => !productFaults.includes(fault));
  } finally {
    await admin.query('ROLLBACK');
  }
}

it('la base du produit respecte toutes les règles', () => {
  expect(productFaults).toEqual([]);
});

describe('tables', () => {
  it('accepte une table conforme', async () => {
    expect(await faultsAfter(good('org.essai'), tenantTable)).toEqual([]);
  });

  const base = `CREATE TABLE org.essai (${columns}, UNIQUE (tenant_id, id));`;
  const rls = 'ALTER TABLE org.essai ENABLE ROW LEVEL SECURITY;';
  const force = 'ALTER TABLE org.essai FORCE ROW LEVEL SECURITY;';
  const withPolicy = (text: string) => `${base} ${rls} ${force} CREATE POLICY p ON org.essai ${text};`;
  const both = `USING (${expression}) WITH CHECK (${expression})`;

  it.each([
    [
      'tenant_id facultatif',
      `CREATE TABLE org.essai (id uuid NOT NULL, tenant_id uuid, UNIQUE (tenant_id, id)); ${secure('org.essai')}`,
      'tenant_id doit être uuid NOT NULL',
    ],
    ['RLS non activée', `${base} ${force} ${policy('org.essai')}`, 'RLS non activée'],
    ['RLS non forcée', `${base} ${rls} ${policy('org.essai')}`, 'RLS non forcée'],
    ['aucune politique', `${base} ${rls} ${force}`, 'une seule politique attendue, 0'],
    [
      'deux politiques',
      `${good('org.essai')} CREATE POLICY ouverte ON org.essai USING (true) WITH CHECK (true);`,
      'une seule politique attendue, 2',
    ],
    ['politique restrictive', withPolicy(`AS RESTRICTIVE ${both}`), 'politique non permissive'],
    ['politique pour une commande', withPolicy(`FOR UPDATE ${both}`), 'politique limitée à une commande'],
    ['politique pour un rôle', withPolicy(`TO nt_app ${both}`), 'politique limitée à certains rôles'],
    ['lecture ouverte', withPolicy(`USING (true) WITH CHECK (${expression})`), 'expression de lecture'],
    ['écriture ouverte', withPolicy(`USING (${expression}) WITH CHECK (true)`), "expression d'écriture"],
    [
      'expression sans NULLIF',
      withPolicy(
        `USING (tenant_id = current_setting('app.tenant_id', true)::uuid) WITH CHECK (${expression})`,
      ),
      'expression de lecture',
    ],
    [
      'UNIQUE (tenant_id, id) absent',
      `CREATE TABLE org.essai (${columns}, UNIQUE (id)); ${secure('org.essai')}`,
      'UNIQUE (tenant_id, id) absent',
    ],
    [
      'unicité partielle',
      `CREATE TABLE org.essai (${columns}); ${secure('org.essai')}
       CREATE UNIQUE INDEX ON org.essai (tenant_id, id) WHERE id IS NOT NULL;`,
      'UNIQUE (tenant_id, id) absent',
    ],
  ])('refuse : %s', async (_case, sql, fault) => {
    const faults = await faultsAfter(sql, tenantTable);
    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain(fault);
  });

  it('refuse une fonction homonyme de current_setting dans un schéma du produit', async () => {
    const faults = await faultsAfter(
      `CREATE FUNCTION org.current_setting(text, boolean) RETURNS text LANGUAGE sql AS 'SELECT NULL::text';
       ${base} ${rls} ${force}
       SET LOCAL search_path = org, pg_catalog;
       ${policy('org.essai')}`,
      tenantTable,
    );
    expect(faults).toHaveLength(2);
  });

  it('refuse une table non déclarée, une portée fausse et une déclaration périmée', async () => {
    const undeclared = await faultsAfter(good('org.essai'));
    expect(undeclared).toEqual(['org.essai : table non déclarée dans database/isolation.json']);
    const global = await faultsAfter(good('org.essai'), { tables: { 'org.essai': 'GLOBAL_CATALOG' } });
    expect(global).toEqual(['org.essai : porte tenant_id mais est déclarée GLOBAL_CATALOG']);
    const unknown = await faultsAfter(good('org.essai'), { tables: { 'org.essai': 'GLOBAL' } });
    expect(unknown).toEqual(['org.essai : portée inconnue : GLOBAL']);
    const stale = await faultsAfter('SELECT 1', tenantTable);
    expect(stale).toEqual(['org.essai : déclarée mais absente de la base']);
  });

  it("refuse une table qui appartient à un rôle de l'application", async () => {
    const faults = await faultsAfter(
      `${good('org.essai')} RESET ROLE; ALTER TABLE org.essai OWNER TO nt_app`,
      tenantTable,
    );
    expect(faults).toEqual(['org.essai : appartient à nt_app, pas à nt_owner']);
  });
});

describe('clés étrangères', () => {
  const twoTables: Partial<IsolationDeclaration> = {
    tables: { 'org.parent': 'TENANT_SCOPED', 'org.essai': 'TENANT_SCOPED' },
  };
  const parent = `${good('org.parent')} ALTER TABLE org.parent ADD UNIQUE (id), ADD UNIQUE (id, tenant_id);`;

  it('accepte une clé composite', async () => {
    const child = good('org.essai', ', parent_id uuid, FOREIGN KEY (tenant_id, parent_id) REFERENCES org.parent (tenant_id, id)');
    expect(await faultsAfter(`${parent} ${child}`, twoTables)).toEqual([]);
  });

  it.each([
    ['simple', ', parent_id uuid CONSTRAINT essai_fk REFERENCES org.parent (id)'],
    [
      'composite croisée',
      ', parent_id uuid, CONSTRAINT essai_fk FOREIGN KEY (tenant_id, parent_id) REFERENCES org.parent (id, tenant_id)',
    ],
  ])('refuse une clé %s', async (_case, extra) => {
    expect(await faultsAfter(`${parent} ${good('org.essai', extra)}`, twoTables)).toEqual([
      'org.essai : la clé essai_fk vers org.parent ne porte pas tenant_id',
    ]);
  });
});

describe('fonctions SECURITY DEFINER', () => {
  const listed = { definerFunctions: ['iam.essai(p uuid)'] };
  const safe = definer("SET search_path = ''");

  it('accepte une fonction étroite conforme', async () => {
    expect(await faultsAfter(`${safe} ${giveToDefiner}`, listed)).toEqual([]);
  });

  it.each([
    ['hors de la liste fermée', `${safe} ${giveToDefiner}`, {}, 'hors de la liste fermée'],
    ['qui appartient à nt_owner', safe, listed, 'appartient à nt_owner, pas à nt_definer'],
    ['sans search_path', `${definer('')} ${giveToDefiner}`, listed, "search_path doit être fixé à ''"],
    [
      'exécutable par tous',
      `${safe} GRANT EXECUTE ON FUNCTION iam.essai(uuid) TO PUBLIC; ${giveToDefiner}`,
      listed,
      'exécutable par PUBLIC',
    ],
    ['déclarée mais absente', 'SELECT 1', listed, 'déclarée mais absente de la base'],
  ])('refuse une fonction %s', async (_case, sql, extra, fault) => {
    const faults = await faultsAfter(sql, extra);
    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain(fault);
  });
});

describe('rôles', () => {
  it.each([
    ['BYPASSRLS', 'ALTER ROLE nt_app BYPASSRLS', 'nt_app : SUPERUSER ou BYPASSRLS interdit'],
    ['SUPERUSER', 'ALTER ROLE nt_worker SUPERUSER', 'nt_worker : SUPERUSER ou BYPASSRLS interdit'],
    ['nt_definer', 'GRANT nt_definer TO nt_app', 'nt_app : contourne la RLS en devenant nt_definer'],
    ['nt_owner', 'GRANT nt_owner TO nt_app', 'nt_app : contourne la RLS en devenant'],
  ])('refuse %s pour un rôle de connexion', async (_case, sql, fault) => {
    expect((await faultsAfter(`RESET ROLE; ${sql}`))[0]).toContain(fault);
  });

  it("nt_definer ne peut pas se connecter, et nt_app ne peut rien créer ni lire l'historique", async () => {
    const connect = async (role: string) => {
      const url = new URL(databaseUrl(adminUrl));
      url.username = role;
      const client = new pg.Client({ connectionString: url.href });
      await client.connect();
      return client;
    };
    await expect(connect('nt_definer')).rejects.toThrow(/not permitted to log in|authentication failed/);
    const app = await connect('nt_app');
    try {
      await expect(app.query('CREATE TABLE org.essai ()')).rejects.toThrow('permission denied');
      await expect(app.query('CREATE TABLE public.essai ()')).rejects.toThrow('permission denied');
      await expect(app.query('SELECT * FROM public.schema_migrations')).rejects.toThrow('permission denied');
    } finally {
      await app.end();
    }
  });
});
