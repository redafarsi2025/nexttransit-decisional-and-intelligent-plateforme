-- migrate:up
-- Rôles, permissions, attributions et accès support (document maître, §30.3, §30.4 et §31.5).
-- HYPOTHÈSE jusqu'au premier client (O-07) : correspondance entre rôles et permissions.

CREATE TABLE iam.role (code text PRIMARY KEY);
CREATE TABLE iam.permission (code text PRIMARY KEY CHECK (code ~ '^[a-z_]+\.[a-z_]+$'));
CREATE TABLE iam.role_permission (
  role_code text NOT NULL REFERENCES iam.role (code),
  permission_code text NOT NULL REFERENCES iam.permission (code),
  PRIMARY KEY (role_code, permission_code)
);
GRANT SELECT ON iam.role, iam.permission, iam.role_permission TO nt_app, nt_worker;

INSERT INTO iam.role (code) VALUES
  ('TENANT_ADMIN'), ('EXECUTIVE'), ('FINANCE_EXECUTIVE'), ('FLEET_MANAGER'), ('WORKSHOP_MANAGER'),
  ('TECHNICIAN'), ('OPERATOR'), ('CONTROLLER'), ('AUDITOR'), ('SUPPORT');
INSERT INTO iam.permission (code) VALUES
  ('organization.read'), ('organization.manage'), ('member.read'), ('member.manage'),
  ('role.assign'), ('settings.manage'), ('support.grant');
-- TECHNICIAN et OPERATOR n'ont rien ici : leurs droits viendront avec les modules qu'ils utilisent.
INSERT INTO iam.role_permission (role_code, permission_code)
  SELECT 'TENANT_ADMIN', code FROM iam.permission
  UNION ALL VALUES
    ('EXECUTIVE', 'organization.read'),
    ('FINANCE_EXECUTIVE', 'organization.read'),
    ('FLEET_MANAGER', 'organization.read'),
    ('WORKSHOP_MANAGER', 'organization.read'),
    ('CONTROLLER', 'organization.read'),
    ('AUDITOR', 'organization.read'),
    ('AUDITOR', 'member.read'),
    ('SUPPORT', 'organization.read');

-- created_by est l'appartenance qui a donné le rôle. created_at n'est pas modifiable par
-- l'application : un rôle ne peut donc pas être antidaté.
CREATE TABLE iam.role_assignment (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  membership_id uuid NOT NULL,
  role_code text NOT NULL REFERENCES iam.role (code),
  scope text NOT NULL CHECK (scope IN ('TENANT', 'NODE')),
  org_node_id uuid,
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  CONSTRAINT role_assignment_membership_fkey FOREIGN KEY (tenant_id, membership_id)
    REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT role_assignment_node_fkey FOREIGN KEY (tenant_id, org_node_id)
    REFERENCES org.org_node (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT role_assignment_target_check CHECK ((scope = 'NODE') = (org_node_id IS NOT NULL)),
  CONSTRAINT role_assignment_support_check CHECK (role_code <> 'SUPPORT'),
  CHECK (valid_from >= created_at),
  CHECK (valid_to >= valid_from)
);
CREATE INDEX role_assignment_membership_idx ON iam.role_assignment (tenant_id, membership_id);
-- Deux fois le même rôle ouvert : en retirer un laisserait croire que l'accès est fermé.
CREATE UNIQUE INDEX role_assignment_open_key
  ON iam.role_assignment (tenant_id, membership_id, role_code, org_node_id) NULLS NOT DISTINCT
  WHERE valid_to IS NULL;
ALTER TABLE iam.role_assignment ENABLE ROW LEVEL SECURITY;
ALTER TABLE iam.role_assignment FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON iam.role_assignment
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT,
  INSERT (tenant_id, membership_id, role_code, scope, org_node_id, valid_from, valid_to, created_by),
  UPDATE (valid_to, version)
  ON iam.role_assignment TO nt_app;
GRANT SELECT ON iam.role_assignment TO nt_worker;

-- L'échéance se compte depuis created_at, que l'application ne choisit pas.
CREATE TABLE iam.support_access_grant (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  user_id uuid NOT NULL,
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  scope text NOT NULL CHECK (scope IN ('TENANT', 'NODE')),
  org_node_id uuid,
  granted_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  CONSTRAINT support_access_grant_user_fkey FOREIGN KEY (user_id) REFERENCES iam.user_identity (id),
  CONSTRAINT support_access_grant_node_fkey FOREIGN KEY (tenant_id, org_node_id)
    REFERENCES org.org_node (tenant_id, id),
  CONSTRAINT support_access_grant_author_fkey FOREIGN KEY (tenant_id, granted_by)
    REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT support_access_grant_target_check CHECK ((scope = 'NODE') = (org_node_id IS NOT NULL)),
  CONSTRAINT support_access_grant_duration_check
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '72 hours'),
  CHECK (revoked_at >= created_at)
);
CREATE INDEX support_access_grant_user_idx ON iam.support_access_grant (tenant_id, user_id);
ALTER TABLE iam.support_access_grant ENABLE ROW LEVEL SECURITY;
ALTER TABLE iam.support_access_grant FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON iam.support_access_grant
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT,
  INSERT (tenant_id, user_id, reason, scope, org_node_id, granted_by, expires_at),
  UPDATE (revoked_at, version)
  ON iam.support_access_grant TO nt_app;
GRANT SELECT ON iam.support_access_grant TO nt_worker;

-- Ce qui est terminé ne se rouvre pas : il faut une nouvelle attribution, donc un nouveau contrôle.
CREATE FUNCTION iam.refuse_change() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Changement refusé : %', TG_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = TG_NAME;
END
$$;
CREATE TRIGGER role_assignment_only_ends BEFORE UPDATE ON iam.role_assignment FOR EACH ROW
  WHEN (NEW.valid_to IS DISTINCT FROM OLD.valid_to
    AND (NEW.valid_to IS NULL OR NEW.valid_to < now() OR NEW.valid_to > OLD.valid_to OR OLD.valid_to <= now()))
  EXECUTE FUNCTION iam.refuse_change();
CREATE TRIGGER support_access_stays_revoked BEFORE UPDATE ON iam.support_access_grant FOR EACH ROW
  WHEN (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at)
  EXECUTE FUNCTION iam.refuse_change();

-- Un client garde toujours un administrateur actif, sans échéance et sur tout le client.
-- Le verrou sur la ligne du client met deux retraits simultanés l'un après l'autre ; le second relit
-- alors l'état laissé par le premier, ce que seul le niveau « read committed » garantit.
CREATE FUNCTION iam.keep_tenant_admin() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Retrait d''un administrateur : transaction « read committed » exigée';
  END IF;
  PERFORM FROM iam.tenant WHERE tenant_id = OLD.tenant_id FOR NO KEY UPDATE;
  IF NOT EXISTS (
    SELECT FROM iam.role_assignment a
    JOIN iam.tenant_membership m ON m.tenant_id = a.tenant_id AND m.id = a.membership_id
    WHERE a.tenant_id = OLD.tenant_id AND a.role_code = 'TENANT_ADMIN' AND a.scope = 'TENANT'
      AND a.valid_from <= clock_timestamp() AND a.valid_to IS NULL AND m.status = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Le dernier administrateur du client ne peut pas être retiré'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'last_tenant_admin';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER role_assignment_keeps_admin AFTER UPDATE ON iam.role_assignment FOR EACH ROW
  WHEN (OLD.role_code = 'TENANT_ADMIN' AND NEW.valid_to IS DISTINCT FROM OLD.valid_to)
  EXECUTE FUNCTION iam.keep_tenant_admin();
CREATE TRIGGER tenant_membership_keeps_admin AFTER UPDATE ON iam.tenant_membership FOR EACH ROW
  WHEN (OLD.status = 'ACTIVE' AND NEW.status <> 'ACTIVE')
  EXECUTE FUNCTION iam.keep_tenant_admin();

-- migrate:down
