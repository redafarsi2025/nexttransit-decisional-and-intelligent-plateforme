-- migrate:up
-- Anomalies et immobilisations (étape 2, mission 2.3 ; document maître §11.6, §21, annexe D « Anomalie » ;
-- docs/gate-0/01-schema-noyau.md, parties 3.2 et 5). Sans télématique : une personne signale, trie, déclare un
-- arrêt et remet en service. Le rattachement à un ordre de travail et la remise en service signée viennent avec la
-- mission 2.4 ; la disponibilité calculée avec la 2.6.

CREATE SCHEMA maintenance;
GRANT USAGE ON SCHEMA maintenance TO nt_app, nt_worker;

INSERT INTO iam.permission (code) VALUES
  ('defect.report'), ('defect.triage'), ('downtime.declare'), ('downtime.plan'), ('downtime.release');
-- HYPOTHÈSE jusqu'au premier client (O-07), d'après le tableau des rôles du §21. Lire une anomalie ou une
-- immobilisation demande `asset.read` sur le site de l'actif : celui qui suit l'actif suit son état.
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('TENANT_ADMIN', 'defect.report'),
  ('TENANT_ADMIN', 'defect.triage'),
  ('TENANT_ADMIN', 'downtime.declare'),
  ('TENANT_ADMIN', 'downtime.plan'),
  ('TENANT_ADMIN', 'downtime.release'),
  ('FLEET_MANAGER', 'defect.report'),
  ('FLEET_MANAGER', 'downtime.declare'),
  ('FLEET_MANAGER', 'downtime.plan'),
  ('WORKSHOP_MANAGER', 'defect.report'),
  ('WORKSHOP_MANAGER', 'defect.triage'),
  ('WORKSHOP_MANAGER', 'downtime.declare'),
  ('WORKSHOP_MANAGER', 'downtime.plan'),
  ('WORKSHOP_MANAGER', 'downtime.release'),
  ('TECHNICIAN', 'defect.report'),
  ('TECHNICIAN', 'downtime.declare'),
  ('OPERATOR', 'defect.report'),
  ('OPERATOR', 'downtime.declare');

-- Rang d'une gravité : CRITICAL agit aujourd'hui (sécurité, loi, arrêt), LOW n'appelle aucune action (§14.11).
CREATE FUNCTION maintenance.severity_rank(p_severity text) RETURNS integer
LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT CASE p_severity WHEN 'CRITICAL' THEN 4 WHEN 'HIGH' THEN 3 WHEN 'MEDIUM' THEN 2 WHEN 'LOW' THEN 1 END
$$;
GRANT EXECUTE ON FUNCTION maintenance.severity_rank(text) TO nt_app, nt_worker;

-- Anomalie signalée sur un actif. Annexe D (PROPOSÉ) : Signalée → Triée → Rattachée à un ordre → Résolue, ou
-- Rejetée avec motif. La gravité déclarée reste gardée telle quelle ; celle du tri peut changer, jamais par le
-- déclarant à la baisse (M-06).
CREATE TABLE maintenance.defect (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  asset_id uuid NOT NULL,
  reported_severity text NOT NULL CHECK (reported_severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
  severity text NOT NULL CHECK (severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
  -- Système touché, d'un référentiel à venir (étape 3) ; NULL : non précisé.
  system_code text CHECK (system_code ~ '^[A-Z][A-Z0-9_]*$' AND length(system_code) <= 40),
  -- Ce que la personne a vu, dans ses mots : une donnée, pas un texte de l'interface.
  description text NOT NULL CHECK (btrim(description) <> '' AND length(description) <= 2000),
  observed_at timestamptz NOT NULL,
  reported_by uuid NOT NULL,
  reported_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  status text NOT NULL DEFAULT 'REPORTED'
    CHECK (status IN ('REPORTED', 'TRIAGED', 'LINKED', 'RESOLVED', 'REJECTED')),
  triaged_by uuid,
  triaged_at timestamptz,
  rejection_reason text CHECK (btrim(rejection_reason) <> '' AND length(rejection_reason) <= 500),
  -- Motif du changement en cours : la base le range dans l'historique, puis remet la colonne à NULL. Un motif ne
  -- peut donc jamais justifier un changement suivant.
  triage_reason text CHECK (btrim(triage_reason) <> '' AND length(triage_reason) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, asset_id),
  CONSTRAINT defect_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id),
  FOREIGN KEY (tenant_id, reported_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, triaged_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT defect_observed_check CHECK (observed_at <= reported_at),
  CONSTRAINT defect_rejection_check CHECK ((status = 'REJECTED') = (rejection_reason IS NOT NULL)),
  CONSTRAINT defect_triage_check CHECK ((triaged_by IS NULL) = (triaged_at IS NULL)),
  CONSTRAINT defect_triaged_check CHECK (status = 'REPORTED' OR triaged_by IS NOT NULL)
);
CREATE INDEX defect_asset_idx ON maintenance.defect (tenant_id, asset_id, reported_at DESC);
ALTER TABLE maintenance.defect ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance.defect FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON maintenance.defect
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT,
  INSERT (tenant_id, asset_id, reported_severity, severity, system_code, description, observed_at, reported_by),
  UPDATE (severity, status, triaged_by, rejection_reason, triage_reason)
  ON maintenance.defect TO nt_app;
GRANT SELECT ON maintenance.defect TO nt_worker;

-- Historique du tri : chaque changement de gravité ou d'état, avec son auteur et son motif. Ajout seul.
CREATE TABLE maintenance.defect_transition (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  defect_id uuid NOT NULL,
  from_status text NOT NULL,
  to_status text NOT NULL,
  from_severity text NOT NULL,
  to_severity text NOT NULL,
  actor_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT statement_timestamp(),
  reason text CHECK (btrim(reason) <> '' AND length(reason) <= 500),
  UNIQUE (tenant_id, id),
  CONSTRAINT defect_transition_defect_fkey FOREIGN KEY (tenant_id, defect_id)
    REFERENCES maintenance.defect (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES iam.tenant_membership (tenant_id, id),
  -- Baisser une gravité, ou rejeter, se justifie toujours.
  CONSTRAINT defect_transition_justified CHECK (
    reason IS NOT NULL OR (
      maintenance.severity_rank(to_severity) >= maintenance.severity_rank(from_severity) AND to_status <> 'REJECTED'
    )
  )
);
CREATE INDEX defect_transition_defect_idx ON maintenance.defect_transition (tenant_id, defect_id, at);
ALTER TABLE maintenance.defect_transition ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance.defect_transition FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON maintenance.defect_transition
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
-- Écrite seulement par le déclencheur de maintenance.defect, qui s'exécute avec les droits de nt_app.
GRANT SELECT, INSERT (tenant_id, defect_id, from_status, to_status, from_severity, to_severity, actor_id, reason)
  ON maintenance.defect_transition TO nt_app;
GRANT SELECT ON maintenance.defect_transition TO nt_worker;

CREATE FUNCTION maintenance.guard_defect_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Profondeur 1 : une insertion directe. Profondeur 2 : celle du déclencheur de maintenance.defect.
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'Historique écrit par la base seulement'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'defect_transition_direct';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER defect_transition_guard BEFORE INSERT ON maintenance.defect_transition FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_defect_transition();

-- Tenu par la base. À l'insertion : gravité du tri égale à la gravité déclarée, actif ni sorti ni d'un autre
-- client, heure non future. À la modification : chemin de l'annexe D, auteur du tri égal à l'acteur de la
-- transaction quand il est connu (jamais un accès support), déclarant qui ne baisse pas la gravité, motif pour une
-- baisse ou un rejet, état final qui ne change plus. Chaque modification écrit sa ligne d'historique.
CREATE FUNCTION maintenance.guard_defect() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  state text;
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  reason text;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_support';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.severity <> NEW.reported_severity OR NEW.status <> 'REPORTED' OR NEW.triaged_by IS NOT NULL
      OR NEW.triaged_at IS NOT NULL OR NEW.rejection_reason IS NOT NULL OR NEW.triage_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Anomalie triée à sa création' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_new';
    END IF;
    IF actor IS NOT NULL AND NEW.reported_by <> actor THEN
      RAISE EXCEPTION 'Déclarant inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_actor';
    END IF;
    IF NEW.observed_at > statement_timestamp() THEN
      RAISE EXCEPTION 'Anomalie future' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_future';
    END IF;
    SELECT a.lifecycle INTO state FROM assets.asset a
    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.asset_id FOR SHARE;
    IF state = 'RETIRED' THEN
      RAISE EXCEPTION 'Actif sorti' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_asset_retired';
    END IF;
    RETURN NEW;
  END IF;
  -- Une modification qui ne change rien n'est ni un tri ni une étape : rien n'est écrit dans l'historique.
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF OLD.status IN ('REJECTED', 'RESOLVED') THEN
    RAISE EXCEPTION 'Anomalie close' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_closed';
  END IF;
  -- 2.3 : tri et rejet. Rattachement et résolution passent par l'ordre de travail (mission 2.4).
  IF NOT (OLD.status IN ('REPORTED', 'TRIAGED') AND NEW.status IN ('TRIAGED', 'REJECTED'))
    OR (NEW.status = 'REJECTED' AND NEW.severity <> OLD.severity)
    OR (NEW.status <> 'REJECTED' AND NEW.rejection_reason IS NOT NULL) THEN
    RAISE EXCEPTION 'Changement d''état refusé' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_transition';
  END IF;
  IF NEW.triaged_by IS NULL OR (actor IS NOT NULL AND NEW.triaged_by <> actor) THEN
    RAISE EXCEPTION 'Auteur du tri inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_actor';
  END IF;
  IF maintenance.severity_rank(NEW.severity) < maintenance.severity_rank(OLD.severity)
    AND NEW.triaged_by = OLD.reported_by THEN
    RAISE EXCEPTION 'Le déclarant ne baisse pas la gravité'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_reporter_lowers';
  END IF;
  reason := CASE WHEN NEW.status = 'REJECTED' THEN NEW.rejection_reason ELSE NEW.triage_reason END;
  NEW.triage_reason := NULL;
  NEW.triaged_at := statement_timestamp();
  NEW.version := OLD.version + 1;
  -- La contrainte de l'historique refuse une baisse ou un rejet sans motif.
  INSERT INTO maintenance.defect_transition
    (tenant_id, defect_id, from_status, to_status, from_severity, to_severity, actor_id, reason)
  VALUES (NEW.tenant_id, NEW.id, OLD.status, NEW.status, OLD.severity, NEW.severity, NEW.triaged_by, reason);
  RETURN NEW;
END
$$;
CREATE TRIGGER defect_guard BEFORE INSERT OR UPDATE ON maintenance.defect FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_defect();

-- Période d'immobilisation d'un actif (§11.6, ARB-30, FL-01, FL-02). Une déclaration manuelle est datée, avec auteur
-- et motif. Planifiée : créneau d'atelier ou contrôle légal réservé, avec sa fin prévue ; un arrêt planifié qui
-- déborde devient non planifié à partir de cette fin (O-03, HYPOTHÈSE), ce que le calcul de la 2.6 appliquera.
CREATE TABLE maintenance.downtime_event (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  asset_id uuid NOT NULL,
  cause text NOT NULL CHECK (cause IN ('BREAKDOWN', 'WORKSHOP_SLOT', 'LEGAL_INSPECTION')),
  planned boolean NOT NULL GENERATED ALWAYS AS (cause <> 'BREAKDOWN') STORED,
  started_at timestamptz NOT NULL,
  planned_end_at timestamptz,
  ended_at timestamptz,
  -- L'anomalie qui l'a causée, du même actif ; NULL : déclarée seule.
  defect_id uuid,
  note text CHECK (btrim(note) <> '' AND length(note) <= 500),
  declared_by uuid NOT NULL,
  ended_by uuid,
  end_note text CHECK (btrim(end_note) <> '' AND length(end_note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  CONSTRAINT downtime_event_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id),
  CONSTRAINT downtime_event_defect_fkey FOREIGN KEY (tenant_id, defect_id, asset_id)
    REFERENCES maintenance.defect (tenant_id, id, asset_id),
  FOREIGN KEY (tenant_id, declared_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, ended_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT downtime_event_planned_end_check CHECK (planned = (planned_end_at IS NOT NULL)),
  CONSTRAINT downtime_event_planned_order_check CHECK (planned_end_at > started_at),
  CONSTRAINT downtime_event_end_order_check CHECK (ended_at >= started_at),
  CONSTRAINT downtime_event_ended_check CHECK ((ended_at IS NULL) = (ended_by IS NULL)),
  CONSTRAINT downtime_event_end_note_closed CHECK (end_note IS NULL OR ended_at IS NOT NULL),
  -- §11.6 : une déclaration manuelle porte son motif ; celle qui naît d'une anomalie a l'anomalie pour motif.
  CONSTRAINT downtime_event_reason CHECK (defect_id IS NOT NULL OR note IS NOT NULL)
);
-- Une seule période ouverte par actif (partie 5, règle 3).
CREATE UNIQUE INDEX downtime_event_open_key ON maintenance.downtime_event (tenant_id, asset_id) WHERE ended_at IS NULL;
CREATE INDEX downtime_event_asset_idx ON maintenance.downtime_event (tenant_id, asset_id, started_at DESC);
ALTER TABLE maintenance.downtime_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance.downtime_event FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON maintenance.downtime_event
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT,
  INSERT (tenant_id, asset_id, cause, started_at, planned_end_at, defect_id, note, declared_by),
  UPDATE (ended_at, ended_by, end_note)
  ON maintenance.downtime_event TO nt_app;
GRANT SELECT ON maintenance.downtime_event TO nt_worker;

-- Tenu par la base : début et fin jamais futurs ; aucun chevauchement avec une autre période du même actif (les
-- déclarations d'un même actif passent l'une après l'autre) ; actif non sorti ; une période close ne change plus ;
-- celui qui la clôt est l'acteur de la transaction quand il est connu.
CREATE FUNCTION maintenance.guard_downtime() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  state text;
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'downtime_event_support';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.ended_at IS NOT NULL OR NEW.ended_by IS NOT NULL OR NEW.end_note IS NOT NULL THEN
      RAISE EXCEPTION 'Période close à sa création' USING ERRCODE = 'check_violation', CONSTRAINT = 'downtime_event_new';
    END IF;
    IF NEW.started_at > statement_timestamp() THEN
      RAISE EXCEPTION 'Immobilisation future' USING ERRCODE = 'check_violation', CONSTRAINT = 'downtime_event_future';
    END IF;
    IF actor IS NOT NULL AND NEW.declared_by <> actor THEN
      RAISE EXCEPTION 'Déclarant inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'downtime_event_actor';
    END IF;
    SELECT a.lifecycle INTO state FROM assets.asset a
    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.asset_id FOR SHARE;
    IF state = 'RETIRED' THEN
      RAISE EXCEPTION 'Actif sorti' USING ERRCODE = 'check_violation', CONSTRAINT = 'downtime_event_asset_retired';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('maintenance.downtime_event:' || NEW.asset_id::text, 0));
    IF EXISTS (
      SELECT FROM maintenance.downtime_event d
      WHERE d.tenant_id = NEW.tenant_id AND d.asset_id = NEW.asset_id AND d.ended_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Période déjà ouverte' USING ERRCODE = 'check_violation', CONSTRAINT = 'downtime_event_open';
    END IF;
    IF EXISTS (
      SELECT FROM maintenance.downtime_event d
      WHERE d.tenant_id = NEW.tenant_id AND d.asset_id = NEW.asset_id AND d.ended_at > NEW.started_at
    ) THEN
      RAISE EXCEPTION 'Période qui en chevauche une autre'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'downtime_event_overlap';
    END IF;
    RETURN NEW;
  END IF;
  -- Une modification qui ne change rien passe sans effet. `planned`, colonne calculée, est encore vide ici : la
  -- comparaison porte sur la ligne sans elle.
  IF (NEW.ended_at, NEW.ended_by, NEW.end_note, NEW.version, NEW.started_at, NEW.planned_end_at, NEW.cause,
      NEW.asset_id, NEW.defect_id, NEW.note, NEW.declared_by)
    IS NOT DISTINCT FROM (OLD.ended_at, OLD.ended_by, OLD.end_note, OLD.version, OLD.started_at, OLD.planned_end_at,
      OLD.cause, OLD.asset_id, OLD.defect_id, OLD.note, OLD.declared_by) THEN
    RETURN NEW;
  END IF;
  IF OLD.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'Immobilisation close' USING ERRCODE = 'check_violation', CONSTRAINT = 'downtime_event_closed';
  END IF;
  IF NEW.ended_at IS NULL THEN
    RAISE EXCEPTION 'Fin attendue' USING ERRCODE = 'check_violation', CONSTRAINT = 'downtime_event_end_required';
  END IF;
  IF NEW.ended_at > statement_timestamp() THEN
    RAISE EXCEPTION 'Fin future' USING ERRCODE = 'check_violation', CONSTRAINT = 'downtime_event_future';
  END IF;
  IF actor IS NOT NULL AND NEW.ended_by <> actor THEN
    RAISE EXCEPTION 'Auteur de la fin inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'downtime_event_actor';
  END IF;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;
CREATE TRIGGER downtime_event_guard BEFORE INSERT OR UPDATE ON maintenance.downtime_event FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_downtime();

-- Le droit d'exécuter le déclencheur d'audit, le temps de le poser (database/README.md).
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.defect
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.defect_transition
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.downtime_event
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- migrate:down
