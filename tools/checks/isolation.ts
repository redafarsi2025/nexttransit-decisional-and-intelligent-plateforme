import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';

/** Portées du document maître, §8.2. */
const scopes = ['GLOBAL_CATALOG', 'TENANT_SCOPED', 'SHARED_VERSIONED', 'TECHNICAL_INTERNAL'];

/** database/isolation.json */
export interface IsolationDeclaration {
  /** « schéma.table » → portée */
  tables: Record<string, string>;
  /** Liste fermée des fonctions SECURITY DEFINER : « schéma.nom(types) » */
  definerFunctions: string[];
}

export function readDeclaration(root: string): IsolationDeclaration {
  return JSON.parse(
    readFileSync(join(root, 'database/isolation.json'), 'utf8'),
  ) as IsolationDeclaration;
}

// L'expression du schéma (docs/gate-0/01-schema-noyau.md), telle que PostgreSQL la réécrit.
const tenantExpression =
  "(tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)";

// Les objets du produit : ni ceux de PostgreSQL, ni ceux d'une extension comme PostGIS.
const isProduct = (catalog: 'pg_class' | 'pg_proc', object: string, schema: string) => `
  ${schema} !~ '^pg_' AND ${schema} <> 'information_schema'
  AND NOT EXISTS (
    SELECT FROM pg_depend d
    WHERE d.classid = '${catalog}'::regclass AND d.objid = ${object} AND d.deptype = 'e'
  )`;

const tablesQuery = `
  SELECT
    n.nspname || '.' || c.relname AS name,
    c.relkind IN ('v', 'S') AS undeclared_kind,
    pg_get_userbyid(c.relowner) AS owner,
    c.relrowsecurity AS rls,
    c.relforcerowsecurity AS forced,
    t.attnum IS NOT NULL AS has_tenant,
    coalesce(t.atttypid = 'uuid'::regtype AND t.attnotnull, false) AS tenant_ok,
    EXISTS (
      SELECT FROM pg_index i
      WHERE i.indrelid = c.oid AND i.indisunique AND i.indisvalid
        AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts = 2
        AND (SELECT array_agg(a.attname::text ORDER BY k.position)
             FROM unnest(i.indkey::int2[]) WITH ORDINALITY k(attnum, position)
             JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
             WHERE k.position <= 2) = ARRAY['tenant_id', 'id']
    ) AS unique_ok,
    coalesce((
      SELECT json_agg(json_build_object(
        'permissive', p.polpermissive,
        'all_commands', p.polcmd = '*',
        'everyone', p.polroles = '{0}'::oid[],
        'using', pg_get_expr(p.polqual, p.polrelid),
        'check', pg_get_expr(p.polwithcheck, p.polrelid)))
      FROM pg_policy p WHERE p.polrelid = c.oid
    ), '[]') AS policies
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_attribute t
    ON t.attrelid = c.oid AND t.attname = 'tenant_id' AND NOT t.attisdropped
  WHERE c.relkind IN ('r', 'p', 'm', 'f', 'v', 'S') AND ${isProduct('pg_class', 'c.oid', 'n.nspname')}
  ORDER BY 1`;

const foreignKeysQuery = `
  SELECT
    k.conname AS name,
    sn.nspname || '.' || s.relname AS source,
    tn.nspname || '.' || t.relname AS target,
    EXISTS (
      SELECT FROM unnest(k.conkey, k.confkey) AS pair(source_column, target_column)
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = pair.source_column
      JOIN pg_attribute b ON b.attrelid = k.confrelid AND b.attnum = pair.target_column
      WHERE a.attname = 'tenant_id' AND b.attname = 'tenant_id'
    ) AS tenant_paired
  FROM pg_constraint k
  JOIN pg_class s ON s.oid = k.conrelid JOIN pg_namespace sn ON sn.oid = s.relnamespace
  JOIN pg_class t ON t.oid = k.confrelid JOIN pg_namespace tn ON tn.oid = t.relnamespace
  WHERE k.contype = 'f'
  ORDER BY 1`;

const definersQuery = `
  SELECT
    n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS name,
    pg_get_userbyid(p.proowner) AS owner,
    coalesce(p.proconfig @> ARRAY['search_path=""'], false) AS path_fixed,
    has_function_privilege('public', p.oid, 'EXECUTE') AS is_public
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE p.prosecdef AND ${isProduct('pg_proc', 'p.oid', 'n.nspname')}
  ORDER BY 1`;

// Le rôle d'amorçage (oid 10) est le superutilisateur créé avec le serveur : il ne peut pas être retiré.
// Pouvoir devenir un rôle privilégié, ou nt_owner qui peut couper la RLS, revient au même.
// Seul nt_owner peut devenir nt_definer.
const rolesQuery = `
  SELECT r.rolname AS name, r.rolsuper OR r.rolbypassrls AS direct,
    (SELECT string_agg(g.rolname, ', ') FROM pg_roles g
     WHERE (g.rolsuper OR g.rolbypassrls OR g.rolname = 'nt_owner') AND g.oid <> r.oid
       AND NOT (r.rolname = 'nt_owner' AND g.rolname = 'nt_definer')
       AND pg_has_role(r.oid, g.oid, 'MEMBER')) AS through
  FROM pg_roles r
  WHERE r.rolcanlogin AND r.oid <> 10 AND r.rolname <> 'nt_backup'
  ORDER BY 1`;

interface Policy {
  permissive: boolean;
  all_commands: boolean;
  everyone: boolean;
  using: string | null;
  check: string | null;
}
interface Table {
  name: string;
  undeclared_kind: boolean;
  owner: string;
  rls: boolean;
  forced: boolean;
  has_tenant: boolean;
  tenant_ok: boolean;
  unique_ok: boolean;
  policies: Policy[];
}

function tenantTableFaults(table: Table): string[] {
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

/** Lit le catalogue de PostgreSQL et rend les écarts à la règle d'isolation. Liste vide : conforme. */
export async function isolationFaults(
  client: pg.Client,
  declaration: IsolationDeclaration,
): Promise<string[]> {
  // Sans chemin de recherche, une fonction homonyme glissée dans un schéma apparaît avec son nom complet.
  await client.query("SELECT set_config('search_path', '', false)");
  const faults: string[] = [];

  const { rows: tables } = await client.query<Table>(tablesQuery);
  const isTenantScoped = (name: string) => declaration.tables[name] === 'TENANT_SCOPED';

  for (const table of tables) {
    const add = (fault: string) => faults.push(`${table.name} : ${fault}`);
    if (table.owner !== 'nt_owner') add(`appartient à ${table.owner}, pas à nt_owner`);
    if (table.undeclared_kind) continue; // vue ou séquence : seul le propriétaire compte
    const scope = declaration.tables[table.name];
    if (!scope) add('table non déclarée dans database/isolation.json');
    else if (!scopes.includes(scope)) add(`portée inconnue : ${scope}`);
    else if (scope === 'TENANT_SCOPED') tenantTableFaults(table).forEach(add);
    else if (table.has_tenant && scope !== 'TECHNICAL_INTERNAL') {
      add(`porte tenant_id mais est déclarée ${scope}`);
    }
  }
  const existing = new Set(tables.filter((t) => !t.undeclared_kind).map((t) => t.name));
  for (const name of Object.keys(declaration.tables)) {
    if (!existing.has(name)) faults.push(`${name} : déclarée mais absente de la base`);
  }

  const { rows: keys } = await client.query<{
    name: string;
    source: string;
    target: string;
    tenant_paired: boolean;
  }>(foreignKeysQuery);
  for (const key of keys) {
    if (isTenantScoped(key.source) && isTenantScoped(key.target) && !key.tenant_paired) {
      faults.push(`${key.source} : la clé ${key.name} vers ${key.target} ne porte pas tenant_id`);
    }
  }

  const { rows: definers } = await client.query<{
    name: string;
    owner: string;
    path_fixed: boolean;
    is_public: boolean;
  }>(definersQuery);
  for (const definer of definers) {
    const add = (fault: string) => faults.push(`${definer.name} : ${fault}`);
    if (!declaration.definerFunctions.includes(definer.name)) add('SECURITY DEFINER hors de la liste fermée');
    if (definer.owner !== 'nt_definer') add(`appartient à ${definer.owner}, pas à nt_definer`);
    if (!definer.path_fixed) add("search_path doit être fixé à ''");
    if (definer.is_public) add('exécutable par PUBLIC');
  }
  for (const name of declaration.definerFunctions) {
    if (!definers.some((d) => d.name === name)) faults.push(`${name} : déclarée mais absente de la base`);
  }

  const { rows: roles } = await client.query<{
    name: string;
    direct: boolean;
    through: string | null;
  }>(rolesQuery);
  for (const role of roles) {
    if (role.direct) faults.push(`${role.name} : SUPERUSER ou BYPASSRLS interdit`);
    if (role.through) faults.push(`${role.name} : contourne la RLS en devenant ${role.through}`);
  }
  return faults;
}
