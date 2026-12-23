-- migrate:up
-- Coût d'une journée d'arrêt (étape 3, mission 3.1 ; document maître §16.5, §21, FL-20). Le client le donne, pour une
-- classe d'actifs ou pour un actif précis, à partir d'un jour. Aucune valeur par défaut : sans coût, un arrêt se
-- compte en jours et reste « non chiffré », jamais à zéro.

INSERT INTO iam.permission (code) VALUES ('downtime_cost.read'), ('downtime_cost.manage');
-- HYPOTHÈSE jusqu'au premier client (O-07). Fixer : la finance et le contrôleur (§16.5, §21). Lire : ceux qui lisent
-- déjà les dépenses. L'atelier et le conducteur voient les jours d'arrêt, pas leur coût.
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('TENANT_ADMIN', 'downtime_cost.read'),
  ('TENANT_ADMIN', 'downtime_cost.manage'),
  ('FINANCE_EXECUTIVE', 'downtime_cost.read'),
  ('FINANCE_EXECUTIVE', 'downtime_cost.manage'),
  ('CONTROLLER', 'downtime_cost.read'),
  ('CONTROLLER', 'downtime_cost.manage'),
  ('EXECUTIVE', 'downtime_cost.read'),
  ('FLEET_MANAGER', 'downtime_cost.read'),
  ('AUDITOR', 'downtime_cost.read');

-- En ajout seul : un nouveau coût s'ajoute avec son jour, et les précédents disent ce qui valait avant. Deux lignes du
-- même jour : la dernière écrite vaut. Celui d'un actif l'emporte sur celui de sa classe.
CREATE TABLE maintenance.downtime_rate (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  -- L'un des deux.
  class_id uuid,
  asset_id uuid,
  -- Premier jour où il vaut, au calendrier du client.
  valid_from date NOT NULL CHECK (valid_from >= '1900-01-01' AND valid_from < '3000-01-01'),
  -- Coût de 24 heures d'arrêt non planifié. NULL : retiré à partir de ce jour.
  daily_cost numeric CHECK (daily_cost > 0 AND daily_cost < 1000000000000 AND scale(daily_cost) <= 6),
  currency text CHECK (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT downtime_rate_target_check CHECK (num_nonnulls(class_id, asset_id) = 1),
  CONSTRAINT downtime_rate_money_check CHECK ((daily_cost IS NULL) = (currency IS NULL)),
  CONSTRAINT downtime_rate_class_fkey FOREIGN KEY (tenant_id, class_id) REFERENCES assets.asset_class (tenant_id, id),
  CONSTRAINT downtime_rate_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX downtime_rate_class_idx ON maintenance.downtime_rate (tenant_id, class_id, valid_from) WHERE class_id IS NOT NULL;
CREATE INDEX downtime_rate_asset_idx ON maintenance.downtime_rate (tenant_id, asset_id, valid_from) WHERE asset_id IS NOT NULL;
ALTER TABLE maintenance.downtime_rate ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance.downtime_rate FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON maintenance.downtime_rate
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, class_id, asset_id, valid_from, daily_cost, currency, created_by)
  ON maintenance.downtime_rate TO nt_app;
GRANT SELECT ON maintenance.downtime_rate TO nt_worker;

-- Jamais par un accès support ; l'auteur est l'acteur de la transaction quand il est connu, et l'heure vient de la base.
CREATE FUNCTION maintenance.guard_downtime_rate() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'downtime_rate_support';
  END IF;
  IF actor IS NOT NULL AND NEW.created_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'downtime_rate_actor';
  END IF;
  -- Deux coûts du même jour se suivent, même écrits au même moment : le dernier est toujours le même.
  PERFORM pg_advisory_xact_lock(hashtextextended('maintenance.downtime_rate:' || coalesce(NEW.class_id, NEW.asset_id)::text, 0));
  NEW.created_at := clock_timestamp();
  RETURN NEW;
END
$$;
CREATE TRIGGER downtime_rate_guard BEFORE INSERT ON maintenance.downtime_rate FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_downtime_rate();

-- Le droit d'exécuter le déclencheur d'audit, le temps de le poser (database/README.md).
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.downtime_rate
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- migrate:down
