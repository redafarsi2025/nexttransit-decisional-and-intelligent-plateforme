-- migrate:up
-- Import de fichiers traçable et idempotent (document maître, §9.2, §9.7, §9.8 et annexe D, « Lot d'import »).
-- Écart au schéma du noyau, écrit au dossier du Gate 0 : l'original est gardé dans le lot (`original`) au lieu
-- de `file_id`, tant que le stockage des fichiers (ADR-009) et l'antivirus ne sont pas choisis.

INSERT INTO iam.permission (code) VALUES ('import.read'), ('import.manage');
-- HYPOTHÈSE jusqu'au premier client (O-07), comme le reste de la correspondance.
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('TENANT_ADMIN', 'import.read'),
  ('TENANT_ADMIN', 'import.manage'),
  ('FLEET_MANAGER', 'import.read'),
  ('FLEET_MANAGER', 'import.manage'),
  ('CONTROLLER', 'import.read'),
  ('AUDITOR', 'import.read');

-- Registre des sources (§9.10). Le propriétaire est toujours une appartenance au client.
CREATE TABLE ingest.source_system (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  name text NOT NULL CHECK (btrim(name) <> ''),
  -- Les autres natures (API, télématique) viendront avec leur lot.
  kind text NOT NULL CHECK (kind IN ('FILE')),
  source_level text NOT NULL CHECK (source_level IN ('N0', 'N1', 'N2', 'N3')),
  owner_id uuid NOT NULL,
  -- NULL : aucune cadence fixée. Aucune valeur par défaut : la limite est celle que le client donne.
  expected_every interval CHECK (expected_every > interval '0'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name),
  CONSTRAINT source_system_owner_fkey FOREIGN KEY (tenant_id, owner_id)
    REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
ALTER TABLE ingest.source_system ENABLE ROW LEVEL SECURITY;
ALTER TABLE ingest.source_system FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ingest.source_system
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT,
  INSERT (tenant_id, name, kind, source_level, owner_id, expected_every, created_by),
  UPDATE (name, source_level, owner_id, expected_every, version)
  ON ingest.source_system TO nt_app;
GRANT SELECT ON ingest.source_system TO nt_worker;

-- Correspondance des colonnes d'une source, gardée et proposée au fichier suivant. Ajout seul : un changement
-- est une nouvelle version, et un lot garde celle qu'il a utilisée.
CREATE TABLE ingest.column_mapping (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  source_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('ASSET_REGISTER', 'METER_READING')),
  version integer NOT NULL CHECK (version > 0),
  mapping jsonb NOT NULL CHECK (jsonb_typeof(mapping) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, source_id, kind, version),
  CONSTRAINT column_mapping_source_fkey FOREIGN KEY (tenant_id, source_id)
    REFERENCES ingest.source_system (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
ALTER TABLE ingest.column_mapping ENABLE ROW LEVEL SECURITY;
ALTER TABLE ingest.column_mapping FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ingest.column_mapping
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, source_id, kind, version, mapping, created_by)
  ON ingest.column_mapping TO nt_app;
GRANT SELECT ON ingest.column_mapping TO nt_worker;

-- Un lot par fichier déposé. Un réimport crée un nouveau lot ; rien n'est remplacé (§9.7).
-- États de l'annexe D : Déposé (RECEIVED) → Correspondance (MAPPED) → Contrôlé (CHECKED) → Publié ; ou Rejeté.
CREATE TABLE ingest.ingestion_batch (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  source_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('ASSET_REGISTER', 'METER_READING')),
  legal_entity_id uuid NOT NULL,
  site_node_id uuid,
  -- Constante : la clé étrangère n'accepte ainsi qu'un nœud de type site.
  site_node_type text NOT NULL GENERATED ALWAYS AS ('SITE') STORED,
  file_name text NOT NULL CHECK (btrim(file_name) <> '' AND length(file_name) <= 255),
  file_hash bytea NOT NULL CHECK (octet_length(file_hash) = 32),
  -- L'original, octet pour octet. Jamais modifiable : aucun droit de mise à jour sur cette colonne.
  original bytea NOT NULL,
  delimiter text NOT NULL CHECK (delimiter IN (',', ';', E'\t')),
  headers jsonb NOT NULL CHECK (jsonb_typeof(headers) = 'array'),
  row_count integer NOT NULL CHECK (row_count >= 0),
  mapping_version integer,
  status text NOT NULL DEFAULT 'RECEIVED'
    CHECK (status IN ('RECEIVED', 'MAPPED', 'CHECKED', 'PUBLISHED', 'REJECTED')),
  -- Posée par la base au passage à « publié » ou « rejeté » : l'application ne peut pas l'antidater.
  decided_at timestamptz,
  decided_by uuid,
  rejection_reason text CHECK (btrim(rejection_reason) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  CONSTRAINT ingestion_batch_mapped_check CHECK (status = 'RECEIVED' OR mapping_version IS NOT NULL),
  CONSTRAINT ingestion_batch_decided_at_check
    CHECK ((status IN ('PUBLISHED', 'REJECTED')) = (decided_at IS NOT NULL)),
  CONSTRAINT ingestion_batch_decided_by_check
    CHECK ((status IN ('PUBLISHED', 'REJECTED')) = (decided_by IS NOT NULL)),
  CONSTRAINT ingestion_batch_rejection_check CHECK ((status = 'REJECTED') = (rejection_reason IS NOT NULL)),
  CONSTRAINT ingestion_batch_source_fkey FOREIGN KEY (tenant_id, source_id)
    REFERENCES ingest.source_system (tenant_id, id),
  CONSTRAINT ingestion_batch_legal_entity_fkey FOREIGN KEY (tenant_id, legal_entity_id)
    REFERENCES org.legal_entity (tenant_id, id),
  CONSTRAINT ingestion_batch_site_fkey FOREIGN KEY (tenant_id, site_node_id, site_node_type)
    REFERENCES org.org_node (tenant_id, id, type),
  CONSTRAINT ingestion_batch_mapping_fkey FOREIGN KEY (tenant_id, source_id, kind, mapping_version)
    REFERENCES ingest.column_mapping (tenant_id, source_id, kind, version),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, decided_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX ingestion_batch_source_idx ON ingest.ingestion_batch (tenant_id, source_id, created_at);
ALTER TABLE ingest.ingestion_batch ENABLE ROW LEVEL SECURITY;
ALTER TABLE ingest.ingestion_batch FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ingest.ingestion_batch
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT,
  INSERT (tenant_id, source_id, kind, legal_entity_id, site_node_id, file_name, file_hash, original,
    delimiter, headers, row_count, created_by),
  UPDATE (mapping_version, status, decided_by, rejection_reason, version)
  ON ingest.ingestion_batch TO nt_app;
GRANT SELECT ON ingest.ingestion_batch TO nt_worker;

-- Un lot publié ou rejeté ne change plus. La date de décision vient de la base.
CREATE FUNCTION ingest.guard_batch() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.status IN ('PUBLISHED', 'REJECTED') THEN
    RAISE EXCEPTION 'Lot clos' USING ERRCODE = 'check_violation', CONSTRAINT = 'ingestion_batch_closed';
  END IF;
  NEW.decided_at := CASE WHEN NEW.status IN ('PUBLISHED', 'REJECTED') THEN statement_timestamp() END;
  RETURN NEW;
END
$$;
CREATE TRIGGER ingestion_batch_guard BEFORE UPDATE ON ingest.ingestion_batch FOR EACH ROW
  EXECUTE FUNCTION ingest.guard_batch();

-- Une ligne du fichier. `raw` garde les cellules telles qu'elles ont été lues : aucun droit de mise à jour.
CREATE TABLE ingest.source_record (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  batch_id uuid NOT NULL,
  -- Numéro de la ligne dans le tableur : l'en-tête est la ligne 1.
  row_number integer NOT NULL CHECK (row_number >= 2),
  raw jsonb NOT NULL CHECK (jsonb_typeof(raw) = 'array'),
  status text NOT NULL DEFAULT 'RECEIVED'
    CHECK (status IN ('RECEIVED', 'VALID', 'WARNING', 'INVALID', 'EXCLUDED', 'PUBLISHED', 'DUPLICATE')),
  normalized jsonb CHECK (jsonb_typeof(normalized) = 'object'),
  issues jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(issues) = 'array'),
  idempotency_key bytea CHECK (octet_length(idempotency_key) = 32),
  excluded_at timestamptz,
  excluded_by uuid,
  exclusion_reason text CHECK (btrim(exclusion_reason) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, batch_id, row_number),
  CONSTRAINT source_record_excluded_at_check CHECK ((status = 'EXCLUDED') = (excluded_at IS NOT NULL)),
  CONSTRAINT source_record_excluded_by_check CHECK ((status = 'EXCLUDED') = (excluded_by IS NOT NULL)),
  CONSTRAINT source_record_exclusion_check CHECK ((status = 'EXCLUDED') = (exclusion_reason IS NOT NULL)),
  CONSTRAINT source_record_checked_check CHECK (status NOT IN ('VALID', 'WARNING', 'PUBLISHED', 'DUPLICATE')
    OR (normalized IS NOT NULL AND idempotency_key IS NOT NULL)),
  CONSTRAINT source_record_batch_fkey FOREIGN KEY (tenant_id, batch_id)
    REFERENCES ingest.ingestion_batch (tenant_id, id),
  FOREIGN KEY (tenant_id, excluded_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
ALTER TABLE ingest.source_record ENABLE ROW LEVEL SECURITY;
ALTER TABLE ingest.source_record FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ingest.source_record
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT,
  INSERT (tenant_id, batch_id, row_number, raw, issues),
  UPDATE (status, normalized, issues, idempotency_key, excluded_by, exclusion_reason, version)
  ON ingest.source_record TO nt_app;
GRANT SELECT ON ingest.source_record TO nt_worker;

-- Une ligne publiée, en double ou exclue reste telle quelle au journal. L'heure d'exclusion vient de la base.
CREATE FUNCTION ingest.guard_record() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.status IN ('PUBLISHED', 'DUPLICATE', 'EXCLUDED') THEN
    RAISE EXCEPTION 'Ligne close' USING ERRCODE = 'check_violation', CONSTRAINT = 'source_record_closed';
  END IF;
  NEW.excluded_at := CASE WHEN NEW.status = 'EXCLUDED' THEN statement_timestamp() END;
  RETURN NEW;
END
$$;
CREATE TRIGGER source_record_guard BEFORE UPDATE ON ingest.source_record FOR EACH ROW
  EXECUTE FUNCTION ingest.guard_record();

-- Anti-doublon par client et par source (annexe A.3) : une même ligne n'est publiée qu'une fois,
-- quel que soit le nombre de lots qui la portent, même publiés au même moment. Ajout seul.
CREATE TABLE ingest.idempotency_ledger (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  source_id uuid NOT NULL,
  key bytea NOT NULL CHECK (octet_length(key) = 32),
  -- La ligne publiée qui porte cette clé.
  result_ref uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, source_id, key),
  CONSTRAINT idempotency_ledger_source_fkey FOREIGN KEY (tenant_id, source_id)
    REFERENCES ingest.source_system (tenant_id, id),
  CONSTRAINT idempotency_ledger_result_fkey FOREIGN KEY (tenant_id, result_ref)
    REFERENCES ingest.source_record (tenant_id, id)
);
ALTER TABLE ingest.idempotency_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE ingest.idempotency_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ingest.idempotency_ledger
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, source_id, key, result_ref) ON ingest.idempotency_ledger TO nt_app;
GRANT SELECT ON ingest.idempotency_ledger TO nt_worker;

-- migrate:down
