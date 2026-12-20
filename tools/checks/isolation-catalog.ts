// Ce que le catalogue de PostgreSQL dit de l'isolation. Aucune règle ici : elles sont dans isolation.ts.
import type pg from 'pg';

export interface Policy {
  permissive: boolean;
  all_commands: boolean;
  everyone: boolean;
  using: string | null;
  check: string | null;
}
export interface Relation {
  name: string;
  /** pg_class.relkind */
  kind: string;
  /** Extension à laquelle l'objet appartient. */
  extension: string | null;
  owner: string;
  rls: boolean;
  forced: boolean;
  partition: boolean;
  parents: string[];
  has_tenant: boolean;
  tenant_ok: boolean;
  unique_ok: boolean;
  policies: Policy[];
  /** Règles de réécriture, sauf celle qui définit une vue. */
  rules: string[];
  security_barrier: boolean;
  /** Pour une vue : relations lues, à travers d'autres vues aussi. */
  reads: string[];
}
export interface Grant {
  kind: 'database' | 'schema' | 'relation' | 'function' | 'default';
  object: string;
  role: string;
  /** « SELECT », ou « SELECT (colonne, colonne) ». */
  right: string;
  grantable: boolean;
}
export interface Role {
  name: string;
  attributes: string[];
  member_of: { group: string; options: string[] }[];
}

// Ni les objets de PostgreSQL, ni ceux des sessions (pg_temp, pg_toast).
const inProduct = "n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'";
const extensionOf = (catalog: 'pg_class' | 'pg_proc', object: string) => `(
  SELECT e.extname FROM pg_depend d JOIN pg_extension e ON e.oid = d.refobjid
  WHERE d.classid = '${catalog}'::regclass AND d.objid = ${object}
    AND d.refclassid = 'pg_extension'::regclass AND d.deptype = 'e')`;
const functionName =
  "n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'";

const relationsQuery = `
  WITH RECURSIVE reads(view, relation) AS (
    SELECT r.ev_class, d.refobjid
    FROM pg_rewrite r JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass AND d.objid = r.oid
    WHERE d.refclassid = 'pg_class'::regclass AND d.refobjid <> r.ev_class
    UNION
    SELECT reads.view, d.refobjid
    FROM reads JOIN pg_rewrite r ON r.ev_class = reads.relation
    JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass AND d.objid = r.oid
    WHERE d.refclassid = 'pg_class'::regclass AND d.refobjid <> r.ev_class
  )
  SELECT
    n.nspname || '.' || c.relname AS name,
    c.relkind::text AS kind,
    ${extensionOf('pg_class', 'c.oid')} AS extension,
    pg_get_userbyid(c.relowner)::text AS owner,
    c.relrowsecurity AS rls,
    c.relforcerowsecurity AS forced,
    c.relispartition AS partition,
    ARRAY(
      SELECT pn.nspname || '.' || pc.relname
      FROM pg_inherits i JOIN pg_class pc ON pc.oid = i.inhparent JOIN pg_namespace pn ON pn.oid = pc.relnamespace
      WHERE i.inhrelid = c.oid ORDER BY 1
    ) AS parents,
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
    ), '[]') AS policies,
    ARRAY(
      SELECT r.rulename::text FROM pg_rewrite r WHERE r.ev_class = c.oid AND r.rulename <> '_RETURN' ORDER BY 1
    ) AS rules,
    coalesce((
      SELECT o.option_value::boolean FROM pg_options_to_table(c.reloptions) o
      WHERE o.option_name = 'security_barrier'
    ), false) AS security_barrier,
    ARRAY(
      SELECT rn.nspname || '.' || rc.relname
      FROM reads JOIN pg_class rc ON rc.oid = reads.relation JOIN pg_namespace rn ON rn.oid = rc.relnamespace
      WHERE reads.view = c.oid AND c.relkind = 'v' AND rc.relkind <> 'v' ORDER BY 1
    ) AS reads
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_attribute t
    ON t.attrelid = c.oid AND t.attname = 'tenant_id' AND NOT t.attisdropped
  -- Tout sauf les index, les types composés et le stockage TOAST : un genre nouveau sera donc vu.
  WHERE c.relkind NOT IN ('i', 'I', 'c', 't') AND ${inProduct}
  ORDER BY 1`;

// Sans droit écrit, PostgreSQL applique ses droits d'origine : acldefault les donne.
const grantsQuery = `
  WITH entries(kind, object, owner, acl) AS (
    -- En texte : le type « name » couperait une signature à 63 caractères, et un droit en trop passerait.
    SELECT 'database', ''::text, datdba, coalesce(datacl, acldefault('d', datdba))
    FROM pg_database WHERE datname = current_database()
    UNION ALL
    SELECT 'schema', n.nspname::text, n.nspowner, coalesce(n.nspacl, acldefault('n', n.nspowner))
    FROM pg_namespace n WHERE ${inProduct}
    UNION ALL
    SELECT 'relation', n.nspname || '.' || c.relname, c.relowner,
      coalesce(c.relacl, acldefault(CASE c.relkind WHEN 'S' THEN 's' ELSE 'r' END::"char", c.relowner))
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind NOT IN ('i', 'I', 'c', 't') AND ${inProduct}
    UNION ALL
    SELECT 'function', ${functionName}, p.proowner, coalesce(p.proacl, acldefault('f', p.proowner))
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.prosecdef AND ${inProduct}
    UNION ALL
    SELECT 'default', oid::text, defaclrole, defaclacl FROM pg_default_acl
  ), rights AS (
    SELECT e.kind, e.object, a.grantee, a.privilege_type AS "right", a.is_grantable AS grantable
    FROM entries e, aclexplode(e.acl) a WHERE a.grantee <> e.owner
    UNION ALL
    SELECT 'relation', n.nspname || '.' || c.relname, a.grantee,
      a.privilege_type || ' (' || string_agg(t.attname, ', ' ORDER BY t.attname) || ')', bool_or(a.is_grantable)
    FROM pg_attribute t
    JOIN pg_class c ON c.oid = t.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace,
    aclexplode(t.attacl) a
    WHERE NOT t.attisdropped AND a.grantee <> c.relowner AND ${inProduct}
    GROUP BY n.nspname, c.relname, a.grantee, a.privilege_type
  ), named AS (
    SELECT kind, object, "right", grantable,
      CASE grantee WHEN 0 THEN 'PUBLIC' ELSE pg_get_userbyid(grantee)::text END AS role
    FROM rights
  )
  SELECT * FROM named ORDER BY kind, object, role COLLATE "C", "right" COLLATE "C"`;

const uniqueIndexesQuery = `
  SELECT n.nspname || '.' || c.relname AS source, x.relname::text AS name,
    'tenant_id' = ANY (k.columns) AS has_tenant,
    i.indisprimary AND k.columns = ARRAY['id'] AS is_id_key
  FROM pg_index i
  JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_class x ON x.oid = i.indexrelid,
  LATERAL (
    -- Une colonne seulement incluse ne compte pas ; une expression donne une colonne sans nom.
    SELECT array_agg(coalesce(a.attname::text, '') ORDER BY key.position) AS columns
    FROM unnest(i.indkey::int2[]) WITH ORDINALITY key(attnum, position)
    LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = key.attnum
    WHERE key.position <= i.indnkeyatts
  ) k
  WHERE (i.indisunique OR i.indisexclusion) AND ${inProduct}
  ORDER BY 1, 2`;

const foreignKeysQuery = `
  SELECT
    k.conname::text AS name,
    n.nspname || '.' || s.relname AS source,
    tn.nspname || '.' || t.relname AS target,
    k.conenforced AND k.convalidated AS reliable,
    EXISTS (
      SELECT FROM unnest(k.conkey, k.confkey) AS pair(source_column, target_column)
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = pair.source_column
      JOIN pg_attribute b ON b.attrelid = k.confrelid AND b.attnum = pair.target_column
      WHERE a.attname = 'tenant_id' AND b.attname = 'tenant_id'
    ) AS tenant_paired
  FROM pg_constraint k
  JOIN pg_class s ON s.oid = k.conrelid JOIN pg_namespace n ON n.oid = s.relnamespace
  JOIN pg_class t ON t.oid = k.confrelid JOIN pg_namespace tn ON tn.oid = t.relnamespace
  WHERE k.contype = 'f' AND ${inProduct}
  ORDER BY 2, 1`;

// Les fonctions d'une extension sont ouvertes à tous par nature ; une SECURITY DEFINER est toujours examinée.
const functionsQuery = `
  SELECT ${functionName} AS name, p.prosecdef AS definer, pg_get_userbyid(p.proowner)::text AS owner,
    coalesce(p.proconfig @> ARRAY['search_path=""'], false) AS path_fixed,
    has_function_privilege('public', p.oid, 'EXECUTE') AS is_public
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE ${inProduct} AND (p.prosecdef OR ${extensionOf('pg_proc', 'p.oid')} IS NULL)
  ORDER BY 1`;

// Le rôle d'amorçage (oid 10) est le superutilisateur créé avec le serveur : il ne peut pas être retiré.
const rolesQuery = `
  SELECT r.rolname::text AS name,
    array_remove(ARRAY[
      CASE WHEN r.rolbypassrls THEN 'BYPASSRLS' END, CASE WHEN r.rolcreatedb THEN 'CREATEDB' END,
      CASE WHEN r.rolcreaterole THEN 'CREATEROLE' END, CASE WHEN r.rolcanlogin THEN 'LOGIN' END,
      CASE WHEN r.rolreplication THEN 'REPLICATION' END, CASE WHEN r.rolsuper THEN 'SUPERUSER' END
    ], NULL) AS attributes,
    coalesce((
      SELECT json_agg(json_build_object('group', m.name, 'options', m.options) ORDER BY m.name)
      FROM (
        SELECT g.rolname AS name, array_remove(ARRAY[
          CASE WHEN bool_or(a.admin_option) THEN 'ADMIN' END, CASE WHEN bool_or(a.inherit_option) THEN 'INHERIT' END,
          CASE WHEN bool_or(a.set_option) THEN 'SET' END], NULL) AS options
        FROM pg_auth_members a JOIN pg_roles g ON g.oid = a.roleid
        WHERE a.member = r.oid GROUP BY g.rolname
      ) m
    ), '[]') AS member_of
  FROM pg_roles r WHERE r.oid <> 10
  ORDER BY 1`;

const defaultPrivilegesQuery = `
  SELECT d.oid::text AS id, pg_get_userbyid(d.defaclrole) || ' : ' || CASE d.defaclobjtype
      WHEN 'r' THEN 'tables' WHEN 'S' THEN 'sequences' WHEN 'f' THEN 'functions'
      WHEN 'T' THEN 'types' WHEN 'n' THEN 'schemas' ELSE d.defaclobjtype::text END
    || coalesce(' dans ' || n.nspname, '') AS name
  FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
  ORDER BY 2`;

// Droits ajoutés aux objets de PostgreSQL lui-même. Ses droits d'origine sont dans pg_init_privs
// quand ils diffèrent du cas général, que donne acldefault.
const inSystem = "n.nspname IN ('pg_catalog', 'information_schema', 'pg_toast')";
const systemGrantsQuery = `
  WITH objects(object, owner, acl, class, oid, part) AS (
    SELECT n.nspname::text, n.nspowner, coalesce(n.nspacl, acldefault('n', n.nspowner)), 'pg_namespace'::regclass, n.oid, 0
    FROM pg_namespace n WHERE ${inSystem}
    UNION ALL
    SELECT ${functionName}, p.proowner, coalesce(p.proacl, acldefault('f', p.proowner)), 'pg_proc'::regclass, p.oid, 0
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE ${inSystem}
    UNION ALL
    SELECT n.nspname || '.' || c.relname, c.relowner, coalesce(c.relacl, acldefault('r', c.relowner)),
      'pg_class'::regclass, c.oid, 0
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'v') AND ${inSystem}
    UNION ALL
    SELECT n.nspname || '.' || c.relname || ' (' || a.attname || ')', c.relowner, a.attacl,
      'pg_class'::regclass, c.oid, a.attnum
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE a.attacl IS NOT NULL AND ${inSystem}
  ), added AS (
    SELECT o.object, x.grantee, x.privilege_type
    FROM objects o, aclexplode(o.acl) x WHERE x.grantee <> o.owner
    EXCEPT
    SELECT o.object, x.grantee, x.privilege_type
    FROM objects o
    LEFT JOIN pg_init_privs i ON i.classoid = o.class AND i.objoid = o.oid AND i.objsubid = o.part,
    aclexplode(coalesce(i.initprivs, CASE WHEN o.part = 0 THEN
      acldefault(CASE o.class WHEN 'pg_proc'::regclass THEN 'f' WHEN 'pg_namespace'::regclass THEN 'n'
        ELSE 'r' END::"char", o.owner) END)) x
  )
  SELECT object, privilege_type AS "right",
    CASE grantee WHEN 0 THEN 'PUBLIC' ELSE pg_get_userbyid(grantee)::text END AS role
  FROM added
  -- Vues de lecture ouvertes à tous dès l'origine, mais que pg_init_privs ne note pas.
  WHERE NOT (object ~ '^information_schema(\\.|$)' AND grantee = 0 AND privilege_type IN ('SELECT', 'USAGE'))
  ORDER BY 1, 3, 2`;

// Objets qui donneraient un pouvoir sans passer par un droit. Un objet créé après l'initialisation du
// serveur a un oid d'au moins 16384.
const serverObjectsQuery = `
  WITH system(object, owner, oid) AS (
    SELECT ${functionName}, p.proowner, p.oid
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE ${inSystem}
    UNION ALL
    SELECT n.nspname || '.' || c.relname, c.relowner, c.oid
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE ${inSystem} AND n.nspname <> 'pg_toast'
    UNION ALL
    SELECT n.nspname::text, n.nspowner, n.oid FROM pg_namespace n WHERE ${inSystem}
  )
  SELECT object, 'appartient à ' || pg_get_userbyid(owner) || ', refusé pour un objet de PostgreSQL' AS fault
  FROM system WHERE owner <> 10
  UNION ALL
  SELECT object, 'ajouté aux objets de PostgreSQL, refusé' FROM system WHERE oid >= 16384
  UNION ALL
  SELECT n.nspname || '.' || c.relname, 'déclencheur ' || t.tgname || ' désactivé'
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE t.tgenabled NOT IN ('O', 'A') AND ${inProduct}
  UNION ALL
  SELECT 'abonnement ' || subname, 'refusé' FROM pg_subscription
  UNION ALL
  SELECT 'accès distant ' || fdwname, 'refusé' FROM pg_foreign_data_wrapper
  ORDER BY 1, 2`;

// Le rôle d'amorçage possède tous les paramètres.
const parameterGrantsQuery = `
  SELECT p.parname AS object, a.privilege_type AS "right",
    CASE a.grantee WHEN 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee)::text END AS role
  FROM pg_parameter_acl p, aclexplode(p.paracl) a WHERE a.grantee <> 10 ORDER BY 1, 3, 2`;

// Aucun réglage par défaut : un client posé d'avance remplirait le contexte sans contrôle, et
// session_replication_role couperait les clés étrangères et les déclencheurs.
const settingsQuery = `
  SELECT coalesce(r.rolname::text, 'toute la base') AS target, split_part(c.setting, '=', 1) AS name
  FROM pg_db_role_setting s CROSS JOIN unnest(s.setconfig) c(setting) LEFT JOIN pg_roles r ON r.oid = s.setrole
  WHERE s.setdatabase IN (0, (SELECT oid FROM pg_database WHERE datname = current_database()))
  ORDER BY 1, 2`;

/** Un droit sur un objet du serveur, hors des schémas du produit. */
export interface ServerGrant {
  object: string;
  role: string;
  right: string;
}

export async function readCatalog(client: pg.Client) {
  // Sans chemin de recherche, une fonction homonyme glissée dans un schéma apparaît avec son nom complet.
  await client.query("SELECT set_config('search_path', '', false)");
  const read = async <T extends object>(sql: string) => (await client.query<T>(sql)).rows;
  return {
    databaseOwner: (
      await read<{ owner: string }>(
        'SELECT pg_get_userbyid(datdba)::text AS owner FROM pg_database WHERE datname = current_database()',
      )
    )[0]?.owner,
    schemas: await read<{ name: string; owner: string }>(
      `SELECT n.nspname::text AS name, pg_get_userbyid(n.nspowner)::text AS owner
       FROM pg_namespace n WHERE ${inProduct} ORDER BY 1`,
    ),
    extensions: (await read<{ name: string }>('SELECT extname::text AS name FROM pg_extension ORDER BY 1')).map(
      ({ name }) => name,
    ),
    relations: await read<Relation>(relationsQuery),
    grants: await read<Grant>(grantsQuery),
    uniqueIndexes: await read<{ source: string; name: string; has_tenant: boolean; is_id_key: boolean }>(
      uniqueIndexesQuery,
    ),
    foreignKeys: await read<{
      name: string;
      source: string;
      target: string;
      reliable: boolean;
      tenant_paired: boolean;
    }>(foreignKeysQuery),
    functions: await read<{
      name: string;
      definer: boolean;
      owner: string;
      path_fixed: boolean;
      is_public: boolean;
    }>(functionsQuery),
    roles: await read<Role>(rolesQuery),
    defaultPrivileges: await read<{ id: string; name: string }>(defaultPrivilegesQuery),
    settings: await read<{ target: string; name: string }>(settingsQuery),
    systemGrants: await read<ServerGrant>(systemGrantsQuery),
    serverObjects: await read<{ object: string; fault: string }>(serverObjectsQuery),
    parameterGrants: await read<ServerGrant>(parameterGrantsQuery),
    publications: await read<{ name: string }>('SELECT pubname::text AS name FROM pg_publication ORDER BY 1'),
    largeObjects: await read<{ id: string }>('SELECT oid::text AS id FROM pg_largeobject_metadata ORDER BY oid'),
  };
}
export type Catalog = Awaited<ReturnType<typeof readCatalog>>;
