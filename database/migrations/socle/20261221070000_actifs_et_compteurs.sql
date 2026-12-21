-- migrate:up
-- Registre des actifs et compteurs (étape 2, mission 2.1 ; document maître §20, annexe D « Actif » ;
-- docs/gate-0/01-schema-noyau.md, parties 3.2, 4 et 5). Aucun champ propre à un secteur : un camion, un engin de
-- chantier et un chariot ont une classe, un identifiant interne et zéro, un ou plusieurs compteurs.
-- Reporté au module Actifs (étape 3) : documents, affectations, mouvements, candidats doublons, revue des relevés
-- en quarantaine et corrections (`meter_reading_review`, `corrects_id`).

CREATE SCHEMA assets;
GRANT USAGE ON SCHEMA assets TO nt_app, nt_worker;

INSERT INTO iam.permission (code) VALUES ('asset.read'), ('asset.manage'), ('meter.record');
-- HYPOTHÈSE jusqu'au premier client (O-07), comme le reste de la correspondance (§20, tableau des rôles).
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('TENANT_ADMIN', 'asset.read'),
  ('TENANT_ADMIN', 'asset.manage'),
  ('TENANT_ADMIN', 'meter.record'),
  ('FLEET_MANAGER', 'asset.read'),
  ('FLEET_MANAGER', 'asset.manage'),
  ('FLEET_MANAGER', 'meter.record'),
  ('WORKSHOP_MANAGER', 'asset.read'),
  ('WORKSHOP_MANAGER', 'meter.record'),
  ('TECHNICIAN', 'asset.read'),
  ('TECHNICIAN', 'meter.record'),
  ('OPERATOR', 'asset.read'),
  ('OPERATOR', 'meter.record'),
  ('EXECUTIVE', 'asset.read'),
  ('FINANCE_EXECUTIVE', 'asset.read'),
  ('CONTROLLER', 'asset.read'),
  ('AUDITOR', 'asset.read');

-- Classe d'actif, propre au client. Elle fixe les compteurs et les identifiants réclamés. Aucune classe n'est créée
-- d'office : les packs sectoriels en proposeront à l'étape 4.
CREATE TABLE assets.asset_class (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  code text NOT NULL CHECK (code ~ '^[A-Z][A-Z0-9_]*$' AND length(code) <= 40),
  -- Nom donné par le client : une donnée, pas un texte de l'interface.
  name text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 120),
  -- Identifiants réclamés : leur absence est montrée comme un champ manquant, jamais refusée (partie 4).
  required_identifiers text[] NOT NULL DEFAULT '{}'
    CHECK (required_identifiers <@ ARRAY['REGISTRATION', 'CHASSIS', 'SERIAL_NUMBER']::text[]),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
ALTER TABLE assets.asset_class ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets.asset_class FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assets.asset_class
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, code, name, required_identifiers, created_by) ON assets.asset_class TO nt_app;
GRANT SELECT ON assets.asset_class TO nt_worker;

-- Compteurs d'une classe. L'usage quotidien maximal signale un relevé impossible (DQ-ODO-02) ; NULL : aucune limite
-- donnée par le client, et aucune valeur de départ. Ajout seul : les compteurs des actifs existants en dépendent.
CREATE TABLE assets.asset_class_meter (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  class_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('KM', 'HOURS', 'CYCLES')),
  -- NaN et Infinity sont « plus grands » que tout nombre pour PostgreSQL : bornés explicitement.
  max_daily_usage numeric CHECK (max_daily_usage > 0 AND max_daily_usage < 'Infinity'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, class_id, kind),
  CONSTRAINT asset_class_meter_class_fkey FOREIGN KEY (tenant_id, class_id)
    REFERENCES assets.asset_class (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
ALTER TABLE assets.asset_class_meter ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets.asset_class_meter FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assets.asset_class_meter
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, class_id, kind, max_daily_usage, created_by) ON assets.asset_class_meter TO nt_app;
-- Le maximum quotidien n'a pas de valeur de départ : le client le règle quand il le connaît (P.2).
GRANT UPDATE (max_daily_usage) ON assets.asset_class_meter TO nt_app;
GRANT SELECT ON assets.asset_class_meter TO nt_worker;

-- L'actif « est » une entité opérationnelle (ARB-19), rattachée à un site. Sa classe ne change pas.
-- Cycle de vie de l'annexe D (PROPOSÉ) : Brouillon → Actif → Sorti ; En transfert, puis retour à Actif.
CREATE TABLE assets.asset (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  entity_id uuid NOT NULL,
  class_id uuid NOT NULL,
  internal_code text NOT NULL CHECK (internal_code ~ '^\S+( \S+)*$' AND length(internal_code) <= 64),
  lifecycle text NOT NULL DEFAULT 'DRAFT' CHECK (lifecycle IN ('DRAFT', 'ACTIVE', 'IN_TRANSFER', 'RETIRED')),
  -- Facultatifs : absents, ils sont montrés comme manquants (partie 4), jamais remplis d'office.
  make text CHECK (btrim(make) <> '' AND length(make) <= 120),
  model text CHECK (btrim(model) <> '' AND length(model) <= 120),
  model_year integer CHECK (model_year BETWEEN 1900 AND 2200),
  commissioned_on date,
  -- Provenance : la ligne d'import qui l'a créé ; NULL pour une saisie.
  source_record_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, class_id),
  UNIQUE (tenant_id, internal_code),
  UNIQUE (tenant_id, entity_id),
  UNIQUE (tenant_id, source_record_id),
  CONSTRAINT asset_entity_fkey FOREIGN KEY (tenant_id, entity_id)
    REFERENCES org.operational_entity (tenant_id, id),
  CONSTRAINT asset_class_fkey FOREIGN KEY (tenant_id, class_id) REFERENCES assets.asset_class (tenant_id, id),
  CONSTRAINT asset_source_record_fkey FOREIGN KEY (tenant_id, source_record_id)
    REFERENCES ingest.source_record (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX asset_class_idx ON assets.asset (tenant_id, class_id);
ALTER TABLE assets.asset ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets.asset FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assets.asset
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT,
  INSERT (tenant_id, entity_id, class_id, internal_code, make, model, model_year, commissioned_on,
    source_record_id, created_by),
  UPDATE (lifecycle, version)
  ON assets.asset TO nt_app;
GRANT SELECT ON assets.asset TO nt_worker;

-- Tenu par la base : l'entité est un actif d'un site, et le cycle de vie suit le chemin de l'annexe D.
-- Un actif sorti ne change plus.
CREATE FUNCTION assets.guard_asset() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT FROM org.operational_entity e
      JOIN org.org_node n ON n.tenant_id = e.tenant_id AND n.id = e.org_node_id
      WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.entity_id AND e.entity_type = 'ASSET' AND n.type = 'SITE'
    ) THEN
      IF EXISTS (SELECT FROM org.operational_entity e WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.entity_id) THEN
        RAISE EXCEPTION 'Entité hors site' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_entity_site';
      END IF;
      RETURN NEW; -- entité d'un autre client ou inexistante : la clé étrangère refuse
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.lifecycle = 'RETIRED' THEN
    RAISE EXCEPTION 'Actif sorti' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_retired';
  END IF;
  IF NEW.lifecycle IS DISTINCT FROM OLD.lifecycle AND NOT (
    (OLD.lifecycle = 'DRAFT' AND NEW.lifecycle = 'ACTIVE')
    OR (OLD.lifecycle = 'ACTIVE' AND NEW.lifecycle IN ('IN_TRANSFER', 'RETIRED'))
    OR (OLD.lifecycle = 'IN_TRANSFER' AND NEW.lifecycle = 'ACTIVE')
  ) THEN
    RAISE EXCEPTION 'Changement de cycle de vie refusé'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_lifecycle_transition';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER asset_guard BEFORE INSERT OR UPDATE ON assets.asset FOR EACH ROW
  EXECUTE FUNCTION assets.guard_asset();

-- Immatriculation, châssis, numéro de série : des types d'identifiant, pas des colonnes (§20). Unique par client et
-- par type tant qu'il est actif ; un doublon est montré à une personne, jamais fusionné.
CREATE TABLE assets.asset_identifier (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  asset_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('REGISTRATION', 'CHASSIS', 'SERIAL_NUMBER')),
  value_normalized text NOT NULL CHECK (value_normalized ~ '^\S+( \S+)*$' AND length(value_normalized) <= 64),
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT asset_identifier_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CHECK (valid_to >= valid_from)
);
CREATE UNIQUE INDEX asset_identifier_value_key
  ON assets.asset_identifier (tenant_id, kind, value_normalized) WHERE valid_to IS NULL;
CREATE UNIQUE INDEX asset_identifier_kind_key
  ON assets.asset_identifier (tenant_id, asset_id, kind) WHERE valid_to IS NULL;
ALTER TABLE assets.asset_identifier ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets.asset_identifier FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assets.asset_identifier
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, asset_id, kind, value_normalized, created_by) ON assets.asset_identifier TO nt_app;
GRANT SELECT ON assets.asset_identifier TO nt_worker;

-- Un compteur par type et par actif, parmi ceux de sa classe (clés composites). L'unité vient du type.
CREATE TABLE assets.asset_meter (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  asset_id uuid NOT NULL,
  class_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('KM', 'HOURS', 'CYCLES')),
  unit_code text NOT NULL GENERATED ALWAYS AS (
    CASE kind WHEN 'KM' THEN 'KM' WHEN 'HOURS' THEN 'H' ELSE 'CYCLE' END
  ) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, unit_code),
  UNIQUE (tenant_id, asset_id, kind),
  CONSTRAINT asset_meter_asset_fkey FOREIGN KEY (tenant_id, asset_id, class_id)
    REFERENCES assets.asset (tenant_id, id, class_id),
  CONSTRAINT asset_meter_class_meter_fkey FOREIGN KEY (tenant_id, class_id, kind)
    REFERENCES assets.asset_class_meter (tenant_id, class_id, kind),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
ALTER TABLE assets.asset_meter ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets.asset_meter FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assets.asset_meter
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, asset_id, class_id, kind, created_by) ON assets.asset_meter TO nt_app;
GRANT SELECT ON assets.asset_meter TO nt_worker;

-- Relevé de compteur. Ajout seul : une correction sera un nouveau relevé (étape 3). La qualité est posée par la base,
-- jamais par l'application : un relevé en baisse, ou en saut au-delà de l'usage quotidien maximal de la classe, est
-- gardé en quarantaine (DQ-ODO-02) et ne compte pas comme valide. Un relevé absent n'est jamais zéro.
CREATE TABLE assets.meter_reading (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  asset_meter_id uuid NOT NULL,
  unit_code text NOT NULL,
  value numeric NOT NULL CHECK (value >= 0 AND value < 'Infinity'),
  read_at timestamptz NOT NULL,
  source_level text NOT NULL CHECK (source_level IN ('N0', 'N1', 'N2', 'N3')),
  -- Saisie : les deux NULL. Import : la source, et la ligne qui l'a apporté.
  source_id uuid,
  source_record_id uuid,
  quality text NOT NULL CHECK (quality IN ('VALID', 'QUARANTINED')),
  quality_reason text CHECK (quality_reason IN ('DECREASE', 'JUMP')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT meter_reading_reason_check CHECK ((quality = 'QUARANTINED') = (quality_reason IS NOT NULL)),
  CONSTRAINT meter_reading_source_check CHECK (source_record_id IS NULL OR source_id IS NOT NULL),
  CONSTRAINT meter_reading_meter_fkey FOREIGN KEY (tenant_id, asset_meter_id, unit_code)
    REFERENCES assets.asset_meter (tenant_id, id, unit_code),
  CONSTRAINT meter_reading_source_fkey FOREIGN KEY (tenant_id, source_id)
    REFERENCES ingest.source_system (tenant_id, id),
  CONSTRAINT meter_reading_source_record_fkey FOREIGN KEY (tenant_id, source_record_id)
    REFERENCES ingest.source_record (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
-- Un seul relevé par compteur et par instant : un second, même identique, est refusé.
CREATE UNIQUE INDEX meter_reading_instant_key ON assets.meter_reading (tenant_id, asset_meter_id, read_at);
ALTER TABLE assets.meter_reading ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets.meter_reading FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assets.meter_reading
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT,
  INSERT (tenant_id, asset_meter_id, unit_code, value, read_at, source_level, source_id, source_record_id, created_by)
  ON assets.meter_reading TO nt_app;
GRANT SELECT ON assets.meter_reading TO nt_worker;

-- Qualité qu'aurait un relevé de ce compteur, comparé aux relevés valides qui l'encadrent : NULL s'il est valide,
-- sinon le motif de la quarantaine. Sert au déclencheur et à l'aperçu d'un import (les mêmes règles, une seule fois).
CREATE FUNCTION assets.reading_issue(p_meter uuid, p_value numeric, p_read_at timestamptz)
RETURNS text LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  before_value numeric;
  before_at timestamptz;
  after_value numeric;
  after_at timestamptz;
  maximum numeric;
BEGIN
  SELECT r.value, r.read_at INTO before_value, before_at FROM assets.meter_reading r
  WHERE r.asset_meter_id = p_meter AND r.quality = 'VALID' AND r.read_at < p_read_at
  ORDER BY r.read_at DESC LIMIT 1;
  SELECT r.value, r.read_at INTO after_value, after_at FROM assets.meter_reading r
  WHERE r.asset_meter_id = p_meter AND r.quality = 'VALID' AND r.read_at > p_read_at
  ORDER BY r.read_at LIMIT 1;
  IF p_value < before_value OR p_value > after_value THEN
    RETURN 'DECREASE';
  END IF;
  SELECT c.max_daily_usage INTO maximum FROM assets.asset_meter m
  JOIN assets.asset_class_meter c ON c.tenant_id = m.tenant_id AND c.class_id = m.class_id AND c.kind = m.kind
  WHERE m.id = p_meter;
  -- Usage permis : le maximum quotidien, au prorata du temps écoulé, en jours exacts.
  IF maximum IS NOT NULL AND (
    p_value - before_value > maximum * extract(epoch FROM p_read_at - before_at) / 86400
    OR after_value - p_value > maximum * extract(epoch FROM after_at - p_read_at) / 86400
  ) THEN
    RETURN 'JUMP';
  END IF;
  RETURN NULL;
END
$$;
GRANT EXECUTE ON FUNCTION assets.reading_issue(uuid, numeric, timestamptz) TO nt_app;

-- La qualité vient de la base. Les relevés d'un même compteur passent l'un après l'autre (verrou de transaction) :
-- deux saisies simultanées ne se jugent pas chacune sans voir l'autre. Un relevé futur est refusé.
CREATE FUNCTION assets.stamp_reading() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  issue text;
  state text;
BEGIN
  IF NEW.read_at > statement_timestamp() THEN
    RAISE EXCEPTION 'Relevé futur' USING ERRCODE = 'check_violation', CONSTRAINT = 'meter_reading_future';
  END IF;
  -- Un actif réformé ne reçoit plus de relevé ; le verrou partagé attend une réforme en cours.
  SELECT a.lifecycle INTO state
  FROM assets.asset_meter m JOIN assets.asset a ON a.tenant_id = m.tenant_id AND a.id = m.asset_id
  WHERE m.id = NEW.asset_meter_id AND m.tenant_id = NEW.tenant_id
  FOR SHARE OF a;
  IF state = 'RETIRED' THEN
    RAISE EXCEPTION 'Actif réformé' USING ERRCODE = 'check_violation', CONSTRAINT = 'meter_reading_retired';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('assets.meter_reading:' || NEW.asset_meter_id::text, 0));
  issue := assets.reading_issue(NEW.asset_meter_id, NEW.value, NEW.read_at);
  NEW.quality := CASE WHEN issue IS NULL THEN 'VALID' ELSE 'QUARANTINED' END;
  NEW.quality_reason := issue;
  RETURN NEW;
END
$$;
CREATE TRIGGER meter_reading_stamp BEFORE INSERT ON assets.meter_reading FOR EACH ROW
  EXECUTE FUNCTION assets.stamp_reading();

-- Le droit d'exécuter le déclencheur d'audit, le temps de le poser (database/README.md).
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON assets.asset_class
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON assets.asset_class_meter
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON assets.asset
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON assets.asset_identifier
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON assets.asset_meter
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON assets.meter_reading
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- migrate:down
