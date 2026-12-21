-- migrate:up
-- Entités opérationnelles et relations entre elles : ce à quoi les modules rattachent leurs objets
-- (document maître, ARB-19 ; docs/gate-0/01-schema-noyau.md, partie 3.1). Un actif « est » une entité.
-- Les types sont des codes ; leur liste et leurs libellés viendront des packs, jamais du code.

CREATE TABLE org.operational_entity (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  entity_type text NOT NULL CHECK (entity_type ~ '^[A-Z][A-Z0-9_]*$'),
  -- Un seul rattachement de responsabilité (ARB-19).
  org_node_id uuid NOT NULL,
  label text NOT NULL CHECK (btrim(label) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT operational_entity_node_fkey FOREIGN KEY (tenant_id, org_node_id)
    REFERENCES org.org_node (tenant_id, id)
);
CREATE INDEX operational_entity_node_idx ON org.operational_entity (tenant_id, org_node_id);
ALTER TABLE org.operational_entity ENABLE ROW LEVEL SECURITY;
ALTER TABLE org.operational_entity FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON org.operational_entity
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, entity_type, org_node_id, label, created_by),
  UPDATE (org_node_id, label, version)
  ON org.operational_entity TO nt_app;
GRANT SELECT ON org.operational_entity TO nt_worker;

-- Relation datée entre deux entités du même client (porteur et équipement, remorque et tracteur…).
CREATE TABLE org.entity_relation (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  from_id uuid NOT NULL,
  to_id uuid NOT NULL,
  relation_type text NOT NULL CHECK (relation_type ~ '^[A-Z][A-Z0-9_]*$'),
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT entity_relation_from_fkey FOREIGN KEY (tenant_id, from_id)
    REFERENCES org.operational_entity (tenant_id, id),
  CONSTRAINT entity_relation_to_fkey FOREIGN KEY (tenant_id, to_id)
    REFERENCES org.operational_entity (tenant_id, id),
  CONSTRAINT entity_relation_distinct_check CHECK (from_id <> to_id),
  CHECK (valid_to >= valid_from)
);
-- Une même relation ouverte deux fois : en terminer une laisserait croire qu'elle est finie.
CREATE UNIQUE INDEX entity_relation_open_key
  ON org.entity_relation (tenant_id, from_id, to_id, relation_type) WHERE valid_to IS NULL;
CREATE INDEX entity_relation_to_idx ON org.entity_relation (tenant_id, to_id);
ALTER TABLE org.entity_relation ENABLE ROW LEVEL SECURITY;
ALTER TABLE org.entity_relation FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON org.entity_relation
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
-- Une relation terminée ne se rouvre pas et sa fin ne change plus. Une fin saisie en retard
-- (date passée) reste permise ; elle ne précède jamais le début (contrainte ci-dessus).
CREATE TRIGGER entity_relation_only_ends BEFORE UPDATE ON org.entity_relation FOR EACH ROW
  WHEN (NEW.valid_to IS DISTINCT FROM OLD.valid_to AND OLD.valid_to IS NOT NULL)
  EXECUTE FUNCTION iam.refuse_change();
GRANT SELECT, INSERT (tenant_id, from_id, to_id, relation_type, valid_from, valid_to, created_by),
  UPDATE (valid_to, version)
  ON org.entity_relation TO nt_app;
GRANT SELECT ON org.entity_relation TO nt_worker;

-- Le droit d'exécuter le déclencheur, le temps de le poser (database/README.md).
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON org.operational_entity
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON org.entity_relation
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- migrate:down
