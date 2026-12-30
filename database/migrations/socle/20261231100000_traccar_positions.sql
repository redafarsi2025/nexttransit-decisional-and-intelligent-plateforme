-- migrate:up
-- Traccar principal et Flespi de secours. Les deux sources alimentent la même inbox et la même position canonique.
-- Les identifiants Traccar restent une correspondance technique, jamais une frontière de client.

ALTER TABLE telemetry.telemetry_inbox DROP CONSTRAINT telemetry_inbox_source_check;
ALTER TABLE telemetry.telemetry_inbox ADD CONSTRAINT telemetry_inbox_source_check CHECK (source IN ('FLESPI', 'TRACCAR'));
ALTER TABLE telemetry.gps_position DROP CONSTRAINT gps_position_source_check;
ALTER TABLE telemetry.gps_position ADD CONSTRAINT gps_position_source_check CHECK (source IN ('FLESPI', 'TRACCAR'));

-- Correspondance obtenue uniquement par l'API authentifiée Traccar : id numérique -> uniqueId (IMEI).
-- Un changement d'IMEI pour un id existant est verrouillé en conflit ; aucune réaffectation silencieuse.
CREATE TABLE telemetry.traccar_device (
  traccar_id bigint PRIMARY KEY CHECK (traccar_id > 0),
  ident text NOT NULL CHECK (ident ~ '^[0-9A-Za-z][0-9A-Za-z._:-]{2,63}$'),
  first_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  identity_conflict boolean NOT NULL DEFAULT false
);
CREATE INDEX traccar_device_ident_idx ON telemetry.traccar_device (ident);
GRANT SELECT, INSERT (traccar_id, ident), UPDATE (last_seen_at, identity_conflict)
  ON telemetry.traccar_device TO nt_definer;
GRANT SELECT (source) ON telemetry.telemetry_inbox TO nt_definer;

-- Les ids Traccar reçus sans correspondance restent une quarantaine technique, sans coordonnées ni tenant.
CREATE TABLE telemetry.unknown_traccar_device (
  traccar_id bigint PRIMARY KEY CHECK (traccar_id > 0),
  first_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
GRANT SELECT, INSERT (traccar_id), UPDATE (last_seen_at), DELETE ON telemetry.unknown_traccar_device TO nt_definer;

-- Synchronise seulement les paires vérifiées par l'API Traccar. Les doublons d'IMEI seront exclus à la lecture.
CREATE FUNCTION telemetry.sync_traccar_devices(p_devices jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  bad boolean;
BEGIN
  IF p_devices IS NULL OR jsonb_typeof(p_devices) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Liste Traccar invalide' USING ERRCODE = 'check_violation', CONSTRAINT = 'traccar_devices_payload';
  END IF;
  IF jsonb_array_length(p_devices) > 1000 THEN
    RAISE EXCEPTION 'Liste Traccar trop longue' USING ERRCODE = 'check_violation', CONSTRAINT = 'traccar_devices_payload';
  END IF;
  SELECT EXISTS (
    SELECT FROM jsonb_to_recordset(p_devices) AS one(id bigint, "uniqueId" text)
    WHERE one.id IS NULL OR one.id <= 0 OR one.id > 9007199254740991 OR one."uniqueId" IS NULL
      OR one."uniqueId" !~ '^[0-9A-Za-z][0-9A-Za-z._:-]{2,63}$'
  ) INTO bad;
  IF bad OR EXISTS (
    SELECT FROM jsonb_to_recordset(p_devices) AS one(id bigint, "uniqueId" text)
    GROUP BY one.id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Identité Traccar invalide' USING ERRCODE = 'check_violation', CONSTRAINT = 'traccar_devices_identity';
  END IF;

  -- Le même id Traccar ne peut pas être silencieusement réaffecté à un autre boîtier.
  UPDATE telemetry.traccar_device saved
  SET identity_conflict = true, last_seen_at = clock_timestamp()
  FROM jsonb_to_recordset(p_devices) AS one(id bigint, "uniqueId" text)
  WHERE saved.traccar_id = one.id AND saved.ident <> one."uniqueId";

  INSERT INTO telemetry.traccar_device (traccar_id, ident)
  SELECT one.id, one."uniqueId"
  FROM jsonb_to_recordset(p_devices) AS one(id bigint, "uniqueId" text)
  ON CONFLICT (traccar_id) DO UPDATE SET last_seen_at = clock_timestamp()
  WHERE telemetry.traccar_device.ident = excluded.ident
    AND NOT telemetry.traccar_device.identity_conflict;

  -- La quarantaine est purgée uniquement par note_unknown_traccar_devices, après résolution métier.
END
$$;

-- Le registre renvoie les périodes d'attribution historiques encore dans la fenêtre brute.
-- Une position tardive est résolue par l'intervalle d'attribution à l'heure mesurée, jamais par le titulaire actuel.
CREATE FUNCTION telemetry.traccar_devices(p_keep_days integer)
RETURNS TABLE (
  traccar_id double precision,
  tenant_id uuid,
  device_id uuid,
  ident text,
  assigned_at timestamptz,
  released_at timestamptz,
  last_measured_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT mapped.traccar_id::double precision, d.tenant_id, d.id, d.ident, d.assigned_at, d.released_at,
    (SELECT max(i.measured_at) FROM telemetry.telemetry_inbox i
      WHERE i.tenant_id = d.tenant_id AND i.device_id = d.id AND i.source = 'TRACCAR'
        AND i.rejection IS DISTINCT FROM 'FUTURE')
  FROM telemetry.traccar_device mapped
  JOIN telemetry.device d ON d.ident = mapped.ident
  JOIN (
    SELECT ident FROM telemetry.traccar_device
    WHERE NOT identity_conflict GROUP BY ident HAVING count(*) = 1
  ) unique_ident ON unique_ident.ident = mapped.ident
  WHERE NOT mapped.identity_conflict
    AND p_keep_days BETWEEN 1 AND 90
    AND (d.released_at IS NULL OR d.released_at >= current_timestamp - make_interval(days => p_keep_days))
    AND telemetry.flespi_mode(d.tenant_id) <> 'DISABLED'
  ORDER BY mapped.traccar_id, d.assigned_at
$$;

CREATE FUNCTION telemetry.traccar_target(p_traccar_id bigint, p_measured_at timestamptz, p_keep_days integer)
RETURNS TABLE (
  traccar_id double precision,
  tenant_id uuid,
  device_id uuid,
  ident text,
  assigned_at timestamptz,
  released_at timestamptz,
  last_measured_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT mapped.traccar_id::double precision, d.tenant_id, d.id, d.ident, d.assigned_at, d.released_at,
    (SELECT max(i.measured_at) FROM telemetry.telemetry_inbox i
      WHERE i.tenant_id = d.tenant_id AND i.device_id = d.id AND i.source = 'TRACCAR'
        AND i.rejection IS DISTINCT FROM 'FUTURE')
  FROM telemetry.traccar_device mapped
  JOIN telemetry.device d ON d.ident = mapped.ident
  JOIN (
    SELECT ident FROM telemetry.traccar_device
    WHERE NOT identity_conflict GROUP BY ident HAVING count(*) = 1
  ) unique_ident ON unique_ident.ident = mapped.ident
  WHERE mapped.traccar_id = p_traccar_id
    AND NOT mapped.identity_conflict
    AND p_keep_days BETWEEN 1 AND 90
    AND p_measured_at >= current_timestamp - make_interval(days => p_keep_days)
    AND d.assigned_at <= p_measured_at
    AND (d.released_at IS NULL OR p_measured_at < d.released_at)
    AND (d.released_at IS NULL OR d.released_at >= current_timestamp - make_interval(days => p_keep_days))
    AND telemetry.flespi_mode(d.tenant_id) <> 'DISABLED'
  ORDER BY d.assigned_at DESC
  LIMIT 1
$$;

-- Identifiants seulement : jamais les positions reçues d'un boîtier inconnu.
CREATE FUNCTION telemetry.note_unknown_traccar_devices(p_ids bigint[], p_keep_days integer)
RETURNS SETOF void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_keep_days IS NULL OR p_keep_days NOT BETWEEN 1 AND 90 THEN
    RAISE EXCEPTION 'Durée de quarantaine invalide' USING ERRCODE = 'check_violation', CONSTRAINT = 'traccar_unknown_keep_days';
  END IF;
  INSERT INTO telemetry.unknown_traccar_device (traccar_id)
  SELECT DISTINCT seen.id FROM unnest(p_ids[1:1000]) AS seen (id)
  WHERE seen.id > 0 AND NOT EXISTS (
    SELECT FROM telemetry.traccar_devices(p_keep_days) known WHERE known.traccar_id = seen.id
  )
  ON CONFLICT (traccar_id) DO UPDATE SET last_seen_at = clock_timestamp();

  DELETE FROM telemetry.unknown_traccar_device u
  WHERE u.last_seen_at < current_timestamp - make_interval(days => p_keep_days)
     OR EXISTS (SELECT FROM telemetry.traccar_devices(p_keep_days) known WHERE known.traccar_id = u.traccar_id);
END
$$;

GRANT CREATE ON SCHEMA telemetry TO nt_definer;
GRANT EXECUTE ON FUNCTION telemetry.sync_traccar_devices(jsonb),
  telemetry.traccar_devices(integer), telemetry.traccar_target(bigint, timestamptz, integer),
  telemetry.note_unknown_traccar_devices(bigint[], integer) TO nt_worker;
SET ROLE nt_definer;
ALTER FUNCTION telemetry.sync_traccar_devices(jsonb) OWNER TO nt_definer;
ALTER FUNCTION telemetry.traccar_devices(integer) OWNER TO nt_definer;
ALTER FUNCTION telemetry.traccar_target(bigint, timestamptz, integer) OWNER TO nt_definer;
ALTER FUNCTION telemetry.note_unknown_traccar_devices(bigint[], integer) OWNER TO nt_definer;
RESET ROLE;
REVOKE CREATE ON SCHEMA telemetry FROM nt_definer;

-- migrate:down
