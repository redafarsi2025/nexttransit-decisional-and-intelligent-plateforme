-- migrate:up
-- Dossier et décision (étape 2, mission 2.5 ; document maître §13, §14.9, §14.10, §14.13, §15.4, annexe D « Dossier
-- de décision », E-14, S-06, S-13 ; docs/gate-0/01-schema-noyau.md, partie 3.2). Sans télématique : une personne ouvre
-- un dossier sur une anomalie triée, y range les preuves et les options, puis le soumet ; une autre personne décide,
-- avec son motif, l'effet attendu et la date de revue. La base fige ce que la personne avait sous les yeux.
-- La matrice de droits par montant et criticité (S-17), les actions, le résultat mesuré et la clôture, donc les états
-- « En action », « À revoir » et « Clos », viennent à l'étape 3 avec le module Décision.

CREATE SCHEMA decision;
GRANT USAGE ON SCHEMA decision TO nt_app, nt_worker;

INSERT INTO iam.permission (code) VALUES
  ('decision_case.read'), ('decision_case.prepare'), ('decision_case.decide');
-- HYPOTHÈSE jusqu'au premier client (O-07). Un dossier porte des motifs et des coûts estimés : le lire demande sa
-- propre permission, que le conducteur et le technicien n'ont pas. `decision_case.prepare` ouvre et instruit ;
-- `decision_case.decide` choisit, s'abstient, renvoie à l'instruction ou classe sans suite.
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('TENANT_ADMIN', 'decision_case.read'),
  ('TENANT_ADMIN', 'decision_case.prepare'),
  ('TENANT_ADMIN', 'decision_case.decide'),
  ('EXECUTIVE', 'decision_case.read'),
  ('EXECUTIVE', 'decision_case.decide'),
  ('FINANCE_EXECUTIVE', 'decision_case.read'),
  ('FLEET_MANAGER', 'decision_case.read'),
  ('FLEET_MANAGER', 'decision_case.prepare'),
  ('FLEET_MANAGER', 'decision_case.decide'),
  ('WORKSHOP_MANAGER', 'decision_case.read'),
  ('WORKSHOP_MANAGER', 'decision_case.prepare'),
  ('CONTROLLER', 'decision_case.read'),
  ('AUDITOR', 'decision_case.read');

-- Une preuve vise une immobilisation du même actif que le dossier.
ALTER TABLE maintenance.downtime_event ADD CONSTRAINT downtime_event_asset_key UNIQUE (tenant_id, id, asset_id);

-- Annexe D : Ouvert → Instruit → Décidé ; Abstention, qui se reprend ; Sans suite, avec motif.
CREATE TABLE decision.control_case (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  -- Numéro lisible, unique chez le client, posé par la base.
  number integer NOT NULL CHECK (number > 0),
  -- Ce que vise le dossier : un actif, dont il suit le site, ou un nœud de l'organisation quand la question ne porte
  -- pas sur un actif (un achat, un contrat). Un seul des deux ; il dit qui peut lire et décider.
  asset_id uuid,
  org_node_id uuid,
  -- L'enregistrement d'origine (§5.7), s'il existe : une anomalie du même actif. Les autres origines (alerte, écart,
  -- contrat) auront leur colonne avec leur module ; un dossier sans origine commence sans preuve.
  origin_defect_id uuid,
  -- La question en une phrase (§14.13, étape 1). Fixe : une autre question est un autre dossier.
  question text NOT NULL CHECK (btrim(question) <> '' AND length(question) <= 500),
  -- Avant quand il faut décider. Passée, elle ne bloque rien : le retard se voit.
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'PREPARED', 'DECIDED', 'ABSTAINED', 'DROPPED')),
  -- Fiabilité des preuves (§7.5), jugée par celui qui soumet. Aucune preuve ne vient encore d'une source N2 ou N3 :
  -- « haute » n'existe pas (ARB-56).
  reliability text CHECK (reliability IN ('LOW', 'MEDIUM')),
  opened_by uuid NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  -- Responsable du dossier : à l'ouverture, celui qui l'ouvre.
  owner_id uuid NOT NULL,
  -- Auteur du dernier changement d'état.
  status_by uuid NOT NULL,
  -- Motif du changement en cours : la base le range dans l'historique, puis remet la colonne à NULL.
  status_reason text CHECK (btrim(status_reason) <> '' AND length(status_reason) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, asset_id),
  UNIQUE (tenant_id, number),
  CONSTRAINT control_case_scope CHECK (num_nonnulls(asset_id, org_node_id) = 1),
  -- Sans actif, la clé étrangère de l'anomalie ne serait pas vérifiée.
  CONSTRAINT control_case_origin_asset CHECK (origin_defect_id IS NULL OR asset_id IS NOT NULL),
  CONSTRAINT control_case_node_fkey FOREIGN KEY (tenant_id, org_node_id) REFERENCES org.org_node (tenant_id, id),
  CONSTRAINT control_case_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id),
  CONSTRAINT control_case_origin_fkey FOREIGN KEY (tenant_id, origin_defect_id, asset_id)
    REFERENCES maintenance.defect (tenant_id, id, asset_id),
  FOREIGN KEY (tenant_id, opened_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, owner_id) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, status_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT control_case_reliability_required
    CHECK (reliability IS NOT NULL OR status NOT IN ('PREPARED', 'DECIDED', 'ABSTAINED'))
);
-- Un seul dossier en cours par enregistrement d'origine (§5.7, `OpenDecisionCase`).
CREATE UNIQUE INDEX control_case_origin_open_key ON decision.control_case (tenant_id, origin_defect_id)
  WHERE status IN ('OPEN', 'PREPARED', 'ABSTAINED');
CREATE INDEX control_case_asset_idx ON decision.control_case (tenant_id, asset_id, opened_at DESC);
CREATE INDEX control_case_node_idx ON decision.control_case (tenant_id, org_node_id);

-- Historique des états : chaque changement, avec son auteur et son motif. Ajout seul.
CREATE TABLE decision.case_transition (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  case_id uuid NOT NULL,
  -- NULL : l'ouverture du dossier.
  from_status text,
  to_status text NOT NULL,
  -- Fiabilité jugée à la soumission ; elle reste ici quand le dossier est renvoyé.
  reliability text,
  actor_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT statement_timestamp(),
  reason text CHECK (btrim(reason) <> '' AND length(reason) <= 500),
  UNIQUE (tenant_id, id),
  CONSTRAINT case_transition_case_fkey FOREIGN KEY (tenant_id, case_id)
    REFERENCES decision.control_case (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES iam.tenant_membership (tenant_id, id),
  -- Renvoyer, reprendre ou classer sans suite se justifie toujours.
  CONSTRAINT case_transition_justified
    CHECK (reason IS NOT NULL OR from_status IS NULL OR to_status NOT IN ('OPEN', 'DROPPED'))
);
CREATE INDEX case_transition_idx ON decision.case_transition (tenant_id, case_id, at);

-- Une preuve du dossier (§14.13, étape 2), figée à son ajout : une anomalie qui change ensuite se rajoute, la première
-- version reste. Ajout seul. Les fichiers et photos attendent leur stockage (ADR-009).
CREATE TABLE decision.case_item (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  case_id uuid NOT NULL,
  -- L'actif du dossier, ou NULL s'il n'en vise pas.
  asset_id uuid,
  kind text NOT NULL CHECK (kind IN ('DEFECT', 'DOWNTIME', 'STATEMENT')),
  defect_id uuid,
  downtime_id uuid,
  -- Ce qu'une personne affirme, sans autre enregistrement.
  statement text CHECK (btrim(statement) <> '' AND length(statement) <= 2000),
  -- Posés par la base : l'enregistrement tel qu'il était, et sa version.
  snapshot jsonb NOT NULL,
  source_version integer,
  -- Vrai si un second compte a confirmé le fait : l'anomalie a été triée par une autre personne que son déclarant.
  corroborated boolean NOT NULL,
  added_by uuid NOT NULL,
  added_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (tenant_id, id),
  CONSTRAINT case_item_case_fkey FOREIGN KEY (tenant_id, case_id) REFERENCES decision.control_case (tenant_id, id),
  CONSTRAINT case_item_asset_fkey FOREIGN KEY (tenant_id, case_id, asset_id)
    REFERENCES decision.control_case (tenant_id, id, asset_id),
  -- Sans actif, les clés étrangères de l'anomalie et de l'immobilisation ne seraient pas vérifiées.
  CONSTRAINT case_item_source_asset CHECK (asset_id IS NOT NULL OR kind = 'STATEMENT'),
  CONSTRAINT case_item_defect_fkey FOREIGN KEY (tenant_id, defect_id, asset_id)
    REFERENCES maintenance.defect (tenant_id, id, asset_id),
  CONSTRAINT case_item_downtime_fkey FOREIGN KEY (tenant_id, downtime_id, asset_id)
    REFERENCES maintenance.downtime_event (tenant_id, id, asset_id),
  FOREIGN KEY (tenant_id, added_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT case_item_one_source CHECK (
    (kind = 'DEFECT') = (defect_id IS NOT NULL) AND (kind = 'DOWNTIME') = (downtime_id IS NOT NULL)
    AND (kind = 'STATEMENT') = (statement IS NOT NULL)
  ),
  CONSTRAINT case_item_defect_key UNIQUE (tenant_id, case_id, defect_id, source_version),
  CONSTRAINT case_item_downtime_key UNIQUE (tenant_id, case_id, downtime_id, source_version)
);
CREATE INDEX case_item_case_idx ON decision.case_item (tenant_id, case_id, added_at);

-- Une option (§14.13, étape 3). Coût et délai sont des estimations d'une personne ; absents, ils restent « non
-- estimés », jamais zéro. S'abstenir n'est pas une option : c'est toujours possible à la décision. Ajout seul.
CREATE TABLE decision.decision_option (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  case_id uuid NOT NULL,
  -- INSPECT : aller voir avant d'agir ; ACT : agir ; DO_NOTHING : ne rien faire, en acceptant la suite.
  kind text NOT NULL CHECK (kind IN ('INSPECT', 'ACT', 'DO_NOTHING')),
  summary text NOT NULL CHECK (btrim(summary) <> '' AND length(summary) <= 200),
  -- Conséquences opérationnelles et économiques, risques et contraintes, dans les mots de la personne.
  consequences text NOT NULL CHECK (btrim(consequences) <> '' AND length(consequences) <= 2000),
  estimated_cost numeric(18, 2) CHECK (estimated_cost >= 0),
  -- Devise du client, posée par la base avec le montant.
  currency char(3),
  estimated_delay_hours integer CHECK (estimated_delay_hours >= 0),
  added_by uuid NOT NULL,
  added_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, case_id),
  CONSTRAINT decision_option_case_fkey FOREIGN KEY (tenant_id, case_id)
    REFERENCES decision.control_case (tenant_id, id),
  FOREIGN KEY (tenant_id, added_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT decision_option_currency_check CHECK ((estimated_cost IS NULL) = (currency IS NULL))
);
CREATE INDEX decision_option_case_idx ON decision.decision_option (tenant_id, case_id, added_at);

-- La décision (§14.10) : un choix, ou une abstention avec sa date de revue. Elle garde les données d'entrée figées et
-- leur empreinte (E-14). Ajout seul : une décision ne se réécrit pas, un autre choix est un autre dossier.
CREATE TABLE decision.decision (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  case_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('CHOICE', 'ABSTENTION')),
  option_id uuid,
  -- Pourquoi cette option, et pourquoi pas les autres.
  reason text NOT NULL CHECK (btrim(reason) <> '' AND length(reason) <= 2000),
  expected_effect text CHECK (btrim(expected_effect) <> '' AND length(expected_effect) <= 2000),
  review_on date NOT NULL,
  -- Celui qui a instruit le dossier ne décide qu'avec un motif, gardé et visible (§15.4, §30.9, S-06).
  exception_reason text CHECK (btrim(exception_reason) <> '' AND length(exception_reason) <= 500),
  decided_by uuid NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  -- La version du dossier que la personne avait sous les yeux.
  case_version integer NOT NULL,
  -- Posés par la base.
  inputs jsonb NOT NULL,
  inputs_hash text NOT NULL CHECK (inputs_hash ~ '^[0-9a-f]{64}$'),
  UNIQUE (tenant_id, id),
  CONSTRAINT decision_case_version_key UNIQUE (tenant_id, case_id, case_version),
  CONSTRAINT decision_case_fkey FOREIGN KEY (tenant_id, case_id) REFERENCES decision.control_case (tenant_id, id),
  CONSTRAINT decision_option_fkey FOREIGN KEY (tenant_id, option_id, case_id)
    REFERENCES decision.decision_option (tenant_id, id, case_id),
  FOREIGN KEY (tenant_id, decided_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT decision_choice_check CHECK (
    (kind = 'CHOICE') = (option_id IS NOT NULL) AND (kind = 'CHOICE') = (expected_effect IS NOT NULL)
  )
);

DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['control_case', 'case_transition', 'case_item', 'decision_option', 'decision'] LOOP
    EXECUTE format('ALTER TABLE decision.%I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE decision.%I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON decision.%I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, name);
    EXECUTE format('GRANT SELECT ON decision.%I TO nt_worker', name);
    -- T-14 : ni une preuve, ni une option, ni une décision ne se réécrit, même par le propriétaire des tables.
    IF name <> 'control_case' THEN
      EXECUTE format('CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON decision.%I
        FOR EACH ROW EXECUTE FUNCTION ops.refuse_rewrite()', name);
      EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON decision.%I
        FOR EACH STATEMENT EXECUTE FUNCTION ops.refuse_rewrite()', name);
    END IF;
  END LOOP;
END
$$;
GRANT SELECT,
  INSERT (tenant_id, asset_id, org_node_id, origin_defect_id, question, due_at, opened_by),
  UPDATE (status, status_by, status_reason, reliability)
  ON decision.control_case TO nt_app;
-- Écrite seulement par les déclencheurs de decision.control_case, qui s'exécutent avec les droits de nt_app.
GRANT SELECT, INSERT (tenant_id, case_id, from_status, to_status, reliability, actor_id, reason)
  ON decision.case_transition TO nt_app;
GRANT SELECT, INSERT (tenant_id, case_id, asset_id, kind, defect_id, downtime_id, statement, added_by)
  ON decision.case_item TO nt_app;
GRANT SELECT, INSERT (tenant_id, case_id, kind, summary, consequences, estimated_cost, estimated_delay_hours, added_by)
  ON decision.decision_option TO nt_app;
GRANT SELECT,
  INSERT (tenant_id, case_id, kind, option_id, reason, expected_effect, review_on, exception_reason, decided_by,
    case_version)
  ON decision.decision TO nt_app;

CREATE FUNCTION decision.guard_case_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Profondeur 1 : une insertion directe. Au-delà : celle d'un déclencheur de decision.control_case.
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'Historique écrit par la base seulement'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'case_transition_direct';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER case_transition_guard BEFORE INSERT ON decision.case_transition FOR EACH ROW
  EXECUTE FUNCTION decision.guard_case_transition();

-- Un instant en UTC, écrit toujours pareil : une empreinte ne dépend pas du fuseau de la connexion.
CREATE FUNCTION decision.utc_text(p_at timestamptz) RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
$$;

-- Ce qui manque pour soumettre (§14.9) : au moins une preuve (la base ajoute l'anomalie d'origine à l'ouverture) et
-- au moins deux options, dont « ne rien faire ».
CREATE FUNCTION decision.case_missing(p_tenant uuid, p_case uuid) RETURNS text[]
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN NOT EXISTS (SELECT FROM decision.case_item i
      WHERE i.tenant_id = p_tenant AND i.case_id = p_case) THEN 'EVIDENCE' END,
    CASE WHEN NOT EXISTS (SELECT FROM decision.decision_option o
      WHERE o.tenant_id = p_tenant AND o.case_id = p_case AND o.kind <> 'DO_NOTHING') THEN 'OPTION' END,
    CASE WHEN NOT EXISTS (SELECT FROM decision.decision_option o
      WHERE o.tenant_id = p_tenant AND o.case_id = p_case AND o.kind = 'DO_NOTHING') THEN 'DO_NOTHING' END
  ], NULL)
$$;

-- Les données d'entrée de la décision (E-14) : le dossier, ses preuves, ses options, et l'anomalie d'origine telle
-- qu'elle est au moment de décider, qui a pu changer depuis son relevé. `versions` dit quelles règles, quels calculs et quels
-- modèles ont servi : aucun dans cette tranche, et c'est écrit, pas sous-entendu.
CREATE FUNCTION decision.case_inputs(p_tenant uuid, p_case uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'format', 'case_inputs/1',
    'caseId', c.id,
    'caseVersion', c.version,
    'assetId', c.asset_id,
    'orgNodeId', c.org_node_id,
    'originDefectId', c.origin_defect_id,
    'originNow', (
      SELECT jsonb_build_object('status', d.status, 'severity', d.severity, 'version', d.version,
        'workOrderId', d.work_order_id)
      FROM maintenance.defect d WHERE d.tenant_id = p_tenant AND d.id = c.origin_defect_id),
    'question', c.question,
    'dueAt', decision.utc_text(c.due_at),
    'reliability', c.reliability,
    'evidence', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'kind', i.kind, 'defectId', i.defect_id, 'downtimeId', i.downtime_id, 'statement', i.statement,
        'snapshot', i.snapshot, 'sourceVersion', i.source_version, 'corroborated', i.corroborated,
        'addedAt', decision.utc_text(i.added_at)) ORDER BY i.id), '[]')
      FROM decision.case_item i WHERE i.tenant_id = p_tenant AND i.case_id = p_case),
    'options', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', o.id, 'kind', o.kind, 'summary', o.summary, 'consequences', o.consequences,
        'estimatedCost', o.estimated_cost::text, 'currency', o.currency,
        'estimatedDelayHours', o.estimated_delay_hours) ORDER BY o.id), '[]')
      FROM decision.decision_option o WHERE o.tenant_id = p_tenant AND o.case_id = p_case),
    'versions', jsonb_build_object('rules', '[]'::jsonb, 'calculations', '[]'::jsonb, 'models', '[]'::jsonb)
  )
  FROM decision.control_case c WHERE c.tenant_id = p_tenant AND c.id = p_case
$$;
GRANT EXECUTE ON FUNCTION decision.utc_text(timestamptz), decision.case_missing(uuid, uuid),
  decision.case_inputs(uuid, uuid) TO nt_app, nt_worker;

-- Tenu par la base. À l'insertion : état « Ouvert », numéro suivant du client, auteur égal à l'acteur de la
-- transaction quand il est connu, anomalie d'origine triée et non close, échéance à venir, jamais un accès support.
-- À la modification : chemin de l'annexe D, options présentes et fiabilité jugée pour soumettre, décision seulement
-- par decision.decision, état final figé. Chaque changement d'état écrit sa ligne d'historique.
CREATE FUNCTION decision.guard_case() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  state text;
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_support';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'OPEN' OR NEW.reliability IS NOT NULL OR NEW.status_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Dossier avancé à sa création' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_new';
    END IF;
    IF actor IS NOT NULL AND NEW.opened_by <> actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_actor';
    END IF;
    IF NEW.due_at <= statement_timestamp() THEN
      RAISE EXCEPTION 'Échéance passée' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_due_past';
    END IF;
    SELECT a.lifecycle INTO state FROM assets.asset a
    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.asset_id FOR SHARE;
    IF state = 'RETIRED' THEN
      RAISE EXCEPTION 'Actif sorti' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_asset_retired';
    END IF;
    SELECT d.status INTO state FROM maintenance.defect d
    WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.origin_defect_id AND d.asset_id = NEW.asset_id FOR SHARE;
    -- Sans origine, rien à lire ; anomalie absente chez ce client ou d'un autre actif : la clé étrangère refusera.
    IF state NOT IN ('TRIAGED', 'LINKED') THEN
      RAISE EXCEPTION 'Anomalie non triée ou close' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_origin';
    END IF;
    NEW.owner_id := NEW.opened_by;
    NEW.status_by := NEW.opened_by;
    NEW.opened_at := statement_timestamp();
    -- Les ouvertures d'un même client passent l'une après l'autre : aucun numéro en double, aucun trou.
    PERFORM pg_advisory_xact_lock(hashtextextended('decision.control_case:' || NEW.tenant_id::text, 0));
    SELECT coalesce(max(c.number), 0) + 1 INTO NEW.number FROM decision.control_case c
    WHERE c.tenant_id = NEW.tenant_id;
    RETURN NEW;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF OLD.status IN ('DECIDED', 'DROPPED') THEN
    RAISE EXCEPTION 'Dossier clos' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_closed';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.number, NEW.asset_id, NEW.org_node_id, NEW.origin_defect_id, NEW.question, NEW.due_at, NEW.opened_by,
      NEW.opened_at, NEW.owner_id)
    IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.number, OLD.asset_id, OLD.org_node_id, OLD.origin_defect_id, OLD.question, OLD.due_at,
      OLD.opened_by, OLD.opened_at, OLD.owner_id) THEN
    RAISE EXCEPTION 'Dossier réécrit' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_fixed';
  END IF;
  IF OLD.status || '>' || NEW.status NOT IN (
    'OPEN>PREPARED', 'OPEN>DROPPED',
    'PREPARED>OPEN', 'PREPARED>DECIDED', 'PREPARED>ABSTAINED', 'PREPARED>DROPPED',
    'ABSTAINED>OPEN', 'ABSTAINED>DROPPED'
  ) THEN
    RAISE EXCEPTION 'Changement d''état refusé' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_transition';
  END IF;
  IF actor IS NOT NULL AND NEW.status_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_actor';
  END IF;
  IF NEW.status = 'PREPARED' THEN
    IF cardinality(decision.case_missing(NEW.tenant_id, NEW.id)) > 0 THEN
      RAISE EXCEPTION 'Preuve ou options absentes' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_incomplete';
    END IF;
    -- Une anomalie rejetée depuis l'ouverture ne pose plus de question : le dossier se classe.
    SELECT d.status INTO state FROM maintenance.defect d
    WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.origin_defect_id FOR SHARE;
    IF state = 'REJECTED' THEN
      RAISE EXCEPTION 'Anomalie d''origine rejetée' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_origin_rejected';
    END IF;
    -- ARB-56 : une saisie manuelle que personne n'a confirmée reste « basse ». C'est l'anomalie d'origine, dans son
    -- dernier relevé, qui doit être confirmée : un autre fait vrai ne rend pas celui-ci plus sûr.
    IF NEW.reliability = 'MEDIUM' AND NOT coalesce((
      SELECT i.corroborated FROM decision.case_item i
      WHERE i.tenant_id = NEW.tenant_id AND i.case_id = NEW.id AND i.defect_id = NEW.origin_defect_id
      ORDER BY i.source_version DESC LIMIT 1
    ), false) THEN
      RAISE EXCEPTION 'Anomalie d''origine non confirmée par une autre personne'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_uncorroborated';
    END IF;
  ELSIF NEW.status = 'OPEN' THEN
    -- Le dossier rouvert reçoit d'autres preuves : sa fiabilité se juge de nouveau.
    NEW.reliability := NULL;
  ELSIF NEW.reliability IS DISTINCT FROM OLD.reliability THEN
    RAISE EXCEPTION 'Fiabilité jugée à la soumission seulement'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_transition';
  END IF;
  -- Décidé ou abstenu seulement par le déclencheur de decision.decision, jamais directement.
  IF NEW.status IN ('DECIDED', 'ABSTAINED') AND (pg_trigger_depth() < 2 OR NOT EXISTS (
    SELECT FROM decision.decision d
    WHERE d.tenant_id = NEW.tenant_id AND d.case_id = NEW.id AND d.case_version = OLD.version
  )) THEN
    RAISE EXCEPTION 'État posé sans décision' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_decision_required';
  END IF;
  -- La contrainte de l'historique refuse un renvoi, une reprise ou un classement sans motif.
  INSERT INTO decision.case_transition (tenant_id, case_id, from_status, to_status, reliability, actor_id, reason)
  VALUES (NEW.tenant_id, NEW.id, OLD.status, NEW.status, NEW.reliability, NEW.status_by, NEW.status_reason);
  NEW.status_reason := NULL;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;
CREATE TRIGGER control_case_guard BEFORE INSERT OR UPDATE ON decision.control_case FOR EACH ROW
  EXECUTE FUNCTION decision.guard_case();

-- L'ouverture entre dans l'historique, et l'anomalie d'origine, s'il y en a une, devient la première preuve.
CREATE FUNCTION decision.follow_case() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  INSERT INTO decision.case_transition (tenant_id, case_id, from_status, to_status, actor_id)
  VALUES (NEW.tenant_id, NEW.id, NULL, NEW.status, NEW.opened_by);
  IF NEW.origin_defect_id IS NOT NULL THEN
    INSERT INTO decision.case_item (tenant_id, case_id, asset_id, kind, defect_id, added_by)
    VALUES (NEW.tenant_id, NEW.id, NEW.asset_id, 'DEFECT', NEW.origin_defect_id, NEW.opened_by);
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER control_case_follow AFTER INSERT ON decision.control_case FOR EACH ROW
  EXECUTE FUNCTION decision.follow_case();

-- Preuve ou option : jamais par un accès support ; auteur égal à l'acteur quand il est connu ; dossier « Ouvert »,
-- verrouillé contre une soumission simultanée. La base relève elle-même l'état de l'enregistrement visé.
CREATE FUNCTION decision.guard_case_entry() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  state text;
  source record;
  asset uuid;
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
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER case_item_guard BEFORE INSERT ON decision.case_item FOR EACH ROW
  EXECUTE FUNCTION decision.guard_case_entry();
CREATE TRIGGER decision_option_guard BEFORE INSERT ON decision.decision_option FOR EACH ROW
  EXECUTE FUNCTION decision.guard_case_entry();

-- La décision : jamais par un accès support ; auteur égal à l'acteur quand il est connu ; dossier « Instruit »,
-- verrouillé, dans la version que la personne a lue ; revue à venir, au calendrier du client ; preuve de fiabilité
-- basse : « inspecter » ou s'abstenir seulement (S-13) ; celui qui a instruit donne un motif d'exception (S-06), et une
-- exception sans raison d'être est refusée. Puis le dossier passe à « Décidé » ou « Abstention ».
CREATE FUNCTION decision.guard_decision() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  target record;
  origin text;
  involved boolean;
BEGIN
  IF TG_WHEN = 'AFTER' THEN
    UPDATE decision.control_case
    SET status = CASE NEW.kind WHEN 'CHOICE' THEN 'DECIDED' ELSE 'ABSTAINED' END, status_by = NEW.decided_by
    WHERE tenant_id = NEW.tenant_id AND id = NEW.case_id;
    RETURN NULL;
  END IF;
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_support';
  END IF;
  IF actor IS NOT NULL AND NEW.decided_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_actor';
  END IF;
  NEW.decided_at := statement_timestamp();
  NEW.inputs := '{}';
  NEW.inputs_hash := encode(sha256('{}'), 'hex');
  SELECT c.status, c.version, c.reliability, c.opened_by, c.origin_defect_id INTO target FROM decision.control_case c
  WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.case_id FOR NO KEY UPDATE;
  -- Dossier absent : la clé étrangère refusera.
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF target.status <> 'PREPARED' THEN
    RAISE EXCEPTION 'Dossier non instruit' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_status';
  END IF;
  IF NEW.case_version <> target.version THEN
    RAISE EXCEPTION 'Dossier changé depuis sa lecture' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_case_changed';
  END IF;
  -- Verrouillée : un rejet simultané attend, ou s'est déjà vu ici.
  SELECT d.status INTO origin FROM maintenance.defect d
  WHERE d.tenant_id = NEW.tenant_id AND d.id = target.origin_defect_id FOR SHARE;
  IF origin = 'REJECTED' AND NEW.kind = 'CHOICE' THEN
    RAISE EXCEPTION 'Anomalie d''origine rejetée' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_origin_rejected';
  END IF;
  IF NEW.review_on <= (SELECT (statement_timestamp() AT TIME ZONE t.timezone)::date FROM iam.tenant t
    WHERE t.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'Revue passée' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_review_past';
  END IF;
  IF target.reliability = 'LOW' AND NEW.option_id IS NOT NULL AND EXISTS (
    SELECT FROM decision.decision_option o
    WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.option_id AND o.case_id = NEW.case_id AND o.kind <> 'INSPECT'
  ) THEN
    RAISE EXCEPTION 'Fiabilité basse : inspecter ou s''abstenir'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_low_reliability';
  END IF;
  involved := target.opened_by = NEW.decided_by
    OR EXISTS (SELECT FROM decision.case_item i
      WHERE i.tenant_id = NEW.tenant_id AND i.case_id = NEW.case_id AND i.added_by = NEW.decided_by)
    OR EXISTS (SELECT FROM decision.decision_option o
      WHERE o.tenant_id = NEW.tenant_id AND o.case_id = NEW.case_id AND o.added_by = NEW.decided_by)
    OR EXISTS (SELECT FROM decision.case_transition s
      WHERE s.tenant_id = NEW.tenant_id AND s.case_id = NEW.case_id AND s.actor_id = NEW.decided_by
        AND s.to_status = 'PREPARED');
  IF involved AND NEW.exception_reason IS NULL THEN
    RAISE EXCEPTION 'Celui qui a instruit le dossier n''en décide pas seul'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_own_case';
  END IF;
  IF NOT involved AND NEW.exception_reason IS NOT NULL THEN
    RAISE EXCEPTION 'Exception sans raison d''être'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_needless_exception';
  END IF;
  NEW.inputs := decision.case_inputs(NEW.tenant_id, NEW.case_id);
  NEW.inputs_hash := encode(sha256(convert_to(NEW.inputs::text, 'UTF8')), 'hex');
  RETURN NEW;
END
$$;
CREATE TRIGGER decision_guard BEFORE INSERT ON decision.decision FOR EACH ROW
  EXECUTE FUNCTION decision.guard_decision();
CREATE TRIGGER decision_apply AFTER INSERT ON decision.decision FOR EACH ROW
  EXECUTE FUNCTION decision.guard_decision();

-- Le droit d'exécuter le déclencheur d'audit, le temps de le poser (database/README.md).
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON decision.control_case
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON decision.case_transition
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON decision.case_item
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON decision.decision_option
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON decision.decision
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- migrate:down
