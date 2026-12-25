-- migrate:up
-- Inspections mesurées (étape 3, mission 3.6).
-- Une mesure se compare à la limite réglée par le client (par classe ou par actif).
-- Sans limite applicable, la mesure est conservée avec verdict = 'NO_LIMIT'.
-- Une mesure fausse n'est jamais modifiée ni supprimée : elle s'écarte une seule fois avec son motif.

INSERT INTO iam.permission (code) VALUES
  ('inspection.read'),
  ('inspection.record'),
  ('inspection_limit.manage');

-- PROPOSÉ, à confirmer par Akram (O-07).
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('TENANT_ADMIN', 'inspection.read'),
  ('TENANT_ADMIN', 'inspection.record'),
  ('TENANT_ADMIN', 'inspection_limit.manage'),
  ('FLEET_MANAGER', 'inspection.read'),
  ('FLEET_MANAGER', 'inspection.record'),
  ('FLEET_MANAGER', 'inspection_limit.manage'),
  ('WORKSHOP_MANAGER', 'inspection.read'),
  ('WORKSHOP_MANAGER', 'inspection.record'),
  ('WORKSHOP_MANAGER', 'inspection_limit.manage'),
  ('TECHNICIAN', 'inspection.read'),
  ('TECHNICIAN', 'inspection.record'),
  ('EXECUTIVE', 'inspection.read'),
  ('AUDITOR', 'inspection.read');

-- ————— Limites réglées par le client (ajout seul, versionnées par valid_from) —————

CREATE TABLE maintenance.inspection_limit (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  -- Exactement un des deux : classe d'actifs ou actif précis (l'actif l'emporte sur sa classe).
  class_id uuid,
  asset_id uuid,
  system_code text,
  system_taxonomy text NOT NULL DEFAULT 'ASSET_SYSTEM'
    CONSTRAINT inspection_limit_system_taxonomy CHECK (system_taxonomy = 'ASSET_SYSTEM'),
  metric_code text NOT NULL CHECK (metric_code ~ '^[A-Z][A-Z0-9_]*$' AND length(metric_code) <= 40),
  unit text NOT NULL CHECK (btrim(unit) <> '' AND length(unit) <= 16),
  direction text NOT NULL CHECK (direction IN ('MIN_OK', 'MAX_OK')),
  valid_from date NOT NULL CHECK (valid_from >= '1900-01-01' AND valid_from < '3000-01-01'),
  -- Les deux à NULL : limite retirée à partir de valid_from.
  warning_limit numeric(14, 4),
  critical_limit numeric(14, 4),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT inspection_limit_target_check CHECK (num_nonnulls(class_id, asset_id) = 1),
  CONSTRAINT inspection_limit_thresholds_order CHECK (
    warning_limit IS NULL
    OR critical_limit IS NULL
    OR (direction = 'MIN_OK' AND warning_limit >= critical_limit)
    OR (direction = 'MAX_OK' AND warning_limit <= critical_limit)
  ),
  CONSTRAINT inspection_limit_system_fkey FOREIGN KEY (system_taxonomy, system_code)
    REFERENCES packs.taxonomy_item (taxonomy, code),
  CONSTRAINT inspection_limit_class_fkey FOREIGN KEY (tenant_id, class_id)
    REFERENCES assets.asset_class (tenant_id, id),
  CONSTRAINT inspection_limit_asset_fkey FOREIGN KEY (tenant_id, asset_id)
    REFERENCES assets.asset (tenant_id, id),
  CONSTRAINT inspection_limit_author_fkey FOREIGN KEY (tenant_id, created_by)
    REFERENCES iam.tenant_membership (tenant_id, id)
);

CREATE INDEX inspection_limit_class_idx
  ON maintenance.inspection_limit (tenant_id, class_id, metric_code, valid_from)
  WHERE class_id IS NOT NULL;
CREATE INDEX inspection_limit_asset_idx
  ON maintenance.inspection_limit (tenant_id, asset_id, metric_code, valid_from)
  WHERE asset_id IS NOT NULL;

ALTER TABLE maintenance.inspection_limit ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance.inspection_limit FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON maintenance.inspection_limit
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT (
  tenant_id, class_id, asset_id, system_code, metric_code, unit, direction,
  valid_from, warning_limit, critical_limit, created_by
) ON maintenance.inspection_limit TO nt_app;
GRANT SELECT ON maintenance.inspection_limit TO nt_worker;

CREATE FUNCTION maintenance.guard_inspection_limit() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support ne règle pas les limites d''inspection'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_limit_support';
  END IF;
  IF actor IS NOT NULL AND NEW.created_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_limit_actor';
  END IF;
  IF NEW.system_code IS NOT NULL AND EXISTS (
    SELECT FROM packs.taxonomy_item i
    WHERE i.taxonomy = NEW.system_taxonomy AND i.code = NEW.system_code AND i.retired_at <= statement_timestamp()
  ) THEN
    RAISE EXCEPTION 'Système retiré de la liste'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_system_retired';
  END IF;
  PERFORM pg_advisory_xact_lock(
    hashtextextended('maintenance.inspection_limit:' || coalesce(NEW.class_id, NEW.asset_id)::text || ':' || NEW.metric_code, 0)
  );
  NEW.created_at := clock_timestamp();
  RETURN NEW;
END
$$;

CREATE TRIGGER inspection_limit_guard BEFORE INSERT ON maintenance.inspection_limit
  FOR EACH ROW EXECUTE FUNCTION maintenance.guard_inspection_limit();

-- ————— Mesures enregistrées (immuables, écartées une seule fois avec motif) —————

CREATE TABLE maintenance.inspection_measurement (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  asset_id uuid NOT NULL,
  system_code text,
  system_taxonomy text NOT NULL DEFAULT 'ASSET_SYSTEM'
    CONSTRAINT inspection_measurement_system_taxonomy CHECK (system_taxonomy = 'ASSET_SYSTEM'),
  metric_code text NOT NULL CHECK (metric_code ~ '^[A-Z][A-Z0-9_]*$' AND length(metric_code) <= 40),
  position_code text CHECK (btrim(position_code) <> '' AND length(position_code) <= 40),
  value numeric(14, 4) NOT NULL,
  unit text NOT NULL CHECK (btrim(unit) <> '' AND length(unit) <= 16),
  measured_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  recorded_by uuid NOT NULL,
  note text CHECK (btrim(note) <> '' AND length(note) <= 500),
  -- Limite retenue au moment de la mesure ; NULL si aucune limite ne s'appliquait.
  limit_id uuid,
  verdict text NOT NULL CHECK (verdict IN ('OK', 'WARNING', 'CRITICAL', 'NO_LIMIT')),
  -- Une mesure fausse ne s'efface jamais : elle s'écarte une seule fois avec son motif.
  discarded_at timestamptz,
  discarded_by uuid,
  discard_reason text CHECK (btrim(discard_reason) <> '' AND length(discard_reason) <= 500),
  UNIQUE (tenant_id, id),
  CONSTRAINT inspection_measurement_verdict_limit CHECK (
    (verdict = 'NO_LIMIT') = (limit_id IS NULL)
  ),
  CONSTRAINT inspection_measurement_discard_check CHECK (
    num_nulls(discarded_at, discarded_by, discard_reason) IN (0, 3)
  ),
  CONSTRAINT inspection_measurement_system_fkey FOREIGN KEY (system_taxonomy, system_code)
    REFERENCES packs.taxonomy_item (taxonomy, code),
  CONSTRAINT inspection_measurement_asset_fkey FOREIGN KEY (tenant_id, asset_id)
    REFERENCES assets.asset (tenant_id, id),
  CONSTRAINT inspection_measurement_limit_fkey FOREIGN KEY (tenant_id, limit_id)
    REFERENCES maintenance.inspection_limit (tenant_id, id),
  CONSTRAINT inspection_measurement_author_fkey FOREIGN KEY (tenant_id, recorded_by)
    REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT inspection_measurement_discarder_fkey FOREIGN KEY (tenant_id, discarded_by)
    REFERENCES iam.tenant_membership (tenant_id, id)
);

CREATE INDEX inspection_measurement_asset_idx
  ON maintenance.inspection_measurement (tenant_id, asset_id, metric_code, measured_at DESC);

ALTER TABLE maintenance.inspection_measurement ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance.inspection_measurement FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON maintenance.inspection_measurement
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT (
  tenant_id, asset_id, system_code, metric_code, position_code, value, unit,
  measured_at, recorded_by, note, limit_id, verdict
) ON maintenance.inspection_measurement TO nt_app;
GRANT UPDATE (discarded_at, discarded_by, discard_reason) ON maintenance.inspection_measurement TO nt_app;
GRANT SELECT ON maintenance.inspection_measurement TO nt_worker;

CREATE FUNCTION maintenance.guard_inspection_measurement() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF actor IS NOT NULL AND NEW.recorded_by <> actor THEN
      RAISE EXCEPTION 'Auteur inconnu'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_measurement_actor';
    END IF;
    IF NEW.measured_at > statement_timestamp() THEN
      RAISE EXCEPTION 'Une mesure ne peut pas dater du futur'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_future_date';
    END IF;
    IF NEW.system_code IS NOT NULL AND EXISTS (
      SELECT FROM packs.taxonomy_item i
      WHERE i.taxonomy = NEW.system_taxonomy AND i.code = NEW.system_code AND i.retired_at <= statement_timestamp()
    ) THEN
      RAISE EXCEPTION 'Système retiré de la liste'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_system_retired';
    END IF;
    NEW.recorded_at := clock_timestamp();
    RETURN NEW;
  END IF;

  -- UPDATE : seul l'écart motivé, une seule fois, est permis.
  IF OLD.discarded_at IS NOT NULL THEN
    RAISE EXCEPTION 'Cette mesure est déjà écartée'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_already_discarded';
  END IF;
  IF NEW.discarded_at IS NULL OR NEW.discarded_by IS NULL OR NEW.discard_reason IS NULL THEN
    RAISE EXCEPTION 'Écarter une mesure exige un motif'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_discard_reason_required';
  END IF;
  IF actor IS NOT NULL AND NEW.discarded_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_measurement_actor';
  END IF;
  NEW.discarded_at := clock_timestamp();
  RETURN NEW;
END
$$;

CREATE TRIGGER inspection_measurement_guard BEFORE INSERT OR UPDATE ON maintenance.inspection_measurement
  FOR EACH ROW EXECUTE FUNCTION maintenance.guard_inspection_measurement();

-- Journal d'audit obligatoire sur les deux tables.
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.inspection_limit
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.inspection_measurement
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
