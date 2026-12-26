-- migrate:up
-- Inspections mesurées (étape 3, mission 3.6 ; document maître §21 « Limites d'inspection », ARB-34 ;
-- docs/gate-0/01-schema-noyau.md, partie 3.2). Le client dit quoi mesurer, où, comment et dans quelle unité, puis fixe
-- ses limites, pour une classe d'actifs ou pour un seul actif. La base compare chaque mesure à la limite en vigueur et
-- garde le jugement du jour. Sans limite, la mesure se garde sans jugement. Une mesure fausse s'écarte avec son motif.

INSERT INTO iam.permission (code) VALUES ('inspection.record'), ('inspection_limit.manage');
-- HYPOTHÈSE jusqu'au premier client (O-07), à confirmer par Akram. Lire les mesures demande `asset.read`.
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('TENANT_ADMIN', 'inspection.record'),
  ('FLEET_MANAGER', 'inspection.record'),
  ('WORKSHOP_MANAGER', 'inspection.record'),
  ('TECHNICIAN', 'inspection.record'),
  ('TENANT_ADMIN', 'inspection_limit.manage'),
  ('FLEET_MANAGER', 'inspection_limit.manage'),
  ('WORKSHOP_MANAGER', 'inspection_limit.manage');

-- Unités de mesure, liste commune : le symbole est montré tel quel à côté de la valeur. PROPOSÉ, à confirmer par Akram ;
-- textes arabes à relire (O-35).
INSERT INTO packs.taxonomy_item
  (taxonomy, code, position, label_fr, label_ar, label_en, examples_fr, examples_ar, examples_en)
VALUES
  ('MEASUREMENT_UNIT', 'MILLIMETRE', 1, 'mm', 'مم', 'mm',
   'Millimètre : épaisseur, profondeur, jeu', 'مليمتر: السماكة، العمق، الخلوص', 'Millimetre: thickness, depth, play'),
  ('MEASUREMENT_UNIT', 'BAR', 2, 'bar', 'بار', 'bar',
   'Bar : pression', 'بار: الضغط', 'Bar: pressure'),
  ('MEASUREMENT_UNIT', 'VOLT', 3, 'V', 'فولت', 'V',
   'Volt : tension', 'فولت: الجهد الكهربائي', 'Volt: voltage'),
  ('MEASUREMENT_UNIT', 'AMPERE', 4, 'A', 'أمبير', 'A',
   'Ampère : courant', 'أمبير: التيار الكهربائي', 'Ampere: current'),
  ('MEASUREMENT_UNIT', 'CELSIUS', 5, '°C', '°م', '°C',
   'Degré Celsius : température', 'درجة مئوية: الحرارة', 'Degree Celsius: temperature'),
  ('MEASUREMENT_UNIT', 'PERCENT', 6, '%', '%', '%',
   'Pour cent : usure, teneur', 'بالمئة: التآكل، النسبة', 'Per cent: wear, content'),
  ('MEASUREMENT_UNIT', 'LITRE', 7, 'L', 'لتر', 'L',
   'Litre : volume, appoint', 'لتر: الحجم، التزويد', 'Litre: volume, top-up'),
  ('MEASUREMENT_UNIT', 'NEWTON_METRE', 8, 'N·m', 'نيوتن متر', 'N·m',
   'Newton mètre : couple de serrage', 'نيوتن متر: عزم الشد', 'Newton metre: tightening torque');

-- ————— Quoi mesurer —————

-- Un point est un seul endroit d'une classe d'actifs, mesuré d'une seule façon et dans une seule unité : ses mesures se
-- comparent dans le temps. Changer l'un des trois, c'est retirer le point et en créer un autre.
CREATE TABLE maintenance.measurement_point (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  class_id uuid NOT NULL,
  system_code text,
  system_taxonomy text NOT NULL DEFAULT 'ASSET_SYSTEM'
    CONSTRAINT measurement_point_system_taxonomy CHECK (system_taxonomy = 'ASSET_SYSTEM'),
  name text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 120),
  -- Où : « avant gauche », par exemple. NULL : la classe n'a qu'un endroit de ce nom.
  position text CHECK (btrim(position) <> '' AND length(position) <= 120),
  -- Comment, et dans quelles conditions : à froid, à vide, moteur arrêté.
  method text NOT NULL CHECK (btrim(method) <> '' AND length(method) <= 500),
  conditions text CHECK (btrim(conditions) <> '' AND length(conditions) <= 500),
  unit_code text NOT NULL,
  unit_taxonomy text NOT NULL DEFAULT 'MEASUREMENT_UNIT'
    CONSTRAINT measurement_point_unit_taxonomy CHECK (unit_taxonomy = 'MEASUREMENT_UNIT'),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  -- Un point retiré ne se mesure plus ; ses mesures restent lisibles.
  retired_by uuid,
  retired_at timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT measurement_point_retired_check CHECK ((retired_by IS NULL) = (retired_at IS NULL)),
  CONSTRAINT measurement_point_class_fkey FOREIGN KEY (tenant_id, class_id) REFERENCES assets.asset_class (tenant_id, id),
  CONSTRAINT measurement_point_system_fkey FOREIGN KEY (system_taxonomy, system_code) REFERENCES packs.taxonomy_item (taxonomy, code),
  CONSTRAINT measurement_point_unit_fkey FOREIGN KEY (unit_taxonomy, unit_code) REFERENCES packs.taxonomy_item (taxonomy, code),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, retired_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
-- Deux points en vigueur du même nom au même endroit ne se distinguent pas.
CREATE UNIQUE INDEX measurement_point_name_key
  ON maintenance.measurement_point (tenant_id, class_id, lower(name), lower(coalesce(position, ''))) WHERE retired_at IS NULL;

-- ————— Limites réglées par le client —————

-- En ajout seul : la dernière ligne écrite vaut, et chaque mesure garde celle de son jour. Aucune valeur par défaut, et
-- l'écran n'en propose aucune. Une ligne d'un seul actif l'emporte sur celle de la classe, jusqu'à ce qu'elle soit rendue.
CREATE TABLE maintenance.inspection_limit (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  point_id uuid NOT NULL,
  -- NULL : toute la classe du point.
  asset_id uuid,
  -- Cet actif reprend les limites de sa classe.
  back_to_class boolean NOT NULL DEFAULT false,
  -- Limite basse, limite haute, ou les deux. Les seuils d'alerte préviennent avant la limite.
  low_limit numeric CHECK (low_limit > -1000000000 AND low_limit < 1000000000 AND scale(low_limit) <= 3),
  low_warning numeric CHECK (low_warning > -1000000000 AND low_warning < 1000000000 AND scale(low_warning) <= 3),
  high_warning numeric CHECK (high_warning > -1000000000 AND high_warning < 1000000000 AND scale(high_warning) <= 3),
  high_limit numeric CHECK (high_limit > -1000000000 AND high_limit < 1000000000 AND scale(high_limit) <= 3),
  -- Écart le plus grand entre l'instrument et la vraie valeur, dans l'unité du point. NULL : pas encore donné.
  reading_error numeric CHECK (reading_error > 0 AND reading_error < 1000000000 AND scale(reading_error) <= 3),
  -- Jours pendant lesquels une mesure vaut encore. NULL : pas encore donné, et rien n'est dit « à refaire ».
  validity_days integer CHECK (validity_days > 0 AND validity_days <= 3650),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (tenant_id, id),
  CONSTRAINT inspection_limit_order_check CHECK (
    coalesce(low_limit < low_warning, true) AND coalesce(high_warning < high_limit, true)
    AND coalesce(coalesce(low_warning, low_limit) < coalesce(high_warning, high_limit), true)
  ),
  -- Un seuil d'alerte prévient d'une limite : sans elle, il ne prévient de rien.
  CONSTRAINT inspection_limit_warning_check CHECK (
    (low_warning IS NULL OR low_limit IS NOT NULL) AND (high_warning IS NULL OR high_limit IS NOT NULL)
  ),
  CONSTRAINT inspection_limit_back_check CHECK (
    NOT back_to_class OR (asset_id IS NOT NULL
      AND num_nonnulls(low_limit, low_warning, high_warning, high_limit, reading_error, validity_days) = 0)
  ),
  CONSTRAINT inspection_limit_point_fkey FOREIGN KEY (tenant_id, point_id) REFERENCES maintenance.measurement_point (tenant_id, id),
  CONSTRAINT inspection_limit_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX inspection_limit_idx ON maintenance.inspection_limit (tenant_id, point_id, asset_id, created_at DESC, id DESC);

-- ————— Inspection et mesures —————

-- Un passage devant l'actif : quand, par qui. Le compteur se relève dans le module Actifs, à la même heure.
CREATE TABLE maintenance.inspection (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  asset_id uuid NOT NULL,
  inspected_at timestamptz NOT NULL CHECK (inspected_at >= '1900-01-01 00:00:00+00'),
  note text CHECK (btrim(note) <> '' AND length(note) <= 500),
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id, id),
  CONSTRAINT inspection_asset_key UNIQUE (tenant_id, id, asset_id),
  CONSTRAINT inspection_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id),
  FOREIGN KEY (tenant_id, recorded_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX inspection_idx ON maintenance.inspection (tenant_id, asset_id, inspected_at DESC, id DESC);

-- La valeur, la limite et le jugement ne changent jamais. Une mesure fausse s'écarte une seule fois, avec son motif ; la
-- valeur juste, si elle est connue, s'écrit dans une autre ligne de la même inspection.
CREATE TABLE maintenance.inspection_measurement (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  inspection_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  point_id uuid NOT NULL,
  value numeric NOT NULL
    CONSTRAINT inspection_measurement_value_check CHECK (value > -1000000000 AND value < 1000000000 AND scale(value) <= 3),
  -- La mesure écartée que celle-ci corrige.
  replaces_id uuid,
  -- Posés par la base : l'heure de l'inspection, la limite en vigueur à la saisie (celle de la mesure corrigée pour une
  -- correction) et le jugement. NULL dans `limit_id` : le client n'a rien réglé.
  measured_at timestamptz NOT NULL,
  limit_id uuid,
  verdict text NOT NULL CHECK (verdict IN ('NO_LIMIT', 'OK', 'WARNING', 'CRITICAL')),
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  discarded_by uuid,
  discarded_at timestamptz,
  discard_reason text CHECK (btrim(discard_reason) <> '' AND length(discard_reason) <= 500),
  UNIQUE (tenant_id, id),
  CONSTRAINT inspection_measurement_discard_check CHECK (num_nulls(discarded_by, discarded_at, discard_reason) IN (0, 3)),
  CONSTRAINT inspection_measurement_limit_check CHECK (limit_id IS NOT NULL OR verdict = 'NO_LIMIT'),
  CONSTRAINT inspection_measurement_inspection_fkey FOREIGN KEY (tenant_id, inspection_id, asset_id)
    REFERENCES maintenance.inspection (tenant_id, id, asset_id),
  CONSTRAINT inspection_measurement_point_fkey FOREIGN KEY (tenant_id, point_id)
    REFERENCES maintenance.measurement_point (tenant_id, id),
  CONSTRAINT inspection_measurement_replaces_fkey FOREIGN KEY (tenant_id, replaces_id)
    REFERENCES maintenance.inspection_measurement (tenant_id, id),
  CONSTRAINT inspection_measurement_limit_fkey FOREIGN KEY (tenant_id, limit_id)
    REFERENCES maintenance.inspection_limit (tenant_id, id),
  FOREIGN KEY (tenant_id, recorded_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, discarded_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
-- Une seule mesure valable par point et par inspection.
CREATE UNIQUE INDEX inspection_measurement_kept_key
  ON maintenance.inspection_measurement (tenant_id, inspection_id, point_id) WHERE discarded_at IS NULL;
CREATE UNIQUE INDEX inspection_measurement_replaces_key
  ON maintenance.inspection_measurement (tenant_id, replaces_id) WHERE replaces_id IS NOT NULL;
-- La dernière mesure valable d'un point, puis toute sa suite pour la tendance d'usure (3.20).
CREATE INDEX inspection_measurement_series_idx
  ON maintenance.inspection_measurement (tenant_id, asset_id, point_id, measured_at DESC, id DESC) WHERE discarded_at IS NULL;

DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['measurement_point', 'inspection_limit', 'inspection', 'inspection_measurement'] LOOP
    EXECUTE format('ALTER TABLE maintenance.%I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE maintenance.%I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON maintenance.%I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, name);
    EXECUTE format('GRANT SELECT ON maintenance.%I TO nt_worker', name);
  END LOOP;
END
$$;
GRANT SELECT,
  INSERT (tenant_id, class_id, system_code, name, position, method, conditions, unit_code, created_by),
  UPDATE (retired_by, retired_at)
  ON maintenance.measurement_point TO nt_app;
GRANT SELECT,
  INSERT (tenant_id, point_id, asset_id, back_to_class, low_limit, low_warning, high_warning, high_limit, reading_error,
    validity_days, created_by)
  ON maintenance.inspection_limit TO nt_app;
GRANT SELECT, INSERT (tenant_id, asset_id, inspected_at, note, recorded_by) ON maintenance.inspection TO nt_app;
GRANT SELECT,
  INSERT (tenant_id, inspection_id, asset_id, point_id, value, replaces_id, recorded_by),
  UPDATE (discarded_by, discarded_at, discard_reason)
  ON maintenance.inspection_measurement TO nt_app;

-- ————— Règles tenues par la base —————

-- La limite en vigueur d'un point pour un actif : la sienne, sinon celle de sa classe. Aucune ligne : rien n'est réglé.
CREATE FUNCTION maintenance.limit_in_force(p_tenant uuid, p_point uuid, p_asset uuid) RETURNS SETOF maintenance.inspection_limit
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH own AS (
    SELECT l.* FROM maintenance.inspection_limit l
    WHERE l.tenant_id = p_tenant AND l.point_id = p_point AND l.asset_id = p_asset
    ORDER BY l.created_at DESC, l.id DESC LIMIT 1
  ), common AS (
    SELECT l.* FROM maintenance.inspection_limit l
    WHERE l.tenant_id = p_tenant AND l.point_id = p_point AND l.asset_id IS NULL
    ORDER BY l.created_at DESC, l.id DESC LIMIT 1
  )
  SELECT * FROM own WHERE NOT back_to_class
  UNION ALL
  SELECT * FROM common WHERE NOT EXISTS (SELECT FROM own WHERE NOT back_to_class)
$$;
GRANT EXECUTE ON FUNCTION maintenance.limit_in_force(uuid, uuid, uuid) TO nt_app, nt_worker;

-- La seule comparaison du produit : le jugement figé à la saisie et la lecture face aux limites d'aujourd'hui s'en servent.
-- Une valeur égale à la limite l'atteint, comme dans le calcul d'usure (3.20).
CREATE FUNCTION maintenance.judge_measurement(p_value numeric, p_low_limit numeric, p_low_warning numeric, p_high_warning numeric,
  p_high_limit numeric) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN num_nonnulls(p_low_limit, p_high_limit) = 0 THEN 'NO_LIMIT'
    WHEN p_value <= p_low_limit OR p_value >= p_high_limit THEN 'CRITICAL'
    WHEN p_value <= p_low_warning OR p_value >= p_high_warning THEN 'WARNING'
    ELSE 'OK'
  END
$$;
GRANT EXECUTE ON FUNCTION maintenance.judge_measurement(numeric, numeric, numeric, numeric, numeric) TO nt_app, nt_worker;

CREATE FUNCTION maintenance.guard_measurement_point() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF NULLIF(current_setting('app.actor_kind', true), '') = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'measurement_point_support';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF actor IS NOT NULL AND NEW.created_by <> actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'measurement_point_actor';
    END IF;
    IF EXISTS (
      SELECT FROM packs.taxonomy_item i
      WHERE i.taxonomy = NEW.unit_taxonomy AND i.code = NEW.unit_code AND i.retired_at <= statement_timestamp()
    ) THEN
      RAISE EXCEPTION 'Unité retirée de la liste'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'measurement_unit_retired';
    END IF;
    NEW.created_at := statement_timestamp();
    RETURN NEW;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  -- Le seul changement permis à nt_app est le retrait ; il est définitif.
  IF OLD.retired_at IS NOT NULL OR NEW.retired_at IS NULL THEN
    RAISE EXCEPTION 'Point déjà retiré' USING ERRCODE = 'check_violation', CONSTRAINT = 'measurement_point_retired';
  END IF;
  IF actor IS NOT NULL AND NEW.retired_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'measurement_point_actor';
  END IF;
  NEW.retired_at := statement_timestamp();
  RETURN NEW;
END
$$;
CREATE TRIGGER measurement_point_guard BEFORE INSERT OR UPDATE ON maintenance.measurement_point FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_measurement_point();
CREATE TRIGGER measurement_point_system_guard BEFORE INSERT ON maintenance.measurement_point FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_system();

CREATE FUNCTION maintenance.guard_inspection_limit() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  point record;
  target record;
BEGIN
  IF NULLIF(current_setting('app.actor_kind', true), '') = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_limit_support';
  END IF;
  IF actor IS NOT NULL AND NEW.created_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_limit_actor';
  END IF;
  -- Deux réglages du même point se suivent, et une mesure en cours garde la limite qu'elle a lue.
  SELECT p.class_id, p.retired_at INTO point FROM maintenance.measurement_point p
  WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.point_id FOR NO KEY UPDATE;
  NEW.created_at := clock_timestamp();
  -- Point ou actif absent chez ce client : la clé étrangère refusera.
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF point.retired_at IS NOT NULL THEN
    RAISE EXCEPTION 'Point retiré' USING ERRCODE = 'check_violation', CONSTRAINT = 'measurement_point_retired';
  END IF;
  IF NEW.asset_id IS NOT NULL THEN
    SELECT a.class_id, a.lifecycle INTO target FROM assets.asset a
    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.asset_id FOR SHARE;
    IF target.lifecycle = 'RETIRED' THEN
      RAISE EXCEPTION 'Actif sorti' USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_asset_retired';
    END IF;
    IF target.class_id <> point.class_id THEN
      RAISE EXCEPTION 'Ce point est d''une autre classe'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'measurement_point_other_class';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER inspection_limit_guard BEFORE INSERT ON maintenance.inspection_limit FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_inspection_limit();

CREATE FUNCTION maintenance.guard_inspection() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  state text;
BEGIN
  IF NULLIF(current_setting('app.actor_kind', true), '') = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_support';
  END IF;
  IF actor IS NOT NULL AND NEW.recorded_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_actor';
  END IF;
  IF NEW.inspected_at > statement_timestamp() THEN
    RAISE EXCEPTION 'Inspection future' USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_future';
  END IF;
  SELECT a.lifecycle INTO state FROM assets.asset a WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.asset_id FOR SHARE;
  IF state = 'RETIRED' THEN
    RAISE EXCEPTION 'Actif sorti' USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_asset_retired';
  END IF;
  NEW.recorded_at := clock_timestamp();
  RETURN NEW;
END
$$;
CREATE TRIGGER inspection_guard BEFORE INSERT ON maintenance.inspection FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_inspection();

-- Le jugement est posé ici, jamais reçu.
CREATE FUNCTION maintenance.guard_inspection_measurement() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  visit record;
  point record;
  wrong record;
  bounds maintenance.inspection_limit;
BEGIN
  IF NULLIF(current_setting('app.actor_kind', true), '') = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_measurement_support';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    -- Le seul changement permis à nt_app est l'écart ; il ne se retire pas et ne se réécrit pas.
    IF OLD.discarded_at IS NOT NULL OR NEW.discarded_at IS NULL THEN
      RAISE EXCEPTION 'Mesure déjà écartée'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_measurement_discarded';
    END IF;
    IF actor IS NOT NULL AND NEW.discarded_by <> actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_measurement_actor';
    END IF;
    NEW.discarded_at := clock_timestamp();
    RETURN NEW;
  END IF;
  IF actor IS NOT NULL AND NEW.recorded_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_measurement_actor';
  END IF;
  NEW.recorded_at := clock_timestamp();
  NEW.verdict := 'NO_LIMIT';
  SELECT i.inspected_at, i.xmin AS written_by, a.class_id INTO visit FROM maintenance.inspection i
  JOIN assets.asset a ON a.tenant_id = i.tenant_id AND a.id = i.asset_id
  WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.inspection_id AND i.asset_id = NEW.asset_id;
  NEW.measured_at := coalesce(visit.inspected_at, statement_timestamp());
  SELECT p.class_id, p.retired_at INTO point FROM maintenance.measurement_point p
  WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.point_id FOR SHARE;
  -- Inspection ou point absent chez ce client : la clé étrangère refusera.
  IF visit.inspected_at IS NULL OR point.class_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF point.class_id <> visit.class_id THEN
    RAISE EXCEPTION 'Ce point est d''une autre classe'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'measurement_point_other_class';
  END IF;
  IF NEW.replaces_id IS NULL THEN
    -- Seule la transaction qui écrit l'inspection y ajoute des mesures : l'événement qui l'annonce les dit toutes. Qu'il y en
    -- ait au moins une, c'est le module qui le vérifie.
    IF visit.written_by <> pg_current_xact_id()::xid THEN
      RAISE EXCEPTION 'Inspection déjà enregistrée'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_measurement_late';
    END IF;
    IF point.retired_at IS NOT NULL THEN
      RAISE EXCEPTION 'Point retiré' USING ERRCODE = 'check_violation', CONSTRAINT = 'measurement_point_retired';
    END IF;
    SELECT l.* INTO bounds FROM maintenance.limit_in_force(NEW.tenant_id, NEW.point_id, NEW.asset_id) l;
  ELSE
    SELECT m.inspection_id, m.point_id, m.discarded_at, m.limit_id INTO wrong FROM maintenance.inspection_measurement m
    WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.replaces_id;
    IF NOT FOUND THEN
      RETURN NEW;
    END IF;
    IF wrong.discarded_at IS NULL OR wrong.inspection_id <> NEW.inspection_id OR wrong.point_id <> NEW.point_id THEN
      RAISE EXCEPTION 'Une correction remplace une mesure écartée du même point et de la même inspection'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_measurement_replaces_other';
    END IF;
    SELECT l.* INTO bounds FROM maintenance.inspection_limit l WHERE l.tenant_id = NEW.tenant_id AND l.id = wrong.limit_id;
  END IF;
  NEW.limit_id := bounds.id;
  NEW.verdict := maintenance.judge_measurement(NEW.value, bounds.low_limit, bounds.low_warning, bounds.high_warning, bounds.high_limit);
  RETURN NEW;
END
$$;
CREATE TRIGGER inspection_measurement_guard BEFORE INSERT OR UPDATE ON maintenance.inspection_measurement FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_inspection_measurement();

-- Le droit d'exécuter le déclencheur d'audit, le temps de le poser (database/README.md).
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.measurement_point
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.inspection_limit
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.inspection
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.inspection_measurement
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- migrate:down
