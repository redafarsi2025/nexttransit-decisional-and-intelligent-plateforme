-- migrate:up
-- Personnes, clients et appartenances (docs/gate-0/01-schema-noyau.md, partie 3.1).

-- Global : une personne peut appartenir à plusieurs clients. Aucun droit à nt_app.
CREATE TABLE iam.user_identity (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  email text NOT NULL CHECK (email = btrim(email) AND email LIKE '_%@_%'),
  email_verified_at timestamptz,
  display_name text NOT NULL CHECK (btrim(display_name) <> ''),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISABLED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0)
);
CREATE UNIQUE INDEX user_identity_email_key ON iam.user_identity (lower(email));

-- tenant_id répète id : la table suit ainsi la même politique que toutes les autres.
-- Pays, fuseau et devise n'ont pas de valeur par défaut : le client les choisit.
CREATE TABLE iam.tenant (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL UNIQUE,
  name text NOT NULL CHECK (btrim(name) <> ''),
  country_code text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  timezone text NOT NULL CHECK (btrim(timezone) <> ''),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  default_locale text NOT NULL DEFAULT 'fr' CHECK (default_locale IN ('fr', 'ar', 'en')),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'CLOSED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  CHECK (tenant_id = id)
);
ALTER TABLE iam.tenant ENABLE ROW LEVEL SECURITY;
ALTER TABLE iam.tenant FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON iam.tenant
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
-- Changer de devise ou de pays fausserait les montants déjà saisis : l'application ne le peut pas.
GRANT SELECT, UPDATE (name, timezone, default_locale, version) ON iam.tenant TO nt_app;
GRANT SELECT ON iam.tenant TO nt_worker;

CREATE TABLE iam.tenant_membership (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  user_id uuid NOT NULL REFERENCES iam.user_identity (id),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'REVOKED')),
  locale text CHECK (locale IN ('fr', 'ar', 'en')), -- NULL : la langue du client
  joined_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid, -- NULL : créée par la plateforme, à l'inscription
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, user_id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CHECK ((status = 'REVOKED') = (revoked_at IS NOT NULL)),
  CHECK (revoked_at >= joined_at)
);
CREATE INDEX tenant_membership_user_idx ON iam.tenant_membership (user_id);
ALTER TABLE iam.tenant_membership ENABLE ROW LEVEL SECURITY;
ALTER TABLE iam.tenant_membership FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON iam.tenant_membership
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, UPDATE (status, locale, revoked_at, version) ON iam.tenant_membership TO nt_app;
GRANT SELECT ON iam.tenant_membership TO nt_worker;

-- Le seul chemin de nt_app vers le nom et l'adresse d'une personne. La RLS de tenant_membership
-- s'applique aussi au propriétaire de la vue : sans client posé, aucune ligne.
CREATE VIEW iam.tenant_member_view WITH (security_barrier) AS
  SELECT m.tenant_id, m.id AS membership_id, u.display_name, u.email, m.status
  FROM iam.tenant_membership m
  JOIN iam.user_identity u ON u.id = m.user_id
  WHERE m.status <> 'REVOKED';
GRANT SELECT ON iam.tenant_member_view TO nt_app;

-- migrate:down
