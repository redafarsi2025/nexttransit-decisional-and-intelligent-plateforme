-- migrate:up
-- Outbox, journal des événements chaîné, réceptions et lettres mortes (document maître, §8.1 et §30.6 ;
-- docs/gate-0/01-schema-noyau.md, partie 3.1).
-- Le module écrit l'événement dans l'outbox, dans sa propre transaction (S-02). À la validation, un
-- déclencheur différé l'ajoute au journal du client, numéroté et chaîné ; le compteur du client n'est
-- verrouillé qu'à ce moment (S-23). Le worker publie ensuite l'outbox ; chaque consommateur garde une
-- réception, ce qui rend une double livraison sans effet.

CREATE TABLE events.outbox_event (
  id uuid PRIMARY KEY DEFAULT uuidv7(), -- event_id
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  event_type text NOT NULL CHECK (event_type ~ '^[A-Z][A-Za-z0-9]+$'),
  schema_version integer NOT NULL CHECK (schema_version > 0),
  idempotency_key text NOT NULL CHECK (btrim(idempotency_key) <> ''),
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  published_at timestamptz,
  legal_entity_id uuid,
  org_scope uuid,
  source_module text NOT NULL CHECK (source_module ~ '^[a-z][a-z-]*$'),
  aggregate_type text NOT NULL CHECK (aggregate_type ~ '^[a-z][a-z_]*$'),
  aggregate_id uuid NOT NULL,
  aggregate_version integer NOT NULL CHECK (aggregate_version > 0),
  actor_id uuid,
  system_actor text CHECK (btrim(system_actor) <> ''),
  actor_role text CHECK (btrim(actor_role) <> ''),
  source_channel text NOT NULL CHECK (source_channel IN ('web', 'mobile', 'import', 'api', 'job')),
  correlation_id uuid NOT NULL,
  causation_id uuid,
  workflow_id uuid,
  -- Les tables visées par ces trois colonnes arrivent avec l'import et les preuves : aucune clé encore.
  source_record_id uuid,
  source_level text CHECK (source_level IN ('N0', 'N1', 'N2', 'N3')),
  ingestion_batch_id uuid,
  evidence_ids uuid[] NOT NULL DEFAULT '{}',
  quality_status text CHECK (quality_status IN ('VALID', 'STALE', 'OUT_OF_RANGE', 'INCONSISTENT',
    'UNVERIFIED', 'QUARANTINED', 'MISSING', 'INSUFFICIENT_DATA', 'NOT_AVAILABLE')),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  UNIQUE (tenant_id, id),
  -- Un producteur qui rejoue la même commande ne crée pas un second événement.
  CONSTRAINT outbox_event_idempotency_key UNIQUE (tenant_id, source_module, idempotency_key),
  CONSTRAINT outbox_event_actor_check CHECK ((actor_id IS NULL) <> (system_actor IS NULL)),
  CONSTRAINT outbox_event_legal_entity_fkey FOREIGN KEY (tenant_id, legal_entity_id)
    REFERENCES org.legal_entity (tenant_id, id),
  CONSTRAINT outbox_event_org_scope_fkey FOREIGN KEY (tenant_id, org_scope)
    REFERENCES org.org_node (tenant_id, id)
);
CREATE INDEX outbox_event_pending_idx ON events.outbox_event (tenant_id, recorded_at, id)
  WHERE published_at IS NULL;
ALTER TABLE events.outbox_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE events.outbox_event FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON events.outbox_event
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
-- Publié une fois pour toutes.
CREATE TRIGGER outbox_event_published_once BEFORE UPDATE ON events.outbox_event FOR EACH ROW
  WHEN (OLD.published_at IS NOT NULL OR NEW.published_at IS NULL)
  EXECUTE FUNCTION iam.refuse_change();

-- Les colonnes de l'enveloppe, sans published_at (transport), avec le numéro et les empreintes.
CREATE TABLE events.event_log (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  tenant_sequence bigint NOT NULL CHECK (tenant_sequence > 0),
  event_type text NOT NULL,
  schema_version integer NOT NULL,
  idempotency_key text NOT NULL,
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL,
  legal_entity_id uuid,
  org_scope uuid,
  source_module text NOT NULL,
  aggregate_type text NOT NULL,
  aggregate_id uuid NOT NULL,
  aggregate_version integer NOT NULL,
  actor_id uuid,
  system_actor text,
  actor_role text,
  source_channel text NOT NULL,
  correlation_id uuid NOT NULL,
  causation_id uuid,
  workflow_id uuid,
  source_record_id uuid,
  source_level text,
  ingestion_batch_id uuid,
  evidence_ids uuid[] NOT NULL,
  quality_status text,
  payload jsonb NOT NULL,
  -- Empreinte de l'entrée précédente, et du contenu de celle-ci (events.chain_faults).
  previous_hash bytea NOT NULL CHECK (length(previous_hash) = 32),
  payload_hash bytea NOT NULL CHECK (length(payload_hash) = 32),
  UNIQUE (tenant_id, id),
  CONSTRAINT event_log_sequence_key UNIQUE (tenant_id, tenant_sequence)
);
ALTER TABLE events.event_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE events.event_log FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON events.event_log
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE TRIGGER event_log_append_only BEFORE UPDATE OR DELETE ON events.event_log
  FOR EACH ROW EXECUTE FUNCTION ops.refuse_rewrite();
CREATE TRIGGER event_log_no_truncate BEFORE TRUNCATE ON events.event_log
  FOR EACH STATEMENT EXECUTE FUNCTION ops.refuse_rewrite();
GRANT SELECT ON events.event_log TO nt_worker;

-- Une ligne par client : dernier numéro et empreinte de la dernière entrée. Écrite par chain_event seul.
CREATE TABLE events.event_sequence (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  last_sequence bigint NOT NULL DEFAULT 0 CHECK (last_sequence >= 0),
  last_hash bytea NOT NULL DEFAULT decode(repeat('00', 32), 'hex') CHECK (length(last_hash) = 32),
  UNIQUE (tenant_id, id),
  CONSTRAINT event_sequence_tenant_key UNIQUE (tenant_id)
);
ALTER TABLE events.event_sequence ENABLE ROW LEVEL SECURITY;
ALTER TABLE events.event_sequence FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON events.event_sequence
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT ON events.event_sequence TO nt_worker;

-- Réception d'un événement par un consommateur, écrite dans la transaction de son effet.
CREATE TABLE events.consumer_receipt (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  consumer text NOT NULL CHECK (consumer ~ '^[a-z][a-z0-9.-]*$'),
  event_id uuid NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id, id),
  CONSTRAINT consumer_receipt_once UNIQUE (tenant_id, consumer, event_id),
  CONSTRAINT consumer_receipt_event_fkey FOREIGN KEY (tenant_id, event_id)
    REFERENCES events.event_log (tenant_id, id)
);
ALTER TABLE events.consumer_receipt ENABLE ROW LEVEL SECURITY;
ALTER TABLE events.consumer_receipt FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON events.consumer_receipt
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE TRIGGER consumer_receipt_append_only BEFORE UPDATE OR DELETE ON events.consumer_receipt
  FOR EACH ROW EXECUTE FUNCTION ops.refuse_rewrite();
GRANT SELECT, INSERT (tenant_id, consumer, event_id) ON events.consumer_receipt TO nt_worker;

-- Un consommateur qui échoue encore après ses essais. `error` est un code, jamais un message avec données.
CREATE TABLE events.dead_letter (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  event_id uuid NOT NULL,
  consumer text NOT NULL CHECK (consumer ~ '^[a-z][a-z0-9.-]*$'),
  error text NOT NULL CHECK (error ~ '^[A-Za-z0-9_.-]{1,100}$'),
  attempts integer NOT NULL CHECK (attempts > 0),
  failed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  CONSTRAINT dead_letter_event_fkey FOREIGN KEY (tenant_id, event_id)
    REFERENCES events.event_log (tenant_id, id)
);
CREATE UNIQUE INDEX dead_letter_open_key ON events.dead_letter (tenant_id, consumer, event_id)
  WHERE resolved_at IS NULL;
ALTER TABLE events.dead_letter ENABLE ROW LEVEL SECURITY;
ALTER TABLE events.dead_letter FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON events.dead_letter
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, event_id, consumer, error, attempts),
  UPDATE (error, attempts, failed_at, version)
  ON events.dead_letter TO nt_worker;

-- Ce que le module ou la tâche écrit ; l'identifiant, l'heure d'écriture et la publication viennent de la base.
-- L'API relit les événements de son client (RLS) ; elle ne les modifie pas.
GRANT SELECT,
  INSERT (tenant_id, event_type, schema_version, idempotency_key, occurred_at, legal_entity_id, org_scope,
    source_module, aggregate_type, aggregate_id, aggregate_version, actor_id, system_actor, actor_role,
    source_channel, correlation_id, causation_id, workflow_id, source_record_id, source_level,
    ingestion_batch_id, evidence_ids, quality_status, payload)
  ON events.outbox_event TO nt_app;
GRANT SELECT,
  INSERT (tenant_id, event_type, schema_version, idempotency_key, occurred_at, legal_entity_id, org_scope,
    source_module, aggregate_type, aggregate_id, aggregate_version, actor_id, system_actor, actor_role,
    source_channel, correlation_id, causation_id, workflow_id, source_record_id, source_level,
    ingestion_batch_id, evidence_ids, quality_status, payload),
  UPDATE (published_at)
  ON events.outbox_event TO nt_worker;

-- Ajoute l'événement au journal de son client, à la validation de la transaction qui l'a écrit.
-- Le contenu est rendu en texte en UTC : l'empreinte ne dépend pas du fuseau de la session.
CREATE FUNCTION events.chain_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET "TimeZone" = 'UTC' AS $$
DECLARE
  v_sequence bigint;
  v_previous bytea;
  v_payload bytea;
BEGIN
  INSERT INTO events.event_sequence (tenant_id) VALUES (NEW.tenant_id)
    ON CONFLICT (tenant_id) DO NOTHING;
  SELECT s.last_sequence + 1, s.last_hash INTO v_sequence, v_previous
    FROM events.event_sequence s WHERE s.tenant_id = NEW.tenant_id FOR UPDATE;
  v_payload := sha256(convert_to((to_jsonb(NEW) - 'published_at')::text, 'UTF8'));
  INSERT INTO events.event_log (
    id, tenant_id, tenant_sequence, event_type, schema_version, idempotency_key, occurred_at, recorded_at,
    legal_entity_id, org_scope, source_module, aggregate_type, aggregate_id, aggregate_version, actor_id,
    system_actor, actor_role, source_channel, correlation_id, causation_id, workflow_id, source_record_id,
    source_level, ingestion_batch_id, evidence_ids, quality_status, payload, previous_hash, payload_hash
  ) VALUES (
    NEW.id, NEW.tenant_id, v_sequence, NEW.event_type, NEW.schema_version, NEW.idempotency_key,
    NEW.occurred_at, NEW.recorded_at, NEW.legal_entity_id, NEW.org_scope, NEW.source_module,
    NEW.aggregate_type, NEW.aggregate_id, NEW.aggregate_version, NEW.actor_id, NEW.system_actor,
    NEW.actor_role, NEW.source_channel, NEW.correlation_id, NEW.causation_id, NEW.workflow_id,
    NEW.source_record_id, NEW.source_level, NEW.ingestion_batch_id, NEW.evidence_ids, NEW.quality_status,
    NEW.payload, v_previous, v_payload
  );
  UPDATE events.event_sequence
    SET last_sequence = v_sequence, last_hash = sha256(v_previous || v_payload)
    WHERE tenant_id = NEW.tenant_id;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER outbox_event_chain AFTER INSERT ON events.outbox_event
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION events.chain_event();

-- Les clients actifs qui ont un événement à publier. Identifiants seulement.
CREATE FUNCTION events.tenants_with_pending_events() RETURNS TABLE (tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT DISTINCT o.tenant_id
  FROM events.outbox_event o JOIN iam.tenant t ON t.tenant_id = o.tenant_id
  WHERE o.published_at IS NULL AND t.status = 'ACTIVE'
  ORDER BY 1
$$;

GRANT SELECT (tenant_id, published_at) ON events.outbox_event TO nt_definer;
GRANT SELECT (tenant_id, last_sequence, last_hash), INSERT (tenant_id), UPDATE (last_sequence, last_hash)
  ON events.event_sequence TO nt_definer;
GRANT INSERT ON events.event_log TO nt_definer;
GRANT EXECUTE ON FUNCTION events.tenants_with_pending_events() TO nt_worker;
GRANT CREATE ON SCHEMA events TO nt_definer;
ALTER FUNCTION events.chain_event() OWNER TO nt_definer;
ALTER FUNCTION events.tenants_with_pending_events() OWNER TO nt_definer;
REVOKE CREATE ON SCHEMA events FROM nt_definer;

-- Ce qui ne va pas dans le journal du client de la transaction ; aucune ligne si tout est intact.
-- content : contenu modifié ; link : chaîne rompue ; gap : numéro manquant ou en double ;
-- head : dernière entrée différente du compteur du client.
CREATE FUNCTION events.chain_faults() RETURNS TABLE (tenant_sequence bigint, fault text)
LANGUAGE sql STABLE SET search_path = '' SET "TimeZone" = 'UTC' AS $$
  WITH entries AS (
    SELECT e.tenant_sequence, e.previous_hash, e.payload_hash,
      sha256(convert_to(
        (to_jsonb(e) - '{tenant_sequence,previous_hash,payload_hash}'::text[])::text, 'UTF8'
      )) AS computed,
      lag(sha256(e.previous_hash || e.payload_hash)) OVER w AS expected_previous,
      lag(e.tenant_sequence) OVER w AS previous_sequence
    FROM events.event_log e
    WINDOW w AS (ORDER BY e.tenant_sequence)
  ), last_entry AS (
    SELECT e.tenant_sequence, sha256(e.previous_hash || e.payload_hash) AS hash
    FROM events.event_log e ORDER BY e.tenant_sequence DESC LIMIT 1
  )
  SELECT tenant_sequence, 'content' FROM entries WHERE computed <> payload_hash
  UNION ALL
  SELECT tenant_sequence, 'link' FROM entries
  WHERE previous_hash <> coalesce(expected_previous, decode(repeat('00', 32), 'hex'))
  UNION ALL
  SELECT tenant_sequence, 'gap' FROM entries
  WHERE tenant_sequence <> coalesce(previous_sequence, 0) + 1
  UNION ALL
  SELECT s.last_sequence, 'head' FROM events.event_sequence s
  WHERE s.last_sequence <> coalesce((SELECT tenant_sequence FROM last_entry), 0)
    OR s.last_hash <> coalesce((SELECT hash FROM last_entry), decode(repeat('00', 32), 'hex'))
  ORDER BY 1, 2
$$;
GRANT EXECUTE ON FUNCTION events.chain_faults() TO nt_worker;

-- migrate:down
