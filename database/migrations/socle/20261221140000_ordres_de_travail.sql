-- migrate:up
-- Ordre de travail et remise en service signée (étape 2, mission 2.4 ; document maître §21, §30.9, annexe D
-- « Ordre de travail », M-07, M-10 ; docs/gate-0/01-schema-noyau.md, partie 3.2). Sans télématique : une personne
-- propose l'ordre, depuis une ou plusieurs anomalies triées ou seule ; le chef d'atelier l'approuve ; le technicien
-- saisit son temps, les pièces (ou « aucune pièce nécessaire ») et le constat avec sa cause, puis propose la fin ;
-- une autre personne signe la remise en service, qui clôt l'ordre, résout ses anomalies et termine l'immobilisation.
-- La photo après réparation attend le stockage des fichiers (ADR-009, écart n° 8) ; les coûts, le contrôle de
-- récidive à 30 jours (M-09) et le tableau d'atelier viennent ensuite.

INSERT INTO iam.permission (code) VALUES
  ('work_order.propose'), ('work_order.manage'), ('work_order.execute'), ('work_order.release');
-- HYPOTHÈSE jusqu'au premier client (O-07), d'après le tableau des rôles du §21 : le technicien démarre, saisit et
-- propose la fin ; le chef d'atelier approuve, annule et vérifie ; la remise en service revient au chef d'atelier
-- (O-03). Lire un ordre demande `asset.read` sur le site de l'actif, comme ses anomalies.
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('TENANT_ADMIN', 'work_order.propose'),
  ('TENANT_ADMIN', 'work_order.manage'),
  ('TENANT_ADMIN', 'work_order.execute'),
  ('TENANT_ADMIN', 'work_order.release'),
  ('FLEET_MANAGER', 'work_order.propose'),
  ('WORKSHOP_MANAGER', 'work_order.propose'),
  ('WORKSHOP_MANAGER', 'work_order.manage'),
  ('WORKSHOP_MANAGER', 'work_order.execute'),
  ('WORKSHOP_MANAGER', 'work_order.release'),
  ('TECHNICIAN', 'work_order.propose'),
  ('TECHNICIAN', 'work_order.execute');

-- Annexe D : Proposé → Approuvé → En attente de pièces → En cours → À vérifier → Clos ; Annulé avec motif ; retour
-- en cours, avec motif, si la vérification échoue.
CREATE TABLE maintenance.work_order (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  -- Numéro lisible, unique chez le client, posé par la base.
  number integer NOT NULL CHECK (number > 0),
  asset_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('CORRECTIVE', 'PREVENTIVE')),
  -- Le travail demandé, dans les mots de la personne. Fixe : un diagnostic approuvé ne change pas en silence.
  description text NOT NULL CHECK (btrim(description) <> '' AND length(description) <= 2000),
  status text NOT NULL DEFAULT 'PROPOSED'
    CHECK (status IN ('PROPOSED', 'APPROVED', 'WAITING_PARTS', 'IN_PROGRESS', 'TO_VERIFY', 'CLOSED', 'CANCELLED')),
  proposed_by uuid NOT NULL,
  proposed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  -- Auteur du dernier changement d'état ; à la création, celui qui propose.
  status_by uuid NOT NULL,
  -- Motif du changement en cours : la base le range dans l'historique, puis remet la colonne à NULL.
  status_reason text CHECK (btrim(status_reason) <> '' AND length(status_reason) <= 500),
  -- « Aucune pièce nécessaire » se déclare, avec son motif (M-07).
  no_parts_reason text CHECK (btrim(no_parts_reason) <> '' AND length(no_parts_reason) <= 500),
  no_parts_by uuid,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, asset_id),
  UNIQUE (tenant_id, number),
  CONSTRAINT work_order_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id),
  FOREIGN KEY (tenant_id, proposed_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, status_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, no_parts_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT work_order_no_parts_check CHECK ((no_parts_reason IS NULL) = (no_parts_by IS NULL)),
  CONSTRAINT work_order_closed_at_check CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL))
);
CREATE INDEX work_order_asset_idx ON maintenance.work_order (tenant_id, asset_id, proposed_at DESC);
ALTER TABLE maintenance.work_order ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance.work_order FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON maintenance.work_order
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT,
  INSERT (tenant_id, asset_id, kind, description, proposed_by),
  UPDATE (status, status_by, status_reason, no_parts_reason, no_parts_by)
  ON maintenance.work_order TO nt_app;
GRANT SELECT ON maintenance.work_order TO nt_worker;

-- Historique des états (WorkOrderStatusHistory) : chaque changement, avec son auteur et son motif. Ajout seul.
CREATE TABLE maintenance.work_order_transition (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  work_order_id uuid NOT NULL,
  -- NULL : la création de l'ordre.
  from_status text,
  to_status text NOT NULL,
  actor_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT statement_timestamp(),
  reason text CHECK (btrim(reason) <> '' AND length(reason) <= 500),
  UNIQUE (tenant_id, id),
  CONSTRAINT work_order_transition_work_order_fkey FOREIGN KEY (tenant_id, work_order_id)
    REFERENCES maintenance.work_order (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES iam.tenant_membership (tenant_id, id),
  -- Annuler, ou renvoyer en cours après une vérification, se justifie toujours.
  CONSTRAINT work_order_transition_justified CHECK (
    reason IS NOT NULL OR NOT (to_status = 'CANCELLED' OR (from_status = 'TO_VERIFY' AND to_status = 'IN_PROGRESS'))
  )
);
CREATE INDEX work_order_transition_idx ON maintenance.work_order_transition (tenant_id, work_order_id, at);
ALTER TABLE maintenance.work_order_transition ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance.work_order_transition FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON maintenance.work_order_transition
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
-- Écrite seulement par les déclencheurs de maintenance.work_order, qui s'exécutent avec les droits de nt_app.
GRANT SELECT, INSERT (tenant_id, work_order_id, from_status, to_status, actor_id, reason)
  ON maintenance.work_order_transition TO nt_app;
GRANT SELECT ON maintenance.work_order_transition TO nt_worker;

CREATE FUNCTION maintenance.guard_work_order_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Profondeur 1 : une insertion directe. Au-delà : celle d'un déclencheur de maintenance.work_order.
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'Historique écrit par la base seulement'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'work_order_transition_direct';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER work_order_transition_guard BEFORE INSERT ON maintenance.work_order_transition FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_work_order_transition();

-- Temps passé par une personne sur l'ordre (LabourEntry) : saisi par elle-même. Donnée personnelle. Ajout seul.
CREATE TABLE maintenance.labour_entry (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  work_order_id uuid NOT NULL,
  started_at timestamptz NOT NULL,
  ended_at timestamptz NOT NULL,
  recorded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT labour_entry_work_order_fkey FOREIGN KEY (tenant_id, work_order_id)
    REFERENCES maintenance.work_order (tenant_id, id),
  FOREIGN KEY (tenant_id, recorded_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT labour_entry_order_check CHECK (ended_at > started_at)
);
CREATE INDEX labour_entry_work_order_idx ON maintenance.labour_entry (tenant_id, work_order_id, started_at);

-- Besoin de pièce (PartRequirement), sans module Stocks : approvisionnement manuel, aucun stock créé (§21). Ajout seul.
CREATE TABLE maintenance.part_requirement (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  work_order_id uuid NOT NULL,
  designation text NOT NULL CHECK (btrim(designation) <> '' AND length(designation) <= 200),
  -- Décimale exacte, jamais arrondie.
  quantity numeric(12, 3) NOT NULL CHECK (quantity > 0),
  supplier text CHECK (btrim(supplier) <> '' AND length(supplier) <= 200),
  supply text NOT NULL DEFAULT 'MANUAL' CHECK (supply = 'MANUAL'),
  recorded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT part_requirement_work_order_fkey FOREIGN KEY (tenant_id, work_order_id)
    REFERENCES maintenance.work_order (tenant_id, id),
  FOREIGN KEY (tenant_id, recorded_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX part_requirement_work_order_idx ON maintenance.part_requirement (tenant_id, work_order_id, created_at);

-- Constat de réparation (RepairFinding) : la cause et la confiance qu'on lui donne (ARB-53). Ajout seul.
CREATE TABLE maintenance.repair_finding (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  work_order_id uuid NOT NULL,
  cause text NOT NULL CHECK (btrim(cause) <> '' AND length(cause) <= 2000),
  causal_confidence text NOT NULL CHECK (causal_confidence IN ('UNKNOWN', 'POSSIBLE', 'SUPPORTED', 'CONFIRMED')),
  recorded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT repair_finding_work_order_fkey FOREIGN KEY (tenant_id, work_order_id)
    REFERENCES maintenance.work_order (tenant_id, id),
  FOREIGN KEY (tenant_id, recorded_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX repair_finding_work_order_idx ON maintenance.repair_finding (tenant_id, work_order_id, created_at);

-- Remise en service signée (TechnicalRelease) : une par ordre. Le signataire n'a pas travaillé sur l'ordre (M-10,
-- §30.9), sauf exception motivée, gardée et visible. Ajout seul : la signature ne se reprend pas.
CREATE TABLE maintenance.technical_release (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  work_order_id uuid NOT NULL,
  signed_by uuid NOT NULL,
  signed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  exception_reason text CHECK (btrim(exception_reason) <> '' AND length(exception_reason) <= 500),
  note text CHECK (btrim(note) <> '' AND length(note) <= 500),
  UNIQUE (tenant_id, id),
  CONSTRAINT technical_release_work_order_key UNIQUE (tenant_id, work_order_id),
  CONSTRAINT technical_release_work_order_fkey FOREIGN KEY (tenant_id, work_order_id)
    REFERENCES maintenance.work_order (tenant_id, id),
  FOREIGN KEY (tenant_id, signed_by) REFERENCES iam.tenant_membership (tenant_id, id)
);

DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['labour_entry', 'part_requirement', 'repair_finding', 'technical_release'] LOOP
    EXECUTE format('ALTER TABLE maintenance.%I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE maintenance.%I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON maintenance.%I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, name);
    EXECUTE format('GRANT SELECT ON maintenance.%I TO nt_worker', name);
  END LOOP;
END
$$;
GRANT SELECT, INSERT (tenant_id, work_order_id, started_at, ended_at, recorded_by)
  ON maintenance.labour_entry TO nt_app;
GRANT SELECT, INSERT (tenant_id, work_order_id, designation, quantity, supplier, recorded_by)
  ON maintenance.part_requirement TO nt_app;
GRANT SELECT, INSERT (tenant_id, work_order_id, cause, causal_confidence, recorded_by)
  ON maintenance.repair_finding TO nt_app;
GRANT SELECT, INSERT (tenant_id, work_order_id, signed_by, exception_reason, note)
  ON maintenance.technical_release TO nt_app;

-- Une anomalie rattachée ou résolue nomme son ordre, du même actif.
ALTER TABLE maintenance.defect ADD COLUMN work_order_id uuid;
ALTER TABLE maintenance.defect
  ADD CONSTRAINT defect_work_order_fkey FOREIGN KEY (tenant_id, work_order_id, asset_id)
    REFERENCES maintenance.work_order (tenant_id, id, asset_id),
  ADD CONSTRAINT defect_work_order_check CHECK ((status IN ('LINKED', 'RESOLVED')) = (work_order_id IS NOT NULL));
CREATE INDEX defect_work_order_idx ON maintenance.defect (tenant_id, work_order_id) WHERE work_order_id IS NOT NULL;
GRANT UPDATE (work_order_id) ON maintenance.defect TO nt_app;

-- Éléments qui manquent encore pour clore (M-07) : temps, pièces ou « aucune pièce nécessaire », constat. La photo
-- après réparation s'ajoutera avec le stockage des fichiers.
CREATE FUNCTION maintenance.work_order_missing(p_tenant uuid, p_work_order uuid) RETURNS text[]
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN NOT EXISTS (SELECT FROM maintenance.labour_entry l
      WHERE l.tenant_id = p_tenant AND l.work_order_id = p_work_order) THEN 'LABOUR' END,
    CASE WHEN NOT EXISTS (SELECT FROM maintenance.part_requirement p
      WHERE p.tenant_id = p_tenant AND p.work_order_id = p_work_order)
      AND (SELECT w.no_parts_reason FROM maintenance.work_order w
        WHERE w.tenant_id = p_tenant AND w.id = p_work_order) IS NULL THEN 'PARTS' END,
    CASE WHEN NOT EXISTS (SELECT FROM maintenance.repair_finding f
      WHERE f.tenant_id = p_tenant AND f.work_order_id = p_work_order) THEN 'FINDING' END
  ], NULL)
$$;
GRANT EXECUTE ON FUNCTION maintenance.work_order_missing(uuid, uuid) TO nt_app, nt_worker;

-- Tenu par la base. À l'insertion : état « Proposé », numéro suivant du client, auteur égal à l'acteur de la
-- transaction quand il est connu, actif non sorti, jamais un accès support. À la modification : chemin de l'annexe D,
-- motif pour annuler ou renvoyer en cours, éléments présents pour proposer la fin, clôture seulement par la
-- signature de remise en service, état final figé, « aucune pièce nécessaire » déclaré une fois et sans pièce.
-- Chaque changement d'état écrit sa ligne d'historique.
CREATE FUNCTION maintenance.guard_work_order() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  state text;
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  path text;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'work_order_support';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PROPOSED' OR NEW.closed_at IS NOT NULL OR NEW.no_parts_reason IS NOT NULL
      OR NEW.no_parts_by IS NOT NULL OR NEW.status_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Ordre avancé à sa création' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_order_new';
    END IF;
    IF actor IS NOT NULL AND NEW.proposed_by <> actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_order_actor';
    END IF;
    SELECT a.lifecycle INTO state FROM assets.asset a
    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.asset_id FOR SHARE;
    IF state = 'RETIRED' THEN
      RAISE EXCEPTION 'Actif sorti' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_order_asset_retired';
    END IF;
    NEW.status_by := NEW.proposed_by;
    NEW.proposed_at := statement_timestamp();
    -- Les créations d'un même client passent l'une après l'autre : aucun numéro en double, aucun trou.
    PERFORM pg_advisory_xact_lock(hashtextextended('maintenance.work_order:' || NEW.tenant_id::text, 0));
    SELECT coalesce(max(w.number), 0) + 1 INTO NEW.number FROM maintenance.work_order w
    WHERE w.tenant_id = NEW.tenant_id;
    RETURN NEW;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF OLD.status IN ('CLOSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'Ordre clos' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_order_closed';
  END IF;
  IF (NEW.number, NEW.asset_id, NEW.kind, NEW.description, NEW.proposed_by, NEW.proposed_at, NEW.closed_at)
    IS DISTINCT FROM (OLD.number, OLD.asset_id, OLD.kind, OLD.description, OLD.proposed_by, OLD.proposed_at,
      OLD.closed_at) THEN
    RAISE EXCEPTION 'Ordre réécrit' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_order_fixed';
  END IF;
  IF NEW.status = OLD.status THEN
    -- Seul changement permis sans changer d'état : déclarer « aucune pièce nécessaire », pendant le travail.
    IF OLD.no_parts_reason IS NOT NULL OR NEW.no_parts_reason IS NULL OR NEW.status <> 'IN_PROGRESS'
      OR NEW.status_by IS DISTINCT FROM OLD.status_by OR NEW.status_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Changement refusé' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_order_transition';
    END IF;
    IF actor IS NOT NULL AND NEW.no_parts_by <> actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_order_actor';
    END IF;
    IF EXISTS (SELECT FROM maintenance.part_requirement p WHERE p.tenant_id = NEW.tenant_id AND p.work_order_id = NEW.id)
    THEN
      RAISE EXCEPTION 'Pièces déjà saisies' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_order_parts_exist';
    END IF;
    NEW.version := OLD.version + 1;
    RETURN NEW;
  END IF;
  IF NEW.no_parts_reason IS DISTINCT FROM OLD.no_parts_reason OR NEW.no_parts_by IS DISTINCT FROM OLD.no_parts_by THEN
    RAISE EXCEPTION 'Changement refusé' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_order_transition';
  END IF;
  path := OLD.status || '>' || NEW.status;
  IF path NOT IN (
    'PROPOSED>APPROVED', 'PROPOSED>CANCELLED',
    'APPROVED>WAITING_PARTS', 'APPROVED>IN_PROGRESS', 'APPROVED>CANCELLED',
    'WAITING_PARTS>IN_PROGRESS', 'WAITING_PARTS>CANCELLED',
    'IN_PROGRESS>WAITING_PARTS', 'IN_PROGRESS>TO_VERIFY', 'IN_PROGRESS>CANCELLED',
    'TO_VERIFY>IN_PROGRESS', 'TO_VERIFY>CLOSED'
  ) THEN
    RAISE EXCEPTION 'Changement d''état refusé' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_order_transition';
  END IF;
  IF actor IS NOT NULL AND NEW.status_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_order_actor';
  END IF;
  IF NEW.status IN ('TO_VERIFY', 'CLOSED')
    AND cardinality(maintenance.work_order_missing(NEW.tenant_id, NEW.id)) > 0 THEN
    RAISE EXCEPTION 'Éléments de clôture absents'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'work_order_incomplete';
  END IF;
  IF NEW.status = 'CLOSED' THEN
    -- Clos seulement par la signature : le déclencheur de maintenance.technical_release, jamais directement.
    IF pg_trigger_depth() < 2 OR NOT EXISTS (
      SELECT FROM maintenance.technical_release r WHERE r.tenant_id = NEW.tenant_id AND r.work_order_id = NEW.id
    ) THEN
      RAISE EXCEPTION 'Clôture sans remise en service signée'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'work_order_release_required';
    END IF;
    NEW.closed_at := statement_timestamp();
  END IF;
  -- La contrainte de l'historique refuse une annulation ou un retour en cours sans motif.
  INSERT INTO maintenance.work_order_transition (tenant_id, work_order_id, from_status, to_status, actor_id, reason)
  VALUES (NEW.tenant_id, NEW.id, OLD.status, NEW.status, NEW.status_by, NEW.status_reason);
  NEW.status_reason := NULL;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;
CREATE TRIGGER work_order_guard BEFORE INSERT OR UPDATE ON maintenance.work_order FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_work_order();

-- Après l'écriture : la création entre dans l'historique ; la clôture résout les anomalies rattachées et termine
-- l'immobilisation ouverte de l'actif, à l'heure de la signature, si aucun autre ordre de l'actif n'est ouvert ;
-- l'annulation rend ses anomalies au tri, pour un autre ordre.
CREATE FUNCTION maintenance.follow_work_order() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  release record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO maintenance.work_order_transition (tenant_id, work_order_id, from_status, to_status, actor_id)
    VALUES (NEW.tenant_id, NEW.id, NULL, NEW.status, NEW.proposed_by);
    RETURN NULL;
  END IF;
  IF NEW.status = OLD.status THEN
    RETURN NULL;
  END IF;
  IF NEW.status = 'CLOSED' THEN
    UPDATE maintenance.defect SET status = 'RESOLVED'
    WHERE tenant_id = NEW.tenant_id AND work_order_id = NEW.id AND status = 'LINKED';
    SELECT r.signed_by, r.signed_at INTO release FROM maintenance.technical_release r
    WHERE r.tenant_id = NEW.tenant_id AND r.work_order_id = NEW.id;
    IF NOT EXISTS (
      SELECT FROM maintenance.work_order w
      WHERE w.tenant_id = NEW.tenant_id AND w.asset_id = NEW.asset_id AND w.id <> NEW.id
        AND w.status NOT IN ('CLOSED', 'CANCELLED')
    ) THEN
      UPDATE maintenance.downtime_event SET ended_at = release.signed_at, ended_by = release.signed_by
      WHERE tenant_id = NEW.tenant_id AND asset_id = NEW.asset_id AND ended_at IS NULL;
    END IF;
  ELSIF NEW.status = 'CANCELLED' THEN
    UPDATE maintenance.defect SET status = 'TRIAGED', work_order_id = NULL
    WHERE tenant_id = NEW.tenant_id AND work_order_id = NEW.id AND status = 'LINKED';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER work_order_follow AFTER INSERT OR UPDATE ON maintenance.work_order FOR EACH ROW
  EXECUTE FUNCTION maintenance.follow_work_order();

-- Temps, pièce, constat : jamais par un accès support ; auteur égal à l'acteur quand il est connu ; ordre dans un
-- état qui les accepte, verrouillé contre un changement d'état simultané. Temps passé, jamais futur.
CREATE FUNCTION maintenance.guard_work_entry() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  found record;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_entry_support';
  END IF;
  IF actor IS NOT NULL AND NEW.recorded_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_entry_actor';
  END IF;
  SELECT w.status, w.no_parts_reason INTO found FROM maintenance.work_order w
  WHERE w.tenant_id = NEW.tenant_id AND w.id = NEW.work_order_id FOR SHARE;
  -- Ordre absent : la clé étrangère refusera.
  IF found IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'part_requirement' THEN
    IF found.status NOT IN ('APPROVED', 'WAITING_PARTS', 'IN_PROGRESS') THEN
      RAISE EXCEPTION 'Ordre fermé à la saisie' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_entry_status';
    END IF;
    IF found.no_parts_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Aucune pièce nécessaire, déjà déclaré'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'work_entry_no_parts';
    END IF;
  ELSIF found.status NOT IN ('IN_PROGRESS', 'WAITING_PARTS') THEN
    RAISE EXCEPTION 'Ordre fermé à la saisie' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_entry_status';
  END IF;
  -- Imbriqué : PL/pgSQL ne lit `ended_at` que pour la table qui l'a.
  IF TG_TABLE_NAME = 'labour_entry' THEN
    IF NEW.ended_at > statement_timestamp() THEN
      RAISE EXCEPTION 'Temps futur' USING ERRCODE = 'check_violation', CONSTRAINT = 'work_entry_future';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER labour_entry_guard BEFORE INSERT ON maintenance.labour_entry FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_work_entry();
CREATE TRIGGER part_requirement_guard BEFORE INSERT ON maintenance.part_requirement FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_work_entry();
CREATE TRIGGER repair_finding_guard BEFORE INSERT ON maintenance.repair_finding FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_work_entry();

-- La signature : jamais par un accès support ; signataire égal à l'acteur quand il est connu ; ordre « À vérifier »,
-- verrouillé ; un signataire qui a saisi du temps sur l'ordre donne un motif d'exception (§30.9), et une exception
-- sans raison d'être est refusée. Puis l'ordre passe à « Clos ».
CREATE FUNCTION maintenance.guard_release() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  state text;
  worked boolean;
BEGIN
  IF TG_OP = 'INSERT' AND TG_WHEN = 'AFTER' THEN
    UPDATE maintenance.work_order SET status = 'CLOSED', status_by = NEW.signed_by
    WHERE tenant_id = NEW.tenant_id AND id = NEW.work_order_id;
    RETURN NULL;
  END IF;
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'technical_release_support';
  END IF;
  IF actor IS NOT NULL AND NEW.signed_by <> actor THEN
    RAISE EXCEPTION 'Signataire inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'technical_release_actor';
  END IF;
  SELECT w.status INTO state FROM maintenance.work_order w
  WHERE w.tenant_id = NEW.tenant_id AND w.id = NEW.work_order_id FOR NO KEY UPDATE;
  -- Ordre absent : la clé étrangère refusera.
  IF state IS NULL THEN
    RETURN NEW;
  END IF;
  IF state <> 'TO_VERIFY' THEN
    RAISE EXCEPTION 'Ordre non prêt à vérifier'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'technical_release_status';
  END IF;
  NEW.signed_at := statement_timestamp();
  worked := EXISTS (
    SELECT FROM maintenance.labour_entry l
    WHERE l.tenant_id = NEW.tenant_id AND l.work_order_id = NEW.work_order_id AND l.recorded_by = NEW.signed_by
  );
  IF worked AND NEW.exception_reason IS NULL THEN
    RAISE EXCEPTION 'Le technicien ne signe pas sa propre remise en service'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'technical_release_own_work';
  END IF;
  IF NOT worked AND NEW.exception_reason IS NOT NULL THEN
    RAISE EXCEPTION 'Exception sans raison d''être'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'technical_release_needless_exception';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER technical_release_guard BEFORE INSERT ON maintenance.technical_release FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_release();
CREATE TRIGGER technical_release_close AFTER INSERT ON maintenance.technical_release FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_release();

-- L'anomalie suit son ordre : Triée → Rattachée à un ordre ouvert ; Rattachée → Résolue quand l'ordre est clos ;
-- Rattachée → Triée quand l'ordre est annulé. Le reste des règles de la mission 2.3 ne change pas.
CREATE OR REPLACE FUNCTION maintenance.guard_defect() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  state text;
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  reason text;
  order_status text;
  order_actor uuid;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_support';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.severity <> NEW.reported_severity OR NEW.status <> 'REPORTED' OR NEW.triaged_by IS NOT NULL
      OR NEW.triaged_at IS NOT NULL OR NEW.rejection_reason IS NOT NULL OR NEW.triage_reason IS NOT NULL
      OR NEW.work_order_id IS NOT NULL THEN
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
  IF NEW.status IN ('LINKED', 'RESOLVED') OR OLD.status = 'LINKED' THEN
    -- Le chemin de l'ordre de travail : ni gravité, ni tri, ni rejet ne changent en même temps.
    IF NEW.severity <> OLD.severity OR NEW.triaged_by IS DISTINCT FROM OLD.triaged_by
      OR NEW.rejection_reason IS NOT NULL OR NEW.triage_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Changement d''état refusé' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_transition';
    END IF;
    SELECT w.status, w.status_by INTO order_status, order_actor FROM maintenance.work_order w
    WHERE w.tenant_id = NEW.tenant_id AND w.id = coalesce(NEW.work_order_id, OLD.work_order_id);
    -- Ordre absent chez ce client : la clé étrangère refusera.
    IF order_status IS NULL THEN
      RETURN NEW;
    END IF;
    IF NOT (
      (OLD.status = 'TRIAGED' AND NEW.status = 'LINKED' AND order_status NOT IN ('CLOSED', 'CANCELLED'))
      OR (OLD.status = 'LINKED' AND NEW.status = 'RESOLVED' AND NEW.work_order_id = OLD.work_order_id
        AND order_status = 'CLOSED')
      OR (OLD.status = 'LINKED' AND NEW.status = 'TRIAGED' AND NEW.work_order_id IS NULL AND order_status = 'CANCELLED')
    ) THEN
      RAISE EXCEPTION 'Changement d''état refusé' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_transition';
    END IF;
    NEW.version := OLD.version + 1;
    INSERT INTO maintenance.defect_transition
      (tenant_id, defect_id, from_status, to_status, from_severity, to_severity, actor_id, reason)
    VALUES (NEW.tenant_id, NEW.id, OLD.status, NEW.status, OLD.severity, NEW.severity, coalesce(actor, order_actor), NULL);
    RETURN NEW;
  END IF;
  -- 2.3 : tri et rejet, sans ordre de travail.
  IF NOT (OLD.status IN ('REPORTED', 'TRIAGED') AND NEW.status IN ('TRIAGED', 'REJECTED'))
    OR (NEW.status = 'REJECTED' AND NEW.severity <> OLD.severity)
    OR (NEW.status <> 'REJECTED' AND NEW.rejection_reason IS NOT NULL)
    OR NEW.work_order_id IS NOT NULL THEN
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

-- L'immobilisation d'un actif dont un ordre de travail est ouvert se termine par la remise en service signée de cet
-- ordre, jamais directement (M-10). Sans ordre ouvert, la fin directe de la mission 2.3 reste permise. Le reste des
-- règles de la mission 2.3 ne change pas.
CREATE OR REPLACE FUNCTION maintenance.guard_downtime() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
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
  -- Profondeur 1 : une fin directe. Au-delà : la clôture d'un ordre, par sa remise en service signée.
  IF pg_trigger_depth() < 2 AND EXISTS (
    SELECT FROM maintenance.work_order w
    WHERE w.tenant_id = NEW.tenant_id AND w.asset_id = NEW.asset_id AND w.status NOT IN ('CLOSED', 'CANCELLED')
  ) THEN
    RAISE EXCEPTION 'Ordre de travail ouvert sur l''actif'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'downtime_event_work_order_open';
  END IF;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;

-- Le droit d'exécuter le déclencheur d'audit, le temps de le poser (database/README.md).
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.work_order
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.work_order_transition
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.labour_entry
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.part_requirement
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.repair_finding
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.technical_release
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- migrate:down
