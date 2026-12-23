-- migrate:up
-- Moteur d'alertes, commun à tous les domaines (étape 3, mission 3.25 ; document maître §13.1, §14.8, §14.11, §14.12,
-- annexes J et P). Un catalogue de règles, commun à tous les clients ; leurs réglages, choisis par chaque client ; le
-- registre des exceptions, ce qu'une règle trouve non conforme ; et l'alerte : un fait à vérifier, une personne qui en
-- répond, un délai, une suite. Exception et alerte sont deux objets : une exception ne demande rien à personne.
-- Aucun équipement n'est exigé : le sujet est une entité opérationnelle (équipement, contrat, chantier) ou un lieu, et
-- l'enregistrement en cause se dit par son genre et son identifiant, quel que soit son module.
-- Les modules lisent leurs faits, l'application les réunit : le moteur ne connaît aucun métier.

INSERT INTO iam.permission (code) VALUES ('alert.read'), ('alert.treat'), ('alert_rule.manage');
-- HYPOTHÈSE jusqu'au premier client (O-07). Lire une alerte demande aussi les droits de ses données, dits par sa règle.
-- `alert.treat` signale, prend en charge, reporte, vérifie et ferme. Régler une règle engage toute l'entreprise :
-- l'application le demande sur tout le client.
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('TENANT_ADMIN', 'alert.read'), ('TENANT_ADMIN', 'alert.treat'), ('TENANT_ADMIN', 'alert_rule.manage'),
  ('EXECUTIVE', 'alert.read'), ('EXECUTIVE', 'alert.treat'), ('EXECUTIVE', 'alert_rule.manage'),
  ('CONTROLLER', 'alert.read'), ('CONTROLLER', 'alert.treat'), ('CONTROLLER', 'alert_rule.manage'),
  ('FINANCE_EXECUTIVE', 'alert.read'), ('FINANCE_EXECUTIVE', 'alert.treat'),
  ('FLEET_MANAGER', 'alert.read'), ('FLEET_MANAGER', 'alert.treat'),
  ('WORKSHOP_MANAGER', 'alert.read'), ('WORKSHOP_MANAGER', 'alert.treat'),
  ('AUDITOR', 'alert.read');

-- ————— Catalogue des règles, commun à tous les clients —————

-- Écrit par les migrations seulement. Les textes (constat, risque, actions possibles) sont dans les messages de
-- l'interface, en trois langues, par code.
CREATE TABLE decision.rule (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{2}-[A-Z]{3}-[0-9]{2}$'),
  domain text NOT NULL CHECK (domain ~ '^[A-Z]+(_[A-Z]+)*$'),
  -- ENGINE : le moteur la vérifie ; PERSON : une personne écrit ce qu'elle a vu.
  source text NOT NULL CHECK (source IN ('ENGINE', 'PERSON')),
  -- Les droits de ses données, tous nécessaires sur le lieu du sujet.
  permissions text[] NOT NULL,
  -- Proposée, jamais appliquée : le client la confirme ou en choisit une autre.
  suggested_severity text NOT NULL CHECK (suggested_severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'INFO')),
  -- Faux : la règle remplit le registre des exceptions, sans alerte possible pour l'instant.
  raises boolean NOT NULL,
  position smallint NOT NULL UNIQUE
);
CREATE TABLE decision.rule_version (
  rule_code text NOT NULL REFERENCES decision.rule (code),
  version integer NOT NULL CHECK (version > 0),
  since date NOT NULL,
  PRIMARY KEY (rule_code, version)
);
GRANT SELECT ON decision.rule, decision.rule_version TO nt_app, nt_worker;

INSERT INTO decision.rule (code, domain, source, permissions, suggested_severity, raises, position) VALUES
  -- Un indicateur du registre n'atteint pas la cible que le client a fixée, sur un site et un mois terminé.
  ('KP-TGT-01', 'EQUIPMENT', 'ENGINE', '{asset.read}', 'MEDIUM', true, 1),
  -- Un contrat ou un chantier reste ouvert après sa date de fin. Accord donné le 23/12/2026.
  ('CN-END-01', 'CONTRACT', 'ENGINE', '{contract.read}', 'MEDIUM', true, 2),
  -- Les trois suivantes remplissent le registre des exceptions. L'alerte de DC-OPN-01 vient avec la mission 3.22.
  ('DC-OPN-01', 'DECISION', 'ENGINE', '{decision_case.read}', 'MEDIUM', false, 3),
  ('DQ-IMP-01', 'DATA', 'ENGINE', '{import.read}', 'MEDIUM', false, 4),
  ('DQ-RDG-01', 'DATA', 'ENGINE', '{asset.read}', 'MEDIUM', false, 5),
  -- Le constat d'une personne, dans n'importe quel domaine.
  ('HU-OBS-01', 'OTHER', 'PERSON', '{}', 'MEDIUM', true, 6);
INSERT INTO decision.rule_version (rule_code, version, since)
SELECT code, 1, '2026-12-23' FROM decision.rule;

-- ————— Réglages, par client —————

-- Délais par gravité, jours de repos et budget d'alertes critiques. En ajout seul : la dernière ligne vaut. Aucune
-- valeur par défaut : l'écran en propose, marquées « hypothèse », et une personne les confirme.
CREATE TABLE decision.alert_policy (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  -- Heures continues : aucun horaire d'ouverture n'est encore connu.
  critical_hours integer NOT NULL CHECK (critical_hours BETWEEN 1 AND 720),
  -- Jours travaillés.
  high_days integer NOT NULL CHECK (high_days BETWEEN 1 AND 90),
  medium_days integer NOT NULL CHECK (medium_days BETWEEN 1 AND 90),
  -- Jours de repos de la semaine, 1 : lundi, 7 : dimanche. Il reste toujours un jour travaillé.
  rest_days smallint[] NOT NULL CHECK (cardinality(rest_days) <= 6 AND rest_days <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[]
    AND array_position(rest_days, NULL) IS NULL),
  -- Alertes critiques ouvertes sur un même lieu ; au-delà, l'écran demande un tri. Aucune n'est cachée.
  critical_budget integer NOT NULL CHECK (critical_budget BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX alert_policy_latest_idx ON decision.alert_policy (tenant_id, created_at DESC);

-- ARB-57 : sans réglage confirmé, une règle est en observation. Elle remplit le registre, elle n'alerte personne.
CREATE TABLE decision.rule_setting (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  rule_code text NOT NULL REFERENCES decision.rule (code),
  mode text NOT NULL CHECK (mode IN ('OBSERVATION', 'ACTIVE')),
  severity text CHECK (severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'INFO')),
  responsible_id uuid,
  -- Prévenue quand le délai est passé, jamais avant. NULL : personne.
  escalation_id uuid,
  -- Jours d'attente entre le constat et l'alerte.
  wait_days integer NOT NULL DEFAULT 0 CHECK (wait_days BETWEEN 0 AND 90),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT rule_setting_responsible_fkey FOREIGN KEY (tenant_id, responsible_id)
    REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT rule_setting_escalation_fkey FOREIGN KEY (tenant_id, escalation_id)
    REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT rule_setting_active CHECK (mode = 'OBSERVATION' OR (severity IS NOT NULL AND responsible_id IS NOT NULL))
);
CREATE INDEX rule_setting_latest_idx ON decision.rule_setting (tenant_id, rule_code, created_at DESC);

CREATE FUNCTION decision.guard_alert_setting() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  catalogue record;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_setting_support';
  END IF;
  IF actor IS NOT NULL AND NEW.created_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_setting_actor';
  END IF;
  IF TG_TABLE_NAME = 'rule_setting' THEN
    SELECT r.source, r.raises INTO catalogue FROM decision.rule r WHERE r.code = NEW.rule_code;
    IF catalogue.source <> 'ENGINE' OR (NEW.mode = 'ACTIVE' AND NOT catalogue.raises) THEN
      RAISE EXCEPTION 'Règle sans alerte' USING ERRCODE = 'check_violation', CONSTRAINT = 'rule_setting_raises';
    END IF;
    IF NEW.mode = 'ACTIVE' AND NOT EXISTS (SELECT FROM decision.alert_policy p WHERE p.tenant_id = NEW.tenant_id) THEN
      RAISE EXCEPTION 'Délais non confirmés' USING ERRCODE = 'check_violation', CONSTRAINT = 'rule_setting_policy';
    END IF;
    -- Verrou partagé : un départ simultané attend, ou se voit.
    PERFORM FROM iam.tenant_membership m
    WHERE m.tenant_id = NEW.tenant_id AND m.id IN (NEW.responsible_id, NEW.escalation_id) FOR SHARE;
    IF EXISTS (SELECT FROM iam.tenant_membership m
      WHERE m.tenant_id = NEW.tenant_id AND m.id IN (NEW.responsible_id, NEW.escalation_id) AND m.status <> 'ACTIVE') THEN
      RAISE EXCEPTION 'Responsable parti' USING ERRCODE = 'check_violation', CONSTRAINT = 'rule_setting_responsible';
    END IF;
  END IF;
  -- Deux réglages écrits au même moment se suivent : le dernier est toujours le même.
  PERFORM pg_advisory_xact_lock(hashtextextended('decision.' || TG_TABLE_NAME || ':' || NEW.tenant_id::text, 0));
  NEW.created_at := clock_timestamp();
  RETURN NEW;
END
$$;
CREATE TRIGGER alert_policy_guard BEFORE INSERT ON decision.alert_policy FOR EACH ROW
  EXECUTE FUNCTION decision.guard_alert_setting();
CREATE TRIGGER rule_setting_guard BEFORE INSERT ON decision.rule_setting FOR EACH ROW
  EXECUTE FUNCTION decision.guard_alert_setting();

-- ————— Passages du moteur et registre des exceptions —————

-- Une ligne par règle : quand elle a été vérifiée, et avec quel résultat. Un écran sans exception ne veut rien dire si
-- personne n'a vérifié.
CREATE TABLE decision.rule_run (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  rule_code text NOT NULL REFERENCES decision.rule (code),
  ran_at timestamptz NOT NULL,
  -- La dernière fois sans erreur ; NULL : jamais.
  succeeded_at timestamptz,
  status text NOT NULL CHECK (status IN ('OK', 'ERROR')),
  failing integer NOT NULL CHECK (failing >= 0),
  -- Ce que la règle n'a pas pu juger, faute de données : ni conforme, ni non conforme.
  insufficient integer NOT NULL CHECK (insufficient >= 0),
  UNIQUE (tenant_id, id),
  CONSTRAINT rule_run_key UNIQUE (tenant_id, rule_code),
  CONSTRAINT rule_run_success CHECK (status = 'ERROR' OR succeeded_at = ran_at)
);

-- Ce qu'une règle trouve non conforme, tant que cela dure. Une seule ligne ouverte par règle, enregistrement et période.
CREATE TABLE decision.rule_exception (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  rule_code text NOT NULL,
  rule_version integer NOT NULL,
  -- Genre et identifiant de l'enregistrement ; sans clé étrangère, car il peut venir de n'importe quel module.
  record_type text NOT NULL CHECK (record_type ~ '^[A-Z]+(_[A-Z]+)*$'),
  record_id uuid NOT NULL,
  -- La période jugée (« FL-01:2026-11 »), ou « ONGOING » quand la règle juge l'état du moment.
  period_key text NOT NULL CHECK (period_key ~ '^[A-Z0-9:-]{1,40}$'),
  entity_id uuid,
  org_node_id uuid,
  -- Ce que l'écran nomme : un code ou un numéro, jamais une personne ni un tiers (loi 18-07).
  label text NOT NULL CHECK (btrim(label) <> '' AND length(label) <= 200),
  permissions text[] NOT NULL,
  -- La personne qui répond de l'enregistrement, quand son module le sait ; sinon, celle de la règle.
  responsible_id uuid,
  facts jsonb NOT NULL CHECK (jsonb_typeof(facts) = 'object'),
  -- Les jours que couvre le constat ; window_to à NULL : il dure encore.
  window_from date NOT NULL,
  window_to date CHECK (window_to >= window_from),
  opened_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  ended_at timestamptz,
  -- PASS : la règle est de nouveau respectée ; NO_LONGER_CHECKED : période passée ou règle sans objet, rien n'est corrigé.
  end_reason text CHECK (end_reason IN ('PASS', 'NO_LONGER_CHECKED')),
  UNIQUE (tenant_id, id),
  CONSTRAINT rule_exception_version_fkey FOREIGN KEY (rule_code, rule_version) REFERENCES decision.rule_version (rule_code, version),
  CONSTRAINT rule_exception_entity_fkey FOREIGN KEY (tenant_id, entity_id) REFERENCES org.operational_entity (tenant_id, id),
  CONSTRAINT rule_exception_node_fkey FOREIGN KEY (tenant_id, org_node_id) REFERENCES org.org_node (tenant_id, id),
  CONSTRAINT rule_exception_responsible_fkey FOREIGN KEY (tenant_id, responsible_id)
    REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT rule_exception_scope CHECK (num_nonnulls(entity_id, org_node_id) = 1),
  CONSTRAINT rule_exception_end CHECK ((ended_at IS NULL) = (end_reason IS NULL))
);
CREATE UNIQUE INDEX rule_exception_open_key ON decision.rule_exception (tenant_id, rule_code, record_type, record_id, period_key)
  WHERE ended_at IS NULL;
CREATE INDEX rule_exception_idx ON decision.rule_exception (tenant_id, opened_at DESC);

-- Chaque jugement qui a changé quelque chose, avec les faits lus ce jour-là. Ajout seul.
CREATE TABLE decision.rule_evaluation (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  exception_id uuid NOT NULL,
  rule_code text NOT NULL,
  rule_version integer NOT NULL,
  result text NOT NULL CHECK (result IN ('FAIL', 'PASS', 'NO_LONGER_CHECKED')),
  facts jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (tenant_id, id),
  CONSTRAINT rule_evaluation_exception_fkey FOREIGN KEY (tenant_id, exception_id)
    REFERENCES decision.rule_exception (tenant_id, id),
  FOREIGN KEY (rule_code, rule_version) REFERENCES decision.rule_version (rule_code, version)
);
CREATE INDEX rule_evaluation_idx ON decision.rule_evaluation (tenant_id, exception_id, at);

-- ————— L'alerte —————

CREATE TABLE decision.alert (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  number integer NOT NULL CHECK (number > 0),
  rule_code text NOT NULL,
  rule_version integer NOT NULL,
  -- L'exception qui la porte ; NULL : le constat d'une personne. Si le fait revient, l'alerte ouverte suit la nouvelle.
  exception_id uuid,
  record_type text,
  record_id uuid,
  period_key text,
  entity_id uuid,
  org_node_id uuid,
  domain text NOT NULL CHECK (domain ~ '^[A-Z]+(_[A-Z]+)*$'),
  permissions text[] NOT NULL,
  severity text NOT NULL CHECK (severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'INFO')),
  label text CHECK (btrim(label) <> '' AND length(label) <= 200),
  -- Ce que la personne a vu, dans ses mots.
  statement text CHECK (btrim(statement) <> '' AND length(statement) <= 1000),
  -- Les faits qui l'ont levée. Ceux d'aujourd'hui se lisent sur l'exception.
  facts jsonb NOT NULL,
  window_from date NOT NULL,
  window_to date CHECK (window_to >= window_from),
  status text NOT NULL DEFAULT 'RAISED' CHECK (status IN ('RAISED', 'ACKNOWLEDGED', 'SNOOZED', 'CLOSED')),
  -- NULL : sans responsable, donc en tête de liste.
  owner_id uuid,
  escalation_id uuid,
  -- NULL : information, ou délais que le client n'a pas confirmés.
  due_at timestamptz,
  escalated_at timestamptz,
  snoozed_until timestamptz,
  snooze_count integer NOT NULL DEFAULT 0,
  -- Le fait a cessé, vérifié par la règle : l'alerte reste ouverte, une personne la ferme et dit ce qu'il en était.
  cleared_at timestamptz,
  recurrences integer NOT NULL DEFAULT 0,
  -- Le fait était-il vrai ? La mission 3.38 en tire les fausses alertes ; ici, il se note.
  verdict text CHECK (verdict IN ('CONFIRMED', 'NOT_CONFIRMED', 'UNKNOWN')),
  verified_by uuid,
  verified_at timestamptz,
  outcome text CHECK (outcome IN ('ACTION_DONE', 'FALSE_ALARM', 'RISK_ACCEPTED', 'DATA_ERROR', 'DUPLICATE', 'REPLACED')),
  closed_at timestamptz,
  -- NULL : levée par le moteur.
  raised_by uuid,
  raised_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  -- Auteur du dernier changement ; NULL : le moteur.
  changed_by uuid,
  -- Mot du changement en cours : la base le range dans l'historique, puis remet la colonne à NULL.
  note text CHECK (btrim(note) <> '' AND length(note) <= 500),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, number),
  -- Fermée, une alerte ne revient pas tant que le même constat dure : il faut qu'il cesse, puis revienne.
  CONSTRAINT alert_exception_key UNIQUE (tenant_id, exception_id),
  CONSTRAINT alert_version_fkey FOREIGN KEY (rule_code, rule_version) REFERENCES decision.rule_version (rule_code, version),
  CONSTRAINT alert_exception_fkey FOREIGN KEY (tenant_id, exception_id) REFERENCES decision.rule_exception (tenant_id, id),
  CONSTRAINT alert_entity_fkey FOREIGN KEY (tenant_id, entity_id) REFERENCES org.operational_entity (tenant_id, id),
  CONSTRAINT alert_node_fkey FOREIGN KEY (tenant_id, org_node_id) REFERENCES org.org_node (tenant_id, id),
  CONSTRAINT alert_owner_fkey FOREIGN KEY (tenant_id, owner_id) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT alert_escalation_fkey FOREIGN KEY (tenant_id, escalation_id) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, verified_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, raised_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, changed_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT alert_scope CHECK (num_nonnulls(entity_id, org_node_id) = 1),
  CONSTRAINT alert_source CHECK (
    (raised_by IS NULL) = (exception_id IS NOT NULL) AND (raised_by IS NOT NULL) = (statement IS NOT NULL)
    AND num_nulls(exception_id, record_type, record_id, period_key, label) IN (0, 5)
  ),
  CONSTRAINT alert_snooze CHECK ((status = 'SNOOZED') = (snoozed_until IS NOT NULL)),
  CONSTRAINT alert_verified CHECK (num_nulls(verdict, verified_by, verified_at) IN (0, 3)),
  -- S-12 : pas de fermeture sans suite, ni sans avoir dit si le fait était vrai.
  CONSTRAINT alert_closing CHECK (
    (status = 'CLOSED') = (outcome IS NOT NULL) AND (status = 'CLOSED') = (closed_at IS NOT NULL)
    AND (status <> 'CLOSED' OR verdict IS NOT NULL)
  ),
  CONSTRAINT alert_outcome_verdict CHECK (
    (outcome NOT IN ('FALSE_ALARM', 'DATA_ERROR') OR verdict = 'NOT_CONFIRMED')
    AND (outcome NOT IN ('ACTION_DONE', 'RISK_ACCEPTED') OR verdict <> 'NOT_CONFIRMED')
  )
);
-- S-11 : une seule alerte ouverte par règle, enregistrement et période.
CREATE UNIQUE INDEX alert_open_key ON decision.alert (tenant_id, rule_code, record_type, record_id, period_key)
  WHERE status <> 'CLOSED';
CREATE INDEX alert_open_idx ON decision.alert (tenant_id, due_at) WHERE status <> 'CLOSED';
CREATE INDEX alert_entity_idx ON decision.alert (tenant_id, entity_id, raised_at DESC) WHERE entity_id IS NOT NULL;
CREATE INDEX alert_node_idx ON decision.alert (tenant_id, org_node_id, raised_at DESC) WHERE org_node_id IS NOT NULL;

-- Historique : chaque geste, avec son auteur (NULL : le moteur). Ajout seul.
CREATE TABLE decision.alert_event (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  alert_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('RAISED', 'SCHEDULED', 'CLEARED', 'RETURNED', 'UNCHECKED', 'RECHECKED', 'ACKNOWLEDGED', 'ASSIGNED', 'UNASSIGNED', 'SNOOZED',
    'RESUMED', 'ESCALATED', 'VERIFIED', 'CLOSED')),
  actor_id uuid,
  at timestamptz NOT NULL DEFAULT statement_timestamp(),
  note text CHECK (btrim(note) <> '' AND length(note) <= 500),
  -- La personne nommée, l'échéance du report, le verdict ou la suite, selon le geste.
  owner_id uuid,
  until timestamptz,
  verdict text,
  outcome text,
  UNIQUE (tenant_id, id),
  CONSTRAINT alert_event_alert_fkey FOREIGN KEY (tenant_id, alert_id) REFERENCES decision.alert (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, owner_id) REFERENCES iam.tenant_membership (tenant_id, id),
  -- Un report et une fermeture se justifient, sauf quand l'action est faite.
  CONSTRAINT alert_event_justified CHECK (note IS NOT NULL OR kind NOT IN ('SNOOZED', 'CLOSED')
    OR (kind = 'CLOSED' AND outcome = 'ACTION_DONE'))
);
CREATE INDEX alert_event_idx ON decision.alert_event (tenant_id, alert_id, id);

-- Rapprochement par règle écrite (§14.11), jamais une fusion ni une cause : deux alertes en cours sur la même période,
-- et le même sujet (SAME_SUBJECT) ; ou le même lieu, si l'une porte sur ce lieu ou si leurs domaines diffèrent
-- (SAME_PLACE). Deux équipements d'un même site, dans un même domaine, ne se rapprochent donc pas. Ajout seul.
CREATE TABLE decision.alert_link (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  -- La plus récente des deux, puis l'autre.
  alert_id uuid NOT NULL,
  related_id uuid NOT NULL,
  reason text NOT NULL CHECK (reason IN ('SAME_SUBJECT', 'SAME_PLACE')),
  at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (tenant_id, id),
  CONSTRAINT alert_link_key UNIQUE (tenant_id, alert_id, related_id),
  CONSTRAINT alert_link_alert_fkey FOREIGN KEY (tenant_id, alert_id) REFERENCES decision.alert (tenant_id, id),
  CONSTRAINT alert_link_related_fkey FOREIGN KEY (tenant_id, related_id) REFERENCES decision.alert (tenant_id, id),
  CONSTRAINT alert_link_distinct CHECK (alert_id <> related_id)
);
CREATE INDEX alert_link_related_idx ON decision.alert_link (tenant_id, related_id);

-- Une cause possible, écrite par une personne et marquée « hypothèse » partout : jamais une preuve. Ajout seul.
CREATE TABLE decision.case_hypothesis (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  case_id uuid NOT NULL,
  statement text NOT NULL CHECK (btrim(statement) <> '' AND length(statement) <= 500),
  added_by uuid NOT NULL,
  added_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (tenant_id, id),
  CONSTRAINT case_hypothesis_case_fkey FOREIGN KEY (tenant_id, case_id) REFERENCES decision.control_case (tenant_id, id),
  FOREIGN KEY (tenant_id, added_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX case_hypothesis_case_idx ON decision.case_hypothesis (tenant_id, case_id);

DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['alert_policy', 'rule_setting', 'rule_run', 'rule_exception', 'rule_evaluation', 'alert',
    'alert_event', 'alert_link', 'case_hypothesis'] LOOP
    EXECUTE format('ALTER TABLE decision.%I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE decision.%I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON decision.%I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, name);
    EXECUTE format('GRANT SELECT ON decision.%I TO nt_app, nt_worker', name);
    IF name NOT IN ('rule_run', 'rule_exception', 'alert') THEN
      EXECUTE format('CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON decision.%I
        FOR EACH ROW EXECUTE FUNCTION ops.refuse_rewrite()', name);
      EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON decision.%I
        FOR EACH STATEMENT EXECUTE FUNCTION ops.refuse_rewrite()', name);
    END IF;
  END LOOP;
END
$$;
GRANT INSERT (tenant_id, critical_hours, high_days, medium_days, rest_days, critical_budget, created_by)
  ON decision.alert_policy TO nt_app;
GRANT INSERT (tenant_id, rule_code, mode, severity, responsible_id, escalation_id, wait_days, created_by)
  ON decision.rule_setting TO nt_app;
GRANT INSERT (tenant_id, case_id, statement, added_by) ON decision.case_hypothesis TO nt_app;
-- Le registre des exceptions s'écrit par le moteur seulement ; une personne n'y touche jamais.
GRANT INSERT (tenant_id, rule_code, ran_at, succeeded_at, status, failing, insufficient),
  UPDATE (ran_at, succeeded_at, status, failing, insufficient) ON decision.rule_run TO nt_worker;
GRANT INSERT (tenant_id, rule_code, rule_version, record_type, record_id, period_key, entity_id, org_node_id, label,
    permissions, responsible_id, facts, window_from, window_to),
  UPDATE (rule_version, label, responsible_id, facts, window_from, window_to, end_reason) ON decision.rule_exception TO nt_worker;
-- Le moteur lève une alerte pour une exception ; une personne écrit son constat.
GRANT INSERT (tenant_id, rule_code, exception_id, owner_id),
  UPDATE (status, owner_id, exception_id, cleared_at, due_at, escalated_at, escalation_id, changed_by) ON decision.alert TO nt_worker;
GRANT INSERT (tenant_id, rule_code, domain, entity_id, org_node_id, severity, statement, window_from, window_to, owner_id, raised_by),
  UPDATE (status, owner_id, snoozed_until, verdict, verified_by, outcome, changed_by, note) ON decision.alert TO nt_app;
-- Écrites seulement par les déclencheurs, qui s'exécutent avec les droits de celui qui écrit.
GRANT INSERT (tenant_id, exception_id, rule_code, rule_version, result, facts) ON decision.rule_evaluation TO nt_worker;
GRANT INSERT (tenant_id, alert_id, kind, actor_id, note, owner_id, until, verdict, outcome) ON decision.alert_event TO nt_app, nt_worker;
GRANT INSERT (tenant_id, alert_id, related_id, reason) ON decision.alert_link TO nt_app, nt_worker;

CREATE FUNCTION decision.guard_alert_trace() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Profondeur 1 : une insertion directe. Au-delà : celle d'un déclencheur de l'exception ou de l'alerte.
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'Historique écrit par la base seulement'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'alert_trace_direct';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER rule_evaluation_guard BEFORE INSERT ON decision.rule_evaluation FOR EACH ROW
  EXECUTE FUNCTION decision.guard_alert_trace();
CREATE TRIGGER alert_event_guard BEFORE INSERT ON decision.alert_event FOR EACH ROW
  EXECUTE FUNCTION decision.guard_alert_trace();
CREATE TRIGGER alert_link_guard BEFORE INSERT ON decision.alert_link FOR EACH ROW
  EXECUTE FUNCTION decision.guard_alert_trace();

-- ————— Le registre des exceptions, tenu par la base —————

CREATE FUNCTION decision.guard_exception() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  current integer;
BEGIN
  SELECT max(v.version) INTO current FROM decision.rule_version v JOIN decision.rule r ON r.code = v.rule_code
  WHERE v.rule_code = NEW.rule_code AND r.source = 'ENGINE';
  IF NEW.rule_version IS DISTINCT FROM current THEN
    RAISE EXCEPTION 'Règle ou version inconnue' USING ERRCODE = 'check_violation', CONSTRAINT = 'rule_exception_current_version';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.end_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Exception née finie' USING ERRCODE = 'check_violation', CONSTRAINT = 'rule_exception_new';
    END IF;
    -- Lire une exception demande au moins les droits de sa règle.
    SELECT array_agg(DISTINCT p ORDER BY p) INTO NEW.permissions
    FROM unnest(NEW.permissions || (SELECT r.permissions FROM decision.rule r WHERE r.code = NEW.rule_code)) p;
    NEW.opened_at := statement_timestamp();
    RETURN NEW;
  END IF;
  IF OLD.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'Exception finie' USING ERRCODE = 'check_violation', CONSTRAINT = 'rule_exception_ended';
  END IF;
  NEW.ended_at := CASE WHEN NEW.end_reason IS NOT NULL THEN statement_timestamp() END;
  RETURN NEW;
END
$$;
CREATE TRIGGER rule_exception_guard BEFORE INSERT OR UPDATE ON decision.rule_exception FOR EACH ROW
  EXECUTE FUNCTION decision.guard_exception();

-- Garde chaque jugement qui change quelque chose, et tient l'alerte ouverte au courant : le fait a cessé, il revient, ou
-- plus personne ne le vérifie, ce qui ne dit pas qu'il a cessé.
CREATE FUNCTION decision.follow_exception() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' OR (NEW.facts, NEW.rule_version, NEW.end_reason) IS DISTINCT FROM (OLD.facts, OLD.rule_version, OLD.end_reason) THEN
    INSERT INTO decision.rule_evaluation (tenant_id, exception_id, rule_code, rule_version, result, facts)
    VALUES (NEW.tenant_id, NEW.id, NEW.rule_code, NEW.rule_version, coalesce(NEW.end_reason, 'FAIL'), NEW.facts);
  END IF;
  IF TG_OP = 'INSERT' THEN
    UPDATE decision.alert SET exception_id = NEW.id, cleared_at = NULL, changed_by = NULL
    WHERE tenant_id = NEW.tenant_id AND rule_code = NEW.rule_code AND record_type = NEW.record_type
      AND record_id = NEW.record_id AND period_key = NEW.period_key AND status <> 'CLOSED';
  ELSIF NEW.end_reason = 'PASS' THEN
    UPDATE decision.alert SET cleared_at = NEW.ended_at, changed_by = NULL
    WHERE tenant_id = NEW.tenant_id AND exception_id = NEW.id AND status <> 'CLOSED';
  ELSIF NEW.end_reason = 'NO_LONGER_CHECKED' THEN
    INSERT INTO decision.alert_event (tenant_id, alert_id, kind)
    SELECT a.tenant_id, a.id, 'UNCHECKED' FROM decision.alert a
    WHERE a.tenant_id = NEW.tenant_id AND a.exception_id = NEW.id AND a.status <> 'CLOSED';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER rule_exception_follow AFTER INSERT OR UPDATE ON decision.rule_exception FOR EACH ROW
  EXECUTE FUNCTION decision.follow_exception();

-- ————— L'alerte, tenue par la base —————

-- Le temps travaillé entre deux instants, au calendrier du client : ses jours de repos ne comptent pas.
CREATE FUNCTION decision.worked_time(p_tenant uuid, p_from timestamptz, p_to timestamptz) RETURNS interval
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(sum(least(d.day + interval '1 day', w.until) - greatest(d.day, w.since)), interval '0')
  FROM (
    SELECT p_from AT TIME ZONE t.timezone AS since, p_to AT TIME ZONE t.timezone AS until,
      (SELECT p.rest_days FROM decision.alert_policy p WHERE p.tenant_id = p_tenant ORDER BY p.created_at DESC, p.id DESC LIMIT 1) AS rest
    FROM iam.tenant t WHERE t.tenant_id = p_tenant AND p_from < p_to
  ) w
  CROSS JOIN LATERAL generate_series(date_trunc('day', w.since), w.until, interval '1 day') AS d(day)
  WHERE d.day < w.until AND NOT coalesce(extract(isodow FROM d.day)::smallint = ANY (w.rest), false)
$$;

-- L'instant où ce temps travaillé sera écoulé. Commencé un jour de repos, le compte part du premier jour travaillé.
CREATE FUNCTION decision.after_worked_time(p_tenant uuid, p_from timestamptz, p_time interval) RETURNS timestamptz
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  zone text;
  rest smallint[];
  moment timestamp;
  day_end timestamp;
  remaining interval := p_time;
BEGIN
  SELECT t.timezone INTO zone FROM iam.tenant t WHERE t.tenant_id = p_tenant;
  SELECT p.rest_days INTO rest FROM decision.alert_policy p
  WHERE p.tenant_id = p_tenant ORDER BY p.created_at DESC, p.id DESC LIMIT 1;
  moment := p_from AT TIME ZONE zone;
  WHILE remaining > interval '0' LOOP
    day_end := date_trunc('day', moment) + interval '1 day';
    IF NOT coalesce(extract(isodow FROM moment)::smallint = ANY (rest), false) THEN
      IF moment + remaining <= day_end THEN
        RETURN (moment + remaining) AT TIME ZONE zone;
      END IF;
      remaining := remaining - (day_end - moment);
    END IF;
    moment := day_end;
  END LOOP;
  RETURN moment AT TIME ZONE zone;
END
$$;

-- Quand il faut avoir agi. Rien sans délais confirmés, ni pour une information.
CREATE FUNCTION decision.alert_deadline(p_tenant uuid, p_severity text, p_from timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE p_severity
    WHEN 'CRITICAL' THEN p_from + make_interval(hours => p.critical_hours)
    WHEN 'HIGH' THEN decision.after_worked_time(p_tenant, p_from, make_interval(days => p.high_days))
    WHEN 'MEDIUM' THEN decision.after_worked_time(p_tenant, p_from, make_interval(days => p.medium_days)) END
  FROM decision.alert_policy p WHERE p.tenant_id = p_tenant ORDER BY p.created_at DESC, p.id DESC LIMIT 1
$$;

-- L'alerte porte-t-elle sur ce que vise un dossier ? Un sujet qui n'est ni un actif ni un contrat se décide sur son lieu.
CREATE FUNCTION decision.alert_concerns(a decision.alert, p_asset uuid, p_contract uuid, p_node uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN p_asset IS NOT NULL THEN EXISTS (SELECT FROM assets.asset s
      WHERE s.tenant_id = a.tenant_id AND s.id = p_asset AND s.entity_id = a.entity_id)
    WHEN p_contract IS NOT NULL THEN EXISTS (SELECT FROM commercial.contract k
      WHERE k.tenant_id = a.tenant_id AND k.id = p_contract AND k.entity_id = a.entity_id)
    ELSE p_node = coalesce(a.org_node_id, (SELECT e.org_node_id FROM org.operational_entity e
      WHERE e.tenant_id = a.tenant_id AND e.id = a.entity_id))
  END
$$;

-- Ce qu'un dossier garde d'une alerte : le fait, la règle et sa version, la vérification. Aucun nom de personne.
CREATE FUNCTION decision.alert_facts(a decision.alert) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'number', a.number, 'ruleCode', a.rule_code, 'ruleVersion', a.rule_version, 'domain', a.domain, 'severity', a.severity,
    'recordType', a.record_type, 'recordId', a.record_id, 'label', a.label, 'statement', a.statement,
    'facts', coalesce((SELECT x.facts FROM decision.rule_exception x
      WHERE x.tenant_id = a.tenant_id AND x.id = a.exception_id), a.facts),
    'windowFrom', to_char(a.window_from, 'YYYY-MM-DD'), 'windowTo', to_char(a.window_to, 'YYYY-MM-DD'),
    'raisedAt', decision.utc_text(a.raised_at), 'clearedAt', decision.utc_text(a.cleared_at),
    'uncheckedAt', (SELECT decision.utc_text(x.ended_at) FROM decision.rule_exception x
      WHERE x.tenant_id = a.tenant_id AND x.id = a.exception_id AND x.end_reason = 'NO_LONGER_CHECKED'),
    'recurrences', a.recurrences, 'status', a.status, 'verdict', a.verdict, 'outcome', a.outcome)
$$;
GRANT EXECUTE ON FUNCTION decision.worked_time(uuid, timestamptz, timestamptz),
  decision.after_worked_time(uuid, timestamptz, interval), decision.alert_deadline(uuid, text, timestamptz), decision.alert_concerns(decision.alert, uuid, uuid, uuid),
  decision.alert_facts(decision.alert) TO nt_app, nt_worker;

CREATE FUNCTION decision.guard_alert() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  now timestamptz := statement_timestamp();
  catalogue record;
  source record;
  setting record;
  today date;
  step text;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_support';
  END IF;
  IF NEW.owner_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.owner_id IS DISTINCT FROM OLD.owner_id) THEN
    -- Écrit par une personne, un départ simultané attend, ou se voit. Le moteur ne verrouille pas les membres : son
    -- prochain passage retire l'alerte à celui qui vient de partir.
    IF kind IS NOT NULL THEN
      PERFORM FROM iam.tenant_membership m WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.owner_id FOR SHARE;
    END IF;
    PERFORM FROM iam.tenant_membership m
    WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.owner_id AND m.status <> 'ACTIVE';
    IF FOUND THEN
      RAISE EXCEPTION 'Responsable parti' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_owner';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT r.source, r.raises, (SELECT max(v.version) FROM decision.rule_version v WHERE v.rule_code = r.code) AS version
    INTO catalogue FROM decision.rule r WHERE r.code = NEW.rule_code;
    IF (catalogue.source = 'PERSON') IS DISTINCT FROM (NEW.raised_by IS NOT NULL) OR (actor IS NOT NULL AND NEW.raised_by IS DISTINCT FROM actor) THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_actor';
    END IF;
    NEW.rule_version := catalogue.version;
    NEW.facts := '{}';
    IF NEW.raised_by IS NULL THEN
      SELECT x.rule_code, x.rule_version, x.record_type, x.record_id, x.period_key, x.entity_id, x.org_node_id, x.label,
        x.permissions, x.facts, x.window_from, x.window_to, x.ended_at, r.domain
      INTO source FROM decision.rule_exception x JOIN decision.rule r ON r.code = x.rule_code
      WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.exception_id FOR SHARE OF x;
      SELECT s.mode, s.severity, s.escalation_id INTO setting FROM decision.rule_setting s
      WHERE s.tenant_id = NEW.tenant_id AND s.rule_code = NEW.rule_code ORDER BY s.created_at DESC, s.id DESC LIMIT 1;
      -- ARB-57 : aucune alerte pour une règle que le client n'a pas activée.
      IF setting.mode IS DISTINCT FROM 'ACTIVE' OR NOT catalogue.raises THEN
        RAISE EXCEPTION 'Règle en observation' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_observation';
      END IF;
      IF source.rule_code IS DISTINCT FROM NEW.rule_code OR source.ended_at IS NOT NULL THEN
        RAISE EXCEPTION 'Exception absente ou finie' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_exception';
      END IF;
      NEW.rule_version := source.rule_version;
      NEW.record_type := source.record_type;
      NEW.record_id := source.record_id;
      NEW.period_key := source.period_key;
      NEW.entity_id := source.entity_id;
      NEW.org_node_id := source.org_node_id;
      NEW.label := source.label;
      NEW.permissions := source.permissions;
      NEW.facts := source.facts;
      NEW.window_from := source.window_from;
      NEW.window_to := source.window_to;
      NEW.domain := source.domain;
      NEW.severity := setting.severity;
      NEW.escalation_id := setting.escalation_id;
    ELSE
      SELECT (now AT TIME ZONE t.timezone)::date INTO today FROM iam.tenant t WHERE t.tenant_id = NEW.tenant_id;
      IF NEW.window_from > today THEN
        RAISE EXCEPTION 'Constat dans le futur' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_future';
      END IF;
      -- Les droits de la fiche du sujet : un constat sur un contrat ne se lit pas sans droit sur les contrats.
      NEW.permissions := CASE
        WHEN EXISTS (SELECT FROM commercial.contract k WHERE k.tenant_id = NEW.tenant_id AND k.entity_id = NEW.entity_id)
          THEN ARRAY['contract.read']
        WHEN EXISTS (SELECT FROM assets.asset s WHERE s.tenant_id = NEW.tenant_id AND s.entity_id = NEW.entity_id)
          THEN ARRAY['asset.read']
        ELSE ARRAY[]::text[] END;
    END IF;
    NEW.changed_by := NEW.raised_by;
    NEW.raised_at := now;
    NEW.due_at := decision.alert_deadline(NEW.tenant_id, NEW.severity, now);
    -- Les alertes d'un même client passent l'une après l'autre : ni numéro en double, ni rapprochement manqué.
    PERFORM pg_advisory_xact_lock(hashtextextended('decision.alert:' || NEW.tenant_id::text, 0));
    SELECT coalesce(max(a.number), 0) + 1 INTO NEW.number FROM decision.alert a WHERE a.tenant_id = NEW.tenant_id;
    RETURN NEW;
  END IF;

  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'CLOSED' THEN
    RAISE EXCEPTION 'Alerte fermée' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_closed';
  END IF;
  -- Sans personne dans la session, c'est le moteur : il ne signe au nom de personne.
  IF NEW.changed_by IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_actor';
  END IF;
  -- Le moteur suit les faits et l'heure ; il ne juge rien, ne reporte rien et ne ferme rien. Une personne, l'inverse.
  IF NEW.changed_by IS NULL THEN
    IF (NEW.verdict, NEW.verified_by, NEW.outcome) IS DISTINCT FROM (OLD.verdict, OLD.verified_by, OLD.outcome)
      OR (NEW.owner_id IS NOT NULL AND NEW.owner_id IS DISTINCT FROM OLD.owner_id)
      OR (NEW.status <> OLD.status AND (OLD.status <> 'SNOOZED' OR NEW.status <> 'ACKNOWLEDGED' OR OLD.snoozed_until > now)) THEN
      RAISE EXCEPTION 'Geste réservé à une personne' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_engine';
    END IF;
  ELSIF (NEW.exception_id, NEW.cleared_at, NEW.escalated_at) IS DISTINCT FROM (OLD.exception_id, OLD.cleared_at, OLD.escalated_at) THEN
    RAISE EXCEPTION 'Geste réservé au moteur' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_person';
  END IF;

  IF NEW.exception_id IS DISTINCT FROM OLD.exception_id THEN
    PERFORM FROM decision.rule_exception x
    WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.exception_id AND x.ended_at IS NULL
      AND (x.rule_code, x.record_type, x.record_id, x.period_key) = (OLD.rule_code, OLD.record_type, OLD.record_id, OLD.period_key);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Exception d''un autre fait' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_exception';
    END IF;
    -- Seul un fait qui avait cessé revient ; sinon, il est seulement vérifié de nouveau.
    IF OLD.cleared_at IS NOT NULL THEN
      NEW.recurrences := OLD.recurrences + 1;
    END IF;
    INSERT INTO decision.alert_event (tenant_id, alert_id, kind)
    VALUES (NEW.tenant_id, NEW.id, CASE WHEN OLD.cleared_at IS NOT NULL THEN 'RETURNED' ELSE 'RECHECKED' END);
  ELSIF NEW.cleared_at IS DISTINCT FROM OLD.cleared_at THEN
    IF NOT EXISTS (SELECT FROM decision.rule_exception x
      WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.exception_id AND x.ended_at = NEW.cleared_at AND x.end_reason = 'PASS') THEN
      RAISE EXCEPTION 'Le fait n''a pas cessé' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_cleared';
    END IF;
    INSERT INTO decision.alert_event (tenant_id, alert_id, kind) VALUES (NEW.tenant_id, NEW.id, 'CLEARED');
  END IF;

  -- Levée avant que le client ne confirme ses délais : l'échéance compte à partir d'aujourd'hui, une seule fois.
  IF NEW.due_at IS DISTINCT FROM OLD.due_at THEN
    NEW.due_at := decision.alert_deadline(NEW.tenant_id, NEW.severity, now);
    IF OLD.due_at IS NOT NULL OR OLD.status = 'SNOOZED' OR NEW.due_at IS NULL THEN
      RAISE EXCEPTION 'Échéance déjà fixée ou sans délai' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_schedule';
    END IF;
    INSERT INTO decision.alert_event (tenant_id, alert_id, kind, until) VALUES (NEW.tenant_id, NEW.id, 'SCHEDULED', NEW.due_at);
  END IF;

  -- Le moteur ne change la personne à prévenir que pour dire, à l'échéance, que celle qui était choisie ne peut plus la lire.
  IF NEW.escalation_id IS DISTINCT FROM OLD.escalation_id AND (NEW.escalation_id IS NOT NULL OR NEW.escalated_at IS NULL OR OLD.escalated_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Personne à prévenir changée' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_escalation';
  END IF;
  IF NEW.escalated_at IS DISTINCT FROM OLD.escalated_at THEN
    -- À l'échéance, jamais avant, et une seule fois.
    IF OLD.escalated_at IS NOT NULL OR OLD.status = 'SNOOZED' OR OLD.due_at IS NULL OR OLD.due_at > now THEN
      RAISE EXCEPTION 'Délai non passé' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_escalation';
    END IF;
    NEW.escalated_at := now;
    INSERT INTO decision.alert_event (tenant_id, alert_id, kind, owner_id) VALUES (NEW.tenant_id, NEW.id, 'ESCALATED', NEW.escalation_id);
  END IF;

  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    INSERT INTO decision.alert_event (tenant_id, alert_id, kind, actor_id, owner_id)
    VALUES (NEW.tenant_id, NEW.id, CASE WHEN NEW.owner_id IS NULL THEN 'UNASSIGNED' ELSE 'ASSIGNED' END, NEW.changed_by, NEW.owner_id);
  END IF;

  -- Une seconde personne peut redire le même verdict : le constat est alors vérifié par un autre que son auteur. Déjà
  -- vérifié ainsi, le même verdict ne change plus de vérificateur.
  IF NEW.verdict IS NOT DISTINCT FROM OLD.verdict AND OLD.verified_by IS DISTINCT FROM OLD.raised_by THEN
    NEW.verified_by := OLD.verified_by;
  END IF;
  IF (NEW.verdict, NEW.verified_by) IS DISTINCT FROM (OLD.verdict, OLD.verified_by) THEN
    IF NEW.verdict IS NULL THEN
      RAISE EXCEPTION 'Verdict effacé' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_verdict';
    END IF;
    NEW.verified_by := NEW.changed_by;
    NEW.verified_at := now;
    INSERT INTO decision.alert_event (tenant_id, alert_id, kind, actor_id, verdict, note)
    VALUES (NEW.tenant_id, NEW.id, 'VERIFIED', NEW.changed_by, NEW.verdict, CASE WHEN NEW.status <> 'CLOSED' THEN NEW.note END);
  END IF;

  IF NEW.status <> OLD.status THEN
    step := CASE OLD.status || '>' || NEW.status
      WHEN 'RAISED>ACKNOWLEDGED' THEN 'ACKNOWLEDGED'
      WHEN 'SNOOZED>ACKNOWLEDGED' THEN 'RESUMED'
      WHEN 'RAISED>SNOOZED' THEN 'SNOOZED'
      WHEN 'ACKNOWLEDGED>SNOOZED' THEN 'SNOOZED'
      WHEN 'RAISED>CLOSED' THEN 'CLOSED'
      WHEN 'ACKNOWLEDGED>CLOSED' THEN 'CLOSED'
      WHEN 'SNOOZED>CLOSED' THEN 'CLOSED' END;
    IF step IS NULL THEN
      RAISE EXCEPTION 'Changement d''état refusé' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_transition';
    END IF;
    IF NEW.status = 'SNOOZED' THEN
      IF NEW.snoozed_until IS NULL OR NEW.snoozed_until <= now OR NEW.snoozed_until > now + interval '90 days' THEN
        RAISE EXCEPTION 'Date de report refusée' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_snooze_date';
      END IF;
      -- Une alerte critique se reporte une fois, d'un délai au plus.
      IF NEW.severity = 'CRITICAL' AND (OLD.snooze_count > 0
        OR NEW.snoozed_until > coalesce(decision.alert_deadline(NEW.tenant_id, 'CRITICAL', now), now)) THEN
        RAISE EXCEPTION 'Alerte critique trop reportée' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_snooze_critical';
      END IF;
      NEW.snooze_count := OLD.snooze_count + 1;
      -- Le délai s'arrête pendant le report ; déjà passé, il reprend à la fin du report.
      NEW.due_at := CASE
        WHEN OLD.due_at IS NULL THEN NULL
        WHEN NEW.severity = 'CRITICAL' THEN greatest(OLD.due_at, now) + (NEW.snoozed_until - now)
        ELSE decision.after_worked_time(NEW.tenant_id, NEW.snoozed_until, decision.worked_time(NEW.tenant_id, now, OLD.due_at)) END;
    ELSE
      -- Reprise avant la date : le délai rend le temps qui n'a pas été pris.
      IF OLD.status = 'SNOOZED' AND OLD.snoozed_until > now THEN
        NEW.due_at := CASE
          WHEN OLD.due_at IS NULL THEN NULL
          WHEN NEW.severity = 'CRITICAL' THEN OLD.due_at - (OLD.snoozed_until - now)
          ELSE decision.after_worked_time(NEW.tenant_id, now, decision.worked_time(NEW.tenant_id, OLD.snoozed_until, OLD.due_at)) END;
      END IF;
      NEW.snoozed_until := NULL;
    END IF;
    IF NEW.status = 'CLOSED' THEN
      NEW.closed_at := now;
    END IF;
    INSERT INTO decision.alert_event (tenant_id, alert_id, kind, actor_id, note, until, verdict, outcome)
    VALUES (NEW.tenant_id, NEW.id, step, NEW.changed_by, NEW.note, NEW.snoozed_until,
      CASE WHEN step = 'CLOSED' THEN NEW.verdict END, NEW.outcome);
  ELSIF NEW.snoozed_until IS DISTINCT FROM OLD.snoozed_until THEN
    RAISE EXCEPTION 'Report changé sans reprise' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_transition';
  END IF;
  NEW.note := NULL;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;
CREATE TRIGGER alert_guard BEFORE INSERT OR UPDATE ON decision.alert FOR EACH ROW EXECUTE FUNCTION decision.guard_alert();

CREATE FUNCTION decision.follow_alert() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  place uuid := coalesce(NEW.org_node_id, (SELECT e.org_node_id FROM org.operational_entity e
    WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.entity_id));
BEGIN
  INSERT INTO decision.alert_event (tenant_id, alert_id, kind, actor_id, owner_id)
  VALUES (NEW.tenant_id, NEW.id, 'RAISED', NEW.raised_by, NEW.owner_id);
  INSERT INTO decision.alert_link (tenant_id, alert_id, related_id, reason)
  SELECT NEW.tenant_id, NEW.id, a.id, CASE WHEN x.same_subject THEN 'SAME_SUBJECT' ELSE 'SAME_PLACE' END
  FROM decision.alert a
  LEFT JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
  CROSS JOIN LATERAL (
    SELECT a.entity_id IS NOT DISTINCT FROM NEW.entity_id AND a.org_node_id IS NOT DISTINCT FROM NEW.org_node_id AS same_subject,
      coalesce(a.org_node_id, e.org_node_id) = place AS same_place
  ) x
  WHERE a.tenant_id = NEW.tenant_id AND a.id <> NEW.id AND a.status <> 'CLOSED'
    AND daterange(a.window_from, a.window_to, '[]') && daterange(NEW.window_from, NEW.window_to, '[]')
    AND (x.same_subject OR (x.same_place AND (a.domain <> NEW.domain OR a.org_node_id IS NOT NULL OR NEW.org_node_id IS NOT NULL)));
  RETURN NULL;
END
$$;
CREATE TRIGGER alert_follow AFTER INSERT ON decision.alert FOR EACH ROW EXECUTE FUNCTION decision.follow_alert();

-- Les clients actifs, pour le passage régulier du moteur. Identifiants seulement.
CREATE FUNCTION decision.tenants_to_watch() RETURNS TABLE (tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT t.tenant_id FROM iam.tenant t WHERE t.status = 'ACTIVE' ORDER BY 1
$$;
GRANT EXECUTE ON FUNCTION decision.tenants_to_watch() TO nt_worker;
GRANT CREATE ON SCHEMA decision TO nt_definer;
ALTER FUNCTION decision.tenants_to_watch() OWNER TO nt_definer;
REVOKE CREATE ON SCHEMA decision FROM nt_definer;

-- ————— « Décider » : un dossier ouvert depuis une alerte —————

ALTER TABLE decision.control_case
  ADD COLUMN origin_alert_id uuid,
  ADD CONSTRAINT control_case_alert_fkey FOREIGN KEY (tenant_id, origin_alert_id) REFERENCES decision.alert (tenant_id, id);
CREATE UNIQUE INDEX control_case_alert_open_key ON decision.control_case (tenant_id, origin_alert_id)
  WHERE status IN ('OPEN', 'PREPARED', 'ABSTAINED');
GRANT INSERT (origin_alert_id) ON decision.control_case TO nt_app;

ALTER TABLE decision.case_item ADD COLUMN alert_id uuid;
ALTER TABLE decision.case_item
  DROP CONSTRAINT case_item_kind_check,
  ADD CONSTRAINT case_item_kind_check CHECK (kind IN ('DEFECT', 'DOWNTIME', 'STATEMENT', 'CONTRACT', 'INDICATOR', 'ALERT')),
  DROP CONSTRAINT case_item_source_asset,
  ADD CONSTRAINT case_item_source_asset CHECK (asset_id IS NOT NULL OR kind IN ('STATEMENT', 'CONTRACT', 'INDICATOR', 'ALERT')),
  DROP CONSTRAINT case_item_one_source,
  ADD CONSTRAINT case_item_one_source CHECK (
    (kind = 'DEFECT') = (defect_id IS NOT NULL) AND (kind = 'DOWNTIME') = (downtime_id IS NOT NULL)
    AND (kind = 'STATEMENT') = (statement IS NOT NULL) AND (kind = 'CONTRACT') = (contract_id IS NOT NULL)
    AND (kind = 'INDICATOR') = (kpi_result_id IS NOT NULL) AND (kind = 'ALERT') = (alert_id IS NOT NULL)
  ),
  ADD CONSTRAINT case_item_alert_fkey FOREIGN KEY (tenant_id, alert_id) REFERENCES decision.alert (tenant_id, id),
  ADD CONSTRAINT case_item_alert_key UNIQUE (tenant_id, case_id, alert_id, source_version);
GRANT INSERT (alert_id) ON decision.case_item TO nt_app;

-- Les cinq fonctions qui suivent sont celles des migrations 20261223180000 et 20261224100000, plus la part de l'alerte et
-- des causes possibles. Une décision déjà prise garde la forme de ses données d'entrée.
CREATE OR REPLACE FUNCTION decision.case_inputs(p_tenant uuid, p_case uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'format', 'case_inputs/4',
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
      NEW.opened_by, NEW.opened_at, NEW.owner_id)
    IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.number, OLD.asset_id, OLD.org_node_id, OLD.origin_defect_id, OLD.contract_id, OLD.origin_alert_id, OLD.question,
      OLD.due_at, OLD.opened_by, OLD.opened_at, OLD.owner_id) THEN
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

CREATE OR REPLACE FUNCTION decision.follow_case() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  INSERT INTO decision.case_transition (tenant_id, case_id, from_status, to_status, actor_id)
  VALUES (NEW.tenant_id, NEW.id, NULL, NEW.status, NEW.opened_by);
  IF NEW.origin_defect_id IS NOT NULL THEN
    INSERT INTO decision.case_item (tenant_id, case_id, asset_id, kind, defect_id, added_by)
    VALUES (NEW.tenant_id, NEW.id, NEW.asset_id, 'DEFECT', NEW.origin_defect_id, NEW.opened_by);
  END IF;
  IF NEW.contract_id IS NOT NULL THEN
    INSERT INTO decision.case_item (tenant_id, case_id, kind, contract_id, added_by)
    VALUES (NEW.tenant_id, NEW.id, 'CONTRACT', NEW.contract_id, NEW.opened_by);
  END IF;
  IF NEW.origin_alert_id IS NOT NULL THEN
    INSERT INTO decision.case_item (tenant_id, case_id, asset_id, kind, alert_id, added_by)
    VALUES (NEW.tenant_id, NEW.id, NEW.asset_id, 'ALERT', NEW.origin_alert_id, NEW.opened_by);
  END IF;
  RETURN NULL;
END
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
  ELSIF TG_TABLE_NAME = 'case_item' THEN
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
    ELSIF NEW.alert_id IS NOT NULL THEN
      SELECT a.version, decision.alert_facts(a) AS facts,
        a.verdict IS NOT DISTINCT FROM 'CONFIRMED' AND a.verified_by IS DISTINCT FROM a.raised_by AS confirmed,
        -- Le même sujet que le dossier, ou une alerte que la base a rapprochée de l'alerte d'origine.
        decision.alert_concerns(a, c.asset_id, c.contract_id, c.org_node_id) OR EXISTS (
          SELECT FROM decision.alert_link l WHERE l.tenant_id = a.tenant_id
            AND ((l.alert_id = a.id AND l.related_id = c.origin_alert_id) OR (l.related_id = a.id AND l.alert_id = c.origin_alert_id))
        ) AS concerned
      INTO source FROM decision.alert a JOIN decision.control_case c ON c.tenant_id = a.tenant_id AND c.id = NEW.case_id
      WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.alert_id FOR SHARE OF a;
      IF FOUND THEN
        IF NOT source.concerned THEN
          RAISE EXCEPTION 'Alerte d''un autre sujet' USING ERRCODE = 'check_violation', CONSTRAINT = 'case_item_alert_subject';
        END IF;
        NEW.snapshot := source.facts;
        NEW.source_version := source.version;
        NEW.corroborated := source.confirmed;
      END IF;
    END IF;
  END IF;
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

CREATE TRIGGER case_hypothesis_guard BEFORE INSERT ON decision.case_hypothesis FOR EACH ROW
  EXECUTE FUNCTION decision.guard_case_entry();

-- Le droit d'exécuter le déclencheur d'audit, le temps de le poser (database/README.md). Le registre des exceptions et
-- les passages du moteur n'y sont pas : ils se recalculent, et chaque jugement est déjà gardé en ajout seul.
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON decision.alert_policy
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON decision.rule_setting
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON decision.alert
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row('statement');
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON decision.case_hypothesis
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- migrate:down
