-- migrate:up

-- Saisie sans réseau (§9.6, mission 3.8). Le téléphone donne son identifiant à chaque saisie : le même envoyé deux fois
-- ne crée rien de plus. Un changement d'état fait sur une version dépassée ne s'écrit pas : il attend qu'une personne
-- choisisse. Une même panne signalée par deux personnes est gardée deux fois, et une personne tranche.

-- ————— Ce qui a déjà été reçu —————

-- La clé porte le client : un identifiant déjà pris ailleurs n'apprend rien à personne. En ajout seul.
CREATE TABLE ops.sync_operation (
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  -- Créé par l'appareil, avant tout envoi.
  id uuid NOT NULL,
  kind text NOT NULL CHECK (kind ~ '^[A-Z][A-Z_]*$' AND length(kind) <= 40),
  -- Empreinte de la demande : le même identifiant avec un autre contenu est refusé.
  request_sha256 text NOT NULL CHECK (request_sha256 ~ '^[0-9a-f]{64}$'),
  created_by uuid NOT NULL,
  -- NULL : saisie faite en ligne, à l'écran.
  device_id uuid,
  -- Les deux heures de l'appareil, telles qu'il les donne, même fausses.
  captured_at timestamptz,
  sent_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  -- Réponse rendue la première fois, et rendue pareille ensuite. Des identifiants et des états, jamais un nom.
  response jsonb,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT sync_operation_device_check CHECK (
    (device_id IS NULL) = (captured_at IS NULL) AND (device_id IS NULL) = (sent_at IS NULL)
  )
);
CREATE INDEX sync_operation_received_idx ON ops.sync_operation (tenant_id, received_at);
ALTER TABLE ops.sync_operation ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.sync_operation FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ops.sync_operation
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT,
  INSERT (tenant_id, id, kind, request_sha256, created_by, device_id, captured_at, sent_at, response)
  ON ops.sync_operation TO nt_app;

CREATE FUNCTION ops.guard_sync() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'sync_support';
  END IF;
  IF actor IS NOT NULL AND NEW.created_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'sync_actor';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER sync_operation_guard BEFORE INSERT ON ops.sync_operation FOR EACH ROW EXECUTE FUNCTION ops.guard_sync();
CREATE TRIGGER sync_operation_append_only BEFORE UPDATE OR DELETE ON ops.sync_operation
  FOR EACH ROW EXECUTE FUNCTION ops.refuse_rewrite();
CREATE TRIGGER sync_operation_no_truncate BEFORE TRUNCATE ON ops.sync_operation
  FOR EACH STATEMENT EXECUTE FUNCTION ops.refuse_rewrite();

-- ————— Un fichier reçu par morceaux —————

-- Des octets en transit, pas encore contrôlés : jamais rendus, effacés dès que le fichier est joint, ou après quelques
-- jours si l'envoi ne se termine pas. Un morceau ne se modifie pas.
CREATE TABLE ops.sync_upload_part (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  upload_id uuid NOT NULL,
  created_by uuid NOT NULL,
  -- Rang du premier octet dans le fichier.
  starts_at integer NOT NULL CHECK (starts_at >= 0),
  bytes bytea NOT NULL CHECK (octet_length(bytes) > 0),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (tenant_id, id),
  CONSTRAINT sync_upload_part_start_key UNIQUE (tenant_id, created_by, upload_id, starts_at),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX sync_upload_part_age_idx ON ops.sync_upload_part (tenant_id, created_at);
ALTER TABLE ops.sync_upload_part ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.sync_upload_part FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ops.sync_upload_part
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, upload_id, created_by, starts_at, bytes), DELETE ON ops.sync_upload_part TO nt_app;
-- Le nettoyage lit l'âge, jamais les octets.
GRANT SELECT (id, tenant_id, upload_id, created_by, created_at), DELETE ON ops.sync_upload_part TO nt_worker;
CREATE TRIGGER sync_upload_part_guard BEFORE INSERT ON ops.sync_upload_part FOR EACH ROW EXECUTE FUNCTION ops.guard_sync();

-- ————— Deux versions, une personne choisit —————

-- Un téléphone sans réseau a changé l'état d'un ordre, ou déclaré un arrêt, sur une version dépassée. Rien n'a été
-- appliqué. Le choix est définitif ; la suite se fait par les commandes ordinaires.
CREATE TABLE maintenance.field_conflict (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  kind text NOT NULL CHECK (kind IN ('STOP', 'WORK_ORDER_STATUS')),
  asset_id uuid NOT NULL,
  -- L'anomalie qui déclarait l'arrêt.
  defect_id uuid,
  work_order_id uuid,
  -- L'état demandé, celui que la personne voyait et celui trouvé à l'arrivée.
  requested_status text CHECK (requested_status IN ('WAITING_PARTS', 'IN_PROGRESS', 'TO_VERIFY')),
  seen_status text CHECK (seen_status IN ('APPROVED', 'WAITING_PARTS', 'IN_PROGRESS', 'TO_VERIFY')),
  found_status text CHECK (found_status IN ('PROPOSED', 'APPROVED', 'WAITING_PARTS', 'IN_PROGRESS', 'TO_VERIFY', 'CLOSED', 'CANCELLED')),
  -- Heure du geste sur le terrain, l'écart de l'horloge de l'appareil déduit.
  happened_at timestamptz NOT NULL,
  -- L'horloge de l'appareil a changé entre le geste et l'envoi, ou la saisie a trop attendu.
  time_doubtful boolean NOT NULL,
  reported_by uuid NOT NULL,
  reported_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  -- APPLIED : la version du terrain a été appliquée ; KEPT : la situation trouvée est gardée.
  outcome text CHECK (outcome IN ('APPLIED', 'KEPT')),
  settled_by uuid,
  settled_at timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT field_conflict_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id),
  CONSTRAINT field_conflict_defect_fkey FOREIGN KEY (tenant_id, defect_id, asset_id)
    REFERENCES maintenance.defect (tenant_id, id, asset_id),
  CONSTRAINT field_conflict_work_order_fkey FOREIGN KEY (tenant_id, work_order_id, asset_id)
    REFERENCES maintenance.work_order (tenant_id, id, asset_id),
  FOREIGN KEY (tenant_id, reported_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, settled_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT field_conflict_subject_check CHECK (
    CASE kind
      WHEN 'STOP' THEN defect_id IS NOT NULL AND num_nonnulls(work_order_id, requested_status, seen_status, found_status) = 0
      ELSE defect_id IS NULL AND num_nonnulls(work_order_id, requested_status, seen_status, found_status) = 4
    END
  ),
  CONSTRAINT field_conflict_happened_check CHECK (happened_at <= reported_at),
  CONSTRAINT field_conflict_settled_check CHECK (num_nonnulls(outcome, settled_by, settled_at) IN (0, 3))
);
CREATE INDEX field_conflict_open_idx ON maintenance.field_conflict (tenant_id, asset_id) WHERE outcome IS NULL;
ALTER TABLE maintenance.field_conflict ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance.field_conflict FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON maintenance.field_conflict
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT,
  INSERT (tenant_id, kind, asset_id, defect_id, work_order_id, requested_status, seen_status, found_status, happened_at, time_doubtful, reported_by),
  UPDATE (outcome, settled_by)
  ON maintenance.field_conflict TO nt_app;

-- ————— La même panne, signalée par deux personnes —————

CREATE TABLE maintenance.defect_double (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  asset_id uuid NOT NULL,
  -- La dernière arrivée, et celle qui était déjà là.
  defect_id uuid NOT NULL,
  other_id uuid NOT NULL,
  detected_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  verdict text CHECK (verdict IN ('SAME', 'DIFFERENT')),
  settled_by uuid,
  settled_at timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT defect_double_pair_key UNIQUE (tenant_id, defect_id, other_id),
  CONSTRAINT defect_double_pair_check CHECK (defect_id <> other_id),
  CONSTRAINT defect_double_defect_fkey FOREIGN KEY (tenant_id, defect_id, asset_id)
    REFERENCES maintenance.defect (tenant_id, id, asset_id),
  CONSTRAINT defect_double_other_fkey FOREIGN KEY (tenant_id, other_id, asset_id)
    REFERENCES maintenance.defect (tenant_id, id, asset_id),
  FOREIGN KEY (tenant_id, settled_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT defect_double_settled_check CHECK (num_nonnulls(verdict, settled_by, settled_at) IN (0, 3))
);
CREATE INDEX defect_double_open_idx ON maintenance.defect_double (tenant_id, asset_id) WHERE verdict IS NULL;
ALTER TABLE maintenance.defect_double ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance.defect_double FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON maintenance.defect_double
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, asset_id, defect_id, other_id), UPDATE (verdict, settled_by)
  ON maintenance.defect_double TO nt_app;

-- Une ligne naît sans réponse et n'en reçoit qu'une, signée par la personne de la transaction et datée par la base.
CREATE FUNCTION maintenance.guard_to_settle() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'to_settle_support';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.settled_by IS NOT NULL THEN
      RAISE EXCEPTION 'Réponse donnée à la création' USING ERRCODE = 'check_violation', CONSTRAINT = 'to_settle_new';
    END IF;
    -- Un double se déduit de deux anomalies ; un conflit a un auteur, celui de la transaction.
    IF TG_TABLE_NAME = 'field_conflict' AND actor IS NOT NULL AND (to_jsonb(NEW) ->> 'reported_by')::uuid <> actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'to_settle_reporter';
    END IF;
    RETURN NEW;
  END IF;
  -- Une modification qui ne change rien passe sans effet.
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF OLD.settled_by IS NOT NULL THEN
    RAISE EXCEPTION 'Déjà tranché' USING ERRCODE = 'check_violation', CONSTRAINT = 'to_settle_done';
  END IF;
  IF NEW.settled_by IS NULL OR (actor IS NOT NULL AND NEW.settled_by <> actor) THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'to_settle_actor';
  END IF;
  NEW.settled_at := statement_timestamp();
  RETURN NEW;
END
$$;
CREATE TRIGGER field_conflict_guard BEFORE INSERT OR UPDATE ON maintenance.field_conflict FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_to_settle();
CREATE TRIGGER defect_double_guard BEFORE INSERT OR UPDATE ON maintenance.defect_double FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_to_settle();

-- Le droit d'exécuter le déclencheur d'audit, le temps de le poser (database/README.md).
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.field_conflict
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON maintenance.defect_double
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- ————— Une session fermée exprès n'est pas une session expirée —————

-- Un téléphone garde ce qu'il a lu quand sa session expire, et l'efface quand elle a été fermée (téléphone perdu, mot de
-- passe changé). Dit seulement cela, à qui a encore le jeton.
CREATE FUNCTION iam.session_revoked(p_token_hash bytea) RETURNS TABLE (revoked boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.revoked_at IS NOT NULL FROM iam.session s WHERE s.token_hash = p_token_hash
$$;
REVOKE ALL ON FUNCTION iam.session_revoked(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION iam.session_revoked(bytea) TO nt_auth;
GRANT CREATE ON SCHEMA iam TO nt_definer;
ALTER FUNCTION iam.session_revoked(bytea) OWNER TO nt_definer;
REVOKE CREATE ON SCHEMA iam FROM nt_definer;

-- migrate:down
