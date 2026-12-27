-- migrate:up
-- Gasoil sans boîtier (étape 3, mission 3.4 ; document maître §9.9, §17.2 M1, FL-10). La consommation se lit dans les
-- dépenses de carburant déjà écrites : rien n'est recopié ici. Seul s'ajoute ce que le client dit de chaque équipement :
-- son réservoir, sa consommation attendue, l'écart qu'il admet et la limite du cumul. Aucune valeur par défaut, aucune
-- valeur proposée : sans réglage, rien n'est comparé.

-- En ajout seul : un nouveau réglage s'ajoute avec son jour, et les précédents disent ce qui valait avant. Il vaut en
-- entier, sans reprendre le précédent. Deux lignes du même jour : la dernière écrite vaut.
CREATE TABLE assets.fuel_setting (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  asset_id uuid NOT NULL,
  -- Premier jour où il vaut, au calendrier du client.
  valid_from date NOT NULL CHECK (valid_from >= '1900-01-01' AND valid_from < '3000-01-01'),
  -- Contenance du réservoir, en litres. NULL : inconnue, aucun plein ne se compare à elle.
  tank_litres numeric CHECK (tank_litres > 0 AND tank_litres < 1000000000000 AND scale(tank_litres) <= 6),
  -- Consommation attendue : litres aux 100 km, ou par heure de marche. NULL : aucune comparaison.
  meter_kind text CHECK (meter_kind IN ('KM', 'HOURS')),
  reference numeric CHECK (reference > 0 AND reference < 1000000000000 AND scale(reference) <= 6),
  -- Écart admis à chaque plein, en pour cent de ce qui est attendu. NULL : les écarts se voient, sans cumul.
  margin_percent numeric CHECK (margin_percent BETWEEN 0 AND 100 AND scale(margin_percent) <= 6),
  -- Cumul à partir duquel le client veut regarder, en litres. NULL : aucune limite.
  limit_litres numeric CHECK (limit_litres > 0 AND limit_litres < 1000000000000 AND scale(limit_litres) <= 6),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT fuel_setting_reference_with_meter CHECK ((reference IS NULL) = (meter_kind IS NULL)),
  CONSTRAINT fuel_setting_margin_with_reference CHECK (margin_percent IS NULL OR reference IS NOT NULL),
  CONSTRAINT fuel_setting_limit_with_margin CHECK (limit_litres IS NULL OR margin_percent IS NOT NULL),
  CONSTRAINT fuel_setting_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id),
  -- Une consommation à l'heure n'a pas de sens sans compteur d'heures.
  CONSTRAINT fuel_setting_meter_fkey FOREIGN KEY (tenant_id, asset_id, meter_kind)
    REFERENCES assets.asset_meter (tenant_id, asset_id, kind),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX fuel_setting_asset_idx ON assets.fuel_setting (tenant_id, asset_id, valid_from);
ALTER TABLE assets.fuel_setting ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets.fuel_setting FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assets.fuel_setting
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, asset_id, valid_from, tank_litres, meter_kind, reference, margin_percent, limit_litres, created_by)
  ON assets.fuel_setting TO nt_app;
GRANT SELECT ON assets.fuel_setting TO nt_worker;

-- Jamais par un accès support ; l'auteur est l'acteur de la transaction quand il est connu, et l'heure vient de la base.
CREATE FUNCTION assets.guard_fuel_setting() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fuel_setting_support';
  END IF;
  IF actor IS NOT NULL AND NEW.created_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'fuel_setting_actor';
  END IF;
  -- Deux réglages du même jour se suivent, même écrits au même moment : le dernier est toujours le même.
  PERFORM pg_advisory_xact_lock(hashtextextended('assets.fuel_setting:' || NEW.asset_id::text, 0));
  NEW.created_at := clock_timestamp();
  RETURN NEW;
END
$$;
CREATE TRIGGER fuel_setting_guard BEFORE INSERT ON assets.fuel_setting FOR EACH ROW
  EXECUTE FUNCTION assets.guard_fuel_setting();

-- Le droit d'exécuter le déclencheur d'audit, le temps de le poser (database/README.md).
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON assets.fuel_setting
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- ————— La consommation rejoint le registre des indicateurs —————

-- Une consommation se dit en litres par unité d'usage, et ses lignes portent des litres.
ALTER TABLE kpi.kpi_definition DROP CONSTRAINT kpi_definition_unit_check;
ALTER TABLE kpi.kpi_definition ADD CONSTRAINT kpi_definition_unit_check
  CHECK (unit IN ('PERCENT', 'DURATION', 'MONEY', 'MONEY_PER_USE', 'LITRES_PER_USE'));
ALTER TABLE kpi.kpi_input_link DROP CONSTRAINT kpi_input_link_unit_check;
ALTER TABLE kpi.kpi_input_link ADD CONSTRAINT kpi_input_link_unit_check CHECK (unit IN ('DURATION', 'MONEY', 'LITRES'));

-- Sans cible : la consommation attendue se règle par équipement, avec son compteur.
INSERT INTO kpi.kpi_definition
  (code, domain, steward, unit, direction, nature, aggregation, subjects, permissions, accepts_target, highlighted, position)
VALUES
  ('FL-10', 'SPENDING', 'ASSETS', 'LITRES_PER_USE', 'DOWN', 'CALCULATED', 'RATIO', '{ASSET}', '{expense.read}', false, true, 7);
INSERT INTO kpi.kpi_version (kpi_code, version, since, assumption) VALUES ('FL-10', 1, '2026-12-27', NULL);

-- migrate:down
