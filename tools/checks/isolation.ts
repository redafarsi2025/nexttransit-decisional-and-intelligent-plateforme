// Compare la base à la liste fermée de database/isolation.json, et refuse ce qui n'est jamais permis.
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';
import { readCatalog, type Catalog, type Grant, type Relation } from './isolation-catalog.ts';

/** Portées du document maître, §8.2. */
const scopes = ['GLOBAL_CATALOG', 'TENANT_SCOPED', 'SHARED_VERSIONED', 'TECHNICAL_INTERNAL'];

/** Rôle → droits. Un droit de colonne s'écrit « UPDATE (colonne, colonne) ». */
export type Rights = Record<string, string[]>;

export interface TableDeclaration {
  scope: string;
  rights: Rights;
  /** Obligatoire si la table porte tenant_id sans être TENANT_SCOPED. */
  reason?: string;
  /** Unicité sans tenant_id : nom de l'index → raison. */
  uniqueExceptions?: Record<string, string>;
  /** Clé d'une table hors client vers une table d'un client : nom de la clé → raison. */
  foreignKeyExceptions?: Record<string, string>;
}

/**
 * database/isolation.json : tout ce qui est permis, et rien d'autre.
 * N'y figurent pas : les droits du propriétaire, le rôle d'amorçage, les partitions (règles de leur table
 * mère), et les rôles pg_* sans attribut ni appartenance.
 */
export interface IsolationDeclaration {
  database: Rights;
  schemas: Record<string, Rights>;
  /** Droits par défaut modifiés, « rôle : type d'objet ». Ils ne donnent jamais rien à un autre rôle. */
  defaultPrivileges: string[];
  extensions: string[];
  roles: Record<string, { attributes: string[]; memberOf: Record<string, string[]> }>;
  tables: Record<string, TableDeclaration>;
  /** Raison, et titre d'un essai de tests/isolation : obligatoires si la vue lit une table sans RLS. */
  views: Record<string, { readers: string[]; reason?: string; test?: string }>;
  /** Seulement les séquences sur lesquelles un rôle a un droit. */
  sequences: Record<string, Rights>;
  /** Fonctions SECURITY DEFINER, « schéma.nom(types) » → rôles appelants. */
  definerFunctions: Record<string, string[]>;
}

export function readDeclaration(root: string): IsolationDeclaration {
  return JSON.parse(
    readFileSync(join(root, 'database/isolation.json'), 'utf8'),
  ) as IsolationDeclaration;
}

/** Titres des essais de tests/isolation. `pnpm verify` refuse par ailleurs un essai mis de côté. */
export function isolationTestTitles(root: string): Set<string> {
  const titles = globSync('tests/isolation/*.test.ts', { cwd: root }).flatMap((file) =>
    [...readFileSync(join(root, file), 'utf8').matchAll(/^\s*it\(\s*(['"`])(.+?)\1,/gm)].map(
      (match) => match[2] ?? '',
    ),
  );
  return new Set(titles);
}

// L'expression du schéma (docs/gate-0/01-schema-noyau.md), telle que PostgreSQL la réécrit.
const tenantExpression =
  "(tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)";
const identityTables = ['user_identity', 'credential', 'session', 'mfa_factor', 'mfa_recovery_code', 'account_token'].map(
  (name) => `iam.${name}`,
);
/** Seuls objets d'extension admis : les tables de référence de PostGIS, lisibles par tous. */
const postgisRelations = ['geography_columns', 'geometry_columns', 'spatial_ref_sys'];
/** Seules appartenances possibles hors des rôles pg_* : toute autre ouvrirait un contournement. */
const allowedMemberships = ['nt_owner → nt_definer (SET)', 'nt_backup → pg_read_all_data (INHERIT, SET)'];

const isBlank = (text: string | undefined) => !text || text.trim() === '';

/** Dit pourquoi un droit est toujours refusé à ce rôle, même déclaré. */
type Refusal = (role: string, right: string) => string | undefined;

/** Compare des droits réels aux droits déclarés, dans les deux sens. */
function rightsFaults(label: string, grants: Grant[], declared: Rights, refusal: Refusal): string[] {
  const normalize = (right: string) => {
    const [, name, columns] = /^(\w+) \((.+)\)$/.exec(right) ?? [];
    return name && columns ? `${name} (${columns.split(/\s*,\s*/).sort().join(', ')})` : right;
  };
  const key = (role: string, right: string) => `${role} ${normalize(right)}`;
  const expected = new Set(
    Object.entries(declared).flatMap(([role, rights]) => rights.map((right) => key(role, right))),
  );
  const faults: string[] = [];
  for (const { role, right, grantable } of grants) {
    const why =
      (role === 'PUBLIC' && 'aucun droit à PUBLIC') ||
      (grantable && 'droit transmissible') ||
      refusal(role, right.split(' ')[0] ?? '');
    if (why) faults.push(`${label} : ${role} a ${right}, toujours refusé (${why})`);
    else if (!expected.has(key(role, right))) faults.push(`${label} : ${role} a ${right}, non déclaré`);
  }
  const real = new Set(grants.map(({ role, right }) => key(role, right)));
  for (const [role, rights] of Object.entries(declared)) {
    for (const right of rights) {
      if (!real.has(key(role, right))) faults.push(`${label} : ${role} n'a pas ${right}, pourtant déclaré`);
    }
  }
  return faults;
}

const only =
  (...allowed: string[]): Refusal =>
  (_role, right) =>
    allowed.includes(right) ? undefined : `seulement ${allowed.join(', ')}`;

/** Refus communs aux tables, aux vues et aux séquences. */
const relationRefusal: Refusal = (role, right) => {
  if (role === 'nt_auth') return 'nt_auth passe par ses fonctions';
  if (role === 'nt_backup' && right !== 'SELECT') return 'nt_backup lit seulement';
  return undefined;
};

const viewRefusal: Refusal = (role, right) => relationRefusal(role, right) ?? only('SELECT')(role, right);

function tableRefusal(table: Relation, scope: string | undefined): Refusal {
  const openTenant = table.has_tenant && scope !== 'TENANT_SCOPED';
  return (role, right) => {
    if (table.partition) return 'une partition se lit par sa table mère';
    if (identityTables.includes(table.name) && ['nt_app', 'nt_worker'].includes(role)) {
      return "table d'identité";
    }
    if (openTenant && ['nt_app', 'nt_auth', 'nt_publisher'].includes(role)) {
      return 'porte tenant_id hors TENANT_SCOPED';
    }
    if (scope === 'SHARED_VERSIONED' && right !== 'SELECT' && role !== 'nt_publisher') {
      return 'seul nt_publisher écrit dans une table partagée';
    }
    return relationRefusal(role, right) ?? only('SELECT', 'INSERT', 'UPDATE', 'DELETE')(role, right);
  };
}

function tenantTableFaults(table: Relation): string[] {
  const faults: string[] = [];
  if (!table.tenant_ok) faults.push('tenant_id doit être uuid NOT NULL');
  if (!table.rls) faults.push('RLS non activée');
  if (!table.forced) faults.push('RLS non forcée');
  if (!table.unique_ok) faults.push('UNIQUE (tenant_id, id) absent');
  const [policy] = table.policies;
  if (!policy || table.policies.length !== 1) {
    faults.push(`une seule politique attendue, ${String(table.policies.length)} trouvée(s)`);
    return faults;
  }
  if (!policy.permissive) faults.push('politique non permissive');
  if (!policy.all_commands) faults.push('politique limitée à une commande');
  if (!policy.everyone) faults.push('politique limitée à certains rôles');
  if (policy.using !== tenantExpression) faults.push('expression de lecture différente du schéma');
  if (policy.check !== tenantExpression) faults.push("expression d'écriture différente du schéma");
  return faults;
}

function relationFaults(
  { relations, grants, uniqueIndexes, foreignKeys }: Catalog,
  declaration: IsolationDeclaration,
  testTitles: ReadonlySet<string>,
): string[] {
  const faults: string[] = [];
  const byName = new Map(relations.map((relation) => [relation.name, relation]));

  /** Une partition non déclarée suit la déclaration de sa table mère. */
  const declarationOf = (name: string): TableDeclaration | undefined => {
    const relation = byName.get(name);
    const parent = relation?.partition ? relation.parents[0] : undefined;
    return declaration.tables[name] ?? (parent ? declarationOf(parent) : undefined);
  };
  const isTenantScoped = (name: string) => declarationOf(name)?.scope === 'TENANT_SCOPED';

  const tableFaults = (table: Relation): string[] => {
    const declared = declarationOf(table.name);
    if (!declared) return ['table non déclarée dans database/isolation.json'];
    const { scope } = declared;
    if (!scopes.includes(scope)) return [`portée inconnue : ${scope}`];
    const found: string[] = [];
    for (const parent of table.parents) {
      const parentScope = declarationOf(parent)?.scope ?? 'non déclarée';
      if (parentScope !== scope) found.push(`${scope}, mais sa table mère ${parent} est ${parentScope}`);
      else if (identityTables.includes(table.name)) {
        found.push(`une table d'identité n'a pas de table mère (${parent})`);
      }
    }
    if (scope === 'TENANT_SCOPED') {
      found.push(...tenantTableFaults(table));
      const exceptions = declaration.tables[table.name]?.uniqueExceptions ?? {};
      const open = uniqueIndexes
        .filter((index) => index.source === table.name && !index.has_tenant && !index.is_id_key)
        .map(({ name }) => name);
      for (const name of open) {
        if (isBlank(exceptions[name])) found.push(`unicité ${name} sans tenant_id`);
      }
      for (const name of Object.keys(exceptions)) {
        if (!open.includes(name)) found.push(`exception d'unicité ${name} déclarée sans objet`);
      }
    } else if (table.has_tenant && scope !== 'TECHNICAL_INTERNAL') {
      found.push(`porte tenant_id mais est déclarée ${scope}`);
    } else if (table.has_tenant && isBlank(declared.reason)) {
      found.push('porte tenant_id hors TENANT_SCOPED sans raison écrite');
    }
    return found;
  };

  const viewFaults = (view: Relation): string[] => {
    const declared = declaration.views[view.name];
    if (!declared) return ['vue non déclarée dans database/isolation.json'];
    return view.reads.flatMap((name) => {
      const table = byName.get(name);
      if (isTenantScoped(name) && table?.rls && table.forced) return [];
      const missing: string[] = [];
      if (isBlank(declared.reason)) missing.push('raison écrite');
      if (!testTitles.has(declared.test ?? '')) missing.push('essai existant dans tests/isolation');
      // Sans cette option, une condition du lecteur peut s'évaluer avant le filtre et montrer une ligne cachée.
      if (!view.security_barrier) missing.push('security_barrier');
      return missing.map((what) => `lit ${name}, sans RLS, sans ${what}`);
    });
  };

  for (const relation of relations) {
    const { name, kind, extension } = relation;
    const add = (fault: string) => faults.push(`${name} : ${fault}`);
    const given = grants.filter((grant) => grant.kind === 'relation' && grant.object === name);

    if (extension !== null) {
      if (extension === 'postgis' && postgisRelations.some((known) => name.endsWith(`.${known}`))) {
        const others = given.filter(({ role, right }) => !(role === 'PUBLIC' && right === 'SELECT'));
        faults.push(...rightsFaults(name, others, {}, () => 'table de référence, en lecture seule'));
      } else add(`objet d'extension inconnu (${extension})`);
      continue;
    }
    if (relation.owner !== 'nt_owner') add(`appartient à ${relation.owner}, pas à nt_owner`);
    for (const rule of relation.rules) add(`règle de réécriture ${rule} refusée`);
    if (kind === 'r' || kind === 'p') {
      tableFaults(relation).forEach(add);
      const refusal = tableRefusal(relation, declarationOf(name)?.scope);
      faults.push(...rightsFaults(name, given, declaration.tables[name]?.rights ?? {}, refusal));
    } else if (kind === 'v') {
      viewFaults(relation).forEach(add);
      const readers = declaration.views[name]?.readers ?? [];
      const rights = Object.fromEntries(readers.map((role) => [role, ['SELECT']]));
      faults.push(...rightsFaults(name, given, rights, viewRefusal));
    } else if (kind === 'S') {
      faults.push(...rightsFaults(name, given, declaration.sequences[name] ?? {}, relationRefusal));
    } else {
      const label = { m: 'vue matérialisée', f: 'table étrangère' }[kind] ?? `sorte d'objet « ${kind} »`;
      add(`${label} refusée`);
    }
  }

  const declaredNames = [
    [declaration.tables, 'rpmf'], // m et f sont déjà refusées plus haut
    [declaration.views, 'v'],
    [declaration.sequences, 'S'],
  ] as const;
  for (const [names, kinds] of declaredNames) {
    for (const name of Object.keys(names)) {
      const kind = byName.get(name)?.kind;
      if (!kind || !kinds.includes(kind)) faults.push(`${name} : déclarée mais absente de la base`);
    }
  }

  for (const { name, source, target, reliable, tenant_paired } of foreignKeys) {
    const add = (fault: string) => faults.push(`${source} : la clé ${name} vers ${target} ${fault}`);
    if (!reliable) add('est non appliquée ou non validée');
    if (!isTenantScoped(target)) continue;
    if (isTenantScoped(source)) {
      if (!tenant_paired) add('ne porte pas tenant_id');
      // Sans client à comparer, la clé dirait quelles lignes existent, chez n'importe quel client.
    } else if (isBlank(declaration.tables[source]?.foreignKeyExceptions?.[name])) {
      add("part d'une table hors client sans raison écrite");
    }
  }
  for (const [table, { foreignKeyExceptions = {} }] of Object.entries(declaration.tables)) {
    const leaving = foreignKeys.filter(
      ({ source, target }) => source === table && !isTenantScoped(source) && isTenantScoped(target),
    );
    for (const name of Object.keys(foreignKeyExceptions)) {
      if (!leaving.some((key) => key.name === name)) {
        faults.push(`${table} : exception de clé étrangère ${name} déclarée sans objet`);
      }
    }
  }
  return faults;
}

/** Ce qui contournerait la RLS sans toucher à un objet du produit. Rien n'est déclarable ici. */
function serverFaults({ systemGrants, serverObjects, parameterGrants, publications, largeObjects }: Catalog): string[] {
  return [
    ...systemGrants.map(
      ({ object, role, right }) => `${object} : ${role} a ${right}, absent des droits d'origine`,
    ),
    ...serverObjects.map(({ object, fault }) => `${object} : ${fault}`),
    ...parameterGrants.map(
      ({ object, role, right }) => `paramètre ${object} : ${role} a ${right}, toujours refusé`,
    ),
    ...publications.map(({ name }) => `publication ${name} : refusée, elle envoie les lignes sans RLS`),
    ...largeObjects.map(({ id }) => `objet large ${id} : refusé, il échappe à la RLS`),
  ];
}

/** La base, les schémas, les droits par défaut et les extensions. */
function containerFaults(catalog: Catalog, declaration: IsolationDeclaration): string[] {
  const faults: string[] = [];
  const grantsOf = (kind: Grant['kind'], object: string) =>
    catalog.grants.filter((grant) => grant.kind === kind && grant.object === object);

  const database = 'base de données';
  const owner = catalog.databaseOwner ?? 'personne';
  if (owner !== 'nt_owner') faults.push(`${database} : appartient à ${owner}, pas à nt_owner`);
  const databaseRefusal = only('CONNECT', 'TEMPORARY');
  faults.push(...rightsFaults(database, grantsOf('database', ''), declaration.database, databaseRefusal));

  for (const schema of catalog.schemas) {
    const label = `schéma ${schema.name}`;
    const rights = declaration.schemas[schema.name];
    if (!rights) faults.push(`${label} : non déclaré`);
    if (schema.owner !== 'nt_owner') faults.push(`${label} : appartient à ${schema.owner}, pas à nt_owner`);
    faults.push(...rightsFaults(label, grantsOf('schema', schema.name), rights ?? {}, only('USAGE')));
  }
  for (const name of Object.keys(declaration.schemas)) {
    if (!catalog.schemas.some((schema) => schema.name === name)) {
      faults.push(`schéma ${name} : déclaré mais absent de la base`);
    }
  }

  for (const { id, name } of catalog.defaultPrivileges) {
    const label = `droits par défaut « ${name} »`;
    if (!declaration.defaultPrivileges.includes(name)) faults.push(`${label} : non déclarés`);
    const refusal = () => 'chaque objet donne ses propres droits';
    faults.push(...rightsFaults(label, grantsOf('default', id), {}, refusal));
  }
  for (const name of declaration.defaultPrivileges) {
    if (!catalog.defaultPrivileges.some((entry) => entry.name === name)) {
      faults.push(`droits par défaut « ${name} » : déclarés mais absents de la base`);
    }
  }

  for (const name of catalog.extensions) {
    if (!declaration.extensions.includes(name)) faults.push(`extension ${name} : non déclarée`);
  }
  for (const name of declaration.extensions) {
    if (!catalog.extensions.includes(name)) faults.push(`extension ${name} : déclarée mais absente de la base`);
  }
  return faults;
}

function functionFaults({ functions, grants }: Catalog, declaration: IsolationDeclaration): string[] {
  const faults: string[] = [];
  for (const { name, definer, owner, path_fixed, is_public } of functions) {
    const add = (fault: string) => faults.push(`${name} : ${fault}`);
    if (!definer) {
      if (is_public) add('exécutable par PUBLIC');
      continue;
    }
    const callers = declaration.definerFunctions[name];
    if (!callers) add('SECURITY DEFINER hors de la liste fermée');
    if (owner !== 'nt_definer') add(`appartient à ${owner}, pas à nt_definer`);
    if (!path_fixed) add("search_path doit être fixé à ''");
    const given = grants.filter(({ kind, object }) => kind === 'function' && object === name);
    const rights = Object.fromEntries((callers ?? []).map((role) => [role, ['EXECUTE']]));
    faults.push(...rightsFaults(name, given, rights, only('EXECUTE')));
  }
  for (const name of Object.keys(declaration.definerFunctions)) {
    if (!functions.some((found) => found.definer && found.name === name)) {
      faults.push(`${name} : déclarée mais absente de la base`);
    }
  }
  return faults;
}

function isForbiddenAttribute(role: string, attribute: string): boolean {
  if (attribute === 'SUPERUSER') return true;
  if (attribute === 'BYPASSRLS') return !['nt_backup', 'nt_definer'].includes(role);
  if (attribute === 'LOGIN') return role === 'nt_definer';
  return role.startsWith('nt_'); // CREATEDB, CREATEROLE, REPLICATION
}

function roleFaults({ roles, settings }: Catalog, declaration: IsolationDeclaration): string[] {
  const faults: string[] = [];
  for (const { name, attributes, member_of } of roles) {
    const add = (fault: string) => faults.push(`${name} : ${fault}`);
    const isPredefined = name.startsWith('pg_'); // préfixe que PostgreSQL réserve
    const declared = declaration.roles[name] ?? (isPredefined ? { attributes: [], memberOf: {} } : undefined);
    if (!declared) {
      add('rôle non déclaré');
      continue;
    }
    for (const attribute of attributes) {
      if (isForbiddenAttribute(name, attribute)) add(`attribut ${attribute} toujours refusé`);
      else if (!declared.attributes.includes(attribute)) add(`attribut ${attribute} non déclaré`);
    }
    for (const attribute of declared.attributes) {
      if (!attributes.includes(attribute)) add(`attribut ${attribute} déclaré mais absent`);
    }
    for (const { group, options } of member_of) {
      const membership = `${group} (${options.join(', ')})`;
      const isDeclared = declared.memberOf[group]?.toSorted().join(', ') === options.join(', ');
      if (!isPredefined && !allowedMemberships.includes(`${name} → ${membership}`)) {
        add(`appartenance à ${membership} toujours refusée`);
      } else if (!isDeclared) add(`appartenance à ${membership} non déclarée`);
    }
    for (const [group, options] of Object.entries(declared.memberOf)) {
      if (!member_of.some((membership) => membership.group === group)) {
        add(`appartenance à ${group} (${options.join(', ')}) déclarée mais absente`);
      }
    }
  }
  for (const name of Object.keys(declaration.roles)) {
    if (!roles.some((role) => role.name === name)) faults.push(`${name} : rôle déclaré mais absent de la base`);
  }
  for (const { target, name } of settings) faults.push(`${target} : réglage ${name} par défaut refusé`);
  return faults;
}

/** Rend les écarts entre la base et la déclaration. Liste vide : conforme. */
export async function isolationFaults(
  client: pg.Client,
  declaration: IsolationDeclaration,
  testTitles: ReadonlySet<string>,
): Promise<string[]> {
  const catalog = await readCatalog(client);
  return [
    ...containerFaults(catalog, declaration),
    ...relationFaults(catalog, declaration, testTitles),
    ...functionFaults(catalog, declaration),
    ...roleFaults(catalog, declaration),
    ...serverFaults(catalog),
  ];
}
