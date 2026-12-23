-- migrate:up
-- De la décision au résultat (étape 3, mission 3.35 ; document maître §13.5, §14.9, §14.10, §14.13, §7.5, S-17, annexes D
-- et J). Une décision n'a de valeur que si elle est suivie : une action, avec une personne qui en répond, une date et la
-- preuve qu'elle est faite ; puis, à la date de revue, un résultat confirmé, non confirmé ou non mesurable, jugé contre
-- la valeur de référence figée au moment de décider, et une leçon écrite.
-- « Action faite » et « résultat confirmé » sont deux faits, enregistrés à part (§13.5).
-- Le dossier décidé reste figé : ses étapes « En action », « À revoir » et « Clos » se lisent de ses actions et de ses
-- résultats. Rien ici ne suppose un équipement : un contrat, un chantier ou un lieu se suivent pareil.

INSERT INTO iam.permission (code) VALUES ('decision_action.execute'), ('approval_limit.manage');
-- HYPOTHÈSE jusqu'au premier client (O-07). `decision_action.execute` : répondre d'une action et la dire faite.
-- Fixer les plafonds engage toute l'entreprise : l'application le demande sur tout le client.
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('TENANT_ADMIN', 'decision_action.execute'), ('TENANT_ADMIN', 'approval_limit.manage'),
  ('EXECUTIVE', 'decision_action.execute'), ('EXECUTIVE', 'approval_limit.manage'),
  ('FINANCE_EXECUTIVE', 'decision_action.execute'),
  ('FLEET_MANAGER', 'decision_action.execute'),
  ('WORKSHOP_MANAGER', 'decision_action.execute'),
  ('CONTROLLER', 'decision_action.execute');

-- Les deux règles de l'annexe J. Observées d'abord : aucune alerte avant que le client les règle (mission 3.25).
INSERT INTO decision.rule (code, domain, source, permissions, suggested_severity, raises, position) VALUES
  -- Une action décidée n'est pas faite à sa date.
  ('DC-ACT-01', 'DECISION', 'ENGINE', '{decision_case.read}', 'MEDIUM', true, 30),
  -- La date de revue est passée sans que le résultat soit dit.
  ('DC-OUT-01', 'DECISION', 'ENGINE', '{decision_case.read}', 'MEDIUM', true, 31);
INSERT INTO decision.rule_version (rule_code, version, since) VALUES ('DC-ACT-01', 1, '2026-12-23'), ('DC-OUT-01', 1, '2026-12-23');

-- ————— Plafonds de montant (§14.10, S-17) —————

-- Jusqu'à quel coût chaque rôle décide. En ajout seul : une ligne est une version, datée ; la dernière vaut pour les
-- dossiers ouverts ensuite. Aucune ligne : aucun plafond, et l'écran le dit.
CREATE TABLE decision.approval_policy (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  -- Un montant exact en texte par rôle qui décide ; null : sans plafond.
  limits jsonb NOT NULL CHECK (jsonb_typeof(limits) = 'object'),
  -- Posée par la base : celle du client.
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX approval_policy_latest_idx ON decision.approval_policy (tenant_id, created_at DESC);

ALTER TABLE decision.control_case
  -- Les plafonds en vigueur à l'ouverture, posés par la base : les changer ensuite ne touche pas ce dossier (S-17).
  ADD COLUMN approval_policy_id uuid,
  ADD CONSTRAINT control_case_approval_policy_fkey FOREIGN KEY (tenant_id, approval_policy_id)
    REFERENCES decision.approval_policy (tenant_id, id),
  -- Solidité de la décision (§7.5, ARB-61), choisie et motivée par celui qui soumet. NULL : « non renseignée », un
  -- dossier soumis avant cette migration.
  ADD COLUMN strength text CHECK (strength IN ('WEAK', 'MEDIUM', 'STRONG')),
  ADD COLUMN strength_reason text CHECK (btrim(strength_reason) <> '' AND length(strength_reason) <= 500),
  ADD CONSTRAINT control_case_strength_reason CHECK ((strength IS NULL) = (strength_reason IS NULL));
GRANT UPDATE (strength, strength_reason) ON decision.control_case TO nt_app;
ALTER TABLE decision.case_transition ADD COLUMN strength text, ADD COLUMN strength_reason text;
GRANT INSERT (strength, strength_reason) ON decision.case_transition TO nt_app;

-- ————— Valeur de référence, figée avec la décision (§13.5) —————

ALTER TABLE decision.case_item ADD CONSTRAINT case_item_case_key UNIQUE (tenant_id, id, case_id);
ALTER TABLE decision.decision
  -- Un indicateur calculé, déjà versé au dossier ; ou, à défaut, la situation de départ en mots. Un seul des deux.
  ADD COLUMN baseline_item_id uuid,
  ADD COLUMN baseline_statement text CHECK (btrim(baseline_statement) <> '' AND length(baseline_statement) <= 1000),
  -- Ce qui peut fausser la comparaison, dit avant de connaître le résultat.
  ADD COLUMN confounders text CHECK (btrim(confounders) <> '' AND length(confounders) <= 2000),
  ADD CONSTRAINT decision_baseline_fkey FOREIGN KEY (tenant_id, baseline_item_id, case_id)
    REFERENCES decision.case_item (tenant_id, id, case_id),
  ADD CONSTRAINT decision_baseline_one CHECK (num_nonnulls(baseline_item_id, baseline_statement) <= 1
    AND (kind = 'CHOICE' OR num_nonnulls(baseline_item_id, baseline_statement, confounders) = 0)),
  ADD CONSTRAINT decision_case_key UNIQUE (tenant_id, id, case_id);
GRANT INSERT (baseline_item_id, baseline_statement, confounders) ON decision.decision TO nt_app;

-- ————— Actions —————

CREATE TABLE decision.action (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  case_id uuid NOT NULL,
  decision_id uuid NOT NULL,
  -- Posé par la base : 1, 2, 3… dans son dossier.
  position integer NOT NULL CHECK (position > 0),
  -- Ce qu'il faut faire. Fixe : une autre action se prévoit à part.
  summary text NOT NULL CHECK (btrim(summary) <> '' AND length(summary) <= 200),
  owner_id uuid NOT NULL,
  -- Dernier jour, au calendrier du client.
  due_on date NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'DONE', 'CANCELLED')),
  planned_by uuid NOT NULL,
  planned_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  -- Auteur du dernier changement ; pour une action faite, celui qui l'a dit.
  changed_by uuid NOT NULL,
  -- Motif du changement en cours : la base le range dans l'historique, puis remet la colonne à NULL.
  note text CHECK (btrim(note) <> '' AND length(note) <= 500),
  -- La preuve d'exécution : un enregistrement, ou à défaut une déclaration, montrée comme telle. Un fichier : mission 3.36.
  proof_kind text CHECK (proof_kind IN ('WORK_ORDER', 'EXPENSE', 'CONTRACT', 'STATEMENT')),
  work_order_id uuid,
  expense_id uuid,
  contract_id uuid,
  statement text CHECK (btrim(statement) <> '' AND length(statement) <= 2000),
  -- Posé par la base : l'enregistrement tel qu'il était quand l'action a été dite faite.
  snapshot jsonb,
  done_on date,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  CONSTRAINT action_position_key UNIQUE (tenant_id, case_id, position),
  CONSTRAINT action_decision_fkey FOREIGN KEY (tenant_id, decision_id, case_id)
    REFERENCES decision.decision (tenant_id, id, case_id),
  CONSTRAINT action_owner_fkey FOREIGN KEY (tenant_id, owner_id) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, planned_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, changed_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT action_work_order_fkey FOREIGN KEY (tenant_id, work_order_id) REFERENCES maintenance.work_order (tenant_id, id),
  CONSTRAINT action_expense_fkey FOREIGN KEY (tenant_id, expense_id) REFERENCES assets.expense (tenant_id, id),
  CONSTRAINT action_contract_fkey FOREIGN KEY (tenant_id, contract_id) REFERENCES commercial.contract (tenant_id, id),
  CONSTRAINT action_done_check CHECK ((status = 'DONE') = (proof_kind IS NOT NULL)
    AND (status = 'DONE') = (done_on IS NOT NULL) AND (status = 'DONE') = (snapshot IS NOT NULL)),
  CONSTRAINT action_one_proof CHECK ((proof_kind IS NOT DISTINCT FROM 'WORK_ORDER') = (work_order_id IS NOT NULL)
    AND (proof_kind IS NOT DISTINCT FROM 'EXPENSE') = (expense_id IS NOT NULL)
    AND (proof_kind IS NOT DISTINCT FROM 'CONTRACT') = (contract_id IS NOT NULL)
    AND (proof_kind IS NOT DISTINCT FROM 'STATEMENT') = (statement IS NOT NULL))
);
CREATE INDEX action_owner_idx ON decision.action (tenant_id, owner_id, due_on) WHERE status = 'OPEN';
CREATE INDEX action_due_idx ON decision.action (tenant_id, due_on) WHERE status = 'OPEN';

-- Tout ce qui arrive à une action, avec son auteur. Ajout seul, écrit par la base.
CREATE TABLE decision.action_event (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  action_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('PLANNED', 'REASSIGNED', 'RESCHEDULED', 'DONE', 'CANCELLED')),
  actor_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT statement_timestamp(),
  note text CHECK (btrim(note) <> '' AND length(note) <= 500),
  -- Le responsable et la date après le changement.
  owner_id uuid NOT NULL,
  due_on date NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT action_event_action_fkey FOREIGN KEY (tenant_id, action_id) REFERENCES decision.action (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, owner_id) REFERENCES iam.tenant_membership (tenant_id, id),
  -- Repousser ou abandonner se justifie toujours.
  CONSTRAINT action_event_justified CHECK (note IS NOT NULL OR kind NOT IN ('RESCHEDULED', 'CANCELLED'))
);
CREATE INDEX action_event_idx ON decision.action_event (tenant_id, action_id, at);

-- ————— Résultats —————

-- Ce que dit une revue. Plusieurs par décision, à 30 puis 90 jours par exemple (SD-06) : la dernière sans autre revue
-- prévue clôt le suivi. Ajout seul : un résultat ne se réécrit pas.
CREATE TABLE decision.outcome (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  case_id uuid NOT NULL,
  decision_id uuid NOT NULL,
  position integer NOT NULL CHECK (position > 0),
  result text NOT NULL CHECK (result IN ('CONFIRMED', 'NOT_CONFIRMED', 'NOT_MEASURABLE')),
  -- Ce qui a été constaté, dans les mots de la personne.
  observation text NOT NULL CHECK (btrim(observation) <> '' AND length(observation) <= 2000),
  -- Le même indicateur que la référence, recalculé et figé ; posé avec son relevé par la base.
  kpi_result_id uuid,
  snapshot jsonb,
  -- Ce qui a pu fausser la comparaison depuis la décision.
  distortions text CHECK (btrim(distortions) <> '' AND length(distortions) <= 2000),
  lesson text CHECK (btrim(lesson) <> '' AND length(lesson) <= 1000),
  -- NULL : pas d'autre revue, le suivi est clos.
  next_review_on date,
  reviewed_by uuid NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (tenant_id, id),
  CONSTRAINT outcome_position_key UNIQUE (tenant_id, decision_id, position),
  CONSTRAINT outcome_kpi_result_key UNIQUE (tenant_id, kpi_result_id),
  CONSTRAINT outcome_decision_fkey FOREIGN KEY (tenant_id, decision_id, case_id)
    REFERENCES decision.decision (tenant_id, id, case_id),
  CONSTRAINT outcome_kpi_result_fkey FOREIGN KEY (tenant_id, kpi_result_id) REFERENCES kpi.kpi_result (tenant_id, id),
  FOREIGN KEY (tenant_id, reviewed_by) REFERENCES iam.tenant_membership (tenant_id, id),
  -- Un effet attendu qui n'est pas venu apprend quelque chose : il se dit.
  CONSTRAINT outcome_lesson_required CHECK (result <> 'NOT_CONFIRMED' OR lesson IS NOT NULL)
);
CREATE INDEX outcome_recent_idx ON decision.outcome (tenant_id, reviewed_at DESC);

DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['approval_policy', 'action', 'action_event', 'outcome'] LOOP
    EXECUTE format('ALTER TABLE decision.%I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE decision.%I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON decision.%I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, name);
    EXECUTE format('GRANT SELECT ON decision.%I TO nt_app, nt_worker', name);
    IF name <> 'action' THEN
      EXECUTE format('CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON decision.%I
        FOR EACH ROW EXECUTE FUNCTION ops.refuse_rewrite()', name);
      EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON decision.%I
        FOR EACH STATEMENT EXECUTE FUNCTION ops.refuse_rewrite()', name);
    END IF;
  END LOOP;
END
$$;
GRANT INSERT (tenant_id, limits, created_by) ON decision.approval_policy TO nt_app;
GRANT INSERT (tenant_id, case_id, decision_id, summary, owner_id, due_on, planned_by),
  UPDATE (status, owner_id, due_on, changed_by, note, proof_kind, work_order_id, expense_id, contract_id, statement, done_on)
  ON decision.action TO nt_app;
-- Écrite seulement par les déclencheurs de decision.action, qui s'exécutent avec les droits de nt_app.
GRANT INSERT (tenant_id, action_id, kind, actor_id, note, owner_id, due_on) ON decision.action_event TO nt_app;
GRANT INSERT (tenant_id, case_id, decision_id, result, observation, kpi_result_id, distortions, lesson, next_review_on, reviewed_by)
  ON decision.outcome TO nt_app;

-- ————— Lectures communes aux déclencheurs et à l'application —————

-- Aujourd'hui, au calendrier du client.
CREATE FUNCTION decision.today(p_tenant uuid) RETURNS date LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT (statement_timestamp() AT TIME ZONE t.timezone)::date FROM iam.tenant t WHERE t.tenant_id = p_tenant
$$;

-- Le jour d'un instant, au calendrier du client.
CREATE FUNCTION decision.local_day(p_tenant uuid, p_at timestamptz) RETURNS date LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT (p_at AT TIME ZONE t.timezone)::date FROM iam.tenant t WHERE t.tenant_id = p_tenant
$$;

-- Un lieu et tout ce qu'il contient : un dossier ouvert sur une région se prouve aussi par ce qui s'y fait, site par site.
CREATE FUNCTION decision.places_under(p_tenant uuid, p_node uuid) RETURNS SETOF uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH RECURSIVE branch AS (
    SELECT n.id FROM org.org_node n WHERE n.tenant_id = p_tenant AND n.id = p_node
    UNION ALL
    SELECT n.id FROM branch JOIN org.org_node n ON n.tenant_id = p_tenant AND n.parent_id = branch.id
  )
  SELECT branch.id FROM branch
$$;

-- Ce que dit la fiche d'un contrat a changé depuis ces faits. La confirmer n'y change rien : ce n'est pas une action.
CREATE FUNCTION decision.contract_changed(k commercial.contract, p_before jsonb) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN jsonb_typeof(p_before) = 'object'
    THEN decision.contract_facts(k) - 'confirmed' IS DISTINCT FROM p_before - 'confirmed' - 'version' ELSE false END
$$;

-- Le lieu qui dit qui a le droit sur un dossier : celui de son actif, de son contrat, ou le sien.
CREATE FUNCTION decision.case_place(c decision.control_case) RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(c.org_node_id, (
    SELECT e.org_node_id FROM org.operational_entity e WHERE e.tenant_id = c.tenant_id AND e.id = coalesce(
      (SELECT a.entity_id FROM assets.asset a WHERE a.tenant_id = c.tenant_id AND a.id = c.asset_id),
      (SELECT k.entity_id FROM commercial.contract k WHERE k.tenant_id = c.tenant_id AND k.id = c.contract_id))))
$$;

-- Jusqu'à quel coût cette personne décide sur ce lieu, avec ces plafonds : le plus haut de ses rôles actuels.
-- « Infinity » : sans plafond. NULL : aucun de ses rôles n'est dans ces plafonds, elle n'engage rien.
CREATE FUNCTION decision.member_limit(p_tenant uuid, p_policy uuid, p_member uuid, p_node uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH RECURSIVE line AS (
    SELECT n.tenant_id, n.id, n.parent_id FROM org.org_node n WHERE n.tenant_id = p_tenant AND n.id = p_node
    UNION ALL
    SELECT n.tenant_id, n.id, n.parent_id
    FROM line JOIN org.org_node n ON n.tenant_id = line.tenant_id AND n.id = line.parent_id
  )
  SELECT max(coalesce((p.limits ->> a.role_code)::numeric, 'Infinity'))
  FROM decision.approval_policy p
  JOIN iam.role_assignment a ON a.tenant_id = p.tenant_id AND a.membership_id = p_member AND p.limits ? a.role_code
  JOIN iam.role_permission r ON r.role_code = a.role_code AND r.permission_code = 'decision_case.decide'
  WHERE p.tenant_id = p_tenant AND p.id = p_policy
    AND a.valid_from <= statement_timestamp() AND (a.valid_to IS NULL OR a.valid_to > statement_timestamp())
    AND (a.org_node_id IS NULL OR a.org_node_id IN (SELECT line.id FROM line))
$$;

-- Refuse une personne dont le plafond, sur ce dossier, n'atteint pas l'option choisie : au moment de décider, puis pour
-- changer ou clore ce qu'une autre a décidé. Ne rien faire n'engage aucun montant.
CREATE FUNCTION decision.demand_limit(p_tenant uuid, p_case uuid, p_option uuid, p_member uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  chosen record;
BEGIN
  SELECT o.estimated_cost, o.currency IS NOT DISTINCT FROM p.currency AS comparable,
    decision.member_limit(c.tenant_id, p.id, p_member, decision.case_place(c)) AS amount
  INTO chosen FROM decision.control_case c
  JOIN decision.approval_policy p ON p.tenant_id = c.tenant_id AND p.id = c.approval_policy_id
  JOIN decision.decision_option o ON o.tenant_id = c.tenant_id AND o.case_id = c.id AND o.id = p_option AND o.kind <> 'DO_NOTHING'
  WHERE c.tenant_id = p_tenant AND c.id = p_case;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  -- Un coût non estimé peut dépasser tout plafond : seul un rôle sans plafond l'engage.
  IF chosen.amount < 'Infinity' AND NOT chosen.comparable THEN
    RAISE EXCEPTION 'Coût non estimé' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_cost_unknown';
  END IF;
  IF chosen.amount IS NULL OR chosen.estimated_cost > chosen.amount THEN
    RAISE EXCEPTION 'Au-dessus du plafond de la personne' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_over_limit';
  END IF;
END
$$;
GRANT EXECUTE ON FUNCTION decision.today(uuid), decision.local_day(uuid, timestamptz), decision.places_under(uuid, uuid),
  decision.contract_changed(commercial.contract, jsonb), decision.case_place(decision.control_case),
  decision.member_limit(uuid, uuid, uuid, uuid), decision.demand_limit(uuid, uuid, uuid, uuid) TO nt_app, nt_worker;

-- ————— Gardes —————

CREATE FUNCTION decision.guard_approval_policy() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'approval_policy_support';
  END IF;
  IF actor IS NOT NULL AND NEW.created_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'approval_policy_actor';
  END IF;
  -- Tous les rôles qui décident, et eux seuls : un rôle oublié ne se devine pas.
  IF (SELECT coalesce(array_agg(k ORDER BY k), '{}') FROM jsonb_object_keys(NEW.limits) k)
    IS DISTINCT FROM (SELECT array_agg(p.role_code ORDER BY p.role_code) FROM iam.role_permission p WHERE p.permission_code = 'decision_case.decide')
    OR EXISTS (SELECT FROM jsonb_each(NEW.limits) l
      WHERE jsonb_typeof(l.value) <> 'null' AND NOT (jsonb_typeof(l.value) = 'string' AND l.value #>> '{}' ~ '^\d{1,16}(\.\d{1,2})?$')) THEN
    RAISE EXCEPTION 'Plafonds mal formés' USING ERRCODE = 'check_violation', CONSTRAINT = 'approval_policy_limits';
  END IF;
  -- Sinon un coût élevé, ou non estimé, ne pourrait plus être décidé par personne.
  IF NOT EXISTS (SELECT FROM jsonb_each(NEW.limits) l WHERE jsonb_typeof(l.value) = 'null') THEN
    RAISE EXCEPTION 'Aucun rôle sans plafond' USING ERRCODE = 'check_violation', CONSTRAINT = 'approval_policy_unlimited';
  END IF;
  SELECT t.currency INTO NEW.currency FROM iam.tenant t WHERE t.tenant_id = NEW.tenant_id;
  -- Deux réglages écrits au même moment se suivent : le dernier est toujours le même.
  PERFORM pg_advisory_xact_lock(hashtextextended('decision.approval_policy:' || NEW.tenant_id::text, 0));
  NEW.created_at := clock_timestamp();
  RETURN NEW;
END
$$;
CREATE TRIGGER approval_policy_guard BEFORE INSERT ON decision.approval_policy FOR EACH ROW
  EXECUTE FUNCTION decision.guard_approval_policy();

CREATE FUNCTION decision.guard_action() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  today date := decision.today(NEW.tenant_id);
  target decision.control_case;
  choice record;
  source record;
  state text;
  happened text;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_support';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.changed_by := NEW.planned_by;
    NEW.position := 1;
    IF NEW.status <> 'OPEN' OR NEW.note IS NOT NULL OR NEW.proof_kind IS NOT NULL THEN
      RAISE EXCEPTION 'Action avancée à sa création' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_new';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF actor IS NOT NULL AND NEW.changed_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_actor';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'OPEN' THEN
      RAISE EXCEPTION 'Action finie' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_finished';
    END IF;
    IF (NEW.id, NEW.tenant_id, NEW.case_id, NEW.decision_id, NEW.position, NEW.summary, NEW.planned_by, NEW.planned_at)
      IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.case_id, OLD.decision_id, OLD.position, OLD.summary, OLD.planned_by, OLD.planned_at) THEN
      RAISE EXCEPTION 'Action réécrite' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_fixed';
    END IF;
    -- Un geste à la fois : l'historique dit exactement ce qui a changé.
    IF (NEW.status <> OLD.status)::int + (NEW.owner_id <> OLD.owner_id)::int + (NEW.due_on <> OLD.due_on)::int <> 1 THEN
      RAISE EXCEPTION 'Un seul changement à la fois' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_change';
    END IF;
    happened := CASE WHEN NEW.status <> OLD.status THEN NEW.status WHEN NEW.owner_id <> OLD.owner_id THEN 'REASSIGNED' ELSE 'RESCHEDULED' END;
  END IF;
  -- Verrouillé à la création : un résultat enregistré au même moment attend, ou se voit ici.
  IF TG_OP = 'INSERT' THEN
    SELECT c.* INTO target FROM decision.control_case c
    WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.case_id FOR NO KEY UPDATE;
  ELSE
    SELECT c.* INTO target FROM decision.control_case c WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.case_id;
  END IF;
  SELECT d.kind, d.option_id, o.kind AS option_kind, d.inputs, decision.local_day(d.tenant_id, d.decided_at) AS day, d.decided_at
  INTO choice FROM decision.decision d
  LEFT JOIN decision.decision_option o ON o.tenant_id = d.tenant_id AND o.id = d.option_id
  WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.decision_id AND d.case_id = NEW.case_id;
  -- Décision absente chez ce client ou d'un autre dossier : la clé étrangère refusera.
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF choice.kind <> 'CHOICE' OR choice.option_kind = 'DO_NOTHING' THEN
      RAISE EXCEPTION 'Rien à faire pour cette décision' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_decision';
    END IF;
    IF EXISTS (SELECT FROM decision.outcome r
      WHERE r.tenant_id = NEW.tenant_id AND r.decision_id = NEW.decision_id AND r.next_review_on IS NULL) THEN
      RAISE EXCEPTION 'Suivi clos' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_closed';
    END IF;
    NEW.planned_at := statement_timestamp();
    SELECT coalesce(max(a.position), 0) + 1 INTO NEW.position FROM decision.action a
    WHERE a.tenant_id = NEW.tenant_id AND a.case_id = NEW.case_id;
  END IF;
  -- Le responsable dit faite sa propre action. Tout autre geste revient à qui aurait pu prendre la décision (S-17).
  IF TG_OP = 'UPDATE' AND NOT (happened = 'DONE' AND NEW.changed_by = OLD.owner_id) THEN
    PERFORM decision.demand_limit(NEW.tenant_id, NEW.case_id, choice.option_id, NEW.changed_by);
  END IF;
  IF (TG_OP = 'INSERT' OR happened = 'RESCHEDULED') AND NEW.due_on < today THEN
    RAISE EXCEPTION 'Date passée' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_due_past';
  END IF;
  IF TG_OP = 'INSERT' OR happened = 'REASSIGNED' THEN
    -- Verrou partagé : un départ simultané attend, ou se voit.
    SELECT m.status INTO state FROM iam.tenant_membership m
    WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.owner_id FOR SHARE;
    IF state <> 'ACTIVE' THEN
      RAISE EXCEPTION 'Responsable parti' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_owner';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    RETURN NEW;
  END IF;
  NEW.snapshot := NULL;
  IF happened = 'DONE' THEN
    NEW.snapshot := '{}';
    IF NEW.proof_kind = 'WORK_ORDER' THEN
      -- Un ordre signé après la décision, sur l'actif du dossier ; pour un lieu, sur un actif qui s'y trouve.
      SELECT w.status = 'CLOSED' AND w.closed_at >= choice.decided_at AND (w.asset_id = target.asset_id OR (target.org_node_id IS NOT NULL
          AND EXISTS (SELECT FROM assets.asset a JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
            WHERE a.tenant_id = w.tenant_id AND a.id = w.asset_id
              AND e.org_node_id IN (SELECT decision.places_under(target.tenant_id, target.org_node_id))))) AS proves,
        decision.local_day(w.tenant_id, w.closed_at) AS day,
        jsonb_build_object('number', w.number, 'assetId', w.asset_id, 'closedAt', decision.utc_text(w.closed_at)) AS facts
      INTO source FROM maintenance.work_order w WHERE w.tenant_id = NEW.tenant_id AND w.id = NEW.work_order_id FOR SHARE;
    ELSIF NEW.proof_kind = 'EXPENSE' THEN
      -- Une dépense faite depuis le jour de la décision, pour ce que vise le dossier.
      SELECT e.cancelled_at IS NULL AND e.spent_on >= choice.day AND (e.asset_id = target.asset_id
          OR (target.org_node_id IS NOT NULL AND e.org_node_id IN (SELECT decision.places_under(target.tenant_id, target.org_node_id)))
          OR e.contract_code = (SELECT k.code FROM commercial.contract k WHERE k.tenant_id = target.tenant_id AND k.id = target.contract_id)) AS proves,
        e.spent_on AS day,
        jsonb_build_object('spentOn', to_char(e.spent_on, 'YYYY-MM-DD'), 'amount', e.amount::text, 'currency', e.currency) AS facts
      INTO source FROM assets.expense e WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.expense_id FOR SHARE;
    ELSIF NEW.proof_kind = 'CONTRACT' THEN
      -- La fiche du contrat du dossier, changée depuis la décision. Elle ne dit pas quel jour : la date est déclarée.
      SELECT k.id = target.contract_id AND decision.contract_changed(k, choice.inputs -> 'contractNow') AS proves, NEW.done_on AS day,
        decision.contract_facts(k) || jsonb_build_object('version', k.version) AS facts
      INTO source FROM commercial.contract k WHERE k.tenant_id = NEW.tenant_id AND k.id = NEW.contract_id FOR SHARE;
    END IF;
    IF NEW.proof_kind <> 'STATEMENT' THEN
      -- Enregistrement absent chez ce client : la clé étrangère refusera.
      IF FOUND THEN
        IF source.proves IS NOT TRUE THEN
          RAISE EXCEPTION 'Cet enregistrement ne prouve pas l''action' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_proof';
        END IF;
        NEW.snapshot := source.facts;
        NEW.done_on := source.day;
      ELSE
        NEW.done_on := today;
      END IF;
    END IF;
    IF NEW.done_on < choice.day OR NEW.done_on > today THEN
      RAISE EXCEPTION 'Faite avant la décision ou dans l''avenir' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_done_date';
    END IF;
  END IF;
  -- La contrainte de l'historique refuse un report ou un abandon sans motif.
  INSERT INTO decision.action_event (tenant_id, action_id, kind, actor_id, note, owner_id, due_on)
  VALUES (NEW.tenant_id, NEW.id, happened, NEW.changed_by, NEW.note, NEW.owner_id, NEW.due_on);
  NEW.note := NULL;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;
CREATE TRIGGER action_guard BEFORE INSERT OR UPDATE ON decision.action FOR EACH ROW EXECUTE FUNCTION decision.guard_action();

CREATE FUNCTION decision.follow_action() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  INSERT INTO decision.action_event (tenant_id, action_id, kind, actor_id, owner_id, due_on)
  VALUES (NEW.tenant_id, NEW.id, 'PLANNED', NEW.planned_by, NEW.owner_id, NEW.due_on);
  RETURN NULL;
END
$$;
CREATE TRIGGER action_follow AFTER INSERT ON decision.action FOR EACH ROW EXECUTE FUNCTION decision.follow_action();

CREATE FUNCTION decision.guard_action_event() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Profondeur 1 : une insertion directe. Au-delà : celle d'un déclencheur de decision.action.
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'Historique écrit par la base seulement'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'action_event_direct';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER action_event_guard BEFORE INSERT ON decision.action_event FOR EACH ROW
  EXECUTE FUNCTION decision.guard_action_event();

CREATE FUNCTION decision.guard_outcome() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  today date := decision.today(NEW.tenant_id);
  choice record;
  previous record;
  actions record;
  measure record;
  -- Un chiffre comparable a été calculé pour cette revue.
  measured boolean := false;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_support';
  END IF;
  IF actor IS NOT NULL AND NEW.reviewed_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_actor';
  END IF;
  NEW.reviewed_at := statement_timestamp();
  NEW.snapshot := NULL;
  NEW.position := 1;
  -- Le même verrou que pour prévoir une action : deux revues, ou une revue et une action, passent l'une après l'autre.
  PERFORM FROM decision.control_case c WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.case_id FOR NO KEY UPDATE;
  SELECT d.kind, d.option_id, o.kind AS option_kind, d.review_on, d.baseline_item_id, d.baseline_statement, i.snapshot AS baseline,
    decision.local_day(d.tenant_id, d.decided_at) AS day
  INTO choice FROM decision.decision d
  LEFT JOIN decision.decision_option o ON o.tenant_id = d.tenant_id AND o.id = d.option_id
  LEFT JOIN decision.case_item i ON i.tenant_id = d.tenant_id AND i.id = d.baseline_item_id
  WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.decision_id AND d.case_id = NEW.case_id;
  -- Décision absente chez ce client ou d'un autre dossier : la clé étrangère refusera.
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF choice.kind <> 'CHOICE' THEN
    RAISE EXCEPTION 'Une abstention se reprend' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_decision';
  END IF;
  -- Dire le résultat peut clore le suivi : à qui aurait pu prendre la décision (S-17).
  PERFORM decision.demand_limit(NEW.tenant_id, NEW.case_id, choice.option_id, NEW.reviewed_by);
  SELECT r.position, r.next_review_on INTO previous FROM decision.outcome r
  WHERE r.tenant_id = NEW.tenant_id AND r.decision_id = NEW.decision_id ORDER BY r.position DESC LIMIT 1;
  IF FOUND THEN
    IF previous.next_review_on IS NULL THEN
      RAISE EXCEPTION 'Suivi clos' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_closed';
    END IF;
    NEW.position := previous.position + 1;
  END IF;
  -- La date de revue est fixée avant de connaître le résultat : la devancer choisirait le moment qui arrange.
  IF today < coalesce(previous.next_review_on, choice.review_on) THEN
    RAISE EXCEPTION 'Revue avant sa date' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_early';
  END IF;
  SELECT coalesce(bool_or(a.status = 'OPEN'), false) AS pending, coalesce(bool_or(a.status = 'DONE'), false) AS done, max(a.done_on) AS last_done INTO actions
  FROM decision.action a WHERE a.tenant_id = NEW.tenant_id AND a.decision_id = NEW.decision_id;
  IF actions.pending THEN
    RAISE EXCEPTION 'Action en cours' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_action_open';
  END IF;
  IF NEW.next_review_on <= today THEN
    RAISE EXCEPTION 'Prochaine revue passée' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_next_past';
  END IF;
  IF NEW.result <> 'NOT_MEASURABLE' THEN
    -- Rien n'a été fait : l'effet de la décision ne se juge pas.
    IF choice.option_kind <> 'DO_NOTHING' AND NOT actions.done THEN
      RAISE EXCEPTION 'Aucune action faite' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_no_action';
    END IF;
    IF choice.baseline_item_id IS NULL AND choice.baseline_statement IS NULL THEN
      RAISE EXCEPTION 'Aucune valeur de référence' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_no_baseline';
    END IF;
  END IF;
  IF NEW.kpi_result_id IS NOT NULL THEN
    SELECT r.status, r.computed_by, r.line_count, r.first_day, kpi.result_facts(r) AS facts,
      (SELECT count(*) FROM kpi.kpi_input_link l WHERE l.tenant_id = r.tenant_id AND l.result_id = r.id) AS lines
    INTO measure FROM kpi.kpi_result r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.kpi_result_id;
    -- Résultat absent chez ce client : la clé étrangère refusera.
    IF NOT FOUND THEN
      RETURN NEW;
    END IF;
    -- Le même chiffre que la référence, sur le même sujet, dans la même devise et la même unité d'usage.
    IF choice.baseline IS NULL OR (choice.baseline -> 'code', choice.baseline -> 'entityId', choice.baseline -> 'orgNodeId',
        choice.baseline -> 'currency', choice.baseline -> 'perUnit')
      IS DISTINCT FROM (measure.facts -> 'code', measure.facts -> 'entityId', measure.facts -> 'orgNodeId',
        measure.facts -> 'currency', measure.facts -> 'perUnit') THEN
      RAISE EXCEPTION 'Un autre chiffre que la référence' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_indicator';
    END IF;
    -- L'effet se mesure une fois tout fait : des jours d'avant la dernière action diraient l'ancienne situation.
    IF measure.first_day < greatest(choice.day, actions.last_done) THEN
      RAISE EXCEPTION 'Période d''avant la dernière action' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_period';
    END IF;
    -- Qui cite un résultat l'a calculé, avec ses propres droits, et toutes ses lignes sont là.
    IF measure.computed_by <> NEW.reviewed_by OR measure.lines <> measure.line_count THEN
      RAISE EXCEPTION 'Résultat d''une autre personne ou incomplet' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_indicator_author';
    END IF;
    NEW.snapshot := measure.facts;
    measured := measure.status = 'COMPUTED';
  END IF;
  -- Une référence chiffrée se compare à un chiffre : sans lui, le résultat n'est pas mesurable.
  IF NEW.result <> 'NOT_MEASURABLE' AND choice.baseline IS NOT NULL AND NOT measured THEN
    RAISE EXCEPTION 'Aucun chiffre à comparer' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_not_measured';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER outcome_guard BEFORE INSERT ON decision.outcome FOR EACH ROW EXECUTE FUNCTION decision.guard_outcome();

-- ————— Dossier et décision —————

-- Les trois fonctions qui suivent sont celles de 20261224180000_moteur_d_alertes.sql, plus la solidité, les plafonds et la
-- valeur de référence. Une décision déjà prise garde la forme de ses données d'entrée.
CREATE OR REPLACE FUNCTION decision.case_inputs(p_tenant uuid, p_case uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'format', 'case_inputs/5',
    'caseId', c.id,
    'caseVersion', c.version,
    'assetId', c.asset_id,
    'orgNodeId', c.org_node_id,
    'originDefectId', c.origin_defect_id,
    'contractId', c.contract_id,
    'originAlertId', c.origin_alert_id,
    'alertNow', (
      SELECT decision.alert_facts(a) || jsonb_build_object('version', a.version)
      FROM decision.alert a WHERE a.tenant_id = p_tenant AND a.id = c.origin_alert_id),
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
    'strength', c.strength,
    'strengthReason', c.strength_reason,
    'approvalLimits', (
      SELECT jsonb_build_object('id', p.id, 'limits', p.limits, 'currency', p.currency)
      FROM decision.approval_policy p WHERE p.tenant_id = p_tenant AND p.id = c.approval_policy_id),
    'evidence', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'kind', i.kind, 'defectId', i.defect_id, 'downtimeId', i.downtime_id,
        'contractId', i.contract_id, 'kpiResultId', i.kpi_result_id, 'alertId', i.alert_id, 'statement', i.statement,
        'snapshot', i.snapshot, 'sourceVersion', i.source_version, 'corroborated', i.corroborated,
        'addedAt', decision.utc_text(i.added_at)) ORDER BY i.id), '[]')
      FROM decision.case_item i WHERE i.tenant_id = p_tenant AND i.case_id = p_case),
    'options', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', o.id, 'kind', o.kind, 'summary', o.summary, 'consequences', o.consequences,
        'estimatedCost', o.estimated_cost::text, 'currency', o.currency,
        'estimatedDelayHours', o.estimated_delay_hours) ORDER BY o.id), '[]')
      FROM decision.decision_option o WHERE o.tenant_id = p_tenant AND o.case_id = p_case),
    -- Des causes possibles : jamais des preuves.
    'hypotheses', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'statement', h.statement) ORDER BY h.id), '[]')
      FROM decision.case_hypothesis h WHERE h.tenant_id = p_tenant AND h.case_id = p_case),
    'versions', jsonb_build_object('rules', (
      SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('id', i.snapshot -> 'ruleCode', 'version', i.snapshot -> 'ruleVersion')), '[]')
      FROM decision.case_item i WHERE i.tenant_id = p_tenant AND i.case_id = p_case AND i.kind = 'ALERT'), 'calculations', (
      SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('id', i.snapshot -> 'code', 'version', i.snapshot -> 'version')), '[]')
      FROM decision.case_item i WHERE i.tenant_id = p_tenant AND i.case_id = p_case AND i.kind = 'INDICATOR'), 'models', '[]'::jsonb)
  )
  FROM decision.control_case c WHERE c.tenant_id = p_tenant AND c.id = p_case
$$;

CREATE OR REPLACE FUNCTION decision.guard_case() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  state text;
  contract record;
  alert record;
  evidence record;
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_support';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'OPEN' OR NEW.reliability IS NOT NULL OR NEW.strength IS NOT NULL OR NEW.status_reason IS NOT NULL THEN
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
    SELECT k.closed_at INTO contract FROM commercial.contract k
    WHERE k.tenant_id = NEW.tenant_id AND k.id = NEW.contract_id FOR SHARE;
    IF contract.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'Contrat fermé' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_contract_closed';
    END IF;
    IF NEW.origin_alert_id IS NOT NULL THEN
      SELECT a.status, decision.alert_concerns(a, NEW.asset_id, NEW.contract_id, NEW.org_node_id) AS concerned INTO alert
      FROM decision.alert a WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.origin_alert_id FOR SHARE;
      IF alert.status = 'CLOSED' THEN
        RAISE EXCEPTION 'Alerte fermée' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_alert_closed';
      END IF;
      IF NOT alert.concerned THEN
        RAISE EXCEPTION 'Alerte d''un autre sujet' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_alert_subject';
      END IF;
    END IF;
    NEW.owner_id := NEW.opened_by;
    NEW.status_by := NEW.opened_by;
    NEW.opened_at := statement_timestamp();
    NEW.approval_policy_id := (SELECT p.id FROM decision.approval_policy p
      WHERE p.tenant_id = NEW.tenant_id ORDER BY p.created_at DESC, p.id DESC LIMIT 1);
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
  IF (NEW.id, NEW.tenant_id, NEW.number, NEW.asset_id, NEW.org_node_id, NEW.origin_defect_id, NEW.contract_id, NEW.origin_alert_id, NEW.question, NEW.due_at,
      NEW.opened_by, NEW.opened_at, NEW.owner_id, NEW.approval_policy_id)
    IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.number, OLD.asset_id, OLD.org_node_id, OLD.origin_defect_id, OLD.contract_id, OLD.origin_alert_id, OLD.question,
      OLD.due_at, OLD.opened_by, OLD.opened_at, OLD.owner_id, OLD.approval_policy_id) THEN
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
    -- De même pour une alerte dont une personne a dit que le fait était faux.
    SELECT a.verdict, a.verified_by IS DISTINCT FROM a.raised_by AS checked INTO alert FROM decision.alert a
    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.origin_alert_id FOR SHARE;
    IF alert.verdict = 'NOT_CONFIRMED' THEN
      RAISE EXCEPTION 'Fait d''origine non confirmé' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_alert_refuted';
    END IF;
    -- ARB-56 : une saisie manuelle que personne n'a confirmée reste « basse ». C'est l'anomalie d'origine, dans son
    -- dernier relevé, qui doit être confirmée : un autre fait vrai ne rend pas celui-ci plus sûr.
    IF NEW.reliability = 'MEDIUM' AND NEW.contract_id IS NULL AND NOT coalesce((
      SELECT i.corroborated FROM decision.case_item i
      WHERE i.tenant_id = NEW.tenant_id AND i.case_id = NEW.id AND i.defect_id = NEW.origin_defect_id
      ORDER BY i.source_version DESC LIMIT 1
    ), false)
      -- Sans anomalie, le fait de l'alerte d'origine, vérifié par une autre personne que celle qui l'a signalé, au dossier
      -- et encore maintenant.
      AND NOT (NEW.origin_defect_id IS NULL AND coalesce(alert.verdict = 'CONFIRMED' AND alert.checked, false) AND coalesce((
      SELECT i.corroborated FROM decision.case_item i
      WHERE i.tenant_id = NEW.tenant_id AND i.case_id = NEW.id AND i.alert_id = NEW.origin_alert_id
      ORDER BY i.source_version DESC LIMIT 1
    ), false)) THEN
      RAISE EXCEPTION 'Anomalie d''origine non confirmée par une autre personne'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_uncorroborated';
    END IF;
    -- De même pour un contrat : son dernier relevé doit être confirmé, et dire encore la fiche telle qu'elle est.
    IF NEW.reliability = 'MEDIUM' AND NEW.contract_id IS NOT NULL THEN
      SELECT k.version INTO contract FROM commercial.contract k
      WHERE k.tenant_id = NEW.tenant_id AND k.id = NEW.contract_id FOR SHARE;
      SELECT i.corroborated, i.source_version INTO evidence FROM decision.case_item i
      WHERE i.tenant_id = NEW.tenant_id AND i.case_id = NEW.id AND i.contract_id = NEW.contract_id
      ORDER BY i.source_version DESC LIMIT 1;
      IF evidence.source_version IS DISTINCT FROM contract.version THEN
        RAISE EXCEPTION 'Contrat changé depuis son relevé'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_contract_changed';
      END IF;
      IF NOT evidence.corroborated THEN
        RAISE EXCEPTION 'Contrat non confirmé par une autre personne'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_contract_unconfirmed';
      END IF;
    END IF;
    IF NEW.strength IS NULL THEN
      RAISE EXCEPTION 'Solidité non dite' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_strength_required';
    END IF;
    -- §7.5, ARB-61 : jamais au-dessus de la fiabilité des preuves. « Forte » demande une fiabilité haute, qui n'existe pas encore.
    IF NEW.strength = 'STRONG' OR (NEW.strength = 'MEDIUM' AND NEW.reliability IS NOT DISTINCT FROM 'LOW') THEN
      RAISE EXCEPTION 'Plus solide que ses preuves' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_strength_above';
    END IF;
  ELSIF NEW.status = 'OPEN' THEN
    -- Le dossier rouvert reçoit d'autres preuves : sa fiabilité et sa solidité se jugent de nouveau.
    NEW.reliability := NULL;
    NEW.strength := NULL;
    NEW.strength_reason := NULL;
  ELSIF (NEW.reliability, NEW.strength, NEW.strength_reason) IS DISTINCT FROM (OLD.reliability, OLD.strength, OLD.strength_reason) THEN
    RAISE EXCEPTION 'Fiabilité et solidité jugées à la soumission seulement'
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
  INSERT INTO decision.case_transition (tenant_id, case_id, from_status, to_status, reliability, strength, strength_reason, actor_id, reason)
  VALUES (NEW.tenant_id, NEW.id, OLD.status, NEW.status, NEW.reliability, NEW.strength, NEW.strength_reason, NEW.status_by, NEW.status_reason);
  NEW.status_reason := NULL;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION decision.guard_decision() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  target record;
  origin text;
  verdict text;
  contract_version integer;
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
  SELECT c.status, c.version, c.reliability, c.opened_by, c.origin_defect_id, c.contract_id, c.origin_alert_id
  INTO target FROM decision.control_case c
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
  -- L'alerte d'origine aussi : son fait a pu être dit faux depuis l'instruction. Une fiabilité moyenne qui tient à elle
  -- demande qu'il soit encore confirmé.
  SELECT a.verdict INTO verdict FROM decision.alert a
  WHERE a.tenant_id = NEW.tenant_id AND a.id = target.origin_alert_id FOR SHARE;
  IF NEW.kind = 'CHOICE' AND target.origin_alert_id IS NOT NULL AND (verdict = 'NOT_CONFIRMED'
    OR (target.reliability = 'MEDIUM' AND target.contract_id IS NULL AND target.origin_defect_id IS NULL AND verdict IS DISTINCT FROM 'CONFIRMED')) THEN
    RAISE EXCEPTION 'Fait d''origine non confirmé' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_alert_refuted';
  END IF;
  -- Fiabilité moyenne : elle tient au contrat confirmé. S'il a changé depuis son dernier relevé, elle se rejuge.
  IF target.contract_id IS NOT NULL AND target.reliability = 'MEDIUM' AND NEW.kind = 'CHOICE' THEN
    SELECT k.version INTO contract_version FROM commercial.contract k
    WHERE k.tenant_id = NEW.tenant_id AND k.id = target.contract_id FOR SHARE;
    IF contract_version IS DISTINCT FROM (SELECT max(i.source_version) FROM decision.case_item i
      WHERE i.tenant_id = NEW.tenant_id AND i.case_id = NEW.case_id AND i.contract_id = target.contract_id) THEN
      RAISE EXCEPTION 'Contrat changé depuis son relevé'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_contract_changed';
    END IF;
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
  IF NEW.kind = 'CHOICE' THEN
    -- §13.5 : sans point de départ fixé maintenant, aucun résultat ne se jugera plus tard.
    IF NEW.baseline_item_id IS NULL AND NEW.baseline_statement IS NULL THEN
      RAISE EXCEPTION 'Aucune valeur de référence' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_baseline_required';
    END IF;
    IF EXISTS (SELECT FROM decision.case_item i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.baseline_item_id
      AND (i.kind <> 'INDICATOR' OR i.snapshot ->> 'status' <> 'COMPUTED')) THEN
      RAISE EXCEPTION 'Cette preuve n''est pas un chiffre calculé'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_baseline_indicator';
    END IF;
    PERFORM decision.demand_limit(NEW.tenant_id, NEW.case_id, NEW.option_id, NEW.decided_by);
  END IF;
  involved := target.opened_by = NEW.decided_by
    OR EXISTS (SELECT FROM decision.case_item i
      WHERE i.tenant_id = NEW.tenant_id AND i.case_id = NEW.case_id AND i.added_by = NEW.decided_by)
    OR EXISTS (SELECT FROM decision.decision_option o
      WHERE o.tenant_id = NEW.tenant_id AND o.case_id = NEW.case_id AND o.added_by = NEW.decided_by)
    OR EXISTS (SELECT FROM decision.case_hypothesis h
      WHERE h.tenant_id = NEW.tenant_id AND h.case_id = NEW.case_id AND h.added_by = NEW.decided_by)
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

-- Le droit d'exécuter le déclencheur d'audit, le temps de le poser (database/README.md).
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON decision.approval_policy
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON decision.action
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON decision.action_event
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON decision.outcome
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- migrate:down
