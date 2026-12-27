-- migrate:up
-- Documents, transferts et affectations (étape 3, mission 3.7 ; document maître §20, M-02, M-04, S-FL-09). Trois
-- questions : quels papiers manquent ou expirent, où est l'équipement, et qui l'avait à une date. Aucun fichier n'est
-- déposé (mission 3.36), aucune alerte n'est émise (3.12), aucun délai n'est proposé : tout vient du client.

-- Voir qui a un équipement, l'écrire, et permettre qu'une personne soit nommée : trois droits, car un nom est une
-- donnée personnelle (loi 18-07).
INSERT INTO iam.permission (code) VALUES ('assignment.read'), ('assignment.manage'), ('assignment.authorize');
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('TENANT_ADMIN', 'assignment.read'), ('FLEET_MANAGER', 'assignment.read'),
  ('TENANT_ADMIN', 'assignment.manage'), ('FLEET_MANAGER', 'assignment.manage'),
  ('TENANT_ADMIN', 'assignment.authorize');

-- ————— Personnes : un verrou, fermé d'office —————

-- Le client dit que ses personnes peuvent être nommées, et sous quelle formalité (déclaration ou accord ANPDP). En ajout
-- seul : la dernière ligne vaut. Aucune ligne : aucun nom ne s'écrit.
CREATE TABLE org.person_policy (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  people_allowed boolean NOT NULL,
  legal_reference text CHECK (btrim(legal_reference) <> '' AND length(legal_reference) <= 200),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT person_policy_reference CHECK (NOT people_allowed OR legal_reference IS NOT NULL),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX person_policy_last_idx ON org.person_policy (tenant_id, created_at DESC, id DESC);
ALTER TABLE org.person_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE org.person_policy FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON org.person_policy
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, people_allowed, legal_reference, created_by) ON org.person_policy TO nt_app;
GRANT SELECT ON org.person_policy TO nt_worker;

CREATE FUNCTION org.guard_person_policy() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF NULLIF(current_setting('app.actor_kind', true), '') = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'person_policy_support';
  END IF;
  IF actor IS NOT NULL AND NEW.created_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'person_policy_actor';
  END IF;
  -- Deux réglages se suivent toujours : le dernier est toujours le même.
  PERFORM pg_advisory_xact_lock(hashtextextended('org.person_policy:' || NEW.tenant_id::text, 0));
  NEW.created_at := clock_timestamp();
  RETURN NEW;
END
$$;
CREATE TRIGGER person_policy_guard BEFORE INSERT ON org.person_policy FOR EACH ROW
  EXECUTE FUNCTION org.guard_person_policy();

-- Vrai si le client permet en ce moment de nommer une personne.
CREATE FUNCTION org.people_allowed(p_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce((SELECT p.people_allowed FROM org.person_policy p WHERE p.tenant_id = p_tenant
    ORDER BY p.created_at DESC, p.id DESC LIMIT 1), false)
$$;
GRANT EXECUTE ON FUNCTION org.people_allowed(uuid) TO nt_app;

-- Une personne partie ne reçoit plus d'équipement ; son nom reste dans l'historique, pour qui a le droit de le lire.
ALTER TABLE org.person ADD COLUMN closed_at timestamptz;
ALTER TABLE org.person ADD COLUMN closed_by uuid;
ALTER TABLE org.person ADD CONSTRAINT person_closed_check CHECK ((closed_at IS NULL) = (closed_by IS NULL));
ALTER TABLE org.person ADD CONSTRAINT person_closed_by_fkey
  FOREIGN KEY (tenant_id, closed_by) REFERENCES iam.tenant_membership (tenant_id, id);
GRANT UPDATE (closed_by) ON org.person TO nt_app;

CREATE FUNCTION org.guard_person() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF NULLIF(current_setting('app.actor_kind', true), '') = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'person_support';
  END IF;
  -- Une ligne d'un autre client : la politique de la table refusera.
  IF NEW.tenant_id IS DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '')::uuid THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF actor IS NOT NULL AND NEW.created_by IS DISTINCT FROM actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'person_actor';
    END IF;
    IF NOT org.people_allowed(NEW.tenant_id) THEN
      RAISE EXCEPTION 'Aucune formalité ne permet de nommer une personne'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'person_not_allowed';
    END IF;
    NEW.closed_at := NULL;
    NEW.closed_by := NULL;
    NEW.created_at := clock_timestamp();
    RETURN NEW;
  END IF;
  -- Une fiche se corrige toujours (droit de rectification), verrou refermé ou personne partie ; un départ ne se redit pas.
  IF OLD.closed_by IS NOT NULL AND (NEW.closed_by IS DISTINCT FROM OLD.closed_by
      OR (NEW.display_name, NEW.kind, NEW.employer) IS NOT DISTINCT FROM (OLD.display_name, OLD.kind, OLD.employer)) THEN
    RAISE EXCEPTION 'Personne partie' USING ERRCODE = 'check_violation', CONSTRAINT = 'person_closed';
  END IF;
  IF NEW.closed_by IS NOT NULL AND OLD.closed_by IS NULL THEN
    IF actor IS NOT NULL AND NEW.closed_by <> actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'person_actor';
    END IF;
    NEW.closed_at := clock_timestamp();
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER person_guard BEFORE INSERT OR UPDATE ON org.person FOR EACH ROW EXECUTE FUNCTION org.guard_person();

-- ————— Documents de l'équipement —————

-- Sorte de document, propre au client : son nom est une donnée, sa nature est commune à tous les secteurs.
CREATE TABLE assets.document_type (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  nature text NOT NULL CHECK (nature IN ('INSURANCE', 'TECHNICAL_INSPECTION', 'VEHICLE_TAX', 'OTHER')),
  name text NOT NULL CHECK (name ~ '^\S+( \S+)*$' AND length(name) <= 120),
  name_key text NOT NULL GENERATED ALWAYS AS (assets.match_key(name)) STORED CHECK (name_key <> ''),
  -- Jours avant l'échéance où le client veut être prévenu. NULL : pas réglé, « bientôt » ne se juge pas.
  notice_days integer CHECK (notice_days BETWEEN 0 AND 3650),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  created_by uuid NOT NULL,
  closed_at timestamptz,
  closed_by uuid,
  UNIQUE (tenant_id, id),
  CHECK ((closed_at IS NULL) = (closed_by IS NULL)),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, closed_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE UNIQUE INDEX document_type_open_name_key ON assets.document_type (tenant_id, name_key) WHERE closed_at IS NULL;

-- Document que chaque équipement d'une classe doit avoir : c'est ce qui permet de dire « absent ».
CREATE TABLE assets.document_requirement (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  class_id uuid NOT NULL,
  type_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  created_by uuid NOT NULL,
  ended_at timestamptz,
  ended_by uuid,
  UNIQUE (tenant_id, id),
  CHECK ((ended_at IS NULL) = (ended_by IS NULL)),
  CONSTRAINT document_requirement_class_fkey FOREIGN KEY (tenant_id, class_id) REFERENCES assets.asset_class (tenant_id, id),
  CONSTRAINT document_requirement_type_fkey FOREIGN KEY (tenant_id, type_id) REFERENCES assets.document_type (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, ended_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE UNIQUE INDEX document_requirement_open_key ON assets.document_requirement (tenant_id, class_id, type_id)
  WHERE ended_at IS NULL;

-- Un document tel qu'il est écrit sur le papier. Un renouvellement est un nouveau document ; une erreur s'écarte, avec
-- son motif, et reste dans l'historique.
CREATE TABLE assets.asset_document (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  asset_id uuid NOT NULL,
  type_id uuid NOT NULL,
  reference text CHECK (btrim(reference) <> '' AND length(reference) <= 120),
  issuer text CHECK (btrim(issuer) <> '' AND length(issuer) <= 120),
  -- Premier et dernier jour où il vaut, au calendrier du client. NULL : inconnu, jamais remplacé.
  valid_from date CHECK (valid_from >= '1900-01-01' AND valid_from < '3000-01-01'),
  expires_on date CHECK (expires_on >= '1900-01-01' AND expires_on < '3000-01-01'),
  -- Le client affirme qu'il n'expire pas. Faux sans échéance : la date reste à retrouver.
  without_expiry boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  created_by uuid NOT NULL,
  withdrawn_at timestamptz,
  withdrawn_by uuid,
  withdrawn_reason text CHECK (btrim(withdrawn_reason) <> '' AND length(withdrawn_reason) <= 2000),
  UNIQUE (tenant_id, id),
  CONSTRAINT asset_document_period CHECK (expires_on >= valid_from),
  CONSTRAINT asset_document_expiry CHECK (NOT (without_expiry AND expires_on IS NOT NULL)),
  CHECK (num_nonnulls(withdrawn_at, withdrawn_by, withdrawn_reason) IN (0, 3)),
  CONSTRAINT asset_document_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id),
  CONSTRAINT asset_document_type_fkey FOREIGN KEY (tenant_id, type_id) REFERENCES assets.document_type (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, withdrawn_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX asset_document_asset_idx ON assets.asset_document (tenant_id, asset_id, type_id);

-- Les trois tables se gardent de même : jamais d'accès support, l'auteur est l'acteur, l'heure vient de la base, et une
-- fermeture, une fin ou une mise à l'écart ne se défait pas.
CREATE FUNCTION assets.guard_document() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  ending text := CASE TG_TABLE_NAME WHEN 'document_type' THEN 'closed' WHEN 'document_requirement' THEN 'ended' ELSE 'withdrawn' END;
  author uuid;
  type_closed timestamptz;
  state text;
BEGIN
  IF NULLIF(current_setting('app.actor_kind', true), '') = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'document_support';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF actor IS NOT NULL AND NEW.created_by <> actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'document_actor';
    END IF;
    IF TG_TABLE_NAME <> 'document_type' THEN
      -- Type ou actif absent chez ce client : la clé étrangère refusera.
      SELECT t.closed_at INTO type_closed FROM assets.document_type t
      WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.type_id FOR SHARE;
      IF type_closed IS NOT NULL THEN
        RAISE EXCEPTION 'Document retiré de la liste' USING ERRCODE = 'check_violation', CONSTRAINT = 'document_type_closed';
      END IF;
    END IF;
    IF TG_TABLE_NAME = 'asset_document' THEN
      SELECT a.lifecycle INTO state FROM assets.asset a WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.asset_id FOR SHARE;
      IF state = 'RETIRED' THEN
        RAISE EXCEPTION 'Actif sorti' USING ERRCODE = 'check_violation', CONSTRAINT = 'document_asset_retired';
      END IF;
    END IF;
    NEW.created_at := clock_timestamp();
    RETURN NEW;
  END IF;
  IF to_jsonb(OLD) ->> (ending || '_by') IS NOT NULL THEN
    RAISE EXCEPTION 'Déjà terminé' USING ERRCODE = 'check_violation', CONSTRAINT = 'document_ended';
  END IF;
  author := (to_jsonb(NEW) ->> (ending || '_by'))::uuid;
  IF author IS NOT NULL THEN
    IF actor IS NOT NULL AND author <> actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'document_actor';
    END IF;
    IF TG_TABLE_NAME = 'document_type' THEN
      NEW.closed_at := clock_timestamp();
    ELSIF TG_TABLE_NAME = 'document_requirement' THEN
      NEW.ended_at := clock_timestamp();
    ELSE
      NEW.withdrawn_at := clock_timestamp();
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER document_type_guard BEFORE INSERT OR UPDATE ON assets.document_type FOR EACH ROW
  EXECUTE FUNCTION assets.guard_document();
CREATE TRIGGER document_requirement_guard BEFORE INSERT OR UPDATE ON assets.document_requirement FOR EACH ROW
  EXECUTE FUNCTION assets.guard_document();
CREATE TRIGGER asset_document_guard BEFORE INSERT OR UPDATE ON assets.asset_document FOR EACH ROW
  EXECUTE FUNCTION assets.guard_document();

-- ————— Transferts : où est l'équipement —————

-- Un départ, puis une arrivée confirmée ou une annulation. L'équipement reste rattaché à son site de départ tant que
-- l'arrivée n'est pas confirmée ; son cycle de vie ne change pas (M-02).
CREATE TABLE assets.asset_movement (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  asset_id uuid NOT NULL,
  from_node_id uuid NOT NULL,
  to_node_id uuid NOT NULL,
  departed_at timestamptz NOT NULL,
  reason text CHECK (btrim(reason) <> '' AND length(reason) <= 2000),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  created_by uuid NOT NULL,
  -- L'heure dite par la personne qui a reçu, puis l'heure où elle l'a écrit.
  arrived_at timestamptz,
  received_at timestamptz,
  received_by uuid,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text CHECK (btrim(cancel_reason) <> '' AND length(cancel_reason) <= 2000),
  UNIQUE (tenant_id, id),
  CONSTRAINT asset_movement_same_site CHECK (from_node_id <> to_node_id),
  CONSTRAINT asset_movement_arrival_order CHECK (arrived_at >= departed_at),
  CHECK (num_nonnulls(arrived_at, received_at, received_by) IN (0, 3)),
  CHECK (num_nonnulls(cancelled_at, cancelled_by, cancel_reason) IN (0, 3)),
  CONSTRAINT asset_movement_one_end CHECK (arrived_at IS NULL OR cancelled_at IS NULL),
  CONSTRAINT asset_movement_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id),
  FOREIGN KEY (tenant_id, from_node_id) REFERENCES org.org_node (tenant_id, id),
  FOREIGN KEY (tenant_id, to_node_id) REFERENCES org.org_node (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, received_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, cancelled_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE UNIQUE INDEX asset_movement_open_key ON assets.asset_movement (tenant_id, asset_id)
  WHERE arrived_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX asset_movement_asset_idx ON assets.asset_movement (tenant_id, asset_id, departed_at DESC);

-- ————— Affectations : qui a l'équipement —————

-- Une personne ou une équipe, jamais les deux, de telle heure à telle heure. Aucun chevauchement : on sait qui l'avait.
-- Une erreur s'annule avec son motif et reste visible.
CREATE TABLE assets.asset_assignment (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  asset_id uuid NOT NULL,
  person_id uuid,
  team_node_id uuid,
  starts_at timestamptz NOT NULL,
  -- NULL : l'a encore.
  ends_at timestamptz,
  ended_by uuid,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  created_by uuid NOT NULL,
  voided_at timestamptz,
  voided_by uuid,
  void_reason text CHECK (btrim(void_reason) <> '' AND length(void_reason) <= 2000),
  UNIQUE (tenant_id, id),
  CONSTRAINT asset_assignment_one_holder CHECK (num_nonnulls(person_id, team_node_id) = 1),
  CONSTRAINT asset_assignment_order CHECK (ends_at >= starts_at),
  CHECK ((ends_at IS NULL) = (ended_by IS NULL)),
  CHECK (num_nonnulls(voided_at, voided_by, void_reason) IN (0, 3)),
  CONSTRAINT asset_assignment_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id),
  CONSTRAINT asset_assignment_person_fkey FOREIGN KEY (tenant_id, person_id) REFERENCES org.person (tenant_id, id),
  FOREIGN KEY (tenant_id, team_node_id) REFERENCES org.org_node (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, ended_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, voided_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX asset_assignment_asset_idx ON assets.asset_assignment (tenant_id, asset_id, starts_at DESC);
CREATE INDEX asset_assignment_person_idx ON assets.asset_assignment (tenant_id, person_id) WHERE person_id IS NOT NULL;

-- Tout changement de lieu ou de détenteur d'un actif verrouille l'actif : ils passent l'un après l'autre.
CREATE FUNCTION assets.guard_movement() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  target record;
BEGIN
  IF NULLIF(current_setting('app.actor_kind', true), '') = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_movement_support';
  END IF;
  SELECT a.lifecycle, a.entity_id INTO target FROM assets.asset a
  WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.asset_id FOR NO KEY UPDATE;
  -- Actif ou lieu absent chez ce client : la politique ou la clé étrangère refusera.
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF actor IS NOT NULL AND NEW.created_by <> actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_movement_actor';
    END IF;
    IF target.lifecycle = 'RETIRED' THEN
      RAISE EXCEPTION 'Actif sorti' USING ERRCODE = 'check_violation', CONSTRAINT = 'custody_asset_retired';
    END IF;
    IF NOT EXISTS (SELECT FROM org.operational_entity e
        WHERE e.tenant_id = NEW.tenant_id AND e.id = target.entity_id AND e.org_node_id = NEW.from_node_id) THEN
      RAISE EXCEPTION 'L''actif n''est pas sur ce site' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_movement_origin';
    END IF;
    IF (SELECT n.type <> 'SITE' FROM org.org_node n WHERE n.tenant_id = NEW.tenant_id AND n.id = NEW.to_node_id) THEN
      RAISE EXCEPTION 'Un actif va sur un site' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_movement_site';
    END IF;
    IF NEW.departed_at > clock_timestamp() THEN
      RAISE EXCEPTION 'Départ futur' USING ERRCODE = 'check_violation', CONSTRAINT = 'custody_future';
    END IF;
    -- Il ne part pas avant d'être arrivé, ni avant d'avoir été confié à qui l'a en ce moment.
    IF EXISTS (SELECT FROM assets.asset_movement m
        WHERE m.tenant_id = NEW.tenant_id AND m.asset_id = NEW.asset_id AND m.arrived_at > NEW.departed_at)
      OR EXISTS (SELECT FROM assets.asset_assignment s
        WHERE s.tenant_id = NEW.tenant_id AND s.asset_id = NEW.asset_id AND s.voided_at IS NULL
          AND s.ends_at IS NULL AND s.starts_at > NEW.departed_at) THEN
      RAISE EXCEPTION 'Départ avant le fait précédent' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_movement_order';
    END IF;
    NEW.created_at := clock_timestamp();
    NEW.arrived_at := NULL;
    RETURN NEW;
  END IF;
  -- Redire la même fin n'est pas une fin de plus : elle se refuse aussi.
  IF OLD.arrived_at IS NOT NULL OR OLD.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'Transfert terminé' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_movement_ended';
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF actor IS NOT NULL AND coalesce(NEW.received_by, NEW.cancelled_by) IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_movement_actor';
  END IF;
  IF NEW.arrived_at > clock_timestamp() THEN
    RAISE EXCEPTION 'Arrivée future' USING ERRCODE = 'check_violation', CONSTRAINT = 'custody_future';
  END IF;
  IF NEW.arrived_at IS NOT NULL THEN
    -- Qui l'avait au départ l'a rendu au plus tard à l'arrivée : un retour déjà écrit après elle la contredit.
    IF EXISTS (SELECT FROM assets.asset_assignment s
        WHERE s.tenant_id = NEW.tenant_id AND s.asset_id = NEW.asset_id AND s.voided_at IS NULL
          AND s.starts_at < NEW.arrived_at AND s.ends_at > NEW.arrived_at) THEN
      RAISE EXCEPTION 'Encore confié à cette heure' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_movement_return';
    END IF;
    NEW.received_at := clock_timestamp();
  END IF;
  IF NEW.cancelled_by IS NOT NULL THEN
    NEW.cancelled_at := clock_timestamp();
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER asset_movement_guard BEFORE INSERT OR UPDATE ON assets.asset_movement FOR EACH ROW
  EXECUTE FUNCTION assets.guard_movement();

CREATE FUNCTION assets.guard_assignment() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  state text;
BEGIN
  IF NULLIF(current_setting('app.actor_kind', true), '') = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_assignment_support';
  END IF;
  SELECT a.lifecycle INTO state FROM assets.asset a
  WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.asset_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF actor IS NOT NULL AND (NEW.created_by <> actor OR NEW.ended_by <> actor) THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_assignment_actor';
    END IF;
    IF state = 'RETIRED' THEN
      RAISE EXCEPTION 'Actif sorti' USING ERRCODE = 'check_violation', CONSTRAINT = 'custody_asset_retired';
    END IF;
    IF NEW.person_id IS NOT NULL THEN
      IF NOT org.people_allowed(NEW.tenant_id) THEN
        RAISE EXCEPTION 'Aucune formalité ne permet de nommer une personne'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'person_not_allowed';
      END IF;
      -- Le verrou partagé attend un départ de la personne en cours d'écriture, ou le fait attendre.
      PERFORM FROM org.person p WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.person_id FOR SHARE;
      IF EXISTS (SELECT FROM org.person p
          WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.person_id AND p.closed_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Personne partie' USING ERRCODE = 'check_violation', CONSTRAINT = 'person_closed';
      END IF;
    END IF;
    IF (SELECT n.type <> 'TEAM' FROM org.org_node n WHERE n.tenant_id = NEW.tenant_id AND n.id = NEW.team_node_id) THEN
      RAISE EXCEPTION 'Pas une équipe' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_assignment_team';
    END IF;
    IF greatest(NEW.starts_at, NEW.ends_at) > clock_timestamp() THEN
      RAISE EXCEPTION 'Affectation future' USING ERRCODE = 'check_violation', CONSTRAINT = 'custody_future';
    END IF;
    -- Une arrivée rend l'équipement : aucune affectation ne l'enjambe, ni ne commence pendant un transfert sans finir.
    IF EXISTS (SELECT FROM assets.asset_movement m
        WHERE m.tenant_id = NEW.tenant_id AND m.asset_id = NEW.asset_id AND m.cancelled_at IS NULL
          AND ((m.arrived_at IS NULL AND NEW.ends_at IS NULL)
            OR (m.arrived_at > NEW.starts_at AND m.arrived_at < coalesce(NEW.ends_at, 'infinity')))) THEN
      RAISE EXCEPTION 'Un transfert coupe cette affectation'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_assignment_movement';
    END IF;
    IF EXISTS (SELECT FROM assets.asset_assignment s
        WHERE s.tenant_id = NEW.tenant_id AND s.asset_id = NEW.asset_id AND s.voided_at IS NULL
          AND s.starts_at < coalesce(NEW.ends_at, 'infinity') AND coalesce(s.ends_at, 'infinity') > NEW.starts_at) THEN
      RAISE EXCEPTION 'Déjà confié sur cette période'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_assignment_overlap';
    END IF;
    NEW.created_at := clock_timestamp();
    RETURN NEW;
  END IF;
  IF OLD.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'Affectation annulée' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_assignment_voided';
  END IF;
  -- Une affectation terminée ne change plus, sauf pour être annulée ; redire la même fin se refuse aussi.
  IF OLD.ends_at IS NOT NULL AND NEW.voided_by IS NULL THEN
    RAISE EXCEPTION 'Affectation terminée' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_assignment_ended';
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF NEW.voided_by IS NOT NULL THEN
    IF actor IS NOT NULL AND NEW.voided_by <> actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_assignment_actor';
    END IF;
    -- Annuler n'en change pas la période.
    NEW.ends_at := OLD.ends_at;
    NEW.ended_by := OLD.ended_by;
    NEW.voided_at := clock_timestamp();
    RETURN NEW;
  END IF;
  -- Le seul autre changement est la fin.
  IF actor IS NOT NULL AND NEW.ended_by IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_assignment_actor';
  END IF;
  IF NEW.ends_at > clock_timestamp() THEN
    RAISE EXCEPTION 'Fin future' USING ERRCODE = 'check_violation', CONSTRAINT = 'custody_future';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER asset_assignment_guard BEFORE INSERT OR UPDATE ON assets.asset_assignment FOR EACH ROW
  EXECUTE FUNCTION assets.guard_assignment();

-- Le site d'un actif ne change que par un transfert dont l'arrivée est confirmée.
CREATE FUNCTION assets.guard_asset_place() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM (
      SELECT m.from_node_id, m.to_node_id FROM assets.asset_movement m
      JOIN assets.asset a ON a.tenant_id = m.tenant_id AND a.id = m.asset_id
      WHERE a.tenant_id = NEW.tenant_id AND a.entity_id = NEW.id AND m.arrived_at IS NOT NULL
      ORDER BY m.received_at DESC, m.id DESC LIMIT 1
    ) last
    WHERE last.from_node_id = OLD.org_node_id AND last.to_node_id = NEW.org_node_id
  ) THEN
    RAISE EXCEPTION 'Aucune arrivée confirmée' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_place_arrival';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER asset_place_guard BEFORE UPDATE OF org_node_id ON org.operational_entity FOR EACH ROW
  WHEN (NEW.entity_type = 'ASSET' AND NEW.org_node_id <> OLD.org_node_id)
  EXECUTE FUNCTION assets.guard_asset_place();

-- Et une arrivée confirmée déplace l'actif, puis le rend disponible : qui l'avait au départ ne l'a plus. Vérifié à la fin
-- de la transaction, qui écrit les trois.
CREATE FUNCTION assets.check_arrival() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF EXISTS (
    SELECT FROM assets.asset a JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.asset_id AND e.org_node_id <> (
      SELECT m.to_node_id FROM assets.asset_movement m
      WHERE m.tenant_id = NEW.tenant_id AND m.asset_id = NEW.asset_id AND m.arrived_at IS NOT NULL
      ORDER BY m.received_at DESC, m.id DESC LIMIT 1)
  ) THEN
    RAISE EXCEPTION 'L''actif n''a pas changé de site' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_movement_place';
  END IF;
  IF EXISTS (SELECT FROM assets.asset_assignment s
      WHERE s.tenant_id = NEW.tenant_id AND s.asset_id = NEW.asset_id AND s.voided_at IS NULL AND s.ends_at IS NULL
        AND s.starts_at < NEW.arrived_at) THEN
    RAISE EXCEPTION 'Encore confié au départ' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_movement_holder';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER asset_movement_arrival AFTER UPDATE ON assets.asset_movement
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.arrived_at IS NOT NULL)
  EXECUTE FUNCTION assets.check_arrival();

-- Un actif ne sort pas en route, ni confié à quelqu'un. Sorti, il ne bouge plus et ne se confie plus ; une saisie fausse
-- de son histoire s'écarte ou s'annule encore, avec son motif.
CREATE FUNCTION assets.guard_exit_custody() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT FROM assets.asset_movement m
      WHERE m.tenant_id = NEW.tenant_id AND m.asset_id = NEW.id AND m.arrived_at IS NULL AND m.cancelled_at IS NULL)
    OR EXISTS (SELECT FROM assets.asset_assignment s
      WHERE s.tenant_id = NEW.tenant_id AND s.asset_id = NEW.id AND s.ends_at IS NULL AND s.voided_at IS NULL) THEN
    RAISE EXCEPTION 'En route ou confié' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_exit_custody';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER asset_exit_custody_guard BEFORE UPDATE ON assets.asset FOR EACH ROW
  WHEN (NEW.lifecycle = 'RETIRED' AND OLD.lifecycle <> 'RETIRED')
  EXECUTE FUNCTION assets.guard_exit_custody();

-- Une personne ne part pas avec un équipement : il faut d'abord dire quand elle l'a rendu.
CREATE FUNCTION assets.guard_person_close() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT FROM assets.asset_assignment s
      WHERE s.tenant_id = NEW.tenant_id AND s.person_id = NEW.id AND s.ends_at IS NULL AND s.voided_at IS NULL) THEN
    RAISE EXCEPTION 'A encore un équipement' USING ERRCODE = 'check_violation', CONSTRAINT = 'person_holds_asset';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER person_close_guard BEFORE UPDATE OF closed_by ON org.person FOR EACH ROW
  WHEN (NEW.closed_by IS NOT NULL AND OLD.closed_by IS NULL)
  EXECUTE FUNCTION assets.guard_person_close();

-- ————— Isolation et droits —————

ALTER TABLE assets.document_type ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets.document_type FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assets.document_type
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, nature, name, notice_days, created_by), UPDATE (notice_days, closed_by)
  ON assets.document_type TO nt_app;
GRANT SELECT ON assets.document_type TO nt_worker;

ALTER TABLE assets.document_requirement ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets.document_requirement FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assets.document_requirement
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, class_id, type_id, created_by), UPDATE (ended_by) ON assets.document_requirement TO nt_app;
GRANT SELECT ON assets.document_requirement TO nt_worker;

ALTER TABLE assets.asset_document ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets.asset_document FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assets.asset_document
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, asset_id, type_id, reference, issuer, valid_from, expires_on, without_expiry, created_by),
  UPDATE (withdrawn_by, withdrawn_reason) ON assets.asset_document TO nt_app;
GRANT SELECT ON assets.asset_document TO nt_worker;

ALTER TABLE assets.asset_movement ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets.asset_movement FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assets.asset_movement
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, asset_id, from_node_id, to_node_id, departed_at, reason, created_by),
  UPDATE (arrived_at, received_by, cancelled_by, cancel_reason) ON assets.asset_movement TO nt_app;
GRANT SELECT ON assets.asset_movement TO nt_worker;

-- Le worker n'en a pas l'usage : qui avait l'équipement ne sort pas de l'écran.
ALTER TABLE assets.asset_assignment ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets.asset_assignment FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assets.asset_assignment
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, asset_id, person_id, team_node_id, starts_at, ends_at, ended_by, created_by),
  UPDATE (ends_at, ended_by, voided_by, void_reason) ON assets.asset_assignment TO nt_app;

-- ————— Journal d'audit —————

-- Le nom d'une personne, son employeur et les motifs libres ne se recopient jamais dans le journal : l'identifiant suffit
-- à retrouver la fiche, et une correction du nom n'en laisse pas l'ancienne forme ailleurs.
DROP TRIGGER audit_row ON org.person;
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON org.person
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row('display_name', 'employer');
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON org.person_policy
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON assets.document_type
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON assets.document_requirement
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON assets.asset_document
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row('withdrawn_reason');
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON assets.asset_movement
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row('reason', 'cancel_reason');
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON assets.asset_assignment
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row('void_reason');
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- migrate:down
