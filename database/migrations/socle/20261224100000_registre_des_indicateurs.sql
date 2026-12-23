-- migrate:up
-- Registre des indicateurs (étape 3, mission 3.37 ; document maître §16.1, §16.2). Une définition par indicateur, avec sa
-- version, commune à tous les clients ; la cible et le responsable, choisis par chaque client ; un résultat figé, avec
-- les lignes qu'il compte et celles qu'il écarte, quand un dossier ou un rapport s'en sert. Le registre ne calcule rien
-- et ne connaît aucun métier : chaque module calcule ses indicateurs, avec packages/calculation-engine.

CREATE SCHEMA kpi;
GRANT USAGE ON SCHEMA kpi TO nt_app, nt_worker;

INSERT INTO iam.permission (code) VALUES ('indicator.manage');
-- HYPOTHÈSE jusqu'au premier client (O-07). Fixer une cible ou un responsable engage toute l'entreprise : l'application
-- le demande sur tout le client. Lire un indicateur demande les permissions de ses données, dites par sa définition.
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('TENANT_ADMIN', 'indicator.manage'),
  ('EXECUTIVE', 'indicator.manage'),
  ('CONTROLLER', 'indicator.manage');

-- ————— Définitions, communes à tous les clients —————

-- Écrites par les migrations seulement. Les textes (nom, définition, formule, exclusions) sont dans les messages de
-- l'interface, en trois langues, par code et par version.
-- L'unité, le sens favorable et les droits ne changent plus une fois un résultat figé : ce serait un autre code.
CREATE TABLE kpi.kpi_definition (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z]{2}-[0-9]{2}$'),
  domain text NOT NULL CHECK (domain ~ '^[A-Z]+(_[A-Z]+)*$'),
  -- Qui en répond avant que le client ne nomme quelqu'un (annexe B, « Propriétaire »).
  steward text NOT NULL CHECK (steward ~ '^[A-Z]+(_[A-Z]+)*$'),
  unit text NOT NULL CHECK (unit IN ('PERCENT', 'DURATION', 'MONEY', 'MONEY_PER_USE')),
  -- Sens favorable ; NEUTRAL : une dépense qui monte n'est ni bonne ni mauvaise en soi.
  direction text NOT NULL CHECK (direction IN ('UP', 'DOWN', 'NEUTRAL')),
  -- Calculé, ou estimé quand un paramètre donné par le client y entre (annexe B, « Nature »).
  nature text NOT NULL CHECK (nature IN ('CALCULATED', 'ESTIMATED')),
  -- Comment deux périodes ou deux sujets se réunissent : SUM s'additionne, RATIO se recalcule sur ses deux termes.
  aggregation text NOT NULL CHECK (aggregation IN ('SUM', 'RATIO')),
  -- Sur quoi il se calcule.
  subjects text[] NOT NULL CHECK (cardinality(subjects) > 0 AND subjects <@ ARRAY['ALL', 'NODE', 'ASSET', 'CONTRACT']),
  -- Toutes sont nécessaires, sur le lieu de chaque ligne.
  permissions text[] NOT NULL CHECK (cardinality(permissions) > 0),
  -- Une cible n'a de sens que si la valeur ne dépend pas de la longueur de la période.
  accepts_target boolean NOT NULL,
  -- Mis en avant dans son domaine : trois à cinq au plus (§16.2).
  highlighted boolean NOT NULL,
  position smallint NOT NULL UNIQUE
);

-- Une version de plus à chaque changement qui peut changer un résultat. Un résultat figé garde la sienne.
CREATE TABLE kpi.kpi_version (
  kpi_code text NOT NULL REFERENCES kpi.kpi_definition (code),
  version integer NOT NULL CHECK (version > 0),
  since date NOT NULL,
  -- Hypothèse encore ouverte dont dépend la formule (« O-03 ») ; elle garde sa marque à l'écran.
  assumption text CHECK (assumption ~ '^O-[0-9]{2}$'),
  PRIMARY KEY (kpi_code, version)
);
GRANT SELECT ON kpi.kpi_definition, kpi.kpi_version TO nt_app, nt_worker;

INSERT INTO kpi.kpi_definition
  (code, domain, steward, unit, direction, nature, aggregation, subjects, permissions, accepts_target, highlighted, position)
VALUES
  ('FL-01', 'EQUIPMENT', 'ASSETS', 'PERCENT', 'UP', 'CALCULATED', 'RATIO', '{ALL,NODE,ASSET}', '{asset.read}', true, true, 1),
  ('FL-02', 'EQUIPMENT', 'ASSETS', 'DURATION', 'DOWN', 'CALCULATED', 'SUM', '{ALL,NODE,ASSET}', '{asset.read}', false, true, 2),
  ('FL-20', 'EQUIPMENT', 'MAINTENANCE', 'MONEY', 'DOWN', 'ESTIMATED', 'SUM', '{ALL,NODE,ASSET}', '{asset.read,downtime_cost.read}', false, true, 3),
  -- Hors de l'annexe B : toute dépense renseignée, équipement ou non. À confirmer (écart n° 17 du Gate 0).
  ('DP-01', 'SPENDING', 'CONTROLLING', 'MONEY', 'NEUTRAL', 'CALCULATED', 'SUM', '{ALL,NODE,CONTRACT}', '{expense.read}', false, true, 4),
  ('FL-08', 'SPENDING', 'ASSETS', 'MONEY', 'DOWN', 'CALCULATED', 'SUM', '{ASSET}', '{expense.read}', false, true, 5),
  ('FL-09', 'SPENDING', 'ASSETS', 'MONEY_PER_USE', 'DOWN', 'CALCULATED', 'RATIO', '{ASSET}', '{expense.read}', false, true, 6);
INSERT INTO kpi.kpi_version (kpi_code, version, since, assumption) VALUES
  ('FL-01', 2, '2026-12-23', 'O-03'),
  ('FL-02', 2, '2026-12-23', 'O-03'),
  ('FL-20', 1, '2026-12-23', 'O-03'),
  ('DP-01', 1, '2026-12-23', NULL),
  ('FL-08', 1, '2026-12-23', NULL),
  ('FL-09', 1, '2026-12-23', NULL);

-- ————— Cible et responsable, par client —————

-- En ajout seul : la dernière ligne vaut, les autres disent ce qui valait avant. Aucune valeur par défaut.
CREATE TABLE kpi.kpi_setting (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  kpi_code text NOT NULL REFERENCES kpi.kpi_definition (code),
  -- NULL : aucune cible, ou cible retirée.
  target numeric CHECK (target > 0 AND target < 1000000000000 AND scale(target) <= 6),
  -- NULL : personne n'est nommé.
  responsible_id uuid,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT kpi_setting_responsible_fkey FOREIGN KEY (tenant_id, responsible_id)
    REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX kpi_setting_latest_idx ON kpi.kpi_setting (tenant_id, kpi_code, created_at DESC);

CREATE FUNCTION kpi.guard_setting() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  definition record;
  member_status text;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'kpi_setting_support';
  END IF;
  IF actor IS NOT NULL AND NEW.created_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'kpi_setting_actor';
  END IF;
  SELECT d.accepts_target, d.unit INTO definition FROM kpi.kpi_definition d WHERE d.code = NEW.kpi_code;
  IF NEW.target IS NOT NULL AND NOT definition.accepts_target THEN
    RAISE EXCEPTION 'Indicateur sans cible' USING ERRCODE = 'check_violation', CONSTRAINT = 'kpi_setting_target';
  END IF;
  -- Un taux s'arrondit vers le bas au dixième : une cible plus fine ne se comparerait pas à ce qui s'affiche.
  IF definition.unit = 'PERCENT' AND (NEW.target <= 0 OR NEW.target > 100 OR scale(trim_scale(NEW.target)) > 1) THEN
    RAISE EXCEPTION 'Cible en pourcentage invalide'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'kpi_setting_percent';
  END IF;
  -- Verrou partagé : un départ simultané attend, ou se voit.
  SELECT m.status INTO member_status FROM iam.tenant_membership m
  WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.responsible_id FOR SHARE;
  IF member_status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Responsable parti' USING ERRCODE = 'check_violation', CONSTRAINT = 'kpi_setting_responsible';
  END IF;
  -- Deux réglages écrits au même moment se suivent : le dernier est toujours le même.
  PERFORM pg_advisory_xact_lock(hashtextextended('kpi.kpi_setting:' || NEW.tenant_id::text || NEW.kpi_code, 0));
  NEW.created_at := clock_timestamp();
  RETURN NEW;
END
$$;
CREATE TRIGGER kpi_setting_guard BEFORE INSERT ON kpi.kpi_setting FOR EACH ROW EXECUTE FUNCTION kpi.guard_setting();

-- ————— Résultats figés —————

-- Écrit seulement quand un dossier ou un rapport s'en sert ; à l'écran, un indicateur se calcule à la lecture. Rien ici
-- n'exige un équipement : le sujet est une entité opérationnelle (actif, contrat, chantier) ou un lieu.
CREATE TABLE kpi.kpi_result (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  kpi_code text NOT NULL,
  kpi_version integer NOT NULL,
  entity_id uuid,
  org_node_id uuid,
  -- Au calendrier du client, puis en instants ; period_to est exclu.
  first_day date NOT NULL,
  last_day date NOT NULL,
  period_from timestamptz NOT NULL,
  period_to timestamptz NOT NULL,
  currency text CHECK (currency ~ '^[A-Z]{3}$'),
  -- Pour un coût par unité d'usage, cette unité : « KM », « HOURS », ou celle d'un autre domaine.
  per_unit text CHECK (per_unit ~ '^[A-Z]+(_[A-Z]+)*$'),
  status text NOT NULL CHECK (status IN ('COMPUTED', 'INSUFFICIENT_DATA')),
  -- Ce qui manque pour calculer.
  missing text CHECK (missing ~ '^[A-Z]+(_[A-Z]+)*$'),
  -- Durées en millisecondes, montants et pourcentages en décimales exactes.
  value numeric,
  numerator numeric,
  denominator numeric,
  -- La cible au moment du calcul.
  target numeric,
  -- Ce que le calcul n'a pas pu voir ou compter : une liste d'objets.
  gaps jsonb NOT NULL CHECK (jsonb_typeof(gaps) = 'array'),
  line_count integer NOT NULL CHECK (line_count >= 0),
  computed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  computed_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT kpi_result_version_fkey FOREIGN KEY (kpi_code, kpi_version) REFERENCES kpi.kpi_version (kpi_code, version),
  CONSTRAINT kpi_result_entity_fkey FOREIGN KEY (tenant_id, entity_id) REFERENCES org.operational_entity (tenant_id, id),
  CONSTRAINT kpi_result_node_fkey FOREIGN KEY (tenant_id, org_node_id) REFERENCES org.org_node (tenant_id, id),
  FOREIGN KEY (tenant_id, computed_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT kpi_result_subject CHECK (num_nonnulls(entity_id, org_node_id) = 1),
  CONSTRAINT kpi_result_period CHECK (first_day <= last_day AND period_from < period_to),
  -- Une donnée absente n'est jamais zéro : pas de valeur sans calcul, et ce qui manque est nommé.
  CONSTRAINT kpi_result_outcome CHECK (
    (status = 'COMPUTED') = (value IS NOT NULL) AND (status = 'COMPUTED') = (numerator IS NOT NULL)
    AND (status = 'COMPUTED') = (missing IS NULL) AND (value IS NOT NULL OR denominator IS NULL)
  )
);
CREATE INDEX kpi_result_entity_idx ON kpi.kpi_result (tenant_id, entity_id, computed_at DESC) WHERE entity_id IS NOT NULL;
CREATE INDEX kpi_result_node_idx ON kpi.kpi_result (tenant_id, org_node_id, computed_at DESC) WHERE org_node_id IS NOT NULL;

-- Les lignes de la source, telles que le calcul les a lues : comptées, ou écartées avec leur raison. Un libellé ne
-- nomme jamais un fournisseur ni une personne (loi 18-07) : une ligne figée ne s'efface pas.
CREATE TABLE kpi.kpi_input_link (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  result_id uuid NOT NULL,
  position integer NOT NULL CHECK (position > 0),
  counted boolean NOT NULL,
  reason text NOT NULL CHECK (reason ~ '^[A-Z]+(_[A-Z]+)*$'),
  -- Genre et identifiant de l'enregistrement ; sans clé étrangère, car il peut venir de n'importe quel module.
  record_type text NOT NULL CHECK (record_type ~ '^[A-Z]+(_[A-Z]+)*$'),
  record_id uuid,
  -- L'enregistrement dont la page montre celui-ci (l'équipement d'un arrêt) ; NULL : aucun.
  parent_id uuid,
  label text NOT NULL CHECK (label <> '' AND length(label) <= 300),
  -- Le lieu qui dit qui peut lire cette ligne, et son nom ce jour-là.
  org_node_id uuid NOT NULL,
  place text NOT NULL,
  day date,
  started_at timestamptz,
  ended_at timestamptz,
  -- Part de la ligne dans le numérateur, puis dans le dénominateur. NULL : elle n'en a pas.
  quantity numeric,
  unit text CHECK (unit IN ('DURATION', 'MONEY')),
  currency text CHECK (currency ~ '^[A-Z]{3}$'),
  base numeric,
  -- Comment la source le sait : une saisie ou un fichier importé.
  origin text CHECK (origin IN ('ENTRY', 'IMPORT')),
  UNIQUE (tenant_id, id),
  CONSTRAINT kpi_input_link_position_key UNIQUE (tenant_id, result_id, position),
  CONSTRAINT kpi_input_link_result_fkey FOREIGN KEY (tenant_id, result_id) REFERENCES kpi.kpi_result (tenant_id, id),
  CONSTRAINT kpi_input_link_node_fkey FOREIGN KEY (tenant_id, org_node_id) REFERENCES org.org_node (tenant_id, id),
  CONSTRAINT kpi_input_link_quantity CHECK (
    (quantity IS NULL) = (unit IS NULL) AND (unit IS NOT DISTINCT FROM 'MONEY') = (currency IS NOT NULL)
  )
);

CREATE FUNCTION kpi.guard_result() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  current integer;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'kpi_result_support';
  END IF;
  IF actor IS NOT NULL AND NEW.computed_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'kpi_result_actor';
  END IF;
  SELECT max(v.version) INTO current FROM kpi.kpi_version v WHERE v.kpi_code = NEW.kpi_code;
  IF NEW.kpi_version <> current THEN
    RAISE EXCEPTION 'Version dépassée' USING ERRCODE = 'check_violation', CONSTRAINT = 'kpi_result_current_version';
  END IF;
  NEW.computed_at := statement_timestamp();
  IF NEW.period_to > NEW.computed_at THEN
    RAISE EXCEPTION 'Période future' USING ERRCODE = 'check_violation', CONSTRAINT = 'kpi_result_future';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER kpi_result_guard BEFORE INSERT ON kpi.kpi_result FOR EACH ROW EXECUTE FUNCTION kpi.guard_result();

-- Le nombre de lignes est dit à la création et vérifié à la validation : aucune ne peut manquer, ni s'ajouter après.
CREATE FUNCTION kpi.guard_line() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.position > (SELECT r.line_count FROM kpi.kpi_result r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.result_id) THEN
    RAISE EXCEPTION 'Ligne de trop' USING ERRCODE = 'check_violation', CONSTRAINT = 'kpi_input_link_extra';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER kpi_input_link_guard BEFORE INSERT ON kpi.kpi_input_link FOR EACH ROW EXECUTE FUNCTION kpi.guard_line();

CREATE FUNCTION kpi.check_result_lines() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.line_count <> (SELECT count(*) FROM kpi.kpi_input_link l WHERE l.tenant_id = NEW.tenant_id AND l.result_id = NEW.id) THEN
    RAISE EXCEPTION 'Lignes absentes' USING ERRCODE = 'check_violation', CONSTRAINT = 'kpi_result_lines';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER kpi_result_lines AFTER INSERT ON kpi.kpi_result
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION kpi.check_result_lines();

DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['kpi_setting', 'kpi_result', 'kpi_input_link'] LOOP
    EXECUTE format('ALTER TABLE kpi.%I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE kpi.%I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON kpi.%I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, name);
    EXECUTE format('GRANT SELECT ON kpi.%I TO nt_worker', name);
    EXECUTE format('CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON kpi.%I
      FOR EACH ROW EXECUTE FUNCTION ops.refuse_rewrite()', name);
    EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON kpi.%I
      FOR EACH STATEMENT EXECUTE FUNCTION ops.refuse_rewrite()', name);
  END LOOP;
END
$$;
GRANT SELECT, INSERT (tenant_id, kpi_code, target, responsible_id, created_by) ON kpi.kpi_setting TO nt_app;
GRANT SELECT, INSERT (tenant_id, kpi_code, kpi_version, entity_id, org_node_id, first_day, last_day, period_from, period_to,
    currency, per_unit, status, missing, value, numerator, denominator, target, gaps, line_count, computed_by)
  ON kpi.kpi_result TO nt_app;
GRANT SELECT, INSERT (tenant_id, result_id, position, counted, reason, record_type, record_id, parent_id, label, org_node_id, place, day,
    started_at, ended_at, quantity, unit, currency, base, origin)
  ON kpi.kpi_input_link TO nt_app;

-- Ce qu'un dossier garde d'un résultat, avec l'empreinte de ses lignes : comptées ou écartées, elles ne changent plus.
CREATE FUNCTION kpi.result_facts(r kpi.kpi_result) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'code', r.kpi_code, 'version', r.kpi_version,
    'entityId', r.entity_id, 'orgNodeId', r.org_node_id,
    'firstDay', to_char(r.first_day, 'YYYY-MM-DD'), 'lastDay', to_char(r.last_day, 'YYYY-MM-DD'),
    -- L'instant où le chiffre s'arrête : un mois en cours s'arrête à l'heure du calcul.
    'until', to_char(r.period_to AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'status', r.status, 'missing', r.missing,
    'value', r.value::text, 'numerator', r.numerator::text, 'denominator', r.denominator::text,
    'unit', (SELECT d.unit FROM kpi.kpi_definition d WHERE d.code = r.kpi_code),
    'currency', r.currency, 'perUnit', r.per_unit, 'target', r.target::text, 'gaps', r.gaps, 'lineCount', r.line_count,
    'linesHash', (
      SELECT encode(sha256(convert_to(coalesce(string_agg(jsonb_build_array(
        l.position, l.counted, l.reason, l.record_type, l.record_id, l.parent_id, l.label, l.org_node_id, l.place, l.day,
        extract(epoch FROM l.started_at), extract(epoch FROM l.ended_at), l.quantity, l.unit, l.currency, l.base, l.origin
      )::text, E'\n' ORDER BY l.position), ''), 'UTF8')), 'hex')
      FROM kpi.kpi_input_link l WHERE l.tenant_id = r.tenant_id AND l.result_id = r.id))
$$;
GRANT EXECUTE ON FUNCTION kpi.result_facts(kpi.kpi_result) TO nt_app, nt_worker;

-- ————— Un indicateur cité comme preuve d'un dossier (§14.9) —————

ALTER TABLE decision.case_item ADD COLUMN kpi_result_id uuid;
ALTER TABLE decision.case_item
  DROP CONSTRAINT case_item_kind_check,
  ADD CONSTRAINT case_item_kind_check CHECK (kind IN ('DEFECT', 'DOWNTIME', 'STATEMENT', 'CONTRACT', 'INDICATOR')),
  DROP CONSTRAINT case_item_source_asset,
  ADD CONSTRAINT case_item_source_asset CHECK (asset_id IS NOT NULL OR kind IN ('STATEMENT', 'CONTRACT', 'INDICATOR')),
  DROP CONSTRAINT case_item_one_source,
  ADD CONSTRAINT case_item_one_source CHECK (
    (kind = 'DEFECT') = (defect_id IS NOT NULL) AND (kind = 'DOWNTIME') = (downtime_id IS NOT NULL)
    AND (kind = 'STATEMENT') = (statement IS NOT NULL) AND (kind = 'CONTRACT') = (contract_id IS NOT NULL)
    AND (kind = 'INDICATOR') = (kpi_result_id IS NOT NULL)
  ),
  ADD CONSTRAINT case_item_kpi_result_fkey FOREIGN KEY (tenant_id, kpi_result_id) REFERENCES kpi.kpi_result (tenant_id, id),
  -- Un résultat figé sert une fois : le dossier suivant recalcule le sien.
  ADD CONSTRAINT case_item_kpi_result_key UNIQUE (tenant_id, kpi_result_id);
GRANT INSERT (kpi_result_id) ON decision.case_item TO nt_app;

-- Les deux fonctions qui suivent sont celles de 20261223180000_tiers_et_contrats.sql, plus la part de l'indicateur. Une
-- décision déjà prise garde la forme de ses données d'entrée.
CREATE OR REPLACE FUNCTION decision.case_inputs(p_tenant uuid, p_case uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'format', 'case_inputs/3',
    'caseId', c.id,
    'caseVersion', c.version,
    'assetId', c.asset_id,
    'orgNodeId', c.org_node_id,
    'originDefectId', c.origin_defect_id,
    'contractId', c.contract_id,
    'contractNow', (
      SELECT decision.contract_facts(k) || jsonb_build_object('version', k.version)
      FROM commercial.contract k WHERE k.tenant_id = p_tenant AND k.id = c.contract_id),
    'originNow', (
      SELECT jsonb_build_object('status', d.status, 'severity', d.severity, 'version', d.version,
        'workOrderId', d.work_order_id)
      FROM maintenance.defect d WHERE d.tenant_id = p_tenant AND d.id = c.origin_defect_id),
    'question', c.question,
    'dueAt', decision.utc_text(c.due_at),
    'reliability', c.reliability,
    'evidence', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'kind', i.kind, 'defectId', i.defect_id, 'downtimeId', i.downtime_id,
        'contractId', i.contract_id, 'kpiResultId', i.kpi_result_id, 'statement', i.statement,
        'snapshot', i.snapshot, 'sourceVersion', i.source_version, 'corroborated', i.corroborated,
        'addedAt', decision.utc_text(i.added_at)) ORDER BY i.id), '[]')
      FROM decision.case_item i WHERE i.tenant_id = p_tenant AND i.case_id = p_case),
    'options', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', o.id, 'kind', o.kind, 'summary', o.summary, 'consequences', o.consequences,
        'estimatedCost', o.estimated_cost::text, 'currency', o.currency,
        'estimatedDelayHours', o.estimated_delay_hours) ORDER BY o.id), '[]')
      FROM decision.decision_option o WHERE o.tenant_id = p_tenant AND o.case_id = p_case),
    'versions', jsonb_build_object('rules', '[]'::jsonb, 'calculations', (
      SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('id', i.snapshot -> 'code', 'version', i.snapshot -> 'version')), '[]')
      FROM decision.case_item i WHERE i.tenant_id = p_tenant AND i.case_id = p_case AND i.kind = 'INDICATOR'), 'models', '[]'::jsonb)
  )
  FROM decision.control_case c WHERE c.tenant_id = p_tenant AND c.id = p_case
$$;

CREATE OR REPLACE FUNCTION decision.guard_case_entry() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  state text;
  source record;
  asset uuid;
  target uuid;
  place uuid;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'case_entry_support';
  END IF;
  IF actor IS NOT NULL AND NEW.added_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'case_entry_actor';
  END IF;
  SELECT c.status, c.asset_id INTO state, asset FROM decision.control_case c
  WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.case_id FOR NO KEY UPDATE;
  -- Dossier absent : la clé étrangère refusera.
  IF state <> 'OPEN' THEN
    RAISE EXCEPTION 'Dossier fermé à la saisie' USING ERRCODE = 'check_violation', CONSTRAINT = 'case_entry_status';
  END IF;
  NEW.added_at := statement_timestamp();
  -- Imbriqué : PL/pgSQL ne lit une colonne que dans la branche de la table qui l'a.
  IF TG_TABLE_NAME = 'decision_option' THEN
    NEW.currency := NULL;
    IF NEW.estimated_cost IS NOT NULL THEN
      SELECT t.currency INTO NEW.currency FROM iam.tenant t WHERE t.tenant_id = NEW.tenant_id;
    END IF;
  ELSE
    -- Une preuve du dossier d'un actif dit toujours cet actif.
    IF asset IS NOT NULL AND NEW.asset_id IS NULL THEN
      RAISE EXCEPTION 'Actif du dossier absent' USING ERRCODE = 'check_violation', CONSTRAINT = 'case_item_asset';
    END IF;
    NEW.snapshot := '{}';
    NEW.source_version := NULL;
    NEW.corroborated := false;
    IF NEW.defect_id IS NOT NULL THEN
      SELECT d.version, d.status, coalesce(d.triaged_by <> d.reported_by, false) AS confirmed, jsonb_build_object(
          'severity', d.severity, 'reportedSeverity', d.reported_severity, 'status', d.status,
          'description', d.description, 'observedAt', decision.utc_text(d.observed_at),
          'reportedAt', decision.utc_text(d.reported_at), 'triagedAt', decision.utc_text(d.triaged_at)) AS facts
      INTO source FROM maintenance.defect d
      WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.defect_id AND d.asset_id = NEW.asset_id FOR SHARE;
      -- Anomalie absente chez ce client ou d'un autre actif : la clé étrangère refusera.
      IF FOUND THEN
        IF source.status IN ('REPORTED', 'REJECTED') THEN
          RAISE EXCEPTION 'Anomalie non triée ou rejetée' USING ERRCODE = 'check_violation', CONSTRAINT = 'case_item_defect_state';
        END IF;
        NEW.snapshot := source.facts;
        NEW.source_version := source.version;
        NEW.corroborated := source.confirmed;
      END IF;
    ELSIF NEW.downtime_id IS NOT NULL THEN
      SELECT e.version, jsonb_build_object(
          'cause', e.cause, 'planned', e.planned, 'startedAt', decision.utc_text(e.started_at),
          'plannedEndAt', decision.utc_text(e.planned_end_at), 'endedAt', decision.utc_text(e.ended_at),
          'note', e.note) AS facts
      INTO source FROM maintenance.downtime_event e
      WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.downtime_id AND e.asset_id = NEW.asset_id FOR SHARE;
      IF FOUND THEN
        NEW.snapshot := source.facts;
        NEW.source_version := source.version;
      END IF;
    ELSIF NEW.contract_id IS NOT NULL THEN
      SELECT k.version, k.confirmed_at IS NOT NULL AS confirmed, decision.contract_facts(k) AS facts
      INTO source FROM commercial.contract k
      WHERE k.tenant_id = NEW.tenant_id AND k.id = NEW.contract_id FOR SHARE;
      IF FOUND THEN
        NEW.snapshot := source.facts;
        NEW.source_version := source.version;
        NEW.corroborated := source.confirmed;
      END IF;
    ELSIF NEW.kpi_result_id IS NOT NULL THEN
      SELECT coalesce(a.entity_id, k.entity_id), c.org_node_id INTO target, place FROM decision.control_case c
      LEFT JOIN assets.asset a ON a.tenant_id = c.tenant_id AND a.id = c.asset_id
      LEFT JOIN commercial.contract k ON k.tenant_id = c.tenant_id AND k.id = c.contract_id
      WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.case_id;
      SELECT r.entity_id, r.org_node_id, r.computed_by, r.line_count,
        (SELECT count(*) FROM kpi.kpi_input_link l WHERE l.tenant_id = r.tenant_id AND l.result_id = r.id) AS lines,
        kpi.result_facts(r) AS facts
      INTO source FROM kpi.kpi_result r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.kpi_result_id;
      -- Résultat absent chez ce client : la clé étrangère refusera.
      IF FOUND THEN
        -- Le chiffre d'un autre actif, d'un autre contrat ou d'un autre lieu ne prouve rien ici.
        IF source.entity_id IS DISTINCT FROM target OR source.org_node_id IS DISTINCT FROM place THEN
          RAISE EXCEPTION 'Résultat d''un autre sujet'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'case_item_indicator_subject';
        END IF;
        -- Qui cite un résultat l'a calculé, avec ses propres droits.
        IF source.computed_by <> NEW.added_by THEN
          RAISE EXCEPTION 'Résultat calculé par une autre personne'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'case_item_indicator_author';
        END IF;
        -- L'empreinte des lignes n'a de sens que si elles sont toutes là.
        IF source.lines <> source.line_count THEN
          RAISE EXCEPTION 'Résultat sans toutes ses lignes'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'case_item_indicator_lines';
        END IF;
        NEW.snapshot := source.facts;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- Le droit d'exécuter le déclencheur d'audit, le temps de le poser (database/README.md). Les lignes d'un résultat ne sont
-- pas suivies une à une : elles sont en ajout seul, et leur résultat est suivi.
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON kpi.kpi_setting
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON kpi.kpi_result
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- migrate:down
