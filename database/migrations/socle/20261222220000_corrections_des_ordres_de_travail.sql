-- migrate:up
-- Corrections de la mission 2.4 après son contrôle séparé (docs/missions/2.4-ordre-de-travail.md). La migration
-- 20261221140000 est déjà dans `main` : elle ne change plus, ses fonctions sont remplacées ici.

-- 1. La signature d'un ordre ne termine que la panne dont l'anomalie est résolue. Avant : toute immobilisation ouverte
-- de l'actif, même due à une autre anomalie, encore ouverte et critique. La panne reste aussi ouverte tant qu'une
-- autre anomalie critique de l'actif n'est ni résolue ni rejetée. Une immobilisation planifiée, ou déclarée
-- sans anomalie, se termine par une remise en service directe, quand aucun ordre de l'actif n'est ouvert.
CREATE OR REPLACE FUNCTION maintenance.follow_work_order() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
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
    -- Même verrou que la déclaration d'une immobilisation : deux signatures simultanées passent l'une après l'autre.
    PERFORM pg_advisory_xact_lock(hashtextextended('maintenance.downtime_event:' || NEW.asset_id::text, 0));
    IF NOT EXISTS (
      SELECT FROM maintenance.work_order w
      WHERE w.tenant_id = NEW.tenant_id AND w.asset_id = NEW.asset_id AND w.id <> NEW.id
        AND w.status NOT IN ('CLOSED', 'CANCELLED')
    ) THEN
      UPDATE maintenance.downtime_event e SET ended_at = release.signed_at, ended_by = release.signed_by
      WHERE e.tenant_id = NEW.tenant_id AND e.asset_id = NEW.asset_id AND e.ended_at IS NULL AND e.cause = 'BREAKDOWN'
        AND EXISTS (
          SELECT FROM maintenance.defect d
          WHERE d.tenant_id = e.tenant_id AND d.id = e.defect_id AND d.status = 'RESOLVED'
        )
        -- Une autre anomalie critique encore ouverte : la base ne rend pas l'actif disponible, une personne décide.
        AND NOT EXISTS (
          SELECT FROM maintenance.defect d
          WHERE d.tenant_id = e.tenant_id AND d.asset_id = e.asset_id AND d.severity = 'CRITICAL'
            AND d.status NOT IN ('RESOLVED', 'REJECTED')
        );
    END IF;
  ELSIF NEW.status = 'CANCELLED' THEN
    UPDATE maintenance.defect SET status = 'TRIAGED', work_order_id = NULL
    WHERE tenant_id = NEW.tenant_id AND work_order_id = NEW.id AND status = 'LINKED';
  END IF;
  RETURN NULL;
END
$$;

-- 2. Le temps d'une personne sur un ordre ne se compte pas deux fois, et une saisie est une seule période de travail,
-- d'un jour au plus. L'ordre est verrouillé pour l'écriture : deux saisies simultanées passent l'une après l'autre.
ALTER TABLE maintenance.labour_entry
  ADD CONSTRAINT labour_entry_duration_check CHECK (ended_at - started_at <= interval '24 hours');
CREATE OR REPLACE FUNCTION maintenance.guard_work_entry() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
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
  WHERE w.tenant_id = NEW.tenant_id AND w.id = NEW.work_order_id FOR NO KEY UPDATE;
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
    IF EXISTS (
      SELECT FROM maintenance.labour_entry l
      WHERE l.tenant_id = NEW.tenant_id AND l.work_order_id = NEW.work_order_id AND l.recorded_by = NEW.recorded_by
        AND l.started_at < NEW.ended_at AND l.ended_at > NEW.started_at
    ) THEN
      RAISE EXCEPTION 'Temps déjà saisi' USING ERRCODE = 'check_violation', CONSTRAINT = 'labour_entry_overlap';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- 3. Une anomalie se rattache à un ordre encore « Proposé » : jamais à un ordre approuvé, en cours ou à vérifier, dont
-- la signature la dirait résolue sans travail.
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
    WHERE w.tenant_id = NEW.tenant_id AND w.id = coalesce(NEW.work_order_id, OLD.work_order_id) FOR SHARE;
    -- Ordre absent chez ce client : la clé étrangère refusera.
    IF order_status IS NULL THEN
      RETURN NEW;
    END IF;
    IF NOT (
      (OLD.status = 'TRIAGED' AND NEW.status = 'LINKED' AND order_status = 'PROPOSED')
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

-- migrate:down
