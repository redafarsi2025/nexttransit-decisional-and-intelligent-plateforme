-- migrate:up
-- Entretiens préventifs (étape 3, mission 3.5 ; document maître §21 « Calcul des échéances », ARB-39, S-15 ;
-- docs/gate-0/01-schema-noyau.md, partie 3.2). Le client écrit ses plans, pour une classe d'actifs ou pour un actif :
-- des kilomètres, des heures moteur, des cycles, des jours ; le premier seuil atteint compte. L'échéance ouverte n'est
-- pas rangée : elle se recalcule à chaque lecture (packages/calculation-engine). L'échéance traitée est gardée, avec le
-- réglage qui valait ce jour-là, pour le respect du préventif (FL-03).

INSERT INTO iam.permission (code) VALUES ('service_plan.manage');
-- HYPOTHÈSE jusqu'au premier client (O-07), d'après S-FL-04 : responsable de parc et chef d'atelier. Lire un plan et ses
-- échéances demande `asset.read` ; proposer l'ordre qui le traite, `work_order.propose`.
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('TENANT_ADMIN', 'service_plan.manage'),
  ('FLEET_MANAGER', 'service_plan.manage'),
  ('WORKSHOP_MANAGER', 'service_plan.manage');

-- ————— Plan et critères —————

-- Un plan se modifie par une version de plus, ou se retire ; il ne s'efface pas, et sa cible ne change jamais.
CREATE TABLE maintenance.service_plan (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  -- L'un des deux.
  class_id uuid,
  asset_id uuid,
  -- Le plan de la classe que celui-ci remplace pour ce seul actif : un engin en milieu poussiéreux, par exemple.
  replaces_id uuid,
  name text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 120),
  -- Ce qu'il faut faire, dans les mots du client. Aucune bibliothèque de constructeur (§21).
  work text NOT NULL CHECK (btrim(work) <> '' AND length(work) <= 2000),
  system_code text,
  system_taxonomy text NOT NULL DEFAULT 'ASSET_SYSTEM'
    CONSTRAINT service_plan_system_taxonomy CHECK (system_taxonomy = 'ASSET_SYSTEM'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  -- Auteur et heure de la dernière version, ou du retrait.
  changed_by uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  retired_at timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT service_plan_target_check CHECK (num_nonnulls(class_id, asset_id) = 1),
  CONSTRAINT service_plan_replaces_check CHECK (replaces_id IS NULL OR (asset_id IS NOT NULL AND replaces_id <> id)),
  CONSTRAINT service_plan_class_fkey FOREIGN KEY (tenant_id, class_id) REFERENCES assets.asset_class (tenant_id, id),
  CONSTRAINT service_plan_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id),
  CONSTRAINT service_plan_replaces_fkey FOREIGN KEY (tenant_id, replaces_id) REFERENCES maintenance.service_plan (tenant_id, id),
  CONSTRAINT service_plan_system_fkey FOREIGN KEY (system_taxonomy, system_code) REFERENCES packs.taxonomy_item (taxonomy, code),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, changed_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
-- Deux plans en vigueur du même nom sur la même cible ne se distinguent pas.
CREATE UNIQUE INDEX service_plan_name_key
  ON maintenance.service_plan (tenant_id, coalesce(class_id, asset_id), lower(name)) WHERE retired_at IS NULL;
-- Un plan de classe est remplacé une seule fois par actif.
CREATE UNIQUE INDEX service_plan_replaces_key
  ON maintenance.service_plan (tenant_id, asset_id, replaces_id) WHERE retired_at IS NULL AND replaces_id IS NOT NULL;

-- Un critère par genre et par version. Le préavis (avant) et la tolérance (après) sont deux réglages distincts (ARB-39) ;
-- aucun n'a de valeur par défaut, et l'écran n'en propose aucune : une personne les écrit.
CREATE TABLE maintenance.service_plan_criterion (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  plan_id uuid NOT NULL,
  -- Posée par la base : la version du plan au moment de l'écriture.
  plan_version integer NOT NULL,
  -- Kilomètres, heures moteur, cycles, jours : l'unité est celle du genre.
  kind text NOT NULL CHECK (kind IN ('KM', 'HOURS', 'CYCLES', 'DAYS')),
  interval_value numeric NOT NULL CHECK (interval_value > 0 AND interval_value < 1000000000 AND scale(interval_value) <= 3),
  notice numeric NOT NULL CHECK (notice >= 0 AND scale(notice) <= 3),
  tolerance numeric NOT NULL CHECK (tolerance >= 0 AND scale(tolerance) <= 3),
  UNIQUE (tenant_id, id),
  CONSTRAINT service_plan_criterion_key UNIQUE (tenant_id, plan_id, plan_version, kind),
  -- Un préavis aussi long que l'intervalle dirait « bientôt dû » en permanence.
  CONSTRAINT service_plan_criterion_margins CHECK (notice < interval_value AND tolerance < interval_value),
  CONSTRAINT service_plan_criterion_days CHECK (
    kind <> 'DAYS' OR (interval_value <= 36500 AND interval_value % 1 = 0 AND notice % 1 = 0 AND tolerance % 1 = 0)
  ),
  CONSTRAINT service_plan_criterion_plan_fkey FOREIGN KEY (tenant_id, plan_id) REFERENCES maintenance.service_plan (tenant_id, id)
);

-- ————— Dernier entretien connu —————

-- En ajout seul : la dernière ligne écrite d'un plan et d'un actif vaut. Déclarée par une personne, ou écrite par la base
-- quand un ordre se clôt. Une ligne sans jour retire les déclarations d'avant elle, jamais l'entretien qu'un ordre prouve
-- (maintenance.known_service).
CREATE TABLE maintenance.service_baseline (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  plan_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  -- Jour de l'entretien, au calendrier du client.
  done_on date CHECK (done_on >= '1900-01-01'),
  -- Compteurs de l'entretien, et le jour où chacun a été lu : après un ordre, ce jour peut le précéder. NULL : inconnu.
  km_value numeric CHECK (km_value >= 0 AND km_value < 1000000000 AND scale(km_value) <= 6),
  km_on date,
  hours_value numeric CHECK (hours_value >= 0 AND hours_value < 1000000000 AND scale(hours_value) <= 6),
  hours_on date,
  cycles_value numeric CHECK (cycles_value >= 0 AND cycles_value < 1000000000 AND scale(cycles_value) <= 6),
  cycles_on date,
  source text NOT NULL DEFAULT 'DECLARED' CHECK (source IN ('DECLARED', 'WORK_ORDER')),
  work_order_id uuid,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (tenant_id, id),
  CONSTRAINT service_baseline_origin_check CHECK ((source = 'WORK_ORDER') = (work_order_id IS NOT NULL)),
  CONSTRAINT service_baseline_meters_check CHECK (
    (km_value IS NULL) = (km_on IS NULL) AND (hours_value IS NULL) = (hours_on IS NULL)
    AND (cycles_value IS NULL) = (cycles_on IS NULL)
    AND (done_on IS NOT NULL OR (source = 'DECLARED' AND num_nonnulls(km_value, hours_value, cycles_value) = 0))
    AND coalesce(greatest(km_on, hours_on, cycles_on) <= done_on, true)
  ),
  CONSTRAINT service_baseline_plan_fkey FOREIGN KEY (tenant_id, plan_id) REFERENCES maintenance.service_plan (tenant_id, id),
  CONSTRAINT service_baseline_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id),
  CONSTRAINT service_baseline_work_order_fkey FOREIGN KEY (tenant_id, work_order_id, asset_id)
    REFERENCES maintenance.work_order (tenant_id, id, asset_id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX service_baseline_idx ON maintenance.service_baseline (tenant_id, asset_id, plan_id, created_at DESC, id DESC);

-- ————— Entretiens traités par un ordre —————

-- Un ordre préventif peut traiter plusieurs plans du même actif en un seul arrêt.
CREATE TABLE maintenance.work_order_service (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  work_order_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  -- Posés par la base : le plan tel qu'il était ce jour-là. Le modifier ensuite ne change pas l'ordre déjà écrit.
  plan_version integer NOT NULL,
  plan_name text NOT NULL,
  plan_work text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (tenant_id, id),
  CONSTRAINT work_order_service_key UNIQUE (tenant_id, work_order_id, plan_id),
  CONSTRAINT work_order_service_work_order_fkey FOREIGN KEY (tenant_id, work_order_id, asset_id)
    REFERENCES maintenance.work_order (tenant_id, id, asset_id),
  CONSTRAINT work_order_service_plan_fkey FOREIGN KEY (tenant_id, plan_id) REFERENCES maintenance.service_plan (tenant_id, id)
);
CREATE INDEX work_order_service_plan_idx ON maintenance.work_order_service (tenant_id, asset_id, plan_id);

-- Échéance traitée (DueItem) : une ligne par critère, écrite par la base à la clôture de l'ordre, avec le réglage qui
-- valait ce jour-là. Sans dernier entretien connu, aucune échéance n'existait : aucune ligne.
CREATE TABLE maintenance.due_item (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  plan_id uuid NOT NULL,
  plan_version integer NOT NULL,
  asset_id uuid NOT NULL,
  work_order_id uuid NOT NULL,
  kind text NOT NULL,
  interval_value numeric NOT NULL,
  tolerance numeric NOT NULL,
  -- Compteur et jour du dernier entretien, puis de celui-ci. Les compteurs sont NULL pour un critère en jours.
  reference_value numeric,
  reference_on date NOT NULL,
  done_value numeric,
  done_on date NOT NULL,
  -- Le compteur a été lu pendant l'ordre. Sinon il date d'avant, et l'usage réel est peut-être plus grand.
  done_exact boolean NOT NULL,
  -- NULL : on ne sait pas. Un compteur lu avant l'ordre prouve un dépassement, jamais le respect de la tolérance.
  within_tolerance boolean GENERATED ALWAYS AS (
    CASE
      WHEN kind = 'DAYS' THEN done_on - reference_on <= interval_value + tolerance
      WHEN done_value > reference_value + interval_value + tolerance THEN false
      WHEN done_exact THEN done_value <= reference_value + interval_value + tolerance
    END
  ) STORED,
  completed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (tenant_id, id),
  CONSTRAINT due_item_key UNIQUE (tenant_id, work_order_id, plan_id, kind),
  CONSTRAINT due_item_values_check CHECK (kind <> 'DAYS' OR num_nonnulls(reference_value, done_value) = 0),
  CONSTRAINT due_item_service_fkey FOREIGN KEY (tenant_id, work_order_id, plan_id)
    REFERENCES maintenance.work_order_service (tenant_id, work_order_id, plan_id),
  CONSTRAINT due_item_criterion_fkey FOREIGN KEY (tenant_id, plan_id, plan_version, kind)
    REFERENCES maintenance.service_plan_criterion (tenant_id, plan_id, plan_version, kind),
  CONSTRAINT due_item_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id)
);
CREATE INDEX due_item_asset_idx ON maintenance.due_item (tenant_id, asset_id, completed_at DESC);

-- ————— Réglage du calcul —————

-- En ajout seul : la dernière ligne écrite vaut. Sans ligne, rien n'est supposé : l'usage quotidien moyen se mesure
-- seulement entre le dernier entretien et le dernier relevé.
CREATE TABLE maintenance.service_setting (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  -- Jours de relevés sur lesquels se mesure l'usage moyen, comptés depuis le plus récent. Donné par le client.
  usage_days integer NOT NULL CHECK (usage_days > 0 AND usage_days <= 3650),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX service_setting_idx ON maintenance.service_setting (tenant_id, created_at DESC, id DESC);

DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['service_plan', 'service_plan_criterion', 'service_baseline', 'work_order_service', 'due_item',
    'service_setting'] LOOP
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
  INSERT (tenant_id, class_id, asset_id, replaces_id, name, work, system_code, created_by, changed_by),
  UPDATE (name, work, system_code, changed_by, retired_at)
  ON maintenance.service_plan TO nt_app;
GRANT SELECT, INSERT (tenant_id, plan_id, kind, interval_value, notice, tolerance)
  ON maintenance.service_plan_criterion TO nt_app;
GRANT SELECT,
  INSERT (tenant_id, plan_id, asset_id, done_on, km_value, km_on, hours_value, hours_on, cycles_value, cycles_on, source,
    work_order_id, created_by)
  ON maintenance.service_baseline TO nt_app;
GRANT SELECT, INSERT (tenant_id, work_order_id, asset_id, plan_id) ON maintenance.work_order_service TO nt_app;
GRANT SELECT, INSERT (tenant_id, usage_days, created_by) ON maintenance.service_setting TO nt_app;
-- Écrite seulement par le déclencheur de maintenance.work_order, qui s'exécute avec les droits de nt_app.
GRANT SELECT,
  INSERT (tenant_id, plan_id, plan_version, asset_id, work_order_id, kind, interval_value, tolerance, reference_value,
    reference_on, done_value, done_on, done_exact)
  ON maintenance.due_item TO nt_app;

-- ————— Règles tenues par la base —————

-- Le plan vaut pour cet actif : le sien, ou celui de sa classe s'il n'est pas remplacé. Un plan retiré ne vaut plus.
CREATE FUNCTION maintenance.service_plan_applies(p_tenant uuid, p_plan uuid, p_asset uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM maintenance.service_plan p
    JOIN assets.asset a ON a.tenant_id = p.tenant_id AND a.id = p_asset AND (a.id = p.asset_id OR a.class_id = p.class_id)
    WHERE p.tenant_id = p_tenant AND p.id = p_plan AND p.retired_at IS NULL
      AND NOT EXISTS (
        SELECT FROM maintenance.service_plan own
        WHERE own.tenant_id = p.tenant_id AND own.asset_id = a.id AND own.replaces_id = p.id AND own.retired_at IS NULL
      )
  )
$$;
GRANT EXECUTE ON FUNCTION maintenance.service_plan_applies(uuid, uuid, uuid) TO nt_app, nt_worker;

-- Le dernier entretien connu d'un plan pour un actif : la dernière ligne écrite, sans les déclarations retirées.
CREATE FUNCTION maintenance.known_service(p_tenant uuid, p_asset uuid, p_plan uuid) RETURNS SETOF maintenance.service_baseline
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT b.* FROM maintenance.service_baseline b
  WHERE b.tenant_id = p_tenant AND b.asset_id = p_asset AND b.plan_id = p_plan
    AND (b.source = 'WORK_ORDER' OR NOT EXISTS (
      SELECT FROM maintenance.service_baseline w
      WHERE w.tenant_id = b.tenant_id AND w.asset_id = b.asset_id AND w.plan_id = b.plan_id AND w.done_on IS NULL
        AND (w.created_at, w.id) >= (b.created_at, b.id)
    ))
  ORDER BY b.created_at DESC, b.id DESC LIMIT 1
$$;
GRANT EXECUTE ON FUNCTION maintenance.known_service(uuid, uuid, uuid) TO nt_app, nt_worker;

CREATE FUNCTION maintenance.guard_service_plan() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  target record;
BEGIN
  IF NULLIF(current_setting('app.actor_kind', true), '') = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'service_plan_support';
  END IF;
  IF actor IS NOT NULL AND (NEW.changed_by <> actor OR (TG_OP = 'INSERT' AND NEW.created_by <> actor)) THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'service_plan_actor';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 1 OR NEW.retired_at IS NOT NULL THEN
      RAISE EXCEPTION 'Plan avancé à sa création' USING ERRCODE = 'check_violation', CONSTRAINT = 'service_plan_new';
    END IF;
    IF NEW.asset_id IS NOT NULL THEN
      SELECT a.lifecycle, a.class_id INTO target FROM assets.asset a
      WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.asset_id FOR SHARE;
      IF target.lifecycle = 'RETIRED' THEN
        RAISE EXCEPTION 'Actif sorti' USING ERRCODE = 'check_violation', CONSTRAINT = 'service_plan_asset_retired';
      END IF;
      -- Plan absent chez ce client : la clé étrangère refusera.
      IF EXISTS (
        SELECT FROM maintenance.service_plan p
        WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.replaces_id
          AND (p.class_id IS DISTINCT FROM target.class_id OR p.retired_at IS NOT NULL)
      ) THEN
        RAISE EXCEPTION 'Le plan remplacé n''est pas un plan en vigueur de la classe de l''actif'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'service_plan_replaces_other';
      END IF;
    END IF;
    NEW.created_at := statement_timestamp();
    NEW.changed_at := NEW.created_at;
    RETURN NEW;
  END IF;
  IF OLD.retired_at IS NOT NULL THEN
    RAISE EXCEPTION 'Plan retiré' USING ERRCODE = 'check_violation', CONSTRAINT = 'service_plan_retired';
  END IF;
  IF (NEW.class_id, NEW.asset_id, NEW.replaces_id, NEW.created_by, NEW.created_at)
    IS DISTINCT FROM (OLD.class_id, OLD.asset_id, OLD.replaces_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'Cible réécrite' USING ERRCODE = 'check_violation', CONSTRAINT = 'service_plan_fixed';
  END IF;
  NEW.changed_at := statement_timestamp();
  IF NEW.retired_at IS NOT NULL THEN
    NEW.retired_at := NEW.changed_at;
    NEW.version := OLD.version;
  ELSE
    -- Chaque version écrit ses critères ; ceux d'avant restent, et disent ce qui valait.
    NEW.version := OLD.version + 1;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER service_plan_guard BEFORE INSERT OR UPDATE ON maintenance.service_plan FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_service_plan();
CREATE TRIGGER service_plan_system_guard BEFORE INSERT OR UPDATE ON maintenance.service_plan FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_system();

-- Un critère d'usage demande un compteur que la classe suit : sinon l'échéance ne se calculerait jamais.
CREATE FUNCTION maintenance.guard_service_plan_criterion() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  plan record;
BEGIN
  IF NULLIF(current_setting('app.actor_kind', true), '') = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'service_plan_criterion_support';
  END IF;
  SELECT p.version, p.retired_at, coalesce(p.class_id, a.class_id) AS class_id INTO plan
  FROM maintenance.service_plan p LEFT JOIN assets.asset a ON a.tenant_id = p.tenant_id AND a.id = p.asset_id
  WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.plan_id FOR SHARE OF p;
  IF NOT FOUND THEN
    -- La clé étrangère refusera.
    NEW.plan_version := 1;
    RETURN NEW;
  END IF;
  IF plan.retired_at IS NOT NULL THEN
    RAISE EXCEPTION 'Plan retiré' USING ERRCODE = 'check_violation', CONSTRAINT = 'service_plan_retired';
  END IF;
  IF NEW.kind <> 'DAYS' AND NOT EXISTS (
    SELECT FROM assets.asset_class_meter m
    WHERE m.tenant_id = NEW.tenant_id AND m.class_id = plan.class_id AND m.kind = NEW.kind
  ) THEN
    RAISE EXCEPTION 'Compteur absent de la classe'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'service_plan_criterion_meter';
  END IF;
  NEW.plan_version := plan.version;
  RETURN NEW;
END
$$;
CREATE TRIGGER service_plan_criterion_guard BEFORE INSERT ON maintenance.service_plan_criterion FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_service_plan_criterion();

-- Une déclaration : l'actif est dans le parc, le plan vaut pour lui, le jour est passé et ne précède pas le dernier
-- entretien prouvé par un ordre. Une ligne d'ordre ne vient que de la clôture.
-- Au jour même de l'ordre, une déclaration complète ses compteurs. Celui que l'ordre a lu ce jour-là reste, sauf si un
-- relevé valide du même jour en donne un autre ; celui qu'il a lu avant peut seulement augmenter.
CREATE FUNCTION maintenance.completed_meter(
  p_tenant uuid, p_asset uuid, p_kind text, p_day date, p_given numeric, p_given_on date, p_proven numeric, p_proven_on date,
  OUT value numeric, OUT day date
) LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  IF p_proven IS NULL OR p_given IS NOT NULL THEN
    value := p_given;
    day := p_given_on;
  ELSE
    value := p_proven;
    day := p_proven_on;
  END IF;
  IF p_given IS NOT NULL AND p_proven IS NOT NULL AND p_given <> p_proven AND (p_proven_on = p_day OR p_given < p_proven)
    AND NOT EXISTS (SELECT FROM assets.meter_points(p_tenant, p_asset, p_kind) m WHERE m.day = p_day AND m.value = p_given) THEN
    RAISE EXCEPTION 'L''ordre a lu un autre compteur' USING ERRCODE = 'check_violation', CONSTRAINT = 'service_baseline_proven';
  END IF;
END
$$;
GRANT EXECUTE ON FUNCTION maintenance.completed_meter(uuid, uuid, text, date, numeric, date, numeric, date) TO nt_app;
CREATE FUNCTION maintenance.guard_service_baseline() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  state text;
  proven maintenance.service_baseline;
BEGIN
  IF NULLIF(current_setting('app.actor_kind', true), '') = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'service_baseline_support';
  END IF;
  IF actor IS NOT NULL AND NEW.created_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'service_baseline_actor';
  END IF;
  -- Deux écritures du même entretien se suivent : la dernière est toujours la même.
  PERFORM pg_advisory_xact_lock(hashtextextended('maintenance.service:' || NEW.asset_id::text, 0));
  NEW.created_at := clock_timestamp();
  IF NEW.source = 'WORK_ORDER' THEN
    IF pg_trigger_depth() < 2 THEN
      RAISE EXCEPTION 'Écrit par la clôture de l''ordre seulement'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'service_baseline_direct';
    END IF;
    RETURN NEW;
  END IF;
  SELECT a.lifecycle INTO state FROM assets.asset a WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.asset_id FOR SHARE;
  IF state = 'RETIRED' THEN
    RAISE EXCEPTION 'Actif sorti' USING ERRCODE = 'check_violation', CONSTRAINT = 'service_baseline_asset_retired';
  END IF;
  -- Actif ou plan absent chez ce client : la clé étrangère refusera.
  IF state IS NOT NULL AND EXISTS (SELECT FROM maintenance.service_plan p WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.plan_id)
    AND NOT maintenance.service_plan_applies(NEW.tenant_id, NEW.plan_id, NEW.asset_id) THEN
    RAISE EXCEPTION 'Ce plan ne vaut pas pour cet actif'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'service_plan_not_applied';
  END IF;
  IF NEW.done_on > (SELECT (statement_timestamp() AT TIME ZONE t.timezone)::date FROM iam.tenant t WHERE t.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'Entretien futur' USING ERRCODE = 'check_violation', CONSTRAINT = 'service_baseline_future';
  END IF;
  IF NEW.done_on IS NULL THEN
    IF EXISTS (SELECT FROM maintenance.known_service(NEW.tenant_id, NEW.asset_id, NEW.plan_id) k WHERE k.source = 'WORK_ORDER') THEN
      RAISE EXCEPTION 'Un entretien signé ne se retire pas'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'service_baseline_proven';
    END IF;
    RETURN NEW;
  END IF;
  SELECT b.* INTO proven FROM maintenance.service_baseline b
  WHERE b.tenant_id = NEW.tenant_id AND b.asset_id = NEW.asset_id AND b.plan_id = NEW.plan_id AND b.source = 'WORK_ORDER'
  ORDER BY b.done_on DESC, b.created_at DESC, b.id DESC LIMIT 1;
  IF NEW.done_on < proven.done_on THEN
    RAISE EXCEPTION 'Un ordre prouve un entretien plus récent'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'service_baseline_before_order';
  END IF;
  IF NEW.done_on = proven.done_on THEN
    SELECT m.value, m.day INTO NEW.km_value, NEW.km_on FROM maintenance.completed_meter(
      NEW.tenant_id, NEW.asset_id, 'KM', NEW.done_on, NEW.km_value, NEW.km_on, proven.km_value, proven.km_on) m;
    SELECT m.value, m.day INTO NEW.hours_value, NEW.hours_on FROM maintenance.completed_meter(
      NEW.tenant_id, NEW.asset_id, 'HOURS', NEW.done_on, NEW.hours_value, NEW.hours_on, proven.hours_value, proven.hours_on) m;
    SELECT m.value, m.day INTO NEW.cycles_value, NEW.cycles_on FROM maintenance.completed_meter(
      NEW.tenant_id, NEW.asset_id, 'CYCLES', NEW.done_on, NEW.cycles_value, NEW.cycles_on, proven.cycles_value, proven.cycles_on) m;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER service_baseline_guard BEFORE INSERT ON maintenance.service_baseline FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_service_baseline();

CREATE FUNCTION maintenance.guard_service_setting() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF NULLIF(current_setting('app.actor_kind', true), '') = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'service_setting_support';
  END IF;
  IF actor IS NOT NULL AND NEW.created_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'service_setting_actor';
  END IF;
  NEW.created_at := clock_timestamp();
  RETURN NEW;
END
$$;
CREATE TRIGGER service_setting_guard BEFORE INSERT ON maintenance.service_setting FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_service_setting();

-- Un entretien se rattache à un ordre préventif encore « Proposé » : après l'approbation, le travail approuvé ne change
-- plus. Un même entretien n'est pas commandé deux fois.
CREATE FUNCTION maintenance.guard_work_order_service() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  target record;
  plan record;
BEGIN
  IF NULLIF(current_setting('app.actor_kind', true), '') = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'work_order_service_support';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('maintenance.service:' || NEW.asset_id::text, 0));
  SELECT p.version, p.name, p.work INTO plan FROM maintenance.service_plan p
  WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.plan_id FOR SHARE;
  NEW.plan_version := coalesce(plan.version, 1);
  NEW.plan_name := coalesce(plan.name, '');
  NEW.plan_work := coalesce(plan.work, '');
  SELECT w.status, w.kind INTO target FROM maintenance.work_order w
  WHERE w.tenant_id = NEW.tenant_id AND w.id = NEW.work_order_id FOR SHARE;
  -- Ordre ou plan absent : la clé étrangère refusera.
  IF NOT FOUND OR plan.version IS NULL THEN
    RETURN NEW;
  END IF;
  IF target.status <> 'PROPOSED' OR target.kind <> 'PREVENTIVE' THEN
    RAISE EXCEPTION 'Ordre fermé aux entretiens' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_order_service_order';
  END IF;
  IF NOT maintenance.service_plan_applies(NEW.tenant_id, NEW.plan_id, NEW.asset_id) THEN
    RAISE EXCEPTION 'Ce plan ne vaut pas pour cet actif'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'service_plan_not_applied';
  END IF;
  IF EXISTS (
    SELECT FROM maintenance.work_order_service s
    JOIN maintenance.work_order w ON w.tenant_id = s.tenant_id AND w.id = s.work_order_id
    WHERE s.tenant_id = NEW.tenant_id AND s.asset_id = NEW.asset_id AND s.plan_id = NEW.plan_id
      AND w.status NOT IN ('CLOSED', 'CANCELLED')
  ) THEN
    RAISE EXCEPTION 'Entretien déjà commandé' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_order_service_ordered';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER work_order_service_guard BEFORE INSERT ON maintenance.work_order_service FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_work_order_service();

CREATE FUNCTION maintenance.guard_due_item() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Profondeur 1 : une insertion directe. Au-delà : celle du déclencheur de maintenance.work_order.
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'Échéance écrite par la base seulement'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'due_item_direct';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER due_item_guard BEFORE INSERT ON maintenance.due_item FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_due_item();

-- L'ordre se clôt : chaque entretien qu'il traite garde son échéance, puis devient le dernier entretien connu, au jour de
-- la signature. Le compteur est le dernier compteur valide connu ce jour-là, avec son jour. Un relevé qui a pu servir
-- à l'entretien précédent ne compte pas : sans autre, le compteur reste inconnu.
CREATE FUNCTION maintenance.complete_services() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  service record;
  previous maintenance.service_baseline;
  km record;
  hours record;
  cycles record;
  zone text := (SELECT t.timezone FROM iam.tenant t WHERE t.tenant_id = NEW.tenant_id);
  signer uuid;
  signed_on date;
  started_on date;
BEGIN
  SELECT r.signed_by, (r.signed_at AT TIME ZONE zone)::date INTO signer, signed_on
  FROM maintenance.technical_release r WHERE r.tenant_id = NEW.tenant_id AND r.work_order_id = NEW.id;
  SELECT (min(t.at) AT TIME ZONE zone)::date INTO started_on FROM maintenance.work_order_transition t
  WHERE t.tenant_id = NEW.tenant_id AND t.work_order_id = NEW.id AND t.to_status = 'IN_PROGRESS';
  FOR service IN
    SELECT s.plan_id, p.version FROM maintenance.work_order_service s
    JOIN maintenance.service_plan p ON p.tenant_id = s.tenant_id AND p.id = s.plan_id
    WHERE s.tenant_id = NEW.tenant_id AND s.work_order_id = NEW.id ORDER BY s.id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('maintenance.service:' || NEW.asset_id::text, 0));
    SELECT k.* INTO previous FROM maintenance.known_service(NEW.tenant_id, NEW.asset_id, service.plan_id) k;
    SELECT m.value, m.day INTO km FROM assets.meter_points(NEW.tenant_id, NEW.asset_id, 'KM') m
    WHERE m.day <= signed_on AND m.value >= coalesce(previous.km_value, 0)
      AND (previous.done_on IS NULL OR m.day > previous.done_on OR (m.day = previous.done_on AND m.value > previous.km_value))
    ORDER BY m.day DESC, m.value DESC LIMIT 1;
    SELECT m.value, m.day INTO hours FROM assets.meter_points(NEW.tenant_id, NEW.asset_id, 'HOURS') m
    WHERE m.day <= signed_on AND m.value >= coalesce(previous.hours_value, 0)
      AND (previous.done_on IS NULL OR m.day > previous.done_on OR (m.day = previous.done_on AND m.value > previous.hours_value))
    ORDER BY m.day DESC, m.value DESC LIMIT 1;
    SELECT m.value, m.day INTO cycles FROM assets.meter_points(NEW.tenant_id, NEW.asset_id, 'CYCLES') m
    WHERE m.day <= signed_on AND m.value >= coalesce(previous.cycles_value, 0)
      AND (previous.done_on IS NULL OR m.day > previous.done_on OR (m.day = previous.done_on AND m.value > previous.cycles_value))
    ORDER BY m.day DESC, m.value DESC LIMIT 1;
    INSERT INTO maintenance.due_item (tenant_id, plan_id, plan_version, asset_id, work_order_id, kind, interval_value,
      tolerance, reference_value, reference_on, done_value, done_on, done_exact)
    SELECT NEW.tenant_id, c.plan_id, c.plan_version, NEW.asset_id, NEW.id, c.kind, c.interval_value, c.tolerance,
      x.reference, previous.done_on, x.done, signed_on, coalesce(c.kind = 'DAYS' OR x.done_on >= started_on, false)
    FROM maintenance.service_plan_criterion c
    CROSS JOIN LATERAL (
      SELECT CASE c.kind WHEN 'KM' THEN previous.km_value WHEN 'HOURS' THEN previous.hours_value WHEN 'CYCLES' THEN previous.cycles_value END AS reference,
        CASE c.kind WHEN 'KM' THEN km.value WHEN 'HOURS' THEN hours.value WHEN 'CYCLES' THEN cycles.value END AS done,
        CASE c.kind WHEN 'KM' THEN km.day WHEN 'HOURS' THEN hours.day WHEN 'CYCLES' THEN cycles.day END AS done_on
    ) x
    WHERE c.tenant_id = NEW.tenant_id AND c.plan_id = service.plan_id AND c.plan_version = service.version
      AND previous.done_on IS NOT NULL AND (c.kind = 'DAYS' OR x.reference IS NOT NULL);
    INSERT INTO maintenance.service_baseline (tenant_id, plan_id, asset_id, done_on, km_value, km_on, hours_value, hours_on,
      cycles_value, cycles_on, source, work_order_id, created_by)
    VALUES (NEW.tenant_id, service.plan_id, NEW.asset_id, signed_on, km.value, km.day, hours.value, hours.day,
      cycles.value, cycles.day, 'WORK_ORDER', NEW.id, signer);
  END LOOP;
  RETURN NULL;
END
$$;
CREATE TRIGGER work_order_services AFTER UPDATE ON maintenance.work_order FOR EACH ROW
  WHEN (NEW.status = 'CLOSED' AND OLD.status <> 'CLOSED') EXECUTE FUNCTION maintenance.complete_services();

-- Le droit d'exécuter le déclencheur d'audit, le temps de le poser (database/README.md).
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.service_plan
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.service_plan_criterion
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.service_baseline
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.work_order_service
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.due_item
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.service_setting
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- migrate:down
