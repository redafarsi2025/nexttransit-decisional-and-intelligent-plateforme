-- migrate:up
-- Mots de passe, sessions, jetons de compte et invitations (docs/gate-0/01-schema-noyau.md, partie 3.1).
-- Un jeton n'est jamais stocké : seule son empreinte SHA-256 l'est.

-- Les trois premières tables sont globales. Seules les fonctions étroites y accèdent.
CREATE TABLE iam.credential (
  user_id uuid PRIMARY KEY REFERENCES iam.user_identity (id),
  secret_hash text NOT NULL CHECK (secret_hash LIKE '$argon2id$%'),
  changed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE iam.session (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL REFERENCES iam.user_identity (id),
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  active_tenant_id uuid, -- NULL : la personne doit choisir
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CONSTRAINT session_active_tenant_fkey FOREIGN KEY (active_tenant_id) REFERENCES iam.tenant (tenant_id),
  CHECK (expires_at > created_at)
);
CREATE INDEX session_user_idx ON iam.session (user_id);

-- À l'inscription, aucune identité n'existe encore : le jeton porte l'adresse à prouver.
CREATE TABLE iam.account_token (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  purpose text NOT NULL CHECK (purpose IN ('SIGNUP', 'RECOVERY')),
  email text CHECK (email = btrim(email) AND email LIKE '_%@_%'),
  user_id uuid REFERENCES iam.user_identity (id),
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  CONSTRAINT account_token_signup_check CHECK ((purpose = 'SIGNUP') = (email IS NOT NULL)),
  CONSTRAINT account_token_recovery_check CHECK ((purpose = 'RECOVERY') = (user_id IS NOT NULL)),
  CHECK (expires_at > created_at)
);
CREATE INDEX account_token_user_idx ON iam.account_token (user_id);

CREATE TABLE iam.invitation (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  email text NOT NULL CHECK (email = btrim(email) AND email LIKE '_%@_%'),
  role_code text NOT NULL REFERENCES iam.role (code),
  scope text NOT NULL CHECK (scope IN ('TENANT', 'NODE')),
  org_node_id uuid,
  token_hash bytea UNIQUE CHECK (octet_length(token_hash) = 32), -- NULL jusqu'à l'envoi du message
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  cancelled_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  CONSTRAINT invitation_author_fkey FOREIGN KEY (tenant_id, created_by)
    REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT invitation_node_fkey FOREIGN KEY (tenant_id, org_node_id)
    REFERENCES org.org_node (tenant_id, id),
  CONSTRAINT invitation_target_check CHECK ((scope = 'NODE') = (org_node_id IS NOT NULL)),
  CONSTRAINT invitation_support_check CHECK (role_code <> 'SUPPORT'),
  CONSTRAINT invitation_end_check CHECK (accepted_at IS NULL OR cancelled_at IS NULL),
  CHECK (expires_at > created_at)
);
CREATE INDEX invitation_email_idx ON iam.invitation (tenant_id, lower(email));
ALTER TABLE iam.invitation ENABLE ROW LEVEL SECURITY;
ALTER TABLE iam.invitation FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON iam.invitation
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
-- L'application n'accepte pas une invitation et n'en choisit pas le jeton : le worker le crée à l'envoi.
GRANT SELECT (id, tenant_id, email, role_code, scope, org_node_id, created_at, created_by, expires_at,
    accepted_at, cancelled_at, version),
  INSERT (tenant_id, email, role_code, scope, org_node_id, created_by, expires_at),
  UPDATE (cancelled_at, version)
  ON iam.invitation TO nt_app;
GRANT SELECT (id, tenant_id, email, expires_at, accepted_at, cancelled_at, version),
  UPDATE (token_hash, version)
  ON iam.invitation TO nt_worker;

-- Une invitation acceptée ou annulée ne se rouvre pas, et ne reçoit plus de jeton.
CREATE TRIGGER invitation_stays_closed BEFORE UPDATE ON iam.invitation FOR EACH ROW
  WHEN (OLD.accepted_at IS NOT NULL OR OLD.cancelled_at IS NOT NULL)
  EXECUTE FUNCTION iam.refuse_change();

-- Le fuseau se vérifie sur la liste de PostgreSQL : un nom bien formé mais inconnu fausserait les échéances.
CREATE FUNCTION iam.check_timezone() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_timezone_names
    WHERE name = NEW.timezone
      AND name ~ '^(UTC$|(Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific)/)'
  ) THEN
    RAISE EXCEPTION 'Fuseau inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'tenant_timezone_known';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER tenant_timezone_known BEFORE INSERT OR UPDATE OF timezone ON iam.tenant
  FOR EACH ROW EXECUTE FUNCTION iam.check_timezone();

-- migrate:down
