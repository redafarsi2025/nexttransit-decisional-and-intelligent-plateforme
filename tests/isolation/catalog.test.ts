// Contrôle d'isolation sur une base neuve, puis preuve que chaque règle refuse une faute.
import { alertPolicyMaximum, duplicateWindowMaximum, labourEntryMaximumHours, modelYearRange, textLimits, usageDaysMaximum, validityDaysMaximum, waitDaysMaximum } from '@nexttransit/contracts';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  isolationFaults,
  isolationTestTitles,
  readDeclaration,
  type IsolationDeclaration,
  type Rights,
  type TableDeclaration,
} from '../../tools/checks/isolation.ts';
import { root } from '../../tools/database.ts';
import { startProductDatabase, type ProductDatabase } from './database.ts';

const declaration = readDeclaration(root);
const provenView = 'essai à deux clients de la vue';
const testTitles = isolationTestTitles(root);
let database: ProductDatabase | undefined;
let admin: pg.Client;
/** Fautes de la base elle-même : signalées une fois, par le premier essai, et pas par tous les suivants. */
let productFaults: string[];

beforeAll(async () => {
  database = await startProductDatabase();
  admin = await database.connect();
  productFaults = await isolationFaults(admin, declaration, testTitles);
});

afterAll(async () => {
  await database?.stop();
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

type Extra = Partial<IsolationDeclaration>;
/** Déclare une table, d'un client par défaut. */
const table = (name: string, more: Partial<TableDeclaration> = {}): Extra => ({
  tables: { [name]: { scope: 'TENANT_SCOPED', rights: {}, ...more } },
});
const tables = (...extras: Extra[]): Extra => ({
  tables: Object.assign({}, ...extras.map((extra) => extra.tables)) as Record<string, TableDeclaration>,
});
const tenantTable = table('org.essai');

/** La déclaration du produit, complétée par celle de l'essai. */
function declared(extra: Extra): IsolationDeclaration {
  return {
    database: { ...declaration.database, ...extra.database },
    schemas: { ...declaration.schemas, ...extra.schemas },
    defaultPrivileges: [...declaration.defaultPrivileges, ...(extra.defaultPrivileges ?? [])],
    extensions: [...declaration.extensions, ...(extra.extensions ?? [])],
    roles: { ...declaration.roles, ...extra.roles },
    tables: { ...declaration.tables, ...extra.tables },
    views: { ...declaration.views, ...extra.views },
    sequences: { ...declaration.sequences, ...extra.sequences },
    definerFunctions: { ...declaration.definerFunctions, ...extra.definerFunctions },
  };
}

/** Applique le SQL avec nt_owner dans une transaction annulée, et rend les fautes trouvées. */
async function faultsAfter(sql: string, extra: Extra = {}): Promise<string[]> {
  await admin.query('BEGIN');
  try {
    await admin.query(`SET LOCAL ROLE nt_owner; ${sql}; RESET ROLE`);
    const faults = await isolationFaults(admin, declared(extra), new Set([...testTitles, provenView]));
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
      `CREATE TABLE org.essai (${columns}, PRIMARY KEY (id)); ${secure('org.essai')}`,
      'UNIQUE (tenant_id, id) absent',
    ],
    [
      'unicité partielle',
      `CREATE TABLE org.essai (${columns}); ${secure('org.essai')}
       CREATE UNIQUE INDEX ON org.essai (tenant_id, id) WHERE id IS NOT NULL;`,
      'UNIQUE (tenant_id, id) absent',
    ],
    [
      'index unique non valide',
      `${good('org.essai')} RESET ROLE;
       UPDATE pg_index SET indisvalid = false WHERE indrelid = 'org.essai'::regclass`,
      'UNIQUE (tenant_id, id) absent',
    ],
    [
      'règle de réécriture',
      `${good('org.essai')} CREATE RULE r AS ON UPDATE TO org.essai DO INSTEAD SELECT 1;`,
      'règle de réécriture r refusée',
    ],
  ])('refuse : %s', async (_case, sql, fault) => {
    const faults = await faultsAfter(sql, tenantTable);
    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain(fault);
  });

  it("refuse un tenant_id d'un autre type que uuid", async () => {
    const faults = await faultsAfter(
      `CREATE DOMAIN org.client AS uuid;
       CREATE TABLE org.essai (id uuid NOT NULL, tenant_id org.client NOT NULL, UNIQUE (tenant_id, id));
       ${secure('org.essai')}`,
      tenantTable,
    );
    expect(faults).toContain('org.essai : tenant_id doit être uuid NOT NULL');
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
    const unknown = await faultsAfter(good('org.essai'), table('org.essai', { scope: 'GLOBAL' }));
    expect(unknown).toEqual(['org.essai : portée inconnue : GLOBAL']);
    const stale = await faultsAfter('SELECT 1', tenantTable);
    expect(stale).toEqual(['org.essai : déclarée mais absente de la base']);
  });

  it("refuse une table, une vue et une séquence qui n'appartiennent pas à nt_owner", async () => {
    const faults = await faultsAfter(
      `${good('org.essai')} CREATE VIEW org.vue AS SELECT id FROM org.essai; CREATE SEQUENCE org.numero;
       RESET ROLE; ALTER TABLE org.essai OWNER TO nt_app; ALTER VIEW org.vue OWNER TO nt_definer;
       ALTER SEQUENCE org.numero OWNER TO nt_worker`,
      { ...tenantTable, views: { 'org.vue': { readers: [] } } },
    );
    expect(faults).toEqual([
      'org.essai : appartient à nt_app, pas à nt_owner',
      'org.numero : appartient à nt_worker, pas à nt_owner',
      'org.vue : appartient à nt_definer, pas à nt_owner',
    ]);
  });

  it.each([
    ['vue matérialisée', 'CREATE MATERIALIZED VIEW org.essai AS SELECT 1 AS id'],
    [
      'table étrangère',
      `RESET ROLE; CREATE FOREIGN DATA WRAPPER w; CREATE SERVER s FOREIGN DATA WRAPPER w;
       CREATE FOREIGN TABLE org.essai (id uuid) SERVER s; ALTER FOREIGN TABLE org.essai OWNER TO nt_owner`,
    ],
  ])('refuse une %s, même déclarée', async (kind, sql) => {
    const faults = await faultsAfter(sql, table('org.essai', { scope: 'TECHNICAL_INTERNAL' }));
    expect(faults).toContain(`org.essai : ${kind} refusée`);
  });
});

describe('portées', () => {
  const withTenant = (rights: Rights, more: Partial<TableDeclaration> = {}) =>
    table('org.essai', { scope: 'TECHNICAL_INTERNAL', reason: 'file de travail', rights, ...more });
  const grant = (role: string) => `${good('org.essai')} GRANT SELECT ON org.essai TO ${role}`;

  it('accepte tenant_id dans une table technique, avec une raison', async () => {
    const faults = await faultsAfter(grant('nt_worker'), withTenant({ nt_worker: ['SELECT'] }));
    expect(faults).toEqual([]);
  });

  it('refuse tenant_id hors TENANT_SCOPED sans raison, et dans un catalogue même avec une raison', async () => {
    expect(await faultsAfter(good('org.essai'), withTenant({}, { reason: ' ' }))).toEqual([
      'org.essai : porte tenant_id hors TENANT_SCOPED sans raison écrite',
    ]);
    for (const scope of ['GLOBAL_CATALOG', 'SHARED_VERSIONED']) {
      expect(await faultsAfter(good('org.essai'), withTenant({}, { scope }))).toEqual([
        `org.essai : porte tenant_id mais est déclarée ${scope}`,
      ]);
    }
  });

  it.each(['nt_app', 'nt_auth', 'nt_publisher'])(
    'refuse à %s une table technique avec tenant_id, même déclarée',
    async (role) => {
      const faults = await faultsAfter(grant(role), withTenant({ [role]: ['SELECT'] }));
      expect(faults).toHaveLength(1);
      expect(faults[0]).toContain(`org.essai : ${role} a SELECT, toujours refusé`);
    },
  );
});

describe('partitions et héritage', () => {
  const parent = `CREATE TABLE org.essai (${columns}, UNIQUE (tenant_id, id)) PARTITION BY HASH (tenant_id);
    ${secure('org.essai')} GRANT SELECT ON org.essai TO nt_app;`;
  const partition =
    'CREATE TABLE org.essai_0 PARTITION OF org.essai FOR VALUES WITH (MODULUS 1, REMAINDER 0);';
  const declaredParent = table('org.essai', { rights: { nt_app: ['SELECT'] } });

  it('refuse une table partitionnée non déclarée', async () => {
    const sql = `CREATE TABLE org.essai (${columns}) PARTITION BY HASH (tenant_id)`;
    expect(await faultsAfter(sql)).toEqual(['org.essai : table non déclarée dans database/isolation.json']);
  });

  it('accepte une partition conforme sans la déclarer', async () => {
    expect(await faultsAfter(`${parent} ${partition} ${secure('org.essai_0')}`, declaredParent)).toEqual([]);
  });

  it('refuse une partition sans RLS', async () => {
    const faults = await faultsAfter(`${parent} ${partition} ${policy('org.essai_0')}`, declaredParent);
    expect(faults).toEqual(['org.essai_0 : RLS non activée', 'org.essai_0 : RLS non forcée']);
  });

  it('refuse un accès direct à une partition, même déclaré', async () => {
    const faults = await faultsAfter(
      `${parent} ${partition} ${secure('org.essai_0')} GRANT SELECT ON org.essai_0 TO nt_app`,
      tables(declaredParent, table('org.essai_0', { rights: { nt_app: ['SELECT'] } })),
    );
    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain('org.essai_0 : nt_app a SELECT, toujours refusé');
  });

  it('refuse une partition et un héritage entre portées différentes', async () => {
    const attached = await faultsAfter(
      `${parent} ${partition} ${secure('org.essai_0')}`,
      tables(declaredParent, table('org.essai_0', { scope: 'TECHNICAL_INTERNAL', reason: 'essai' })),
    );
    expect(attached).toEqual([
      'org.essai_0 : TECHNICAL_INTERNAL, mais sa table mère org.essai est TENANT_SCOPED',
    ]);
    const inherited = await faultsAfter(
      `CREATE TABLE org.mere (id uuid);
       CREATE TABLE org.essai (${columns}, UNIQUE (tenant_id, id)) INHERITS (org.mere); ${secure('org.essai')}`,
      tables(tenantTable, table('org.mere', { scope: 'GLOBAL_CATALOG' })),
    );
    expect(inherited).toEqual(['org.essai : TENANT_SCOPED, mais sa table mère org.mere est GLOBAL_CATALOG']);
  });

  it("refuse qu'une table d'identité soit lisible par une table mère", async () => {
    const faults = await faultsAfter(
      `CREATE TABLE org.mere (id uuid); GRANT SELECT ON org.mere TO nt_app;
       ALTER TABLE iam.mfa_recovery_code INHERIT org.mere`,
      tables(table('org.mere', { scope: 'GLOBAL_CATALOG', rights: { nt_app: ['SELECT'] } })),
    );
    expect(faults).toEqual(["iam.mfa_recovery_code : une table d'identité n'a pas de table mère (org.mere)"]);
  });
});

describe('unicité', () => {
  const withIndex = (sql: string) => `${good('org.essai', ', code text, plage int4range')} ${sql}`;

  it('accepte la clé primaire (id) et une unicité par client', async () => {
    const sql = withIndex('ALTER TABLE org.essai ADD PRIMARY KEY (id), ADD UNIQUE (code, tenant_id);');
    expect(await faultsAfter(sql, tenantTable)).toEqual([]);
  });

  it.each([
    ['une contrainte', 'ALTER TABLE org.essai ADD CONSTRAINT u UNIQUE (code);'],
    ['un index partiel', 'CREATE UNIQUE INDEX u ON org.essai (code) WHERE code IS NOT NULL;'],
    ['un index où tenant_id est seulement inclus', 'CREATE UNIQUE INDEX u ON org.essai (code) INCLUDE (tenant_id);'],
    ['un index (id) en plus de la clé primaire', 'CREATE UNIQUE INDEX u ON org.essai (id);'],
    ['une clé primaire autre que (id)', 'ALTER TABLE org.essai ADD CONSTRAINT u PRIMARY KEY (id, code);'],
    ["une contrainte d'exclusion", 'ALTER TABLE org.essai ADD CONSTRAINT u EXCLUDE USING gist (plage WITH &&);'],
  ])('refuse %s sans tenant_id', async (_case, sql) => {
    expect(await faultsAfter(withIndex(sql), tenantTable)).toEqual(['org.essai : unicité u sans tenant_id']);
  });

  it('accepte une exception nommée avec sa raison ; refuse une raison vide ou une exception périmée', async () => {
    const unique = withIndex('CREATE UNIQUE INDEX u ON org.essai (code);');
    const exception = (reason: string) => table('org.essai', { uniqueExceptions: { u: reason } });
    expect(await faultsAfter(unique, exception('jeton aléatoire'))).toEqual([]);
    expect(await faultsAfter(unique, exception(' '))).toEqual(['org.essai : unicité u sans tenant_id']);
    expect(await faultsAfter(good('org.essai'), exception('jeton aléatoire'))).toEqual([
      "org.essai : exception d'unicité u déclarée sans objet",
    ]);
  });
});

describe('clés étrangères', () => {
  const twoTables = tables(tenantTable, table('org.parent'));
  const parent = `${good('org.parent')} ALTER TABLE org.parent ADD PRIMARY KEY (id), ADD UNIQUE (id, tenant_id);`;

  it('accepte une clé composite', async () => {
    const child = good(
      'org.essai',
      ', parent_id uuid, FOREIGN KEY (tenant_id, parent_id) REFERENCES org.parent (tenant_id, id)',
    );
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

  it.each([
    ['non appliquée', 'NOT ENFORCED'],
    ['non validée', 'NOT VALID'],
  ])('refuse une clé %s', async (_case, option) => {
    const child = `${good('org.essai', ', parent_id uuid')} ALTER TABLE org.essai ADD CONSTRAINT essai_fk
      FOREIGN KEY (tenant_id, parent_id) REFERENCES org.parent (tenant_id, id) ${option};`;
    expect(await faultsAfter(`${parent} ${child}`, twoTables)).toEqual([
      'org.essai : la clé essai_fk vers org.parent est non appliquée ou non validée',
    ]);
  });

  it("refuse une clé d'une table hors client vers une table d'un client, sauf exception avec sa raison", async () => {
    const outside = `${parent} CREATE TABLE ops.essai (
      id uuid PRIMARY KEY, parent_id uuid CONSTRAINT essai_fk REFERENCES org.parent (id));`;
    const declaredWith = (foreignKeyExceptions: Record<string, string>) =>
      tables(table('org.parent'), table('ops.essai', { scope: 'TECHNICAL_INTERNAL', foreignKeyExceptions }));
    const refused =
      "ops.essai : la clé essai_fk vers org.parent part d'une table hors client sans raison écrite";
    expect(await faultsAfter(outside, declaredWith({}))).toEqual([refused]);
    expect(await faultsAfter(outside, declaredWith({ essai_fk: ' ' }))).toEqual([refused]);
    expect(await faultsAfter(outside, declaredWith({ essai_fk: 'file de travail' }))).toEqual([]);
    expect(await faultsAfter(outside, declaredWith({ essai_fk: 'x', autre_fk: 'x' }))).toEqual([
      'ops.essai : exception de clé étrangère autre_fk déclarée sans objet',
    ]);
  });
});

describe('droits', () => {
  const rights = (given: Rights) => table('org.essai', { rights: given });
  const essai = good('org.essai', ', note text');
  const sequence = 'CREATE SEQUENCE org.numero;';

  it('accepte les droits déclarés, par table, par colonne et sur une séquence', async () => {
    const faults = await faultsAfter(
      `${essai} GRANT SELECT, INSERT, UPDATE (note, id) ON org.essai TO nt_app;
       ${sequence} GRANT USAGE ON SEQUENCE org.numero TO nt_app;`,
      {
        ...rights({ nt_app: ['INSERT', 'SELECT', 'UPDATE (note, id)'] }),
        sequences: { 'org.numero': { nt_app: ['USAGE'] } },
      },
    );
    expect(faults).toEqual([]);
  });

  it.each<[string, string, Extra, string]>([
    ['de table', `${essai} GRANT DELETE ON org.essai TO nt_app`, tenantTable, 'org.essai : nt_app a DELETE'],
    [
      'de colonne',
      `${essai} GRANT UPDATE (note) ON org.essai TO nt_app`,
      tenantTable,
      'org.essai : nt_app a UPDATE (note)',
    ],
    ['de séquence', `${sequence} GRANT USAGE ON SEQUENCE org.numero TO nt_app`, {}, 'org.numero : nt_app a USAGE'],
    ['de schéma', 'GRANT USAGE ON SCHEMA org TO nt_publisher', {}, 'schéma org : nt_publisher a USAGE'],
    ['de base', 'GRANT TEMPORARY ON DATABASE nexttransit TO nt_app', {}, 'base de données : nt_app a TEMPORARY'],
  ])('refuse un droit %s non déclaré', async (_case, sql, extra, fault) => {
    expect(await faultsAfter(sql, extra)).toEqual([`${fault}, non déclaré`]);
  });

  it('refuse un droit de colonne déclaré comme un droit de table', async () => {
    const sql = `${essai} GRANT UPDATE (note) ON org.essai TO nt_app`;
    expect(await faultsAfter(sql, rights({ nt_app: ['UPDATE'] }))).toEqual([
      'org.essai : nt_app a UPDATE (note), non déclaré',
      "org.essai : nt_app n'a pas UPDATE, pourtant déclaré",
    ]);
  });

  it('refuse un droit ou un objet déclaré que la base ne connaît pas', async () => {
    expect(await faultsAfter(essai, rights({ nt_app: ['SELECT'] }))).toEqual([
      "org.essai : nt_app n'a pas SELECT, pourtant déclaré",
    ]);
    expect(await faultsAfter('REVOKE USAGE ON SCHEMA org FROM nt_app')).toEqual([
      "schéma org : nt_app n'a pas USAGE, pourtant déclaré",
    ]);
    expect(await faultsAfter('REVOKE CONNECT ON DATABASE nexttransit FROM nt_app')).toEqual([
      "base de données : nt_app n'a pas CONNECT, pourtant déclaré",
    ]);
    expect(await faultsAfter('SELECT 1', { schemas: { absent: {} } })).toEqual([
      'schéma absent : déclaré mais absent de la base',
    ]);
    expect(await faultsAfter('SELECT 1', { sequences: { 'org.numero': {} } })).toEqual([
      'org.numero : déclarée mais absente de la base',
    ]);
  });

  it.each([
    ['SELECT', 'PUBLIC'],
    ['SELECT (note)', 'PUBLIC'],
    ['TRUNCATE', 'nt_app'],
    ['TRIGGER', 'nt_app'],
    ['REFERENCES', 'nt_app'],
    ['REFERENCES (note)', 'nt_app'],
    ['MAINTAIN', 'nt_worker'],
    ['SELECT', 'nt_auth'],
    ['INSERT', 'nt_backup'],
    ['UPDATE (note)', 'nt_backup'],
  ])('refuse toujours %s à %s sur une table, même déclaré', async (right, role) => {
    const faults = await faultsAfter(
      `${essai} GRANT ${right} ON org.essai TO ${role}`,
      rights({ [role]: [right] }),
    );
    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain(`org.essai : ${role} a ${right}, toujours refusé`);
  });

  it.each<[string, string, Extra, string]>([
    [
      'transmettre un droit de table',
      `${essai} GRANT SELECT ON org.essai TO nt_app WITH GRANT OPTION`,
      rights({ nt_app: ['SELECT'] }),
      'org.essai : nt_app a SELECT',
    ],
    [
      'transmettre un droit de colonne',
      `${essai} GRANT SELECT (note) ON org.essai TO nt_app WITH GRANT OPTION`,
      rights({ nt_app: ['SELECT (note)'] }),
      'org.essai : nt_app a SELECT (note)',
    ],
    [
      'créer dans un schéma',
      'GRANT CREATE ON SCHEMA org TO nt_app',
      { schemas: { org: { nt_app: ['CREATE', 'USAGE'], nt_worker: ['USAGE'] } } },
      'schéma org : nt_app a CREATE',
    ],
    [
      'ouvrir un schéma à tous',
      'GRANT USAGE ON SCHEMA org TO PUBLIC',
      { schemas: { org: { PUBLIC: ['USAGE'], nt_app: ['USAGE'], nt_worker: ['USAGE'] } } },
      'schéma org : PUBLIC a USAGE',
    ],
    [
      'créer dans la base',
      'GRANT CREATE ON DATABASE nexttransit TO nt_app',
      { database: { nt_app: ['CONNECT', 'CREATE'] } },
      'base de données : nt_app a CREATE',
    ],
    [
      'ouvrir la base à tous',
      'GRANT CONNECT ON DATABASE nexttransit TO PUBLIC',
      { database: { PUBLIC: ['CONNECT'] } },
      'base de données : PUBLIC a CONNECT',
    ],
    [
      'avancer une séquence avec le rôle de sauvegarde',
      `${sequence} GRANT USAGE ON SEQUENCE org.numero TO nt_backup`,
      { sequences: { 'org.numero': { nt_backup: ['USAGE'] } } },
      'org.numero : nt_backup a USAGE',
    ],
    [
      'lire une séquence avec le rôle de connexion',
      `${sequence} GRANT SELECT ON SEQUENCE org.numero TO nt_auth`,
      { sequences: { 'org.numero': { nt_auth: ['SELECT'] } } },
      'org.numero : nt_auth a SELECT',
    ],
  ])('refuse toujours de %s, même déclaré', async (_case, sql, extra, fault) => {
    const faults = await faultsAfter(sql, extra);
    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain(`${fault}, toujours refusé`);
  });

  it("réserve l'écriture d'une table partagée à nt_publisher", async () => {
    const shared = (role: string) =>
      faultsAfter(
        `CREATE TABLE packs.essai (id uuid PRIMARY KEY); GRANT SELECT, INSERT ON packs.essai TO ${role}`,
        table('packs.essai', { scope: 'SHARED_VERSIONED', rights: { [role]: ['SELECT', 'INSERT'] } }),
      );
    expect(await shared('nt_publisher')).toEqual([]);
    for (const role of ['nt_app', 'nt_definer']) {
      const faults = await shared(role);
      expect(faults).toHaveLength(1);
      expect(faults[0]).toContain(`packs.essai : ${role} a INSERT, toujours refusé`);
    }
  });

  it.each([
    ['user_identity', 'id'],
    ['credential', 'user_id'],
    ['session', 'id'],
    ['mfa_factor', 'user_id'],
    ['mfa_recovery_code', 'id'],
    ['account_token', 'id'],
  ])(
    'refuse iam.%s à nt_app et nt_worker, même déclaré',
    async (name, column) => {
      const faults = await faultsAfter(
        `CREATE TABLE IF NOT EXISTS iam.${name} (id uuid PRIMARY KEY);
         GRANT SELECT (${column}) ON iam.${name} TO nt_app; GRANT SELECT ON iam.${name} TO nt_worker`,
        table(`iam.${name}`, {
          ...declaration.tables[`iam.${name}`],
          scope: 'GLOBAL_CATALOG',
          rights: {
            ...declaration.tables[`iam.${name}`]?.rights,
            nt_app: [`SELECT (${column})`],
            nt_worker: ['SELECT'],
          },
        }),
      );
      expect(faults).toHaveLength(2);
      expect(faults[0]).toContain(`iam.${name} : nt_app a SELECT (${column}), toujours refusé`);
      expect(faults[1]).toContain(`iam.${name} : nt_worker a SELECT, toujours refusé`);
    },
  );

  it("refuse un schéma non déclaré ou qui n'appartient pas à nt_owner", async () => {
    expect(await faultsAfter('CREATE SCHEMA essai')).toEqual(['schéma essai : non déclaré']);
    const foreign = 'RESET ROLE; CREATE SCHEMA essai AUTHORIZATION nt_definer';
    expect(await faultsAfter(foreign, { schemas: { essai: {} } })).toEqual([
      'schéma essai : appartient à nt_definer, pas à nt_owner',
    ]);
  });

  it("refuse une base qui n'appartient pas à nt_owner", async () => {
    const faults = await faultsAfter('RESET ROLE; ALTER DATABASE nexttransit OWNER TO nt_definer');
    expect(faults).toContain('base de données : appartient à nt_definer, pas à nt_owner');
  });

  it('refuse un droit par défaut donné à un autre rôle, et la perte de celui qui ferme les fonctions', async () => {
    const granted = 'ALTER DEFAULT PRIVILEGES IN SCHEMA org GRANT SELECT ON TABLES TO nt_app';
    const entry = 'nt_owner : tables dans org';
    const refused = `droits par défaut « ${entry} » : nt_app a SELECT, toujours refusé (chaque objet donne ses propres droits)`;
    expect(await faultsAfter(granted)).toEqual([`droits par défaut « ${entry} » : non déclarés`, refused]);
    expect(await faultsAfter(granted, { defaultPrivileges: [entry] })).toEqual([refused]);
    expect(await faultsAfter('ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO PUBLIC')).toEqual([
      'droits par défaut « nt_owner : functions » : déclarés mais absents de la base',
    ]);
  });
});

describe('extensions', () => {
  const install = 'RESET ROLE; CREATE EXTENSION postgis SCHEMA public';

  it('accepte PostGIS déclaré, avec ses trois tables de référence lisibles par tous', async () => {
    expect(await faultsAfter(install, { extensions: ['postgis'] })).toEqual([]);
  });

  it('refuse une extension non déclarée, ou déclarée mais absente', async () => {
    expect(await faultsAfter(install)).toEqual(['extension postgis : non déclarée']);
    expect(await faultsAfter('SELECT 1', { extensions: ['postgis'] })).toEqual([
      'extension postgis : déclarée mais absente de la base',
    ]);
  });

  it.each([
    [
      "une écriture dans une table d'extension",
      'GRANT INSERT ON public.spatial_ref_sys TO nt_app',
      'public.spatial_ref_sys : nt_app a INSERT, toujours refusé',
    ],
    [
      'une table du produit rattachée à une extension',
      'CREATE TABLE org.essai (id uuid); ALTER EXTENSION postgis ADD TABLE org.essai',
      "org.essai : objet d'extension inconnu",
    ],
    [
      'une fonction SECURITY DEFINER rattachée à une extension',
      `${definer("SET search_path = ''")} ALTER FUNCTION iam.essai(uuid) OWNER TO nt_definer;
       REVOKE ALL ON FUNCTION iam.essai(uuid) FROM PUBLIC; ALTER EXTENSION postgis ADD FUNCTION iam.essai(uuid)`,
      'iam.essai(p uuid) : SECURITY DEFINER hors de la liste fermée',
    ],
  ])('refuse %s', async (_case, sql, fault) => {
    const faults = await faultsAfter(`${install}; ${sql}`, { extensions: ['postgis'] });
    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain(fault);
  });
});

describe('vues', () => {

  const view = (more: Partial<IsolationDeclaration['views'][string]> = {}): Extra => ({
    ...tenantTable,
    views: { 'iam.vue': { readers: ['nt_app'], ...more } },
  });
  const create = (query: string, options = 'WITH (security_barrier)') =>
    `${good('org.essai')} CREATE VIEW iam.vue ${options} AS ${query}; GRANT SELECT ON iam.vue TO nt_app;`;
  const tenantOnly = create('SELECT id FROM org.essai', '');
  const withIdentity = 'SELECT u.email FROM iam.user_identity u JOIN org.essai e USING (id)';
  const proof = { reason: 'nom des membres du client', test: provenView };

  it("accepte une vue déclarée sur des tables d'un client", async () => {
    expect(await faultsAfter(tenantOnly, view())).toEqual([]);
  });

  it('refuse une vue non déclarée, un lecteur non déclaré et une vue absente', async () => {
    expect(await faultsAfter(tenantOnly, tenantTable)).toEqual([
      'iam.vue : vue non déclarée dans database/isolation.json',
      'iam.vue : nt_app a SELECT, non déclaré',
    ]);
    expect(await faultsAfter(tenantOnly, view({ readers: [] }))).toEqual([
      'iam.vue : nt_app a SELECT, non déclaré',
    ]);
    expect(await faultsAfter(good('org.essai'), view())).toEqual([
      'iam.vue : déclarée mais absente de la base',
    ]);
  });

  it.each([
    ['une écriture par la vue', 'UPDATE', 'nt_worker'],
    ['une lecture par nt_auth', 'SELECT', 'nt_auth'],
    ['une lecture par tous', 'SELECT', 'PUBLIC'],
  ])('refuse toujours %s', async (_case, right, role) => {
    const faults = await faultsAfter(
      `${tenantOnly} GRANT ${right} ON iam.vue TO ${role}`,
      view({ readers: right === 'SELECT' ? ['nt_app', role] : ['nt_app'] }),
    );
    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain(`iam.vue : ${role} a ${right}, toujours refusé`);
  });

  it('accepte une vue sur une table sans RLS avec sa raison et son essai', async () => {
    expect(await faultsAfter(create(withIdentity), view(proof))).toEqual([]);
  });

  const reads = 'iam.vue : lit iam.user_identity, sans RLS,';
  const missingTest = `${reads} sans essai existant dans tests/isolation`;
  it.each([
    ['sans raison', create(withIdentity), { test: provenView }, `${reads} sans raison écrite`],
    ['sans essai', create(withIdentity), { reason: 'x' }, missingTest],
    ['avec un essai introuvable', create(withIdentity), { ...proof, test: 'absent' }, missingTest],
    ['sans security_barrier', create(withIdentity, ''), proof, `${reads} sans security_barrier`],
  ])('refuse une vue sur une table sans RLS %s', async (_case, sql, more, fault) => {
    expect(await faultsAfter(sql, view(more))).toEqual([fault]);
  });

  it('voit une table sans RLS à travers une autre vue', async () => {
    const faults = await faultsAfter(
      `${good('org.essai')}
       CREATE VIEW iam.relais WITH (security_barrier) AS SELECT * FROM iam.user_identity;
       CREATE VIEW iam.vue WITH (security_barrier) AS SELECT * FROM iam.relais;`,
      {
        ...tenantTable,
        views: { 'iam.relais': { readers: [], ...proof }, 'iam.vue': { readers: [], test: provenView } },
      },
    );
    expect(faults).toEqual([`${reads} sans raison écrite`]);
  });
});

describe('fonctions', () => {
  const callers = (...roles: string[]): Extra => ({ definerFunctions: { 'iam.essai(p uuid)': roles } });
  const safe = definer("SET search_path = ''");
  const execute = (role: string) => `GRANT EXECUTE ON FUNCTION iam.essai(uuid) TO ${role};`;

  it('accepte une fonction étroite conforme', async () => {
    const sql = `${safe} ${execute('nt_auth')} ${giveToDefiner}`;
    expect(await faultsAfter(sql, callers('nt_auth'))).toEqual([]);
  });

  it.each<[string, string, Extra, string]>([
    ['hors de la liste fermée', `${safe} ${giveToDefiner}`, {}, 'hors de la liste fermée'],
    ['qui appartient à nt_owner', safe, callers(), 'appartient à nt_owner, pas à nt_definer'],
    ['sans search_path', `${definer('')} ${giveToDefiner}`, callers(), "search_path doit être fixé à ''"],
    [
      'exécutable par tous',
      `${safe} ${execute('PUBLIC')} ${giveToDefiner}`,
      callers('PUBLIC'),
      'PUBLIC a EXECUTE, toujours refusé',
    ],
    [
      'avec un appelant non déclaré',
      `${safe} ${execute('nt_app')} ${giveToDefiner}`,
      callers(),
      'nt_app a EXECUTE, non déclaré',
    ],
    [
      'sans son appelant déclaré',
      `${safe} ${giveToDefiner}`,
      callers('nt_auth'),
      "nt_auth n'a pas EXECUTE, pourtant déclaré",
    ],
    ['déclarée mais absente', 'SELECT 1', callers(), 'déclarée mais absente de la base'],
  ])('refuse une fonction SECURITY DEFINER %s', async (_case, sql, extra, fault) => {
    const faults = await faultsAfter(sql, extra);
    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain(fault);
  });

  it('voit un droit non déclaré sur une fonction dont la signature est longue', async () => {
    const name = Object.keys(declaration.definerFunctions).find((one) => one.length > 63) ?? '';
    const sql = `SET LOCAL ROLE nt_definer; GRANT EXECUTE ON FUNCTION ${name.replace(/\(.*/, '')} TO nt_app`;
    expect(await faultsAfter(sql)).toEqual([`${name} : nt_app a EXECUTE, non déclaré`]);
  });

  it('refuse une autre fonction du produit exécutable par tous', async () => {
    const plain = "CREATE FUNCTION org.essai() RETURNS int LANGUAGE sql AS 'SELECT 1';";
    expect(await faultsAfter(`${plain} GRANT EXECUTE ON FUNCTION org.essai() TO nt_app`)).toEqual([]);
    const faults = await faultsAfter(`${plain} GRANT EXECUTE ON FUNCTION org.essai() TO PUBLIC`);
    expect(faults).toEqual(['org.essai() : exécutable par PUBLIC']);
  });
});

describe('objets du serveur', () => {
  it.each([
    [
      'un droit sur une fonction de PostgreSQL',
      'GRANT EXECUTE ON FUNCTION pg_catalog.pg_read_file(text) TO nt_app',
      "pg_catalog.pg_read_file(text) : nt_app a EXECUTE, absent des droits d'origine",
    ],
    [
      'un droit donné à tous sur une fonction de PostgreSQL',
      'GRANT EXECUTE ON FUNCTION pg_catalog.pg_ls_dir(text) TO PUBLIC',
      "pg_catalog.pg_ls_dir(text) : PUBLIC a EXECUTE, absent des droits d'origine",
    ],
    [
      'un droit sur une table de PostgreSQL',
      'GRANT SELECT ON pg_catalog.pg_statistic TO nt_app',
      "pg_catalog.pg_statistic : nt_app a SELECT, absent des droits d'origine",
    ],
    [
      'un droit de colonne sur une table de PostgreSQL',
      'GRANT SELECT (rolpassword) ON pg_catalog.pg_authid TO nt_worker',
      "pg_catalog.pg_authid (rolpassword) : nt_worker a SELECT, absent des droits d'origine",
    ],
    [
      'un droit sur un paramètre',
      'GRANT SET ON PARAMETER session_replication_role TO nt_app',
      'paramètre session_replication_role : nt_app a SET, toujours refusé',
    ],
    ['une publication logique', 'CREATE PUBLICATION fuite FOR ALL TABLES', 'publication fuite : refusée, elle envoie les lignes sans RLS'],
    [
      'un objet large, avec ou sans droit donné',
      'SELECT lo_create(4242); GRANT SELECT ON LARGE OBJECT 4242 TO nt_app',
      'objet large 4242 : refusé, il échappe à la RLS',
    ],
    ['un droit de créer dans pg_catalog', 'GRANT CREATE ON SCHEMA pg_catalog TO nt_app', "pg_catalog : nt_app a CREATE, absent des droits d'origine"],
    [
      'un droit dans information_schema',
      'GRANT INSERT ON information_schema.sql_features TO nt_app',
      "information_schema.sql_features : nt_app a INSERT, absent des droits d'origine",
    ],
    [
      'une fonction de PostgreSQL qui change de propriétaire',
      'ALTER FUNCTION pg_catalog.pg_read_file(text) OWNER TO nt_app',
      'pg_catalog.pg_read_file(text) : appartient à nt_app, refusé pour un objet de PostgreSQL',
    ],
    [
      'une fonction ajoutée dans pg_catalog',
      "SET LOCAL allow_system_table_mods = on; CREATE FUNCTION pg_catalog.fuite() RETURNS int LANGUAGE sql SECURITY DEFINER AS 'SELECT 1'",
      "pg_catalog.fuite() : ajouté aux objets de PostgreSQL, refusé",
    ],
    [
      'un réglage qui coupe les déclencheurs',
      'ALTER ROLE nt_app SET session_replication_role = replica',
      'nt_app : réglage session_replication_role par défaut refusé',
    ],
    [
      'un déclencheur désactivé',
      'ALTER TABLE iam.role_assignment DISABLE TRIGGER role_assignment_keeps_admin',
      'iam.role_assignment : déclencheur role_assignment_keeps_admin désactivé',
    ],
    [
      'un abonnement logique',
      "CREATE SUBSCRIPTION fuite CONNECTION 'host=essai.invalid' PUBLICATION p WITH (connect = false, slot_name = NONE, enabled = false)",
      'abonnement fuite : refusé',
    ],
    ['un accès à une base distante', 'CREATE FOREIGN DATA WRAPPER fuite', 'accès distant fuite : refusé'],
  ])('refuse %s', async (_case, sql, fault) => {
    expect(await faultsAfter(`RESET ROLE; ${sql}`)).toEqual([fault]);
  });

  it("accepte le retrait d'un droit d'origine", async () => {
    const sql = 'RESET ROLE; REVOKE EXECUTE ON FUNCTION pg_catalog.lo_create(oid) FROM PUBLIC';
    expect(await faultsAfter(sql)).toEqual([]);
  });
});

describe('rôles', () => {
  const role = (name: string, attributes: string[], memberOf: Record<string, string[]> = {}): Extra => ({
    roles: { [name]: { attributes, memberOf } },
  });
  const client = "'00000000-0000-0000-0000-000000000001'";

  it.each<[string, string, Extra, string]>([
    ['un rôle non déclaré', 'CREATE ROLE intrus', {}, 'intrus : rôle non déclaré'],
    [
      'un rôle déclaré mais absent',
      'SELECT 1',
      role('absent', []),
      'absent : rôle déclaré mais absent de la base',
    ],
    [
      'un attribut non déclaré',
      'CREATE ROLE intrus LOGIN',
      role('intrus', []),
      'intrus : attribut LOGIN non déclaré',
    ],
    [
      'un attribut déclaré mais absent',
      'ALTER ROLE nt_app NOLOGIN',
      {},
      'nt_app : attribut LOGIN déclaré mais absent',
    ],
    [
      'un attribut donné à un rôle prédéfini',
      'UPDATE pg_authid SET rolcanlogin = true WHERE rolname = $$pg_checkpoint$$',
      {},
      'pg_checkpoint : attribut LOGIN non déclaré',
    ],
    [
      'une appartenance non déclarée entre rôles prédéfinis',
      'GRANT pg_signal_backend TO pg_monitor',
      {},
      'pg_monitor : appartenance à pg_signal_backend (INHERIT, SET) non déclarée',
    ],
    [
      'une appartenance déclarée mais absente',
      'REVOKE pg_read_all_data FROM nt_backup',
      {},
      'nt_backup : appartenance à pg_read_all_data (INHERIT, SET) déclarée mais absente',
    ],
    [
      "un client par défaut dans les réglages d'un rôle",
      `ALTER ROLE nt_app SET app.tenant_id = ${client}`,
      {},
      'nt_app : réglage app.tenant_id par défaut refusé',
    ],
    [
      'un client par défaut dans les réglages de la base',
      `ALTER DATABASE nexttransit SET app.tenant_id = ${client}`,
      {},
      'toute la base : réglage app.tenant_id par défaut refusé',
    ],
  ])('refuse %s', async (_case, sql, extra, fault) => {
    expect(await faultsAfter(`RESET ROLE; ${sql}`, extra)).toEqual([fault]);
  });

  it('voit une option différente sur une appartenance permise', async () => {
    const faults = await faultsAfter('RESET ROLE; GRANT nt_definer TO nt_owner WITH INHERIT TRUE');
    expect(faults).toEqual(['nt_owner : appartenance à nt_definer (INHERIT, SET) toujours refusée']);
  });

  it.each([
    ['nt_app', 'SUPERUSER'],
    ['nt_app', 'BYPASSRLS'],
    ['nt_worker', 'REPLICATION'],
    ['nt_owner', 'CREATEROLE'],
    ['nt_publisher', 'CREATEDB'],
    ['nt_backup', 'SUPERUSER'],
    ['nt_definer', 'LOGIN'],
  ])('refuse toujours à %s : %s, même déclaré', async (name, attribute) => {
    const known = declaration.roles[name];
    const faults = await faultsAfter(
      `RESET ROLE; ALTER ROLE ${name} ${attribute}`,
      role(name, [...(known?.attributes ?? []), attribute], known?.memberOf),
    );
    expect(faults).toEqual([`${name} : attribut ${attribute} toujours refusé`]);
  });

  it.each(['SUPERUSER', 'BYPASSRLS'])('refuse toujours %s à un rôle hors du produit', async (attribute) => {
    const faults = await faultsAfter(`RESET ROLE; CREATE ROLE intrus ${attribute}`, role('intrus', [attribute]));
    expect(faults).toEqual([`intrus : attribut ${attribute} toujours refusé`]);
  });

  it.each([
    ['nt_app', 'nt_definer', ''],
    ['nt_app', 'nt_owner', ''],
    ['nt_auth', 'nt_app', ''],
    ['nt_app', 'pg_read_all_data', ''],
    ['nt_backup', 'pg_write_all_data', ''],
    ['nt_worker', 'pg_execute_server_program', ''],
    ['nt_backup', 'pg_read_all_data', 'ADMIN'],
  ])('refuse toujours que %s devienne %s %s, même déclaré', async (name, group, admin) => {
    const known = declaration.roles[name];
    const options = [...(admin ? [admin] : []), 'INHERIT', 'SET'];
    const faults = await faultsAfter(
      `RESET ROLE; GRANT ${group} TO ${name} ${admin && 'WITH ADMIN OPTION'}`,
      role(name, known?.attributes ?? [], { ...known?.memberOf, [group]: options }),
    );
    expect(faults).toEqual([`${name} : appartenance à ${group} (${options.join(', ')}) toujours refusée`]);
  });

  it("nt_definer ne peut pas se connecter, et nt_app ne peut rien créer ni lire l'historique", async () => {
    await expect(database?.connect('nt_definer')).rejects.toThrow(
      /not permitted to log in|authentication failed/,
    );
    const app = await database?.connect('nt_app');
    await expect(app?.query('CREATE TABLE org.essai ()')).rejects.toThrow('permission denied');
    await expect(app?.query('CREATE TABLE public.essai ()')).rejects.toThrow('permission denied');
    await expect(app?.query('SELECT * FROM public.schema_migrations')).rejects.toThrow('permission denied');
  });
});

describe("titres des essais d'isolation", () => {
  it('trouve cet essai, et pas un essai en commentaire', () => {
    const titles = isolationTestTitles(root);
    expect(titles).toContain('trouve cet essai, et pas un essai en commentaire');
    // it('essai en commentaire', () => {});
    expect(titles).not.toContain('essai en commentaire');
  });
});

describe('bornes de saisie', () => {
  /** Les contraintes de la base, telles qu'elle les réécrit. */
  const constraints = async () => {
    const { rows } = await admin.query<{ on: string; rule: string }>(
      `SELECT conrelid::regclass::text AS on, pg_get_constraintdef(oid) AS rule FROM pg_constraint
        WHERE contype = 'c' AND conrelid <> 0 ORDER BY 1, conname`,
    );
    return rows;
  };

  it('une longueur admise par la base est l’une de celles que les écrans et l’API connaissent', async () => {
    const known = new Set<number>(Object.values(textLimits));
    const unknown = (await constraints()).flatMap(({ on, rule }) =>
      [...rule.matchAll(/length\(\(*(\w+)\)*(?:::text\))?\) <= (\d+)/g)]
        .filter(([, , size]) => !known.has(Number(size)))
        .map(([, column, size]) => `${on}.${column ?? ''} ${size ?? ''}`),
    );
    // Écrits par le produit, jamais saisis : un secret chiffré, et un libellé qui réunit plusieurs champs.
    expect(unknown).toEqual(['iam.mfa_factor.secret_encrypted 128', 'kpi.kpi_input_link.label 300']);
  });

  it('les bornes en nombre sont les mêmes dans la base et dans les contrats', async () => {
    const rules = (await constraints()).map(({ on, rule }) => `${on} ${rule}`).join('\n');
    for (const [column, maximum] of [
      ['critical_hours', alertPolicyMaximum.criticalHours],
      ['high_days', alertPolicyMaximum.highDays],
      ['medium_days', alertPolicyMaximum.mediumDays],
      ['critical_budget', alertPolicyMaximum.criticalBudget],
      ['wait_days', waitDaysMaximum],
      ['usage_days', usageDaysMaximum],
      ['validity_days', validityDaysMaximum],
      ['duplicate_window_days', duplicateWindowMaximum],
      ['model_year', modelYearRange.max],
    ] as const) {
      expect(rules, column).toContain(`(${column} <= ${String(maximum)})`);
    }
    expect(rules).toContain(`(model_year >= ${String(modelYearRange.min)})`);
    expect(rules).toContain(`<= '${String(labourEntryMaximumHours)}:00:00'::interval`);
  });
});
