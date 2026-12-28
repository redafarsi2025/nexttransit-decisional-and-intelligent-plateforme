-- migrate:up
-- Pièces jointes comme preuves (étape 3, mission 3.36 ; document maître §30.8). La base garde la fiche du fichier ; ses
-- octets sont dans le stockage privé du serveur, sous une clé non devinable. Une fiche n'existe que pour un fichier dont
-- le type réel a été vérifié et que l'antivirus a contrôlé : `scanned_with` dit par quoi.

CREATE TABLE evidence.attachment (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  -- L'enregistrement que ce fichier prouve : un seul, avec une vraie clé étrangère.
  expense_id uuid,
  contract_id uuid,
  asset_document_id uuid,
  defect_id uuid,
  work_order_id uuid,
  inspection_id uuid,
  case_id uuid,
  nature text NOT NULL CHECK (nature IN ('PHOTO', 'PHOTO_AFTER', 'INVOICE', 'QUOTE', 'SIGNED_DOCUMENT', 'OTHER')),
  -- Le nom donné par la personne : il peut citer quelqu'un, donc ni le journal d'audit ni un événement ne le portent.
  file_name text NOT NULL CHECK (btrim(file_name) <> '' AND length(file_name) <= 255 AND file_name !~ '[[:cntrl:]/\\]'),
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'application/pdf')),
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  -- Empreinte des octets gardés, après le retrait de la position et de l'appareil.
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  -- « client/aléatoire » : une fiche ne peut pas désigner le fichier d'un autre client.
  storage_key text NOT NULL CHECK (storage_key ~ ('^' || tenant_id::text || '/[0-9a-f]{64}$')),
  scanned_with text NOT NULL CHECK (btrim(scanned_with) <> '' AND length(scanned_with) <= 120),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  created_by uuid NOT NULL,
  -- Un fichier retiré ne s'ouvre plus ; sa fiche et son empreinte restent.
  withdrawn_at timestamptz,
  withdrawn_by uuid,
  withdrawn_reason text CHECK (btrim(withdrawn_reason) <> '' AND length(withdrawn_reason) <= 500),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, case_id),
  UNIQUE (tenant_id, storage_key),
  CONSTRAINT attachment_one_target CHECK (
    num_nonnulls(expense_id, contract_id, asset_document_id, defect_id, work_order_id, inspection_id, case_id) = 1),
  -- L'atelier ne lit aucun montant : une facture ou un devis ne se joint pas à ce qu'il lit.
  CONSTRAINT attachment_nature CHECK (CASE
    WHEN nature = 'PHOTO_AFTER' THEN work_order_id IS NOT NULL
    WHEN nature IN ('INVOICE', 'QUOTE') THEN num_nonnulls(expense_id, contract_id, case_id) = 1
    WHEN nature = 'SIGNED_DOCUMENT' THEN num_nonnulls(contract_id, asset_document_id, case_id) = 1
    ELSE true END),
  CONSTRAINT attachment_photo CHECK (nature NOT IN ('PHOTO', 'PHOTO_AFTER') OR mime_type <> 'application/pdf'),
  CONSTRAINT attachment_withdrawn_check CHECK (num_nonnulls(withdrawn_at, withdrawn_by, withdrawn_reason) IN (0, 3)),
  CONSTRAINT attachment_expense_fkey FOREIGN KEY (tenant_id, expense_id) REFERENCES assets.expense (tenant_id, id),
  CONSTRAINT attachment_contract_fkey FOREIGN KEY (tenant_id, contract_id) REFERENCES commercial.contract (tenant_id, id),
  CONSTRAINT attachment_asset_document_fkey FOREIGN KEY (tenant_id, asset_document_id) REFERENCES assets.asset_document (tenant_id, id),
  CONSTRAINT attachment_defect_fkey FOREIGN KEY (tenant_id, defect_id) REFERENCES maintenance.defect (tenant_id, id),
  CONSTRAINT attachment_work_order_fkey FOREIGN KEY (tenant_id, work_order_id) REFERENCES maintenance.work_order (tenant_id, id),
  CONSTRAINT attachment_inspection_fkey FOREIGN KEY (tenant_id, inspection_id) REFERENCES maintenance.inspection (tenant_id, id),
  CONSTRAINT attachment_case_fkey FOREIGN KEY (tenant_id, case_id) REFERENCES decision.control_case (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  FOREIGN KEY (tenant_id, withdrawn_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
-- Sert aussi la lecture des fichiers d'un enregistrement. Le même fichier ne s'y joint pas deux fois.
CREATE UNIQUE INDEX attachment_same_file_key ON evidence.attachment (tenant_id,
  coalesce(expense_id, contract_id, asset_document_id, defect_id, work_order_id, inspection_id, case_id), sha256)
  WHERE withdrawn_at IS NULL;
CREATE INDEX attachment_target_idx ON evidence.attachment (tenant_id,
  coalesce(expense_id, contract_id, asset_document_id, defect_id, work_order_id, inspection_id, case_id));

-- Vrai si l'enregistrement accepte encore un fichier. NULL : il n'existe pas chez ce client, la clé étrangère refusera.
-- Le verrou partagé fait attendre une annulation, une signature ou une décision prise au même moment.
CREATE FUNCTION evidence.target_open(a evidence.attachment) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  open boolean;
BEGIN
  IF a.expense_id IS NOT NULL THEN
    SELECT e.cancelled_at IS NULL INTO open FROM assets.expense e
    WHERE e.tenant_id = a.tenant_id AND e.id = a.expense_id FOR SHARE;
  ELSIF a.contract_id IS NOT NULL THEN
    SELECT k.closed_at IS NULL INTO open FROM commercial.contract k
    WHERE k.tenant_id = a.tenant_id AND k.id = a.contract_id FOR SHARE;
  ELSIF a.asset_document_id IS NOT NULL THEN
    SELECT d.withdrawn_at IS NULL INTO open FROM assets.asset_document d
    WHERE d.tenant_id = a.tenant_id AND d.id = a.asset_document_id FOR SHARE;
  ELSIF a.defect_id IS NOT NULL THEN
    SELECT d.status NOT IN ('RESOLVED', 'REJECTED') INTO open FROM maintenance.defect d
    WHERE d.tenant_id = a.tenant_id AND d.id = a.defect_id FOR SHARE;
  ELSIF a.work_order_id IS NOT NULL THEN
    -- Un ordre signé ne change plus : sa photo se joint avant la signature.
    SELECT w.status NOT IN ('CLOSED', 'CANCELLED') INTO open FROM maintenance.work_order w
    WHERE w.tenant_id = a.tenant_id AND w.id = a.work_order_id FOR SHARE;
  ELSIF a.inspection_id IS NOT NULL THEN
    -- Une inspection s'écrit en une fois : ses photos viennent toujours après elle.
    SELECT true INTO open FROM maintenance.inspection i WHERE i.tenant_id = a.tenant_id AND i.id = a.inspection_id;
  ELSE
    -- Un résultat final verrouille le dossier sans changer sa ligne : le verrou d'abord, puis une requête qui voit ce résultat.
    PERFORM FROM decision.control_case c WHERE c.tenant_id = a.tenant_id AND c.id = a.case_id FOR SHARE;
    -- Un dossier prêt attend sa décision : ce que lit celui qui décide ne change plus. Une fois décidé, il reçoit les
    -- preuves de ses actions jusqu'à la fin du suivi.
    SELECT c.status = 'OPEN' OR (c.status = 'DECIDED' AND NOT EXISTS (
        SELECT FROM decision.outcome r WHERE r.tenant_id = c.tenant_id AND r.case_id = c.id AND r.next_review_on IS NULL))
    INTO open FROM decision.control_case c WHERE c.tenant_id = a.tenant_id AND c.id = a.case_id;
  END IF;
  RETURN open;
END
$$;
GRANT EXECUTE ON FUNCTION evidence.target_open(evidence.attachment) TO nt_app;

-- Pourquoi ce fichier ne se retire pas, par le nom de la contrainte que le module traduit ; NULL : il se retire.
CREATE FUNCTION evidence.withdrawal_refusal(a evidence.attachment) RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  state text;
BEGIN
  IF a.work_order_id IS NOT NULL THEN
    SELECT w.status INTO state FROM maintenance.work_order w WHERE w.tenant_id = a.tenant_id AND w.id = a.work_order_id FOR SHARE;
    -- La signature porte aussi sur ses photos.
    RETURN CASE WHEN state = 'CLOSED' THEN 'attachment_kept' END;
  END IF;
  IF a.case_id IS NULL THEN
    RETURN NULL;
  END IF;
  -- Le verrou d'abord, dans sa propre requête : la suivante voit ce qu'une décision simultanée vient d'écrire.
  SELECT c.status INTO state FROM decision.control_case c WHERE c.tenant_id = a.tenant_id AND c.id = a.case_id FOR SHARE;
  -- Un dossier qui attend sa décision se rouvre d'abord.
  IF state = 'PREPARED' THEN
    RETURN 'attachment_target_closed';
  END IF;
  -- Lu par qui a décidé, ou preuve d'une action faite : il doit pouvoir se relire.
  IF EXISTS (SELECT FROM decision.decision d WHERE d.tenant_id = a.tenant_id AND d.case_id = a.case_id
      AND d.inputs -> 'attachments' @> jsonb_build_array(jsonb_build_object('id', a.id)))
    OR EXISTS (SELECT FROM decision.action x WHERE x.tenant_id = a.tenant_id AND x.case_id = a.case_id AND x.attachment_id = a.id) THEN
    RETURN 'attachment_kept';
  END IF;
  RETURN NULL;
END
$$;
GRANT EXECUTE ON FUNCTION evidence.withdrawal_refusal(evidence.attachment) TO nt_app;

CREATE FUNCTION evidence.guard_attachment() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  target uuid := coalesce(NEW.expense_id, NEW.contract_id, NEW.asset_document_id, NEW.defect_id, NEW.work_order_id,
    NEW.inspection_id, NEW.case_id);
  refusal text;
BEGIN
  IF NULLIF(current_setting('app.actor_kind', true), '') = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'attachment_support';
  END IF;
  -- Une ligne d'un autre client : la politique de la table refusera.
  IF NEW.tenant_id IS DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '')::uuid THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF actor IS NOT NULL AND NEW.created_by <> actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'attachment_actor';
    END IF;
    IF NOT evidence.target_open(NEW) THEN
      RAISE EXCEPTION 'Enregistrement clos' USING ERRCODE = 'check_violation', CONSTRAINT = 'attachment_target_closed';
    END IF;
    -- Deux envois au même enregistrement se suivent : le nombre se compte juste. Garde-fou technique, pas un seuil métier.
    PERFORM pg_advisory_xact_lock(hashtextextended('evidence.attachment:' || target::text, 0));
    IF (SELECT count(*) FROM evidence.attachment a WHERE a.tenant_id = NEW.tenant_id AND a.withdrawn_at IS NULL
        AND coalesce(a.expense_id, a.contract_id, a.asset_document_id, a.defect_id, a.work_order_id, a.inspection_id, a.case_id) = target) >= 20 THEN
      RAISE EXCEPTION 'Trop de fichiers' USING ERRCODE = 'check_violation', CONSTRAINT = 'attachment_count';
    END IF;
    NEW.created_at := clock_timestamp();
    NEW.withdrawn_at := NULL;
    NEW.withdrawn_by := NULL;
    NEW.withdrawn_reason := NULL;
    RETURN NEW;
  END IF;
  -- Seul le retrait change une fiche, une seule fois.
  IF OLD.withdrawn_by IS NOT NULL THEN
    RAISE EXCEPTION 'Fichier déjà retiré' USING ERRCODE = 'check_violation', CONSTRAINT = 'attachment_withdrawn';
  END IF;
  -- Sans auteur, rien n'est retiré : un motif seul est refusé par `attachment_withdrawn_check`.
  IF NEW.withdrawn_by IS NULL THEN
    RETURN NEW;
  END IF;
  IF actor IS NOT NULL AND NEW.withdrawn_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'attachment_actor';
  END IF;
  refusal := evidence.withdrawal_refusal(NEW);
  IF refusal IS NOT NULL THEN
    RAISE EXCEPTION 'Ce fichier ne se retire pas' USING ERRCODE = 'check_violation', CONSTRAINT = refusal;
  END IF;
  NEW.withdrawn_at := clock_timestamp();
  RETURN NEW;
END
$$;
CREATE TRIGGER attachment_guard BEFORE INSERT OR UPDATE ON evidence.attachment FOR EACH ROW
  EXECUTE FUNCTION evidence.guard_attachment();

-- ————— Isolation et droits —————

ALTER TABLE evidence.attachment ENABLE ROW LEVEL SECURITY;
ALTER TABLE evidence.attachment FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON evidence.attachment
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
-- Le worker n'en a pas l'usage : un fichier ne sort que par l'API, à une personne qui a le droit de le lire.
GRANT SELECT, INSERT (tenant_id, expense_id, contract_id, asset_document_id, defect_id, work_order_id, inspection_id, case_id,
    nature, file_name, mime_type, size_bytes, sha256, storage_key, scanned_with, created_by),
  UPDATE (withdrawn_by, withdrawn_reason) ON evidence.attachment TO nt_app;

SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON evidence.attachment
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row('file_name', 'storage_key', 'withdrawn_reason');
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- ————— Un fichier du dossier prouve une action faite —————

ALTER TABLE decision.action ADD COLUMN attachment_id uuid;
ALTER TABLE decision.action ADD CONSTRAINT action_attachment_fkey FOREIGN KEY (tenant_id, attachment_id, case_id)
  REFERENCES evidence.attachment (tenant_id, id, case_id);
ALTER TABLE decision.action DROP CONSTRAINT action_proof_kind_check;
ALTER TABLE decision.action ADD CONSTRAINT action_proof_kind_check
  CHECK (proof_kind IN ('WORK_ORDER', 'EXPENSE', 'CONTRACT', 'FILE', 'STATEMENT'));
ALTER TABLE decision.action DROP CONSTRAINT action_one_proof;
ALTER TABLE decision.action ADD CONSTRAINT action_one_proof CHECK (
  (proof_kind IS NOT DISTINCT FROM 'WORK_ORDER') = (work_order_id IS NOT NULL)
  AND (proof_kind IS NOT DISTINCT FROM 'EXPENSE') = (expense_id IS NOT NULL)
  AND (proof_kind IS NOT DISTINCT FROM 'CONTRACT') = (contract_id IS NOT NULL)
  AND (proof_kind IS NOT DISTINCT FROM 'FILE') = (attachment_id IS NOT NULL)
  AND (proof_kind IS NOT DISTINCT FROM 'STATEMENT') = (statement IS NOT NULL));
GRANT UPDATE (attachment_id) ON decision.action TO nt_app;

CREATE OR REPLACE FUNCTION decision.guard_action() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  today date := decision.today(NEW.tenant_id);
  target decision.control_case;
  choice record;
  source record;
  state text;
  happened text;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_support';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.changed_by := NEW.planned_by;
    NEW.position := 1;
    IF NEW.status <> 'OPEN' OR NEW.note IS NOT NULL OR NEW.proof_kind IS NOT NULL THEN
      RAISE EXCEPTION 'Action avancée à sa création' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_new';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF actor IS NOT NULL AND NEW.changed_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_actor';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'OPEN' THEN
      RAISE EXCEPTION 'Action finie' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_finished';
    END IF;
    IF (NEW.id, NEW.tenant_id, NEW.case_id, NEW.decision_id, NEW.position, NEW.summary, NEW.planned_by, NEW.planned_at)
      IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.case_id, OLD.decision_id, OLD.position, OLD.summary, OLD.planned_by, OLD.planned_at) THEN
      RAISE EXCEPTION 'Action réécrite' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_fixed';
    END IF;
    -- Un geste à la fois : l'historique dit exactement ce qui a changé.
    IF (NEW.status <> OLD.status)::int + (NEW.owner_id <> OLD.owner_id)::int + (NEW.due_on <> OLD.due_on)::int <> 1 THEN
      RAISE EXCEPTION 'Un seul changement à la fois' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_change';
    END IF;
    happened := CASE WHEN NEW.status <> OLD.status THEN NEW.status WHEN NEW.owner_id <> OLD.owner_id THEN 'REASSIGNED' ELSE 'RESCHEDULED' END;
  END IF;
  -- Verrouillé à la création : un résultat enregistré au même moment attend, ou se voit ici.
  IF TG_OP = 'INSERT' THEN
    SELECT c.* INTO target FROM decision.control_case c
    WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.case_id FOR NO KEY UPDATE;
  ELSE
    SELECT c.* INTO target FROM decision.control_case c WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.case_id;
  END IF;
  SELECT d.kind, d.option_id, o.kind AS option_kind, d.inputs, decision.local_day(d.tenant_id, d.decided_at) AS day, d.decided_at
  INTO choice FROM decision.decision d
  LEFT JOIN decision.decision_option o ON o.tenant_id = d.tenant_id AND o.id = d.option_id
  WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.decision_id AND d.case_id = NEW.case_id;
  -- Décision absente chez ce client ou d'un autre dossier : la clé étrangère refusera.
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF choice.kind <> 'CHOICE' OR choice.option_kind = 'DO_NOTHING' THEN
      RAISE EXCEPTION 'Rien à faire pour cette décision' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_decision';
    END IF;
    IF EXISTS (SELECT FROM decision.outcome r
      WHERE r.tenant_id = NEW.tenant_id AND r.decision_id = NEW.decision_id AND r.next_review_on IS NULL) THEN
      RAISE EXCEPTION 'Suivi clos' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_closed';
    END IF;
    NEW.planned_at := statement_timestamp();
    SELECT coalesce(max(a.position), 0) + 1 INTO NEW.position FROM decision.action a
    WHERE a.tenant_id = NEW.tenant_id AND a.case_id = NEW.case_id;
  END IF;
  -- Le responsable dit faite sa propre action. Tout autre geste revient à qui aurait pu prendre la décision (S-17).
  IF TG_OP = 'UPDATE' AND NOT (happened = 'DONE' AND NEW.changed_by = OLD.owner_id) THEN
    PERFORM decision.demand_limit(NEW.tenant_id, NEW.case_id, choice.option_id, NEW.changed_by);
  END IF;
  IF (TG_OP = 'INSERT' OR happened = 'RESCHEDULED') AND NEW.due_on < today THEN
    RAISE EXCEPTION 'Date passée' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_due_past';
  END IF;
  IF TG_OP = 'INSERT' OR happened = 'REASSIGNED' THEN
    -- Verrou partagé : un départ simultané attend, ou se voit.
    SELECT m.status INTO state FROM iam.tenant_membership m
    WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.owner_id FOR SHARE;
    IF state <> 'ACTIVE' THEN
      RAISE EXCEPTION 'Responsable parti' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_owner';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    RETURN NEW;
  END IF;
  NEW.snapshot := NULL;
  IF happened = 'DONE' THEN
    NEW.snapshot := '{}';
    IF NEW.proof_kind = 'WORK_ORDER' THEN
      -- Un ordre signé après la décision, sur l'actif du dossier ; pour un lieu, sur un actif qui s'y trouve.
      SELECT w.status = 'CLOSED' AND w.closed_at >= choice.decided_at AND (w.asset_id = target.asset_id OR (target.org_node_id IS NOT NULL
          AND EXISTS (SELECT FROM assets.asset a JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
            WHERE a.tenant_id = w.tenant_id AND a.id = w.asset_id
              AND e.org_node_id IN (SELECT decision.places_under(target.tenant_id, target.org_node_id))))) AS proves,
        decision.local_day(w.tenant_id, w.closed_at) AS day,
        jsonb_build_object('number', w.number, 'assetId', w.asset_id, 'closedAt', decision.utc_text(w.closed_at)) AS facts
      INTO source FROM maintenance.work_order w WHERE w.tenant_id = NEW.tenant_id AND w.id = NEW.work_order_id FOR SHARE;
    ELSIF NEW.proof_kind = 'EXPENSE' THEN
      -- Une dépense faite depuis le jour de la décision, pour ce que vise le dossier.
      SELECT e.cancelled_at IS NULL AND e.spent_on >= choice.day AND (e.asset_id = target.asset_id
          OR (target.org_node_id IS NOT NULL AND e.org_node_id IN (SELECT decision.places_under(target.tenant_id, target.org_node_id)))
          OR e.contract_code = (SELECT k.code FROM commercial.contract k WHERE k.tenant_id = target.tenant_id AND k.id = target.contract_id)) AS proves,
        e.spent_on AS day,
        jsonb_build_object('spentOn', to_char(e.spent_on, 'YYYY-MM-DD'), 'amount', e.amount::text, 'currency', e.currency) AS facts
      INTO source FROM assets.expense e WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.expense_id FOR SHARE;
    ELSIF NEW.proof_kind = 'CONTRACT' THEN
      -- La fiche du contrat du dossier, changée depuis la décision. Elle ne dit pas quel jour : la date est déclarée.
      SELECT k.id = target.contract_id AND decision.contract_changed(k, choice.inputs -> 'contractNow') AS proves, NEW.done_on AS day,
        decision.contract_facts(k) || jsonb_build_object('version', k.version) AS facts
      INTO source FROM commercial.contract k WHERE k.tenant_id = NEW.tenant_id AND k.id = NEW.contract_id FOR SHARE;
    ELSIF NEW.proof_kind = 'FILE' THEN
      -- Un fichier joint au dossier depuis la décision. Il ne dit pas quel jour l'action a eu lieu : la date est déclarée.
      SELECT f.case_id = NEW.case_id AND f.withdrawn_at IS NULL AND f.created_at >= choice.decided_at AS proves, NEW.done_on AS day,
        jsonb_build_object('nature', f.nature, 'mimeType', f.mime_type, 'sha256', f.sha256, 'addedAt', decision.utc_text(f.created_at)) AS facts
      INTO source FROM evidence.attachment f WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.attachment_id FOR SHARE;
    END IF;
    IF NEW.proof_kind <> 'STATEMENT' THEN
      -- Enregistrement absent chez ce client : la clé étrangère refusera.
      IF FOUND THEN
        IF source.proves IS NOT TRUE THEN
          RAISE EXCEPTION 'Cet enregistrement ne prouve pas l''action' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_proof';
        END IF;
        NEW.snapshot := source.facts;
        NEW.done_on := source.day;
      ELSE
        NEW.done_on := today;
      END IF;
    END IF;
    IF NEW.done_on < choice.day OR NEW.done_on > today THEN
      RAISE EXCEPTION 'Faite avant la décision ou dans l''avenir' USING ERRCODE = 'check_violation', CONSTRAINT = 'action_done_date';
    END IF;
  END IF;
  -- La contrainte de l'historique refuse un report ou un abandon sans motif.
  INSERT INTO decision.action_event (tenant_id, action_id, kind, actor_id, note, owner_id, due_on)
  VALUES (NEW.tenant_id, NEW.id, happened, NEW.changed_by, NEW.note, NEW.owner_id, NEW.due_on);
  NEW.note := NULL;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;

-- Les données d'une décision, fichiers du dossier compris.
CREATE OR REPLACE FUNCTION decision.case_inputs(p_tenant uuid, p_case uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'format', 'case_inputs/7',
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
    'strength', c.strength,
    'strengthReason', c.strength_reason,
    'approvalLimits', (
      SELECT jsonb_build_object('id', p.id, 'limits', p.limits, 'currency', p.currency)
      FROM decision.approval_policy p WHERE p.tenant_id = p_tenant AND p.id = c.approval_policy_id),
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
        'estimatedDelayHours', o.estimated_delay_hours, 'course', o.course, 'costLines', o.cost_lines,
        'netCost', o.net_cost::text, 'subjectStopped', o.subject_stopped, 'replacesId', o.replaces_id) ORDER BY o.id), '[]')
      FROM decision.decision_option o WHERE o.tenant_id = p_tenant AND o.case_id = p_case),
    -- Les fichiers du dossier au moment de la décision : l'empreinte dit lesquels, sans leur nom.
    'attachments', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'nature', f.nature, 'mimeType', f.mime_type,
        'sizeBytes', f.size_bytes, 'sha256', f.sha256, 'addedAt', decision.utc_text(f.created_at)) ORDER BY f.id), '[]')
      FROM evidence.attachment f WHERE f.tenant_id = p_tenant AND f.case_id = p_case AND f.withdrawn_at IS NULL),
    -- Des causes possibles : jamais des preuves.
    'hypotheses', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'statement', h.statement) ORDER BY h.id), '[]')
      FROM decision.case_hypothesis h WHERE h.tenant_id = p_tenant AND h.case_id = p_case),
    'versions', jsonb_build_object('rules', (
      SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('id', i.snapshot -> 'ruleCode', 'version', i.snapshot -> 'ruleVersion')), '[]')
      FROM decision.case_item i WHERE i.tenant_id = p_tenant AND i.case_id = p_case AND i.kind = 'ALERT'), 'calculations', (
      SELECT coalesce(jsonb_agg(DISTINCT v.used), '[]') FROM (
        SELECT jsonb_build_object('id', i.snapshot -> 'code', 'version', i.snapshot -> 'version') AS used
        FROM decision.case_item i WHERE i.tenant_id = p_tenant AND i.case_id = p_case AND i.kind = 'INDICATOR'
        UNION ALL
        SELECT jsonb_build_object('id', 'OPTION_COST', 'version', 1)
        FROM decision.decision_option o WHERE o.tenant_id = p_tenant AND o.case_id = p_case AND o.cost_lines IS NOT NULL) v), 'models', '[]'::jsonb)
  )
  FROM decision.control_case c WHERE c.tenant_id = p_tenant AND c.id = p_case
$$;

-- migrate:down
