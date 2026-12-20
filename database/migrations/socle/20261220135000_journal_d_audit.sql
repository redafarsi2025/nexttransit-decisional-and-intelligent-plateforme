-- migrate:up
-- Journal d'audit et carnet des traitements de données personnelles
-- (document maître, §29.4 et §30.6 ; docs/gate-0/01-schema-noyau.md, partie 3.1).
-- L'acteur vient du contexte posé par withTenant (`app.actor_kind`, `app.actor_id`), comme le client.
-- Sans acteur : PLATFORM (fonctions de connexion, tâches, migrations).

-- Ce qui est écrit ne se modifie ni ne s'efface, même par erreur de code ou par le propriétaire.
CREATE FUNCTION ops.refuse_rewrite() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Table en ajout seul : %', TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = 'append_only';
END
$$;

-- Toute modification d'une donnée sensible d'un client. Aucun rôle de l'application ne lit ni n'écrit
-- cette table : seul le déclencheur ops.audit_row l'alimente. La lecture viendra avec son écran et sa permission.
CREATE TABLE ops.audit_log (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- MEMBER : appartenance ; SUPPORT : identité de l'accès temporaire ; PLATFORM : aucun acteur connu.
  actor_kind text NOT NULL CHECK (actor_kind IN ('MEMBER', 'SUPPORT', 'PLATFORM')),
  actor_id uuid,
  action text NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
  object_type text NOT NULL,
  object_id uuid NOT NULL,
  -- La ligne avant et après, sans les colonnes secrètes nommées par le déclencheur.
  before jsonb,
  after jsonb,
  -- Pas encore transmise par l'API : NULL veut dire inconnue.
  ip inet,
  transaction_id xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (tenant_id, id),
  CONSTRAINT audit_log_actor_check CHECK ((actor_kind = 'PLATFORM') = (actor_id IS NULL)),
  CONSTRAINT audit_log_rows_check CHECK (
    CASE action
      WHEN 'INSERT' THEN before IS NULL AND after IS NOT NULL
      WHEN 'UPDATE' THEN before IS NOT NULL AND after IS NOT NULL
      ELSE before IS NOT NULL AND after IS NULL
    END
  )
);
CREATE INDEX audit_log_object_idx ON ops.audit_log (tenant_id, object_type, object_id);
ALTER TABLE ops.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.audit_log FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ops.audit_log
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON ops.audit_log
  FOR EACH ROW EXECUTE FUNCTION ops.refuse_rewrite();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON ops.audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION ops.refuse_rewrite();

-- Carnet de l'art. 41 bis 3 : collecte, consultation, modification, communication, effacement.
-- Lectures comprises (S-04). Réservé au contrôle de légalité : jamais lu pour un indicateur.
-- L'application choisit l'opération, la finalité et la personne ; l'heure et l'acteur viennent du contexte.
CREATE TABLE privacy.processing_activity_log (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_kind text NOT NULL
    DEFAULT coalesce(NULLIF(current_setting('app.actor_kind', true), ''), 'PLATFORM')
    CHECK (actor_kind IN ('MEMBER', 'SUPPORT', 'PLATFORM')),
  actor_id uuid DEFAULT NULLIF(current_setting('app.actor_id', true), '')::uuid,
  operation text NOT NULL CHECK (operation IN ('COLLECT', 'READ', 'UPDATE', 'COMMUNICATE', 'ERASE')),
  purpose text NOT NULL CHECK (purpose ~ '^[a-z][a-z_]*$'),
  subject_type text NOT NULL CHECK (subject_type ~ '^[a-z][a-z_]*$'),
  subject_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT processing_activity_log_actor_check CHECK ((actor_kind = 'PLATFORM') = (actor_id IS NULL))
);
CREATE INDEX processing_activity_log_subject_idx
  ON privacy.processing_activity_log (tenant_id, subject_type, subject_id);
ALTER TABLE privacy.processing_activity_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE privacy.processing_activity_log FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON privacy.processing_activity_log
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE TRIGGER processing_activity_log_append_only BEFORE UPDATE OR DELETE
  ON privacy.processing_activity_log FOR EACH ROW EXECUTE FUNCTION ops.refuse_rewrite();
CREATE TRIGGER processing_activity_log_no_truncate BEFORE TRUNCATE ON privacy.processing_activity_log
  FOR EACH STATEMENT EXECUTE FUNCTION ops.refuse_rewrite();
GRANT INSERT (tenant_id, operation, purpose, subject_type, subject_id)
  ON privacy.processing_activity_log TO nt_app, nt_worker;

-- Écrit une ligne du journal pour chaque changement de la table visée. Les arguments du déclencheur
-- nomment les colonnes secrètes, jamais copiées. Fonction de nt_definer : l'application n'a aucun droit
-- sur le journal, et ne peut donc ni l'écrire à sa façon ni le lire.
CREATE FUNCTION ops.audit_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_kind text := NULLIF(current_setting('app.actor_kind', true), '');
  v_actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  v_before jsonb;
  v_after jsonb;
  v_row jsonb;
BEGIN
  IF TG_OP <> 'INSERT' THEN v_before := to_jsonb(OLD) - coalesce(TG_ARGV, '{}'); END IF;
  IF TG_OP <> 'DELETE' THEN v_after := to_jsonb(NEW) - coalesce(TG_ARGV, '{}'); END IF;
  v_row := coalesce(v_after, v_before);
  INSERT INTO ops.audit_log
    (tenant_id, actor_kind, actor_id, action, object_type, object_id, before, after)
  VALUES (
    (v_row ->> 'tenant_id')::uuid,
    coalesce(v_kind, 'PLATFORM'),
    CASE WHEN v_kind IS NULL THEN NULL ELSE v_actor END,
    TG_OP,
    TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME,
    (v_row ->> 'id')::uuid,
    v_before,
    v_after
  );
  RETURN NULL;
END
$$;

GRANT USAGE ON SCHEMA ops TO nt_definer;
GRANT INSERT (tenant_id, actor_kind, actor_id, action, object_type, object_id, before, after)
  ON ops.audit_log TO nt_definer;
-- Tables sensibles du socle. Une table d'un client absente d'ici est justifiée dans
-- tests/isolation/journal.test.ts, sinon l'essai refuse la livraison.
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON iam.tenant
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON iam.tenant_membership
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON iam.role_assignment
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON iam.support_access_grant
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON iam.invitation
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row('token_hash');
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON org.org_node
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON org.legal_entity
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON org.person
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();

-- Après les déclencheurs : en créer un demande le droit d'exécuter la fonction (database/README.md).
GRANT CREATE ON SCHEMA ops TO nt_definer;
ALTER FUNCTION ops.audit_row() OWNER TO nt_definer;
REVOKE CREATE ON SCHEMA ops FROM nt_definer;

-- migrate:down
