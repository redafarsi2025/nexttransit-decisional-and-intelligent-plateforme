-- migrate:up
-- Clients, fournisseurs, contrats et chantiers (étape 3, mission 3.24 ; docs/gate-0/PLAN_DE_DEVELOPPEMENT.md, « Le
-- contrat ou le chantier relie les domaines »). Des fiches communes à toute l'entreprise, saisies ou importées. Une
-- dépense les rejoint par le code du contrat, et un dossier de décision s'ouvre depuis une fiche. Ce n'est pas une
-- gestion commerciale : ni devis, ni facture, ni échéance calculée.

CREATE SCHEMA commercial;
GRANT USAGE ON SCHEMA commercial TO nt_app, nt_worker;

INSERT INTO iam.permission (code) VALUES ('contract.read'), ('contract.manage'), ('contract.confirm');
-- HYPOTHÈSE jusqu'au premier client (O-07), comme le reste de la correspondance. Une fiche porte un montant convenu :
-- ni l'atelier ni le conducteur ne la lisent. Importer un fichier demande en plus `import.manage`. La direction
-- financière ouvre et instruit les dossiers de contrat, comme le chef de parc ceux des équipements.
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('TENANT_ADMIN', 'contract.read'),
  ('TENANT_ADMIN', 'contract.manage'),
  ('TENANT_ADMIN', 'contract.confirm'),
  ('EXECUTIVE', 'contract.read'),
  ('EXECUTIVE', 'contract.confirm'),
  ('FINANCE_EXECUTIVE', 'contract.read'),
  ('FINANCE_EXECUTIVE', 'contract.manage'),
  ('FINANCE_EXECUTIVE', 'contract.confirm'),
  ('FINANCE_EXECUTIVE', 'decision_case.prepare'),
  ('FLEET_MANAGER', 'contract.read'),
  ('CONTROLLER', 'contract.read'),
  ('AUDITOR', 'contract.read');

-- Deux natures de fichier de plus au centre d'import.
ALTER TABLE ingest.column_mapping
  DROP CONSTRAINT column_mapping_kind_check,
  ADD CONSTRAINT column_mapping_kind_check
    CHECK (kind IN ('ASSET_REGISTER', 'METER_READING', 'EXPENSE', 'THIRD_PARTY', 'CONTRACT'));
ALTER TABLE ingest.ingestion_batch
  DROP CONSTRAINT ingestion_batch_kind_check,
  ADD CONSTRAINT ingestion_batch_kind_check
    CHECK (kind IN ('ASSET_REGISTER', 'METER_READING', 'EXPENSE', 'THIRD_PARTY', 'CONTRACT'));

-- ————— Clients et fournisseurs —————

-- Un tiers est client, fournisseur, ou les deux : une seule fiche. Elle est commune à tout le client du SaaS. Il peut
-- être une personne physique (loi 18-07) : la fiche ne garde que son code et son nom, ni téléphone, ni adresse, ni
-- numéro fiscal. Son nom n'est jamais copié au journal d'audit, et sa lecture s'inscrit au carnet des traitements.
CREATE TABLE commercial.third_party (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  -- Code donné par le client, en forme canonique. Il ne change pas : les fichiers le citent.
  code text NOT NULL CHECK (code ~ '^\S+( \S+)*$' AND length(code) <= 64),
  name text NOT NULL CHECK (name ~ '^\S+( \S+)*$' AND length(name) <= 120),
  -- Même forme de comparaison que le fournisseur écrit sur une dépense (assets.expense).
  name_key text NOT NULL GENERATED ALWAYS AS (assets.match_key(name)) STORED CHECK (name_key <> ''),
  is_customer boolean NOT NULL,
  is_supplier boolean NOT NULL,
  -- NULL : non dit. Il est alors protégé comme une personne physique, jamais supposé société.
  legal_nature text CHECK (legal_nature IN ('COMPANY', 'INDIVIDUAL')),
  source_record_id uuid,
  closed_at timestamptz,
  closed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  CONSTRAINT third_party_code_key UNIQUE (tenant_id, code),
  -- Une ligne d'import ne donne qu'une fiche.
  UNIQUE (tenant_id, source_record_id),
  CONSTRAINT third_party_role CHECK (is_customer OR is_supplier),
  CONSTRAINT third_party_closed_check CHECK ((closed_at IS NULL) = (closed_by IS NULL)),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT third_party_closed_by_fkey FOREIGN KEY (tenant_id, closed_by)
    REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT third_party_source_record_fkey FOREIGN KEY (tenant_id, source_record_id)
    REFERENCES ingest.source_record (tenant_id, id)
);
CREATE INDEX third_party_name_idx ON commercial.third_party (tenant_id, name_key);

-- ————— Contrats et chantiers —————

-- Un contrat, ou un chantier : le même objet, car tout s'y rattache de la même façon. C'est une entité opérationnelle
-- (ARB-19), rattachée à un site, une unité ou une entité juridique ; ce lieu dit qui peut lire la fiche.
CREATE TABLE commercial.contract (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  entity_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('CONTRACT', 'WORKSITE')),
  -- Le code que les dépenses citent (assets.expense). Il ne change pas : elles perdraient leur contrat.
  code text NOT NULL CHECK (code ~ '^\S+( \S+)*$' AND length(code) <= 64),
  title text NOT NULL CHECK (title ~ '^\S+( \S+)*$' AND length(title) <= 200),
  -- Le client, ou le fournisseur ; un seul des deux. Aucun : non renseigné, ou chantier pour soi-même.
  customer_id uuid,
  supplier_id uuid,
  starts_on date CHECK (starts_on >= '1900-01-01'),
  -- NULL : fin non dite, ce qui n'est pas « sans fin ».
  ends_on date CHECK (ends_on >= '1900-01-01'),
  -- Montant convenu, tel que le client l'écrit. NULL : non renseigné, jamais zéro.
  agreed_amount numeric CHECK (agreed_amount > 0 AND agreed_amount < 'Infinity' AND scale(agreed_amount) <= 6),
  currency text CHECK (currency ~ '^[A-Z]{3}$'),
  -- Le document signé : son jour et sa référence chez le client. Le fichier attend son stockage (ADR-009).
  signed_on date CHECK (signed_on >= '1900-01-01'),
  document_ref text CHECK (document_ref ~ '^\S+( \S+)*$' AND length(document_ref) <= 120),
  source_record_id uuid,
  created_by uuid NOT NULL,
  -- Auteur du dernier changement de contenu, puis toutes les personnes qui ont écrit la fiche ; tenus par la base.
  updated_by uuid NOT NULL,
  written_by uuid[] NOT NULL,
  -- Une personne qui n'a rien écrit de la fiche l'a comparée au document signé. Tout changement de contenu l'efface.
  confirmed_at timestamptz,
  confirmed_by uuid,
  closed_at timestamptz,
  closed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, entity_id),
  CONSTRAINT contract_code_key UNIQUE (tenant_id, code),
  UNIQUE (tenant_id, source_record_id),
  CONSTRAINT contract_one_party CHECK (num_nonnulls(customer_id, supplier_id) <= 1),
  CONSTRAINT contract_period CHECK (ends_on >= starts_on),
  CONSTRAINT contract_amount_currency CHECK ((agreed_amount IS NULL) = (currency IS NULL)),
  CONSTRAINT contract_confirmed_check CHECK ((confirmed_at IS NULL) = (confirmed_by IS NULL)),
  CONSTRAINT contract_closed_check CHECK ((closed_at IS NULL) = (closed_by IS NULL)),
  CONSTRAINT contract_entity_fkey FOREIGN KEY (tenant_id, entity_id) REFERENCES org.operational_entity (tenant_id, id),
  CONSTRAINT contract_customer_fkey FOREIGN KEY (tenant_id, customer_id)
    REFERENCES commercial.third_party (tenant_id, id),
  CONSTRAINT contract_supplier_fkey FOREIGN KEY (tenant_id, supplier_id)
    REFERENCES commercial.third_party (tenant_id, id),
  CONSTRAINT contract_source_record_fkey FOREIGN KEY (tenant_id, source_record_id)
    REFERENCES ingest.source_record (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT contract_updated_by_fkey FOREIGN KEY (tenant_id, updated_by)
    REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT contract_confirmed_by_fkey FOREIGN KEY (tenant_id, confirmed_by)
    REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT contract_closed_by_fkey FOREIGN KEY (tenant_id, closed_by)
    REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX contract_customer_idx ON commercial.contract (tenant_id, customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX contract_supplier_idx ON commercial.contract (tenant_id, supplier_id) WHERE supplier_id IS NOT NULL;
-- Les dépenses d'un contrat se retrouvent par son code.
CREATE INDEX expense_contract_idx ON assets.expense (tenant_id, contract_code) WHERE contract_code IS NOT NULL;

DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['third_party', 'contract'] LOOP
    EXECUTE format('ALTER TABLE commercial.%I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE commercial.%I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON commercial.%I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, name);
    EXECUTE format('GRANT SELECT ON commercial.%I TO nt_worker', name);
  END LOOP;
END
$$;
GRANT SELECT,
  INSERT (tenant_id, code, name, is_customer, is_supplier, legal_nature, source_record_id, created_by),
  UPDATE (name, is_customer, is_supplier, legal_nature, closed_by)
  ON commercial.third_party TO nt_app;
GRANT SELECT,
  INSERT (tenant_id, entity_id, kind, code, title, customer_id, supplier_id, starts_on, ends_on, agreed_amount, currency,
    signed_on, document_ref, source_record_id, created_by),
  UPDATE (kind, title, customer_id, supplier_id, starts_on, ends_on, agreed_amount, currency, signed_on, document_ref,
    updated_by, confirmed_by, closed_by)
  ON commercial.contract TO nt_app;

-- Une fiche importée vient d'une ligne publiée d'un fichier de sa nature.
CREATE FUNCTION commercial.published_row(p_tenant uuid, p_record uuid, p_kind text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM ingest.source_record r
    JOIN ingest.ingestion_batch b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id
    WHERE r.tenant_id = p_tenant AND r.id = p_record AND r.status = 'PUBLISHED' AND b.kind = p_kind)
$$;
GRANT EXECUTE ON FUNCTION commercial.published_row(uuid, uuid, text) TO nt_app;

CREATE FUNCTION commercial.guard_third_party() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'third_party_support';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.created_by <> actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'third_party_actor';
    END IF;
    IF NEW.closed_by IS NOT NULL THEN
      RAISE EXCEPTION 'Fiche fermée à sa création' USING ERRCODE = 'check_violation', CONSTRAINT = 'third_party_new';
    END IF;
    IF NEW.source_record_id IS NOT NULL
      AND NOT commercial.published_row(NEW.tenant_id, NEW.source_record_id, 'THIRD_PARTY') THEN
      RAISE EXCEPTION 'Ligne non publiée' USING ERRCODE = 'check_violation', CONSTRAINT = 'third_party_source_record';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.code, NEW.source_record_id, NEW.created_by, NEW.created_at)
    IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.code, OLD.source_record_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'Fiche réécrite' USING ERRCODE = 'check_violation', CONSTRAINT = 'third_party_fixed';
  END IF;
  IF OLD.closed_at IS NOT NULL AND (NEW.name, NEW.is_customer, NEW.is_supplier, NEW.legal_nature)
    IS DISTINCT FROM (OLD.name, OLD.is_customer, OLD.is_supplier, OLD.legal_nature) THEN
    RAISE EXCEPTION 'Fiche fermée' USING ERRCODE = 'check_violation', CONSTRAINT = 'third_party_closed';
  END IF;
  -- Un rôle qu'un contrat utilise ne se retire pas. Un contrat en cours d'écriture tient un verrou partagé sur la fiche.
  IF (NOT NEW.is_customer AND EXISTS (SELECT FROM commercial.contract c
      WHERE c.tenant_id = NEW.tenant_id AND c.customer_id = NEW.id))
    OR (NOT NEW.is_supplier AND EXISTS (SELECT FROM commercial.contract c
      WHERE c.tenant_id = NEW.tenant_id AND c.supplier_id = NEW.id)) THEN
    RAISE EXCEPTION 'Rôle utilisé par un contrat' USING ERRCODE = 'check_violation', CONSTRAINT = 'third_party_role_used';
  END IF;
  -- L'heure de fermeture vient de la base. Une fiche fermée par erreur se rouvre.
  IF NEW.closed_by IS DISTINCT FROM OLD.closed_by THEN
    IF NEW.closed_by <> actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'third_party_actor';
    END IF;
    NEW.closed_at := CASE WHEN NEW.closed_by IS NOT NULL THEN statement_timestamp() END;
  END IF;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;
CREATE TRIGGER third_party_guard BEFORE INSERT OR UPDATE ON commercial.third_party FOR EACH ROW
  EXECUTE FUNCTION commercial.guard_third_party();

CREATE FUNCTION commercial.guard_contract() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor_kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  written boolean := true;
  party record;
BEGIN
  IF actor_kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_support';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.created_by <> actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_actor';
    END IF;
    IF NEW.confirmed_by IS NOT NULL OR NEW.closed_by IS NOT NULL THEN
      RAISE EXCEPTION 'Fiche avancée à sa création' USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_new';
    END IF;
    IF NEW.source_record_id IS NOT NULL
      AND NOT commercial.published_row(NEW.tenant_id, NEW.source_record_id, 'CONTRACT') THEN
      RAISE EXCEPTION 'Ligne non publiée' USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_source_record';
    END IF;
    -- Entité absente chez ce client : la clé étrangère refusera.
    IF EXISTS (SELECT FROM org.operational_entity e
        JOIN org.org_node n ON n.tenant_id = e.tenant_id AND n.id = e.org_node_id
        WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.entity_id
          AND (e.entity_type <> 'CONTRACT' OR n.type = 'TEAM')) THEN
      RAISE EXCEPTION 'Lieu refusé' USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_place';
    END IF;
    NEW.updated_by := NEW.created_by;
    -- Une fiche importée a aussi pour auteurs la personne qui a déposé le fichier et celle qui en a associé les colonnes :
    -- faire publier par une autre ne rend pas la première étrangère à ce que dit la fiche.
    NEW.written_by := ARRAY(
      SELECT DISTINCT w.id FROM (
        SELECT NEW.created_by AS id
        UNION ALL
        SELECT unnest(ARRAY[b.created_by, m.created_by]) FROM ingest.source_record r
        JOIN ingest.ingestion_batch b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id
        LEFT JOIN ingest.column_mapping m ON m.tenant_id = b.tenant_id AND m.source_id = b.source_id
          AND m.kind = b.kind AND m.version = b.mapping_version
        WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.source_record_id
      ) w WHERE w.id IS NOT NULL ORDER BY w.id);
  ELSE
    IF (NEW.id, NEW.tenant_id, NEW.entity_id, NEW.code, NEW.source_record_id, NEW.created_by, NEW.created_at)
      IS DISTINCT FROM
      (OLD.id, OLD.tenant_id, OLD.entity_id, OLD.code, OLD.source_record_id, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'Fiche réécrite' USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_fixed';
    END IF;
    written := (NEW.kind, NEW.title, NEW.customer_id, NEW.supplier_id, NEW.starts_on, NEW.ends_on, NEW.agreed_amount,
        NEW.currency, NEW.signed_on, NEW.document_ref)
      IS DISTINCT FROM (OLD.kind, OLD.title, OLD.customer_id, OLD.supplier_id, OLD.starts_on, OLD.ends_on,
        OLD.agreed_amount, OLD.currency, OLD.signed_on, OLD.document_ref);
    NEW.written_by := OLD.written_by;
    IF written THEN
      IF OLD.closed_at IS NOT NULL THEN
        RAISE EXCEPTION 'Fiche fermée' USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_closed';
      END IF;
      IF NEW.updated_by <> actor THEN
        RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_actor';
      END IF;
      IF NOT NEW.updated_by = ANY (OLD.written_by) THEN
        NEW.written_by := OLD.written_by || NEW.updated_by;
      END IF;
      -- La fiche confirmée n'est plus celle-ci : la confirmation tombe.
      NEW.confirmed_by := NULL;
    ELSE
      NEW.updated_by := OLD.updated_by;
    END IF;
    IF NOT written AND NEW.confirmed_by IS NOT DISTINCT FROM OLD.confirmed_by
      AND NEW.closed_by IS NOT DISTINCT FROM OLD.closed_by THEN
      RETURN NEW;
    END IF;
    IF NEW.confirmed_by IS DISTINCT FROM OLD.confirmed_by THEN
      NEW.confirmed_at := NULL;
      IF NEW.confirmed_by IS NOT NULL THEN
        -- Sans personne connue, personne n'a comparé la fiche : NULL refuse aussi.
        IF NEW.confirmed_by IS DISTINCT FROM actor THEN
          RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_actor';
        END IF;
        IF OLD.closed_at IS NOT NULL THEN
          RAISE EXCEPTION 'Fiche fermée' USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_closed';
        END IF;
        IF NEW.confirmed_by = ANY (NEW.written_by) THEN
          RAISE EXCEPTION 'Fiche confirmée par son auteur'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_confirm_own';
        END IF;
        -- Il faut un document à comparer, et pour un contrat, avec qui il est signé.
        IF NEW.signed_on IS NULL OR NEW.document_ref IS NULL
          OR (NEW.kind = 'CONTRACT' AND num_nonnulls(NEW.customer_id, NEW.supplier_id) = 0) THEN
          RAISE EXCEPTION 'Document ou tiers absent'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_confirm_incomplete';
        END IF;
        NEW.confirmed_at := statement_timestamp();
      END IF;
    END IF;
    IF NEW.closed_by IS DISTINCT FROM OLD.closed_by THEN
      IF NEW.closed_by <> actor THEN
        RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_actor';
      END IF;
      NEW.closed_at := CASE WHEN NEW.closed_by IS NOT NULL THEN statement_timestamp() END;
    END IF;
    NEW.version := OLD.version + 1;
    IF NOT written THEN
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.signed_on > (SELECT (statement_timestamp() AT TIME ZONE t.timezone)::date
      FROM iam.tenant t WHERE t.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'Signature future' USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_signed_future';
  END IF;
  -- Le tiers a le rôle que le contrat lui donne. Verrou partagé : son retrait ou sa fermeture attend, ou se voit.
  SELECT p.closed_at, CASE WHEN p.id = NEW.customer_id THEN p.is_customer ELSE p.is_supplier END AS allowed INTO party
  FROM commercial.third_party p
  WHERE p.tenant_id = NEW.tenant_id AND p.id = coalesce(NEW.customer_id, NEW.supplier_id) FOR SHARE;
  IF FOUND AND NOT party.allowed THEN
    RAISE EXCEPTION 'Tiers sans ce rôle' USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_party_role';
  END IF;
  -- Un tiers fermé garde ses contrats, qui se corrigent encore ; il n'en reçoit pas d'autre.
  IF party.closed_at IS NOT NULL AND (TG_OP = 'INSERT' OR (NEW.customer_id, NEW.supplier_id)
      IS DISTINCT FROM (OLD.customer_id, OLD.supplier_id)) THEN
    RAISE EXCEPTION 'Tiers fermé' USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_party_closed';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER contract_guard BEFORE INSERT OR UPDATE ON commercial.contract FOR EACH ROW
  EXECUTE FUNCTION commercial.guard_contract();

-- Une fiche placée au mauvais endroit se déplace : l'entité change de nœud, jamais vers une équipe.
CREATE FUNCTION commercial.guard_contract_place() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF (SELECT n.type = 'TEAM' FROM org.org_node n WHERE n.tenant_id = NEW.tenant_id AND n.id = NEW.org_node_id) THEN
    RAISE EXCEPTION 'Lieu refusé' USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_place';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER contract_place_guard BEFORE UPDATE OF org_node_id ON org.operational_entity FOR EACH ROW
  WHEN (NEW.entity_type = 'CONTRACT')
  EXECUTE FUNCTION commercial.guard_contract_place();

-- ————— Dossier de décision ouvert depuis un contrat (§5.7) —————

-- Le contrat est ce que vise le dossier, et l'enregistrement qui pose la question. Comme pour un actif, le dossier suit
-- le lieu de la fiche.
ALTER TABLE decision.control_case ADD COLUMN contract_id uuid;
ALTER TABLE decision.control_case
  DROP CONSTRAINT control_case_scope,
  ADD CONSTRAINT control_case_scope CHECK (num_nonnulls(asset_id, org_node_id, contract_id) = 1),
  ADD CONSTRAINT control_case_contract_fkey FOREIGN KEY (tenant_id, contract_id)
    REFERENCES commercial.contract (tenant_id, id),
  ADD CONSTRAINT control_case_contract_key UNIQUE (tenant_id, id, contract_id);
-- Un seul dossier en cours par contrat, comme par anomalie.
CREATE UNIQUE INDEX control_case_contract_open_key ON decision.control_case (tenant_id, contract_id)
  WHERE status IN ('OPEN', 'PREPARED', 'ABSTAINED');
CREATE INDEX control_case_contract_idx ON decision.control_case (tenant_id, contract_id, opened_at DESC);
GRANT INSERT (contract_id) ON decision.control_case TO nt_app;

-- La fiche du contrat, figée comme preuve : seulement celle que vise le dossier.
ALTER TABLE decision.case_item ADD COLUMN contract_id uuid;
ALTER TABLE decision.case_item
  DROP CONSTRAINT case_item_kind_check,
  ADD CONSTRAINT case_item_kind_check CHECK (kind IN ('DEFECT', 'DOWNTIME', 'STATEMENT', 'CONTRACT')),
  DROP CONSTRAINT case_item_source_asset,
  ADD CONSTRAINT case_item_source_asset CHECK (asset_id IS NOT NULL OR kind IN ('STATEMENT', 'CONTRACT')),
  DROP CONSTRAINT case_item_one_source,
  ADD CONSTRAINT case_item_one_source CHECK (
    (kind = 'DEFECT') = (defect_id IS NOT NULL) AND (kind = 'DOWNTIME') = (downtime_id IS NOT NULL)
    AND (kind = 'STATEMENT') = (statement IS NOT NULL) AND (kind = 'CONTRACT') = (contract_id IS NOT NULL)
  ),
  ADD CONSTRAINT case_item_contract_fkey FOREIGN KEY (tenant_id, case_id, contract_id)
    REFERENCES decision.control_case (tenant_id, id, contract_id),
  ADD CONSTRAINT case_item_contract_key UNIQUE (tenant_id, case_id, contract_id, source_version);
GRANT INSERT (contract_id) ON decision.case_item TO nt_app;

-- Ce qu'un dossier garde d'un contrat. Le tiers n'y est que par son code : une preuve ne s'efface pas, et son nom peut
-- être celui d'une personne (loi 18-07).
CREATE FUNCTION decision.contract_facts(k commercial.contract) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'kind', k.kind, 'code', k.code, 'title', k.title,
    'side', CASE WHEN k.customer_id IS NOT NULL THEN 'CUSTOMER' WHEN k.supplier_id IS NOT NULL THEN 'SUPPLIER' END,
    'partyCode', (SELECT p.code FROM commercial.third_party p
      WHERE p.tenant_id = k.tenant_id AND p.id = coalesce(k.customer_id, k.supplier_id)),
    'startsOn', to_char(k.starts_on, 'YYYY-MM-DD'), 'endsOn', to_char(k.ends_on, 'YYYY-MM-DD'),
    'agreedAmount', k.agreed_amount::text, 'currency', k.currency,
    'signedOn', to_char(k.signed_on, 'YYYY-MM-DD'), 'documentRef', k.document_ref,
    'confirmed', k.confirmed_at IS NOT NULL, 'closed', k.closed_at IS NOT NULL)
$$;
GRANT EXECUTE ON FUNCTION decision.contract_facts(commercial.contract) TO nt_app, nt_worker;

-- Les données d'entrée de la décision (E-14), avec le contrat tel qu'il est au moment de décider. Le reste ne change
-- pas ; une décision déjà prise garde sa forme « case_inputs/1 ».
CREATE OR REPLACE FUNCTION decision.case_inputs(p_tenant uuid, p_case uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'format', 'case_inputs/2',
    'caseId', c.id,
    'caseVersion', c.version,
    'assetId', c.asset_id,
    'orgNodeId', c.org_node_id,
    'originDefectId', c.origin_defect_id,
    'contractId', c.contract_id,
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
    'evidence', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'kind', i.kind, 'defectId', i.defect_id, 'downtimeId', i.downtime_id,
        'contractId', i.contract_id, 'statement', i.statement,
        'snapshot', i.snapshot, 'sourceVersion', i.source_version, 'corroborated', i.corroborated,
        'addedAt', decision.utc_text(i.added_at)) ORDER BY i.id), '[]')
      FROM decision.case_item i WHERE i.tenant_id = p_tenant AND i.case_id = p_case),
    'options', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', o.id, 'kind', o.kind, 'summary', o.summary, 'consequences', o.consequences,
        'estimatedCost', o.estimated_cost::text, 'currency', o.currency,
        'estimatedDelayHours', o.estimated_delay_hours) ORDER BY o.id), '[]')
      FROM decision.decision_option o WHERE o.tenant_id = p_tenant AND o.case_id = p_case),
    'versions', jsonb_build_object('rules', '[]'::jsonb, 'calculations', '[]'::jsonb, 'models', '[]'::jsonb)
  )
  FROM decision.control_case c WHERE c.tenant_id = p_tenant AND c.id = p_case
$$;

-- Les fonctions qui suivent sont celles de 20261223000000_dossiers_et_decisions.sql, plus la part du contrat : fiche
-- ouverte à l'ouverture du dossier ; pour une fiabilité moyenne, fiche confirmée et inchangée depuis son relevé.
CREATE OR REPLACE FUNCTION decision.guard_case() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  state text;
  contract record;
  evidence record;
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_support';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'OPEN' OR NEW.reliability IS NOT NULL OR NEW.status_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Dossier avancé à sa création' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_new';
    END IF;
    IF actor IS NOT NULL AND NEW.opened_by <> actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_actor';
    END IF;
    IF NEW.due_at <= statement_timestamp() THEN
      RAISE EXCEPTION 'Échéance passée' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_due_past';
    END IF;
    SELECT a.lifecycle INTO state FROM assets.asset a
    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.asset_id FOR SHARE;
    IF state = 'RETIRED' THEN
      RAISE EXCEPTION 'Actif sorti' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_asset_retired';
    END IF;
    SELECT d.status INTO state FROM maintenance.defect d
    WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.origin_defect_id AND d.asset_id = NEW.asset_id FOR SHARE;
    -- Sans origine, rien à lire ; anomalie absente chez ce client ou d'un autre actif : la clé étrangère refusera.
    IF state NOT IN ('TRIAGED', 'LINKED') THEN
      RAISE EXCEPTION 'Anomalie non triée ou close' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_origin';
    END IF;
    SELECT k.closed_at INTO contract FROM commercial.contract k
    WHERE k.tenant_id = NEW.tenant_id AND k.id = NEW.contract_id FOR SHARE;
    IF contract.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'Contrat fermé' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_contract_closed';
    END IF;
    NEW.owner_id := NEW.opened_by;
    NEW.status_by := NEW.opened_by;
    NEW.opened_at := statement_timestamp();
    -- Les ouvertures d'un même client passent l'une après l'autre : aucun numéro en double, aucun trou.
    PERFORM pg_advisory_xact_lock(hashtextextended('decision.control_case:' || NEW.tenant_id::text, 0));
    SELECT coalesce(max(c.number), 0) + 1 INTO NEW.number FROM decision.control_case c
    WHERE c.tenant_id = NEW.tenant_id;
    RETURN NEW;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF OLD.status IN ('DECIDED', 'DROPPED') THEN
    RAISE EXCEPTION 'Dossier clos' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_closed';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.number, NEW.asset_id, NEW.org_node_id, NEW.origin_defect_id, NEW.contract_id, NEW.question, NEW.due_at,
      NEW.opened_by, NEW.opened_at, NEW.owner_id)
    IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.number, OLD.asset_id, OLD.org_node_id, OLD.origin_defect_id, OLD.contract_id, OLD.question,
      OLD.due_at, OLD.opened_by, OLD.opened_at, OLD.owner_id) THEN
    RAISE EXCEPTION 'Dossier réécrit' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_fixed';
  END IF;
  IF OLD.status || '>' || NEW.status NOT IN (
    'OPEN>PREPARED', 'OPEN>DROPPED',
    'PREPARED>OPEN', 'PREPARED>DECIDED', 'PREPARED>ABSTAINED', 'PREPARED>DROPPED',
    'ABSTAINED>OPEN', 'ABSTAINED>DROPPED'
  ) THEN
    RAISE EXCEPTION 'Changement d''état refusé' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_transition';
  END IF;
  IF actor IS NOT NULL AND NEW.status_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_actor';
  END IF;
  IF NEW.status = 'PREPARED' THEN
    IF cardinality(decision.case_missing(NEW.tenant_id, NEW.id)) > 0 THEN
      RAISE EXCEPTION 'Preuve ou options absentes' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_incomplete';
    END IF;
    -- Une anomalie rejetée depuis l'ouverture ne pose plus de question : le dossier se classe.
    SELECT d.status INTO state FROM maintenance.defect d
    WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.origin_defect_id FOR SHARE;
    IF state = 'REJECTED' THEN
      RAISE EXCEPTION 'Anomalie d''origine rejetée' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_origin_rejected';
    END IF;
    -- ARB-56 : une saisie manuelle que personne n'a confirmée reste « basse ». C'est l'anomalie d'origine, dans son
    -- dernier relevé, qui doit être confirmée : un autre fait vrai ne rend pas celui-ci plus sûr.
    IF NEW.reliability = 'MEDIUM' AND NEW.contract_id IS NULL AND NOT coalesce((
      SELECT i.corroborated FROM decision.case_item i
      WHERE i.tenant_id = NEW.tenant_id AND i.case_id = NEW.id AND i.defect_id = NEW.origin_defect_id
      ORDER BY i.source_version DESC LIMIT 1
    ), false) THEN
      RAISE EXCEPTION 'Anomalie d''origine non confirmée par une autre personne'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_uncorroborated';
    END IF;
    -- De même pour un contrat : son dernier relevé doit être confirmé, et dire encore la fiche telle qu'elle est.
    IF NEW.reliability = 'MEDIUM' AND NEW.contract_id IS NOT NULL THEN
      SELECT k.version INTO contract FROM commercial.contract k
      WHERE k.tenant_id = NEW.tenant_id AND k.id = NEW.contract_id FOR SHARE;
      SELECT i.corroborated, i.source_version INTO evidence FROM decision.case_item i
      WHERE i.tenant_id = NEW.tenant_id AND i.case_id = NEW.id AND i.contract_id = NEW.contract_id
      ORDER BY i.source_version DESC LIMIT 1;
      IF evidence.source_version IS DISTINCT FROM contract.version THEN
        RAISE EXCEPTION 'Contrat changé depuis son relevé'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_contract_changed';
      END IF;
      IF NOT evidence.corroborated THEN
        RAISE EXCEPTION 'Contrat non confirmé par une autre personne'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_contract_unconfirmed';
      END IF;
    END IF;
  ELSIF NEW.status = 'OPEN' THEN
    -- Le dossier rouvert reçoit d'autres preuves : sa fiabilité se juge de nouveau.
    NEW.reliability := NULL;
  ELSIF NEW.reliability IS DISTINCT FROM OLD.reliability THEN
    RAISE EXCEPTION 'Fiabilité jugée à la soumission seulement'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_transition';
  END IF;
  -- Décidé ou abstenu seulement par le déclencheur de decision.decision, jamais directement.
  IF NEW.status IN ('DECIDED', 'ABSTAINED') AND (pg_trigger_depth() < 2 OR NOT EXISTS (
    SELECT FROM decision.decision d
    WHERE d.tenant_id = NEW.tenant_id AND d.case_id = NEW.id AND d.case_version = OLD.version
  )) THEN
    RAISE EXCEPTION 'État posé sans décision' USING ERRCODE = 'check_violation', CONSTRAINT = 'control_case_decision_required';
  END IF;
  -- La contrainte de l'historique refuse un renvoi, une reprise ou un classement sans motif.
  INSERT INTO decision.case_transition (tenant_id, case_id, from_status, to_status, reliability, actor_id, reason)
  VALUES (NEW.tenant_id, NEW.id, OLD.status, NEW.status, NEW.reliability, NEW.status_by, NEW.status_reason);
  NEW.status_reason := NULL;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION decision.follow_case() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  INSERT INTO decision.case_transition (tenant_id, case_id, from_status, to_status, actor_id)
  VALUES (NEW.tenant_id, NEW.id, NULL, NEW.status, NEW.opened_by);
  IF NEW.origin_defect_id IS NOT NULL THEN
    INSERT INTO decision.case_item (tenant_id, case_id, asset_id, kind, defect_id, added_by)
    VALUES (NEW.tenant_id, NEW.id, NEW.asset_id, 'DEFECT', NEW.origin_defect_id, NEW.opened_by);
  END IF;
  IF NEW.contract_id IS NOT NULL THEN
    INSERT INTO decision.case_item (tenant_id, case_id, kind, contract_id, added_by)
    VALUES (NEW.tenant_id, NEW.id, 'CONTRACT', NEW.contract_id, NEW.opened_by);
  END IF;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION decision.guard_case_entry() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  state text;
  source record;
  asset uuid;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'case_entry_support';
  END IF;
  IF actor IS NOT NULL AND NEW.added_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'case_entry_actor';
  END IF;
  SELECT c.status, c.asset_id INTO state, asset FROM decision.control_case c
  WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.case_id FOR NO KEY UPDATE;
  -- Dossier absent : la clé étrangère refusera.
  IF state <> 'OPEN' THEN
    RAISE EXCEPTION 'Dossier fermé à la saisie' USING ERRCODE = 'check_violation', CONSTRAINT = 'case_entry_status';
  END IF;
  NEW.added_at := statement_timestamp();
  -- Imbriqué : PL/pgSQL ne lit une colonne que dans la branche de la table qui l'a.
  IF TG_TABLE_NAME = 'decision_option' THEN
    NEW.currency := NULL;
    IF NEW.estimated_cost IS NOT NULL THEN
      SELECT t.currency INTO NEW.currency FROM iam.tenant t WHERE t.tenant_id = NEW.tenant_id;
    END IF;
  ELSE
    -- Une preuve du dossier d'un actif dit toujours cet actif.
    IF asset IS NOT NULL AND NEW.asset_id IS NULL THEN
      RAISE EXCEPTION 'Actif du dossier absent' USING ERRCODE = 'check_violation', CONSTRAINT = 'case_item_asset';
    END IF;
    NEW.snapshot := '{}';
    NEW.source_version := NULL;
    NEW.corroborated := false;
    IF NEW.defect_id IS NOT NULL THEN
      SELECT d.version, d.status, coalesce(d.triaged_by <> d.reported_by, false) AS confirmed, jsonb_build_object(
          'severity', d.severity, 'reportedSeverity', d.reported_severity, 'status', d.status,
          'description', d.description, 'observedAt', decision.utc_text(d.observed_at),
          'reportedAt', decision.utc_text(d.reported_at), 'triagedAt', decision.utc_text(d.triaged_at)) AS facts
      INTO source FROM maintenance.defect d
      WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.defect_id AND d.asset_id = NEW.asset_id FOR SHARE;
      -- Anomalie absente chez ce client ou d'un autre actif : la clé étrangère refusera.
      IF FOUND THEN
        IF source.status IN ('REPORTED', 'REJECTED') THEN
          RAISE EXCEPTION 'Anomalie non triée ou rejetée' USING ERRCODE = 'check_violation', CONSTRAINT = 'case_item_defect_state';
        END IF;
        NEW.snapshot := source.facts;
        NEW.source_version := source.version;
        NEW.corroborated := source.confirmed;
      END IF;
    ELSIF NEW.downtime_id IS NOT NULL THEN
      SELECT e.version, jsonb_build_object(
          'cause', e.cause, 'planned', e.planned, 'startedAt', decision.utc_text(e.started_at),
          'plannedEndAt', decision.utc_text(e.planned_end_at), 'endedAt', decision.utc_text(e.ended_at),
          'note', e.note) AS facts
      INTO source FROM maintenance.downtime_event e
      WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.downtime_id AND e.asset_id = NEW.asset_id FOR SHARE;
      IF FOUND THEN
        NEW.snapshot := source.facts;
        NEW.source_version := source.version;
      END IF;
    ELSIF NEW.contract_id IS NOT NULL THEN
      SELECT k.version, k.confirmed_at IS NOT NULL AS confirmed, decision.contract_facts(k) AS facts
      INTO source FROM commercial.contract k
      WHERE k.tenant_id = NEW.tenant_id AND k.id = NEW.contract_id FOR SHARE;
      IF FOUND THEN
        NEW.snapshot := source.facts;
        NEW.source_version := source.version;
        NEW.corroborated := source.confirmed;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION decision.guard_decision() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  target record;
  origin text;
  contract_version integer;
  involved boolean;
BEGIN
  IF TG_WHEN = 'AFTER' THEN
    UPDATE decision.control_case
    SET status = CASE NEW.kind WHEN 'CHOICE' THEN 'DECIDED' ELSE 'ABSTAINED' END, status_by = NEW.decided_by
    WHERE tenant_id = NEW.tenant_id AND id = NEW.case_id;
    RETURN NULL;
  END IF;
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_support';
  END IF;
  IF actor IS NOT NULL AND NEW.decided_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_actor';
  END IF;
  NEW.decided_at := statement_timestamp();
  NEW.inputs := '{}';
  NEW.inputs_hash := encode(sha256('{}'), 'hex');
  SELECT c.status, c.version, c.reliability, c.opened_by, c.origin_defect_id, c.contract_id
  INTO target FROM decision.control_case c
  WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.case_id FOR NO KEY UPDATE;
  -- Dossier absent : la clé étrangère refusera.
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF target.status <> 'PREPARED' THEN
    RAISE EXCEPTION 'Dossier non instruit' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_status';
  END IF;
  IF NEW.case_version <> target.version THEN
    RAISE EXCEPTION 'Dossier changé depuis sa lecture' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_case_changed';
  END IF;
  -- Verrouillée : un rejet simultané attend, ou s'est déjà vu ici.
  SELECT d.status INTO origin FROM maintenance.defect d
  WHERE d.tenant_id = NEW.tenant_id AND d.id = target.origin_defect_id FOR SHARE;
  IF origin = 'REJECTED' AND NEW.kind = 'CHOICE' THEN
    RAISE EXCEPTION 'Anomalie d''origine rejetée' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_origin_rejected';
  END IF;
  -- Fiabilité moyenne : elle tient au contrat confirmé. S'il a changé depuis son dernier relevé, elle se rejuge.
  IF target.contract_id IS NOT NULL AND target.reliability = 'MEDIUM' AND NEW.kind = 'CHOICE' THEN
    SELECT k.version INTO contract_version FROM commercial.contract k
    WHERE k.tenant_id = NEW.tenant_id AND k.id = target.contract_id FOR SHARE;
    IF contract_version IS DISTINCT FROM (SELECT max(i.source_version) FROM decision.case_item i
      WHERE i.tenant_id = NEW.tenant_id AND i.case_id = NEW.case_id AND i.contract_id = target.contract_id) THEN
      RAISE EXCEPTION 'Contrat changé depuis son relevé'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_contract_changed';
    END IF;
  END IF;
  IF NEW.review_on <= (SELECT (statement_timestamp() AT TIME ZONE t.timezone)::date FROM iam.tenant t
    WHERE t.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'Revue passée' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_review_past';
  END IF;
  IF target.reliability = 'LOW' AND NEW.option_id IS NOT NULL AND EXISTS (
    SELECT FROM decision.decision_option o
    WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.option_id AND o.case_id = NEW.case_id AND o.kind <> 'INSPECT'
  ) THEN
    RAISE EXCEPTION 'Fiabilité basse : inspecter ou s''abstenir'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_low_reliability';
  END IF;
  involved := target.opened_by = NEW.decided_by
    OR EXISTS (SELECT FROM decision.case_item i
      WHERE i.tenant_id = NEW.tenant_id AND i.case_id = NEW.case_id AND i.added_by = NEW.decided_by)
    OR EXISTS (SELECT FROM decision.decision_option o
      WHERE o.tenant_id = NEW.tenant_id AND o.case_id = NEW.case_id AND o.added_by = NEW.decided_by)
    OR EXISTS (SELECT FROM decision.case_transition s
      WHERE s.tenant_id = NEW.tenant_id AND s.case_id = NEW.case_id AND s.actor_id = NEW.decided_by
        AND s.to_status = 'PREPARED');
  IF involved AND NEW.exception_reason IS NULL THEN
    RAISE EXCEPTION 'Celui qui a instruit le dossier n''en décide pas seul'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_own_case';
  END IF;
  IF NOT involved AND NEW.exception_reason IS NOT NULL THEN
    RAISE EXCEPTION 'Exception sans raison d''être'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_needless_exception';
  END IF;
  NEW.inputs := decision.case_inputs(NEW.tenant_id, NEW.case_id);
  NEW.inputs_hash := encode(sha256(convert_to(NEW.inputs::text, 'UTF8')), 'hex');
  RETURN NEW;
END
$$;

-- Le droit d'exécuter le déclencheur d'audit, le temps de le poser (database/README.md).
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON commercial.third_party
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row('name', 'name_key');
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON commercial.contract
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- migrate:down
