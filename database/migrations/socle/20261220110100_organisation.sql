-- migrate:up
-- Arbre d'organisation, entités juridiques et personnes (document maître, §6.7).

-- Le type du parent est recopié et vérifié par la clé étrangère. Un parent est donc toujours d'un
-- niveau supérieur : une boucle est impossible, même avec deux déplacements simultanés, et le type
-- d'un nœud qui a des enfants ne change plus.
CREATE TABLE org.org_node (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  type text NOT NULL,
  parent_id uuid,
  parent_type text,
  code text NOT NULL CHECK (btrim(code) <> ''),
  name text NOT NULL CHECK (btrim(name) <> ''),
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, type),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT org_node_parent_fkey FOREIGN KEY (tenant_id, parent_id, parent_type)
    REFERENCES org.org_node (tenant_id, id, type),
  CONSTRAINT org_node_order_check CHECK (
    CASE type
      WHEN 'LEGAL_ENTITY' THEN parent_id IS NULL AND parent_type IS NULL
      WHEN 'BUSINESS_UNIT' THEN parent_id IS NOT NULL AND parent_type IS NOT NULL
        AND parent_type = 'LEGAL_ENTITY'
      WHEN 'SITE' THEN parent_id IS NOT NULL AND parent_type IS NOT NULL
        AND parent_type IN ('LEGAL_ENTITY', 'BUSINESS_UNIT')
      WHEN 'TEAM' THEN parent_id IS NOT NULL AND parent_type IS NOT NULL
        AND parent_type IN ('LEGAL_ENTITY', 'BUSINESS_UNIT', 'SITE')
      ELSE false
    END
  ),
  CHECK (valid_to >= valid_from)
);
CREATE INDEX org_node_parent_idx ON org.org_node (tenant_id, parent_id);
ALTER TABLE org.org_node ENABLE ROW LEVEL SECURITY;
ALTER TABLE org.org_node FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON org.org_node
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE (parent_id, parent_type, code, name, valid_to, version)
  ON org.org_node TO nt_app;
GRANT SELECT ON org.org_node TO nt_worker;

CREATE TABLE org.legal_entity (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  org_node_id uuid NOT NULL,
  -- Constante : la clé étrangère n'accepte ainsi qu'un nœud de ce type.
  org_node_type text NOT NULL GENERATED ALWAYS AS ('LEGAL_ENTITY') STORED,
  legal_form text CHECK (btrim(legal_form) <> ''),
  nif text CHECK (btrim(nif) <> ''),
  nis text CHECK (btrim(nis) <> ''),
  rc text CHECK (btrim(rc) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, org_node_id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, org_node_id, org_node_type) REFERENCES org.org_node (tenant_id, id, type)
);
ALTER TABLE org.legal_entity ENABLE ROW LEVEL SECURITY;
ALTER TABLE org.legal_entity FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON org.legal_entity
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE (legal_form, nif, nis, rc, version) ON org.legal_entity TO nt_app;
GRANT SELECT ON org.legal_entity TO nt_worker;

-- Salarié, conducteur ou prestataire, avec ou sans compte (ARB-15).
CREATE TABLE org.person (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  display_name text NOT NULL CHECK (btrim(display_name) <> ''),
  kind text NOT NULL CHECK (kind IN ('EMPLOYEE', 'DRIVER', 'CONTRACTOR')),
  employer text CHECK (btrim(employer) <> ''),
  membership_id uuid, -- NULL : personne sans compte
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, membership_id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT person_membership_fkey FOREIGN KEY (tenant_id, membership_id)
    REFERENCES iam.tenant_membership (tenant_id, id)
);
ALTER TABLE org.person ENABLE ROW LEVEL SECURITY;
ALTER TABLE org.person FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON org.person
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE (display_name, kind, employer, membership_id, version)
  ON org.person TO nt_app;
GRANT SELECT ON org.person TO nt_worker;

-- migrate:down
