-- migrate:up
-- Positions GPS (étape 3, mission 3.44, partie 1) : réception par Flespi, en essai seulement. Une position dit où se
-- trouve la personne qui conduit : tout est éteint au départ, tout client est réel par défaut, et la base refuse une
-- position à un client qui n'est pas déclaré fictif. L'ouverture à un vrai client (récépissé ANPDP, information des
-- conducteurs, durée de conservation) viendra avec le premier mode qui peut le servir, Traccar (partie 2).
-- La vitesse n'est ni demandée, ni reçue, ni gardée.

CREATE SCHEMA telemetry;
GRANT USAGE ON SCHEMA telemetry TO nt_app, nt_worker, nt_definer;

-- ————— Réglages de l'exploitant —————

-- Le mode de la source pour toute la plateforme (§10.9). En ajout seul : la dernière ligne vaut. Écrit par une commande
-- sur le serveur (`pnpm gps`), avec son auteur, son motif et l'ancien mode. Aucune ligne : éteint.
CREATE TABLE telemetry.platform_setting (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  at timestamptz NOT NULL,
  flespi_mode text NOT NULL CHECK (flespi_mode IN ('DISABLED', 'TEST_ONLY')),
  previous_mode text NOT NULL,
  reason text NOT NULL CHECK (btrim(reason) <> '' AND length(reason) <= 500),
  changed_by text NOT NULL CHECK (btrim(changed_by) <> '' AND length(changed_by) <= 120)
);
CREATE UNIQUE INDEX platform_setting_at_key ON telemetry.platform_setting (at DESC);
GRANT SELECT (at, flespi_mode) ON telemetry.platform_setting TO nt_app, nt_worker, nt_definer;

-- Le mode d'un client, et s'il est fictif. Seul l'exploitant l'écrit, par la même commande. La dernière ligne vaut.
CREATE TABLE telemetry.tenant_setting (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  at timestamptz NOT NULL,
  -- Un client de démonstration : aucune personne réelle, aucun véhicule réel.
  fictitious boolean NOT NULL,
  flespi_mode text NOT NULL CHECK (flespi_mode IN ('DISABLED', 'TEST_ONLY')),
  previous_mode text NOT NULL,
  reason text NOT NULL CHECK (btrim(reason) <> '' AND length(reason) <= 500),
  changed_by text NOT NULL CHECK (btrim(changed_by) <> '' AND length(changed_by) <= 120),
  UNIQUE (tenant_id, id),
  CONSTRAINT tenant_setting_at_key UNIQUE (tenant_id, at),
  CONSTRAINT tenant_setting_real_tenant CHECK (fictitious OR flespi_mode = 'DISABLED')
);
ALTER TABLE telemetry.tenant_setting ENABLE ROW LEVEL SECURITY;
ALTER TABLE telemetry.tenant_setting FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON telemetry.tenant_setting
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT (id, tenant_id, at, fictitious, flespi_mode) ON telemetry.tenant_setting TO nt_app, nt_worker;
GRANT SELECT (tenant_id, at, fictitious, flespi_mode) ON telemetry.tenant_setting TO nt_definer;

-- L'heure et l'ancien mode viennent de la base ; deux changements passent l'un après l'autre.
CREATE FUNCTION telemetry.stamp_platform_setting() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  last record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('telemetry.platform_setting', 0));
  SELECT s.at, s.flespi_mode INTO last FROM telemetry.platform_setting s ORDER BY s.at DESC LIMIT 1;
  NEW.previous_mode := coalesce(last.flespi_mode, 'DISABLED');
  NEW.at := greatest(clock_timestamp(), last.at + interval '1 microsecond');
  RETURN NEW;
END
$$;
CREATE TRIGGER platform_setting_stamp BEFORE INSERT ON telemetry.platform_setting FOR EACH ROW
  EXECUTE FUNCTION telemetry.stamp_platform_setting();
CREATE FUNCTION telemetry.stamp_tenant_setting() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  last record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('telemetry.tenant_setting:' || NEW.tenant_id, 0));
  SELECT s.at, s.flespi_mode INTO last FROM telemetry.tenant_setting s
  WHERE s.tenant_id = NEW.tenant_id ORDER BY s.at DESC LIMIT 1;
  NEW.previous_mode := coalesce(last.flespi_mode, 'DISABLED');
  NEW.at := greatest(clock_timestamp(), last.at + interval '1 microsecond');
  RETURN NEW;
END
$$;
CREATE TRIGGER tenant_setting_stamp BEFORE INSERT ON telemetry.tenant_setting FOR EACH ROW
  EXECUTE FUNCTION telemetry.stamp_tenant_setting();
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER platform_setting_append_only BEFORE UPDATE OR DELETE ON telemetry.platform_setting
  FOR EACH ROW EXECUTE FUNCTION ops.refuse_rewrite();
CREATE TRIGGER platform_setting_no_truncate BEFORE TRUNCATE ON telemetry.platform_setting
  FOR EACH STATEMENT EXECUTE FUNCTION ops.refuse_rewrite();

CREATE TRIGGER tenant_setting_append_only BEFORE UPDATE OR DELETE ON telemetry.tenant_setting
  FOR EACH ROW EXECUTE FUNCTION ops.refuse_rewrite();
CREATE TRIGGER tenant_setting_no_truncate BEFORE TRUNCATE ON telemetry.tenant_setting
  FOR EACH STATEMENT EXECUTE FUNCTION ops.refuse_rewrite();

CREATE FUNCTION telemetry.platform_mode() RETURNS TABLE (mode text)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce((SELECT s.flespi_mode FROM telemetry.platform_setting s ORDER BY s.at DESC LIMIT 1), 'DISABLED')
$$;
-- Le mode qui vaut pour ce client : le plus restrictif du sien et de celui de la plateforme.
CREATE FUNCTION telemetry.flespi_mode(p_tenant_id uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN EXISTS (
    SELECT FROM iam.tenant t
    JOIN LATERAL (
      SELECT s.fictitious, s.flespi_mode FROM telemetry.tenant_setting s
      WHERE s.tenant_id = t.tenant_id ORDER BY s.at DESC LIMIT 1
    ) own ON own.fictitious AND own.flespi_mode = 'TEST_ONLY'
    WHERE t.tenant_id = p_tenant_id AND t.status = 'ACTIVE' AND (SELECT mode FROM telemetry.platform_mode()) = 'TEST_ONLY'
  ) THEN 'TEST_ONLY' ELSE 'DISABLED' END
$$;
GRANT EXECUTE ON FUNCTION telemetry.platform_mode(), telemetry.flespi_mode(uuid) TO nt_app, nt_worker, nt_definer;

-- ————— Boîtiers —————

-- Un boîtier appartient à un client parce que l'exploitant l'a vérifié, jamais parce qu'un message ou un client le dit
-- (§8.5). Son numéro (IMEI) n'a qu'un client à la fois, sur toute la plateforme.
CREATE TABLE telemetry.device (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  ident text NOT NULL CONSTRAINT device_ident_form CHECK (ident ~ '^[0-9A-Za-z][0-9A-Za-z._:-]{2,63}$'),
  assigned_at timestamptz NOT NULL,
  assigned_by text NOT NULL CHECK (btrim(assigned_by) <> '' AND length(assigned_by) <= 120),
  -- Ce qui prouve que ce boîtier est celui de ce client.
  proof text NOT NULL CHECK (btrim(proof) <> '' AND length(proof) <= 500),
  released_at timestamptz,
  released_by text CHECK (btrim(released_by) <> '' AND length(released_by) <= 120),
  release_reason text CHECK (btrim(release_reason) <> '' AND length(release_reason) <= 500),
  UNIQUE (tenant_id, id),
  CHECK (num_nonnulls(released_at, released_by, release_reason) IN (0, 3)),
  CHECK (released_at >= assigned_at)
);
CREATE UNIQUE INDEX device_ident_key ON telemetry.device (ident) WHERE released_at IS NULL;
ALTER TABLE telemetry.device ENABLE ROW LEVEL SECURITY;
ALTER TABLE telemetry.device FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON telemetry.device
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT (id, tenant_id, ident, assigned_at, released_at) ON telemetry.device TO nt_app, nt_worker, nt_definer;

-- Le véhicule qui porte le boîtier, par périodes datées : [valid_from, valid_to[. Une période fermée sur son début est
-- annulée. Le véhicule d'une position se lit ici, à l'heure de la mesure : une position en retard va à l'ancien.
CREATE TABLE telemetry.device_mapping (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  device_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  valid_from timestamptz NOT NULL,
  valid_to timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by uuid NOT NULL,
  -- NULL avec une fin : fermée par l'exploitant, qui a retiré le boîtier au client.
  ended_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT device_mapping_order CHECK (valid_to >= valid_from),
  CHECK (valid_to IS NOT NULL OR ended_by IS NULL),
  CONSTRAINT device_mapping_device_fkey FOREIGN KEY (tenant_id, device_id) REFERENCES telemetry.device (tenant_id, id),
  CONSTRAINT device_mapping_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, ended_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX device_mapping_device_idx ON telemetry.device_mapping (tenant_id, device_id, valid_from DESC);
CREATE INDEX device_mapping_asset_idx ON telemetry.device_mapping (tenant_id, asset_id, valid_from DESC);
ALTER TABLE telemetry.device_mapping ENABLE ROW LEVEL SECURITY;
ALTER TABLE telemetry.device_mapping FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON telemetry.device_mapping
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, device_id, asset_id, valid_from, created_by), UPDATE (valid_to, ended_by)
  ON telemetry.device_mapping TO nt_app;
GRANT SELECT ON telemetry.device_mapping TO nt_worker;

CREATE FUNCTION telemetry.guard_mapping() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  device record;
BEGIN
  IF NULLIF(current_setting('app.actor_kind', true), '') = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'device_mapping_support';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  -- Deux personnes ne posent pas le même boîtier, ni deux boîtiers sur un même véhicule, au même moment.
  PERFORM pg_advisory_xact_lock(hashtextextended('telemetry.device_mapping:' || NEW.tenant_id, 0));
  IF TG_OP = 'UPDATE' THEN
    IF OLD.valid_to IS NOT NULL OR NEW.valid_to IS NULL
      OR (to_jsonb(NEW) - '{valid_to,ended_by}'::text[]) <> (to_jsonb(OLD) - '{valid_to,ended_by}'::text[]) THEN
      RAISE EXCEPTION 'Une période se ferme une seule fois' USING ERRCODE = 'check_violation', CONSTRAINT = 'device_mapping_ended';
    END IF;
    IF NEW.valid_to > clock_timestamp() THEN
      RAISE EXCEPTION 'Date future' USING ERRCODE = 'check_violation', CONSTRAINT = 'device_mapping_future';
    END IF;
    IF actor IS NOT NULL AND NEW.ended_by IS DISTINCT FROM actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'device_mapping_actor';
    END IF;
    RETURN NEW;
  END IF;
  IF actor IS NOT NULL AND NEW.created_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'device_mapping_actor';
  END IF;
  IF NEW.valid_from > clock_timestamp() THEN
    RAISE EXCEPTION 'Date future' USING ERRCODE = 'check_violation', CONSTRAINT = 'device_mapping_future';
  END IF;
  SELECT d.assigned_at, d.released_at INTO device FROM telemetry.device d
  WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.device_id;
  -- Boîtier absent chez ce client : la politique ou la clé étrangère refusera.
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF device.released_at IS NOT NULL THEN
    RAISE EXCEPTION 'Boîtier retiré' USING ERRCODE = 'check_violation', CONSTRAINT = 'device_mapping_released';
  END IF;
  -- Une heure se saisit à la minute ; avant l'attribution exacte, aucune position n'entre de toute façon.
  IF NEW.valid_from < date_trunc('minute', device.assigned_at) THEN
    RAISE EXCEPTION 'Avant l''attribution' USING ERRCODE = 'check_violation', CONSTRAINT = 'device_mapping_before';
  END IF;
  IF EXISTS (
    SELECT FROM telemetry.device_mapping m
    WHERE m.tenant_id = NEW.tenant_id AND (m.device_id = NEW.device_id OR m.asset_id = NEW.asset_id)
      AND m.valid_to IS DISTINCT FROM m.valid_from AND coalesce(m.valid_to, 'infinity') > NEW.valid_from
      AND m.valid_from < coalesce(NEW.valid_to, 'infinity')
  ) THEN
    RAISE EXCEPTION 'Périodes qui se croisent' USING ERRCODE = 'check_violation', CONSTRAINT = 'device_mapping_overlap';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER device_mapping_guard BEFORE INSERT OR UPDATE ON telemetry.device_mapping FOR EACH ROW
  EXECUTE FUNCTION telemetry.guard_mapping();

-- L'attribution et le retrait portent l'heure de la base ; le retrait ferme la période en cours, et ne se défait pas.
CREATE FUNCTION telemetry.guard_device() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.assigned_at := clock_timestamp();
    IF num_nonnulls(NEW.released_at, NEW.released_by, NEW.release_reason) > 0 THEN
      RAISE EXCEPTION 'Déjà retiré' USING ERRCODE = 'check_violation', CONSTRAINT = 'device_released';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.released_at IS NOT NULL OR NEW.released_by IS NULL
    OR (to_jsonb(NEW) - '{released_at,released_by,release_reason}'::text[])
      <> (to_jsonb(OLD) - '{released_at,released_by,release_reason}'::text[]) THEN
    RAISE EXCEPTION 'Un boîtier se retire une seule fois' USING ERRCODE = 'check_violation', CONSTRAINT = 'device_released';
  END IF;
  NEW.released_at := clock_timestamp();
  UPDATE telemetry.device_mapping m SET valid_to = greatest(NEW.released_at, m.valid_from)
  WHERE m.tenant_id = NEW.tenant_id AND m.device_id = NEW.id AND m.valid_to IS NULL;
  RETURN NEW;
END
$$;
CREATE TRIGGER device_guard BEFORE INSERT OR UPDATE ON telemetry.device FOR EACH ROW
  EXECUTE FUNCTION telemetry.guard_device();

-- Les numéros vus chez la source et attribués à personne : mis à part, sans aucune position, visibles d'aucun client.
CREATE TABLE telemetry.unknown_device (
  ident text PRIMARY KEY CHECK (length(ident) BETWEEN 1 AND 64),
  first_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
GRANT SELECT, INSERT (ident), UPDATE (last_seen_at), DELETE ON telemetry.unknown_device TO nt_definer;

-- ————— Réception —————

-- La boîte de réception commune : le message tel qu'il est arrivé, avant d'être jugé. Effacé après quelques jours (§37.1).
CREATE TABLE telemetry.telemetry_inbox (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  device_id uuid NOT NULL,
  source text NOT NULL CHECK (source = 'FLESPI'),
  measured_at timestamptz NOT NULL,
  -- L'heure où la source l'a reçu ; NULL : elle ne la dit pas.
  received_at timestamptz,
  ingested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  payload jsonb NOT NULL CONSTRAINT telemetry_inbox_payload_size CHECK (octet_length(payload::text) <= 4096),
  -- Un boîtier peut dire deux choses à la même heure : un signe de vie, puis une position. Seul le même message est un doublon.
  payload_key text NOT NULL GENERATED ALWAYS AS (md5(payload::text)) STORED,
  state text NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING', 'DONE', 'REJECTED')),
  -- FUTURE : heure à venir ; UNREADABLE : position illisible ; CLOSED : le mode a été éteint avant qu'il soit jugé.
  rejection text CHECK (rejection IN ('FUTURE', 'UNREADABLE', 'CLOSED')),
  UNIQUE (tenant_id, id),
  CONSTRAINT telemetry_inbox_message_key UNIQUE (tenant_id, device_id, source, measured_at, payload_key),
  CHECK ((state = 'REJECTED') = (rejection IS NOT NULL)),
  FOREIGN KEY (tenant_id, device_id) REFERENCES telemetry.device (tenant_id, id)
);
CREATE INDEX telemetry_inbox_pending_idx ON telemetry.telemetry_inbox (tenant_id, measured_at) WHERE state = 'PENDING';
CREATE INDEX telemetry_inbox_age_idx ON telemetry.telemetry_inbox (tenant_id, ingested_at);
ALTER TABLE telemetry.telemetry_inbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE telemetry.telemetry_inbox FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON telemetry.telemetry_inbox
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, device_id, source, measured_at, received_at, payload), UPDATE (state, rejection), DELETE
  ON telemetry.telemetry_inbox TO nt_worker;
GRANT SELECT (tenant_id, device_id, measured_at, rejection) ON telemetry.telemetry_inbox TO nt_definer;

-- Une position par boîtier et par seconde, quelle que soit la source. Sans latitude ni longitude : le boîtier a donné
-- signe de vie sans savoir où il était. Jamais de vitesse.
CREATE TABLE telemetry.gps_position (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  device_id uuid NOT NULL,
  source text NOT NULL CHECK (source = 'FLESPI'),
  -- Reçue en mode essai : montrée avec sa marque, sans effet sur une alerte, un indicateur ou un compteur.
  trial boolean NOT NULL,
  measured_at timestamptz NOT NULL CONSTRAINT gps_position_whole_second CHECK (extract(epoch FROM measured_at) % 1 = 0),
  received_at timestamptz,
  ingested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  latitude numeric(8, 6),
  longitude numeric(9, 6),
  UNIQUE (tenant_id, id),
  CONSTRAINT gps_position_measure_key UNIQUE (tenant_id, device_id, measured_at),
  CONSTRAINT gps_position_both CHECK (num_nonnulls(latitude, longitude) IN (0, 2)),
  CONSTRAINT gps_position_range CHECK (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180),
  FOREIGN KEY (tenant_id, device_id) REFERENCES telemetry.device (tenant_id, id)
);
CREATE INDEX gps_position_age_idx ON telemetry.gps_position (tenant_id, measured_at);
ALTER TABLE telemetry.gps_position ENABLE ROW LEVEL SECURITY;
ALTER TABLE telemetry.gps_position FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON telemetry.gps_position
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT ON telemetry.gps_position TO nt_app;
GRANT SELECT, INSERT (tenant_id, device_id, source, measured_at, received_at, latitude, longitude),
  UPDATE (received_at, latitude, longitude), DELETE
  ON telemetry.gps_position TO nt_worker;

-- Le verrou : rien n'entre pour un client éteint, réel ou suspendu, ni hors du temps où le boîtier est le sien.
CREATE FUNCTION telemetry.guard_reception() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  mode text;
  device record;
BEGIN
  -- Une ligne pour un autre client que celui du contexte : la politique la refuse.
  IF NEW.tenant_id IS DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '')::uuid THEN
    RETURN NEW;
  END IF;
  mode := telemetry.flespi_mode(NEW.tenant_id);
  IF mode = 'DISABLED' THEN
    RAISE EXCEPTION 'Réception éteinte pour ce client' USING ERRCODE = 'check_violation', CONSTRAINT = 'telemetry_closed';
  END IF;
  SELECT d.assigned_at, d.released_at INTO device FROM telemetry.device d
  WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.device_id;
  -- Boîtier absent chez ce client : la politique ou la clé étrangère refusera. Une position se garde à la seconde.
  IF FOUND AND (NEW.measured_at < date_trunc('second', device.assigned_at) OR NEW.measured_at >= device.released_at) THEN
    RAISE EXCEPTION 'Boîtier non attribué à cette heure' USING ERRCODE = 'check_violation', CONSTRAINT = 'telemetry_device_period';
  END IF;
  IF TG_TABLE_NAME = 'gps_position' THEN
    -- La marge admise pour l'horloge d'un boîtier est un réglage de la plateforme ; une heure est son plafond.
    IF NEW.measured_at > clock_timestamp() + interval '1 hour' THEN
      RAISE EXCEPTION 'Position future' USING ERRCODE = 'check_violation', CONSTRAINT = 'gps_position_future';
    END IF;
    NEW.trial := mode = 'TEST_ONLY';
  END IF;
  NEW.ingested_at := clock_timestamp();
  RETURN NEW;
END
$$;
CREATE TRIGGER telemetry_inbox_guard BEFORE INSERT ON telemetry.telemetry_inbox FOR EACH ROW
  EXECUTE FUNCTION telemetry.guard_reception();
CREATE TRIGGER gps_position_guard BEFORE INSERT ON telemetry.gps_position FOR EACH ROW
  EXECUTE FUNCTION telemetry.guard_reception();
-- Une position reçue après un signe de vie de la même seconde le complète. Une position connue ne change plus.
CREATE FUNCTION telemetry.guard_completion() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF OLD.latitude IS NOT NULL OR NEW.latitude IS NULL THEN
    RAISE EXCEPTION 'Une position ne se réécrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'gps_position_known';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER gps_position_completion BEFORE UPDATE ON telemetry.gps_position FOR EACH ROW
  EXECUTE FUNCTION telemetry.guard_completion();
-- Un message se juge une fois.
CREATE FUNCTION telemetry.guard_judgement() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.state <> 'PENDING' THEN
    RAISE EXCEPTION 'Message déjà jugé' USING ERRCODE = 'check_violation', CONSTRAINT = 'telemetry_inbox_judged';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER telemetry_inbox_judgement BEFORE UPDATE ON telemetry.telemetry_inbox FOR EACH ROW
  EXECUTE FUNCTION telemetry.guard_judgement();

-- ————— Fonctions étroites du worker —————

-- Les boîtiers à lire maintenant, clients éteints et suspendus exclus : à qui est ce numéro, depuis quand, et jusqu'où
-- on a déjà lu. Aucune position.
CREATE FUNCTION telemetry.flespi_devices()
RETURNS TABLE (tenant_id uuid, device_id uuid, ident text, assigned_at timestamptz, last_measured_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT d.tenant_id, d.id, d.ident, d.assigned_at,
    (SELECT max(i.measured_at) FROM telemetry.telemetry_inbox i
      WHERE i.tenant_id = d.tenant_id AND i.device_id = d.id AND i.rejection IS DISTINCT FROM 'FUTURE')
  FROM telemetry.device d
  WHERE d.released_at IS NULL AND telemetry.flespi_mode(d.tenant_id) <> 'DISABLED'
  ORDER BY d.tenant_id, d.id
$$;
-- Les clients qui ont eu un boîtier, même suspendus : leurs vieilles positions s'effacent aussi. Identifiants seulement.
CREATE FUNCTION telemetry.tenants_with_devices() RETURNS TABLE (tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT DISTINCT d.tenant_id FROM telemetry.device d ORDER BY 1
$$;
-- Met à part les numéros attribués à personne, oublie ceux qui le sont devenus et ceux qu'on ne voit plus. Ne rend rien.
CREATE FUNCTION telemetry.note_unknown_devices(p_idents text[], p_keep_days integer) RETURNS SETOF void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO telemetry.unknown_device (ident)
  SELECT DISTINCT seen.ident FROM unnest(p_idents[1:1000]) AS seen (ident)
  WHERE length(seen.ident) BETWEEN 1 AND 64
    AND NOT EXISTS (SELECT FROM telemetry.device d WHERE d.ident = seen.ident AND d.released_at IS NULL)
  ON CONFLICT (ident) DO UPDATE SET last_seen_at = clock_timestamp();
  DELETE FROM telemetry.unknown_device u
  WHERE u.last_seen_at < clock_timestamp() - make_interval(days => p_keep_days)
    OR EXISTS (SELECT FROM telemetry.device d WHERE d.ident = u.ident AND d.released_at IS NULL)
$$;
GRANT EXECUTE ON FUNCTION telemetry.flespi_devices(), telemetry.tenants_with_devices(),
  telemetry.note_unknown_devices(text[], integer) TO nt_worker;
GRANT CREATE ON SCHEMA telemetry TO nt_definer;
ALTER FUNCTION telemetry.flespi_devices() OWNER TO nt_definer;
ALTER FUNCTION telemetry.tenants_with_devices() OWNER TO nt_definer;
ALTER FUNCTION telemetry.note_unknown_devices(text[], integer) OWNER TO nt_definer;
REVOKE CREATE ON SCHEMA telemetry FROM nt_definer;

-- ————— Carnet de la loi 18-07 —————

-- Un écran qui se rafraîchit seul relit les mêmes positions chaque minute : une lecture par la même personne, pour la
-- même finalité, le même sujet et le même jour de données, compte une fois par fenêtre. La première est toujours inscrite.
-- `covered_day` : le jour des données lues, quand la lecture en choisit un (le trajet d'un jour passé).
ALTER TABLE privacy.processing_activity_log ADD COLUMN covered_day date;
CREATE FUNCTION privacy.record_repeated_reading(p_purpose text, p_subject_type text, p_subject_ids uuid[], p_minutes integer, p_day date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  tenant uuid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  actor record;
BEGIN
  IF tenant IS NULL OR p_minutes IS NULL OR p_minutes NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'Lecture mal décrite' USING ERRCODE = 'check_violation', CONSTRAINT = 'processing_reading';
  END IF;
  SELECT a.kind, a.actor_id INTO actor FROM ops.current_actor(tenant) a;
  INSERT INTO privacy.processing_activity_log (tenant_id, operation, purpose, subject_type, subject_id, covered_day)
  SELECT DISTINCT tenant, 'READ', p_purpose, p_subject_type, subject.id, p_day FROM unnest(p_subject_ids) AS subject (id)
  WHERE NOT EXISTS (
    SELECT FROM privacy.processing_activity_log l
    WHERE l.tenant_id = tenant AND l.subject_type = p_subject_type AND l.subject_id = subject.id
      AND l.operation = 'READ' AND l.purpose = p_purpose AND l.actor_kind = actor.kind
      AND l.actor_id IS NOT DISTINCT FROM actor.actor_id AND l.covered_day IS NOT DISTINCT FROM p_day
      AND l.at > clock_timestamp() - make_interval(mins => p_minutes)
  );
END
$$;
GRANT EXECUTE ON FUNCTION privacy.record_repeated_reading(text, text, uuid[], integer, date) TO nt_app;
GRANT INSERT (tenant_id, operation, purpose, subject_type, subject_id, covered_day),
  SELECT (tenant_id, operation, purpose, subject_type, subject_id, covered_day, actor_kind, actor_id, at)
  ON privacy.processing_activity_log TO nt_definer;
GRANT CREATE ON SCHEMA privacy TO nt_definer;
ALTER FUNCTION privacy.record_repeated_reading(text, text, uuid[], integer, date) OWNER TO nt_definer;
REVOKE CREATE ON SCHEMA privacy FROM nt_definer;

-- ————— Droits —————

-- Voir les positions est un droit à part de la lecture du parc. L'exploitation et l'administrateur du client l'ont ;
-- à confirmer par Akram.
INSERT INTO iam.permission (code) VALUES ('position.read'), ('device.manage');
INSERT INTO iam.role_permission (role_code, permission_code)
SELECT role, permission FROM unnest(ARRAY['TENANT_ADMIN', 'FLEET_MANAGER']) AS role,
  unnest(ARRAY['position.read', 'device.manage']) AS permission;

-- ————— Journal d'audit —————

-- Le nom de l'exploitant et ses motifs restent dans leur table : le journal du client ne les recopie pas.
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON telemetry.tenant_setting
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row('changed_by', 'reason');
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON telemetry.device
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row('proof', 'assigned_by', 'released_by', 'release_reason');
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON telemetry.device_mapping
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- migrate:down
