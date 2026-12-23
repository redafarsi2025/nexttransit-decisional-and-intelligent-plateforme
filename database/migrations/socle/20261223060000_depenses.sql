-- migrate:up
-- Fichier de dépenses unique (étape 3, mission 3.2 ; docs/gate-0/PLAN_DE_DEVELOPPEMENT.md, « Les postes de dépense » ;
-- docs/gate-0/08-regles-du-moteur.md, règles 7 à 9). Une dépense de toute l'entreprise : rattachée à un lieu, et si le
-- client le sait à un actif, à un contrat ou à un chantier. Ce n'est pas une comptabilité : aucune écriture, aucun impôt.
-- Aucune valeur par défaut : postes, prix de référence, tolérance et délai de doublon viennent du client.

INSERT INTO iam.permission (code) VALUES ('expense.read'), ('expense.manage');
-- HYPOTHÈSE jusqu'au premier client (O-07), comme le reste de la correspondance. Ni l'atelier ni le conducteur ne
-- lisent les dépenses. Importer un fichier demande en plus `import.manage`.
INSERT INTO iam.role_permission (role_code, permission_code) VALUES
  ('TENANT_ADMIN', 'expense.read'),
  ('TENANT_ADMIN', 'expense.manage'),
  ('FINANCE_EXECUTIVE', 'expense.read'),
  ('FINANCE_EXECUTIVE', 'expense.manage'),
  ('FLEET_MANAGER', 'expense.read'),
  ('FLEET_MANAGER', 'expense.manage'),
  ('EXECUTIVE', 'expense.read'),
  ('CONTROLLER', 'expense.read'),
  ('AUDITOR', 'expense.read');

-- Une troisième nature de fichier au centre d'import.
ALTER TABLE ingest.column_mapping
  DROP CONSTRAINT column_mapping_kind_check,
  ADD CONSTRAINT column_mapping_kind_check CHECK (kind IN ('ASSET_REGISTER', 'METER_READING', 'EXPENSE'));
ALTER TABLE ingest.ingestion_batch
  DROP CONSTRAINT ingestion_batch_kind_check,
  ADD CONSTRAINT ingestion_batch_kind_check CHECK (kind IN ('ASSET_REGISTER', 'METER_READING', 'EXPENSE'));

-- ————— Sortie d'un actif (règle 8) —————

-- Jour où l'actif a quitté le parc, dit par le client. Ce n'est pas l'heure où la sortie est enregistrée.
-- NULL sur un actif sorti : jour inconnu, jamais remplacé par la date de saisie.
ALTER TABLE assets.asset ADD COLUMN exited_on date;
ALTER TABLE assets.asset ADD CONSTRAINT asset_exited_on_check CHECK (exited_on IS NULL OR lifecycle = 'RETIRED');
GRANT UPDATE (exited_on) ON assets.asset TO nt_app;

-- Un actif ne sort pas avec une immobilisation ou un ordre de travail en cours : ils resteraient ouverts pour toujours,
-- car un actif sorti ne change plus. L'ouverture d'un des deux prend un verrou partagé sur l'actif : elle passe avant
-- la sortie, ou la voit.
CREATE FUNCTION assets.guard_asset_exit() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.exited_on > (SELECT (statement_timestamp() AT TIME ZONE t.timezone)::date
      FROM iam.tenant t WHERE t.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'Sortie future' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_exit_future';
  END IF;
  IF NEW.exited_on < NEW.commissioned_on THEN
    RAISE EXCEPTION 'Sortie avant la mise en service'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_exit_before_commissioning';
  END IF;
  IF EXISTS (SELECT FROM maintenance.downtime_event d
      WHERE d.tenant_id = NEW.tenant_id AND d.asset_id = NEW.id AND d.ended_at IS NULL)
    OR EXISTS (SELECT FROM maintenance.work_order w
      WHERE w.tenant_id = NEW.tenant_id AND w.asset_id = NEW.id AND w.status NOT IN ('CLOSED', 'CANCELLED')) THEN
    RAISE EXCEPTION 'Travaux en cours' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_exit_unfinished';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER asset_exit_guard BEFORE UPDATE ON assets.asset FOR EACH ROW
  WHEN (NEW.lifecycle = 'RETIRED' AND OLD.lifecycle <> 'RETIRED')
  EXECUTE FUNCTION assets.guard_asset_exit();

-- ————— Postes et réglages du client —————

-- Forme de comparaison d'un nom : sans accents ni signes de vocalisation, en majuscules, espaces réduits à un.
-- « Pièces  détachées » et « PIECES DETACHEES » se reconnaissent. Une seule définition, pour les noms rangés et ceux
-- d'un fichier.
CREATE FUNCTION assets.match_key(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = '' AS $$
  SELECT btrim(regexp_replace(
    upper(regexp_replace(normalize(p_text, NFD), '[\u0300-\u036f\u064b-\u065f\u0670]', '', 'g') COLLATE pg_catalog.pg_c_utf8),
    '\s+', ' ', 'g'))
$$;
GRANT EXECUTE ON FUNCTION assets.match_key(text) TO nt_app;

-- Poste de dépense, propre au client. Son nom est une donnée ; sa nature, commune à tous les secteurs, porte les règles.
-- Un poste ne se modifie pas : fermé, il garde ses dépenses et n'en reçoit plus, et son nom peut servir à un autre.
CREATE TABLE assets.expense_category (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  nature text NOT NULL CHECK (nature IN ('FUEL', 'TYRES_TRACKS', 'PARTS', 'EXTERNAL_WORKSHOP', 'LUBRICANTS', 'INSURANCE',
    'VEHICLE_TAX', 'TECHNICAL_INSPECTION', 'ACCIDENT', 'FINE', 'EQUIPMENT_RENTAL', 'PAYROLL', 'SUBCONTRACTING',
    'PREMISES', 'OVERHEAD', 'OTHER')),
  name text NOT NULL CHECK (name ~ '^\S+( \S+)*$' AND length(name) <= 120),
  name_key text NOT NULL GENERATED ALWAYS AS (assets.match_key(name)) STORED CHECK (name_key <> ''),
  closed_at timestamptz,
  closed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  CONSTRAINT expense_category_closed_check CHECK ((closed_at IS NULL) = (closed_by IS NULL)),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT expense_category_closed_by_fkey FOREIGN KEY (tenant_id, closed_by)
    REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE UNIQUE INDEX expense_category_name_key ON assets.expense_category (tenant_id, name_key) WHERE closed_at IS NULL;
ALTER TABLE assets.expense_category ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets.expense_category FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assets.expense_category
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, nature, name, created_by), UPDATE (closed_by, version)
  ON assets.expense_category TO nt_app;
GRANT SELECT ON assets.expense_category TO nt_worker;

CREATE FUNCTION assets.guard_expense_category() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Poste fermé' USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_category_closed';
  END IF;
  -- L'heure de fermeture vient de la base.
  NEW.closed_at := CASE WHEN NEW.closed_by IS NOT NULL THEN statement_timestamp() END;
  RETURN NEW;
END
$$;
CREATE TRIGGER expense_category_guard BEFORE UPDATE ON assets.expense_category FOR EACH ROW
  EXECUTE FUNCTION assets.guard_expense_category();

-- Prix au litre de référence d'un poste, donné par le client, à partir d'un jour (règle 9). Un nouveau prix s'ajoute
-- avec sa date : une dépense se compare au prix en vigueur ce jour-là. Aucun prix : aucune comparaison.
CREATE TABLE assets.expense_reference_price (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  category_id uuid NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  valid_from date NOT NULL,
  unit_price numeric NOT NULL CHECK (unit_price > 0 AND unit_price < 'Infinity'),
  -- Écart permis de part et d'autre, en pour cent du prix de référence.
  tolerance_percent numeric NOT NULL CHECK (tolerance_percent >= 0 AND tolerance_percent <= 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, category_id, currency, valid_from),
  CONSTRAINT expense_reference_price_category_fkey FOREIGN KEY (tenant_id, category_id)
    REFERENCES assets.expense_category (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
ALTER TABLE assets.expense_reference_price ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets.expense_reference_price FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assets.expense_reference_price
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT,
  INSERT (tenant_id, category_id, currency, valid_from, unit_price, tolerance_percent, created_by),
  UPDATE (unit_price, tolerance_percent, version)
  ON assets.expense_reference_price TO nt_app;
GRANT SELECT ON assets.expense_reference_price TO nt_worker;

-- Un prix au litre ne se donne qu'à un poste payé au litre. La nature d'un poste ne change jamais.
CREATE FUNCTION assets.guard_expense_reference_price() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF (SELECT c.nature NOT IN ('FUEL', 'LUBRICANTS') FROM assets.expense_category c
      WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.category_id) THEN
    RAISE EXCEPTION 'Poste non payé au litre'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_reference_price_nature';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER expense_reference_price_guard BEFORE INSERT ON assets.expense_reference_price FOR EACH ROW
  EXECUTE FUNCTION assets.guard_expense_reference_price();

-- Réglages des dépenses, en ajout seul : la dernière ligne vaut, les précédentes disent ce qui valait avant.
-- NULL ou aucune ligne : règle 7 « en attente de réglage ».
CREATE TABLE assets.expense_setting (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  -- Écart de jours entre deux dépenses jugées proches ; 0 : le même jour.
  duplicate_window_days integer CHECK (duplicate_window_days BETWEEN 0 AND 366),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX expense_setting_last_idx ON assets.expense_setting (tenant_id, created_at DESC, id DESC);
ALTER TABLE assets.expense_setting ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets.expense_setting FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assets.expense_setting
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT (tenant_id, duplicate_window_days, created_by)
  ON assets.expense_setting TO nt_app;
GRANT SELECT ON assets.expense_setting TO nt_worker;

-- ————— Dépenses —————

-- Une dépense ne se modifie pas et ne s'efface pas : une erreur s'annule, avec son motif, et la bonne valeur est une
-- nouvelle dépense. L'annulée reste lisible et ne compte plus.
CREATE TABLE assets.expense (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id uuid NOT NULL REFERENCES iam.tenant (tenant_id),
  -- Un jour, tel que le client l'écrit : pas d'heure inventée.
  spent_on date NOT NULL CHECK (spent_on >= '1900-01-01'),
  category_id uuid NOT NULL,
  -- Lieu qui porte la dépense, et où se lisent les droits : le site de l'actif, un site, ou l'entité juridique.
  org_node_id uuid NOT NULL,
  -- NULL : rattachée à aucun actif ; elle est montrée à part, jamais répartie.
  asset_id uuid,
  -- Code du contrat ou du chantier donné par le client. Les fiches viennent avec la mission 3.24, qui les reliera.
  contract_code text CHECK (contract_code ~ '^\S+( \S+)*$' AND length(contract_code) <= 64),
  amount numeric NOT NULL CHECK (amount > 0 AND amount < 'Infinity' AND scale(amount) <= 6),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  quantity numeric CHECK (quantity > 0 AND quantity < 'Infinity'),
  litres numeric CHECK (litres > 0 AND litres < 'Infinity'),
  -- NULL : non dit, jamais « non ».
  full_tank boolean,
  periodic boolean,
  -- Compteurs écrits sur la dépense. Le motif, posé par la base, écarte la valeur du calcul de l'usage.
  km_value numeric CHECK (km_value >= 0 AND km_value < 'Infinity'),
  km_issue text CHECK (km_issue IN ('DECREASE', 'JUMP')),
  hours_value numeric CHECK (hours_value >= 0 AND hours_value < 'Infinity'),
  hours_issue text CHECK (hours_issue IN ('DECREASE', 'JUMP')),
  -- Peut nommer une personne physique : jamais copié au journal d'audit.
  supplier text CHECK (supplier ~ '^\S+( \S+)*$' AND length(supplier) <= 120),
  supplier_key text GENERATED ALWAYS AS (assets.match_key(supplier)) STORED,
  invoice_number text CHECK (invoice_number ~ '^\S+( \S+)*$' AND length(invoice_number) <= 64),
  -- Origine. Saisie : aucune source, l'auteur et l'heure de saisie. Import : la source, et la ligne du lot.
  source_level text NOT NULL CHECK (source_level IN ('N0', 'N1', 'N2', 'N3')),
  source_id uuid,
  source_record_id uuid,
  -- Saisie : avertissements que l'auteur a vus et acceptés. Un import les garde dans sa ligne.
  accepted_issues text[] NOT NULL DEFAULT '{}',
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text CHECK (btrim(cancel_reason) <> '' AND length(cancel_reason) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (tenant_id, id),
  -- Une ligne d'import ne donne qu'une dépense.
  UNIQUE (tenant_id, source_record_id),
  CONSTRAINT expense_source_check CHECK ((source_id IS NULL) = (source_record_id IS NULL)),
  CONSTRAINT expense_entry_level_check CHECK (source_id IS NOT NULL OR source_level = 'N0'),
  CONSTRAINT expense_meter_asset_check CHECK (asset_id IS NOT NULL OR (km_value IS NULL AND hours_value IS NULL)),
  CONSTRAINT expense_issue_check CHECK ((km_issue IS NULL OR km_value IS NOT NULL)
    AND (hours_issue IS NULL OR hours_value IS NOT NULL)),
  CONSTRAINT expense_cancelled_check CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL)
    AND (cancelled_at IS NULL) = (cancel_reason IS NULL)),
  CONSTRAINT expense_category_fkey FOREIGN KEY (tenant_id, category_id)
    REFERENCES assets.expense_category (tenant_id, id),
  CONSTRAINT expense_node_fkey FOREIGN KEY (tenant_id, org_node_id) REFERENCES org.org_node (tenant_id, id),
  CONSTRAINT expense_asset_fkey FOREIGN KEY (tenant_id, asset_id) REFERENCES assets.asset (tenant_id, id),
  CONSTRAINT expense_source_fkey FOREIGN KEY (tenant_id, source_id) REFERENCES ingest.source_system (tenant_id, id),
  CONSTRAINT expense_source_record_fkey FOREIGN KEY (tenant_id, source_record_id)
    REFERENCES ingest.source_record (tenant_id, id),
  CONSTRAINT expense_created_by_fkey FOREIGN KEY (tenant_id, created_by) REFERENCES iam.tenant_membership (tenant_id, id),
  CONSTRAINT expense_cancelled_by_fkey FOREIGN KEY (tenant_id, cancelled_by)
    REFERENCES iam.tenant_membership (tenant_id, id)
);
CREATE INDEX expense_day_idx ON assets.expense (tenant_id, spent_on, id);
CREATE INDEX expense_asset_idx ON assets.expense (tenant_id, asset_id, spent_on) WHERE asset_id IS NOT NULL;
CREATE INDEX expense_twice_idx ON assets.expense (tenant_id, amount, supplier_key) WHERE cancelled_at IS NULL;
ALTER TABLE assets.expense ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets.expense FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assets.expense
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT,
  INSERT (tenant_id, spent_on, category_id, org_node_id, asset_id, contract_code, amount, currency, quantity, litres,
    full_tank, periodic, km_value, hours_value, supplier, invoice_number, source_level, source_id, source_record_id,
    accepted_issues, created_by),
  UPDATE (cancelled_by, cancel_reason, version)
  ON assets.expense TO nt_app;
GRANT SELECT ON assets.expense TO nt_worker;

-- Valeurs de compteur connues d'un actif, au jour du client : ses relevés valides, et les compteurs non écartés de ses
-- dépenses non annulées. Sans aucun relevé, le fichier de dépenses suffit donc à mesurer l'usage. L'origine permet
-- d'ouvrir la preuve : le relevé, ou la dépense.
CREATE FUNCTION assets.meter_points(p_tenant uuid, p_asset uuid, p_kind text)
RETURNS TABLE (day date, value numeric, origin text)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT (r.read_at AT TIME ZONE t.timezone)::date, r.value, 'READING'
  FROM assets.asset_meter m
  JOIN assets.meter_reading r ON r.tenant_id = m.tenant_id AND r.asset_meter_id = m.id AND r.quality = 'VALID'
  JOIN iam.tenant t ON t.tenant_id = m.tenant_id
  WHERE m.tenant_id = p_tenant AND m.asset_id = p_asset AND m.kind = p_kind
  UNION ALL
  SELECT e.spent_on, CASE p_kind WHEN 'KM' THEN e.km_value ELSE e.hours_value END, 'EXPENSE'
  FROM assets.expense e
  WHERE e.tenant_id = p_tenant AND e.asset_id = p_asset AND e.cancelled_at IS NULL
    AND CASE p_kind
      WHEN 'KM' THEN e.km_value IS NOT NULL AND e.km_issue IS NULL
      WHEN 'HOURS' THEN e.hours_value IS NOT NULL AND e.hours_issue IS NULL
      ELSE false
    END
$$;
GRANT EXECUTE ON FUNCTION assets.meter_points(uuid, uuid, text) TO nt_app;

-- Motif qui écarte un compteur écrit sur une dépense, comme pour un relevé (DQ-ODO-02) : en baisse par rapport aux
-- jours voisins, ou en saut au-delà de l'usage quotidien maximal de la classe. Une dépense n'a pas d'heure : deux valeurs
-- du même jour ne se comparent pas, et l'usage permis compte les deux jours entiers.
CREATE FUNCTION assets.expense_meter_issue(p_tenant uuid, p_asset uuid, p_kind text, p_value numeric, p_day date)
RETURNS text LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  before_value numeric;
  before_day date;
  after_value numeric;
  after_day date;
  maximum numeric;
BEGIN
  IF p_value IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT p.value, p.day INTO before_value, before_day FROM assets.meter_points(p_tenant, p_asset, p_kind) p
  WHERE p.day < p_day ORDER BY p.day DESC, p.value DESC LIMIT 1;
  SELECT p.value, p.day INTO after_value, after_day FROM assets.meter_points(p_tenant, p_asset, p_kind) p
  WHERE p.day > p_day ORDER BY p.day, p.value LIMIT 1;
  IF p_value < before_value OR p_value > after_value THEN
    RETURN 'DECREASE';
  END IF;
  SELECT c.max_daily_usage INTO maximum FROM assets.asset a
  JOIN assets.asset_class_meter c ON c.tenant_id = a.tenant_id AND c.class_id = a.class_id AND c.kind = p_kind
  WHERE a.tenant_id = p_tenant AND a.id = p_asset;
  IF maximum IS NOT NULL AND (
    p_value - before_value > maximum * (p_day - before_day + 1)
    OR after_value - p_value > maximum * (after_day - p_day + 1)
  ) THEN
    RETURN 'JUMP';
  END IF;
  RETURN NULL;
END
$$;
GRANT EXECUTE ON FUNCTION assets.expense_meter_issue(uuid, uuid, text, numeric, date) TO nt_app;

-- Règles tenues par la base à l'écriture d'une dépense, puis à son annulation, seul changement permis.
CREATE FUNCTION assets.guard_expense() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  category record;
  place text;
  site uuid;
  known text[];
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  -- L'auteur montré à l'écran est la personne qui agit, pas celle qu'une requête nommerait.
  IF kind = 'MEMBER' AND actor <> (CASE TG_OP WHEN 'INSERT' THEN NEW.created_by ELSE NEW.cancelled_by END) THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_actor';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'Dépense annulée' USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_cancelled';
    END IF;
    NEW.cancelled_at := CASE WHEN NEW.cancelled_by IS NOT NULL THEN statement_timestamp() END;
    RETURN NEW;
  END IF;
  IF NEW.spent_on > (SELECT (statement_timestamp() AT TIME ZONE t.timezone)::date
      FROM iam.tenant t WHERE t.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'Dépense future' USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_future';
  END IF;
  -- Une dépense importée vient d'une ligne publiée d'un fichier de dépenses, de la source et du niveau qu'elle dit.
  IF NEW.source_record_id IS NOT NULL AND NOT EXISTS (
    SELECT FROM ingest.source_record r
    JOIN ingest.ingestion_batch b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id
    JOIN ingest.source_system s ON s.tenant_id = b.tenant_id AND s.id = b.source_id
    WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.source_record_id AND r.status = 'PUBLISHED'
      AND b.kind = 'EXPENSE' AND s.id = NEW.source_id AND s.source_level = NEW.source_level
  ) THEN
    RAISE EXCEPTION 'Ligne non publiée' USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_source_record';
  END IF;
  -- Verrou partagé : la fermeture d'un poste attend, ou se voit.
  SELECT c.nature, c.closed_at INTO category FROM assets.expense_category c
  WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.category_id FOR SHARE;
  IF category.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Poste fermé' USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_category_open';
  END IF;
  -- Les salaires : un montant global, jamais par personne. Un actif ou un « fournisseur » désignerait quelqu'un.
  IF category.nature = 'PAYROLL' AND (NEW.asset_id IS NOT NULL OR NEW.supplier IS NOT NULL) THEN
    RAISE EXCEPTION 'Salaires rattachés à une personne'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_payroll_global';
  END IF;
  SELECT n.type INTO place FROM org.org_node n WHERE n.tenant_id = NEW.tenant_id AND n.id = NEW.org_node_id;
  IF place = 'TEAM' THEN
    RAISE EXCEPTION 'Lieu refusé' USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_place';
  END IF;
  IF NEW.asset_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT e.org_node_id INTO site FROM assets.asset a
  JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
  WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.asset_id;
  IF NOT FOUND THEN
    RETURN NEW; -- actif d'un autre client ou inexistant : la clé étrangère refuse
  END IF;
  -- La dépense d'un actif se lit là où se lit l'actif.
  IF site <> NEW.org_node_id THEN
    RAISE EXCEPTION 'Lieu différent de celui de l''actif'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_asset_place';
  END IF;
  IF NEW.km_value IS NULL AND NEW.hours_value IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT coalesce(array_agg(m.kind), '{}') INTO known FROM assets.asset_meter m
  WHERE m.tenant_id = NEW.tenant_id AND m.asset_id = NEW.asset_id;
  IF (NEW.km_value IS NOT NULL AND NOT 'KM' = ANY (known)) OR (NEW.hours_value IS NOT NULL AND NOT 'HOURS' = ANY (known)) THEN
    RAISE EXCEPTION 'Compteur absent' USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_meter_kind';
  END IF;
  -- Les dépenses d'un même actif passent l'une après l'autre : deux compteurs simultanés ne s'ignorent pas.
  PERFORM pg_advisory_xact_lock(hashtextextended('assets.expense:' || NEW.asset_id::text, 0));
  NEW.km_issue := assets.expense_meter_issue(NEW.tenant_id, NEW.asset_id, 'KM', NEW.km_value, NEW.spent_on);
  NEW.hours_issue := assets.expense_meter_issue(NEW.tenant_id, NEW.asset_id, 'HOURS', NEW.hours_value, NEW.spent_on);
  RETURN NEW;
END
$$;
CREATE TRIGGER expense_guard BEFORE INSERT OR UPDATE ON assets.expense FOR EACH ROW
  EXECUTE FUNCTION assets.guard_expense();

-- Le droit d'exécuter le déclencheur d'audit, le temps de le poser (database/README.md).
SET ROLE nt_definer;
GRANT EXECUTE ON FUNCTION ops.audit_row() TO nt_owner;
RESET ROLE;
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON assets.expense_category
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON assets.expense_reference_price
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON assets.expense_setting
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row();
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON assets.expense
  FOR EACH ROW EXECUTE FUNCTION ops.audit_row('supplier', 'supplier_key');
SET ROLE nt_definer;
REVOKE EXECUTE ON FUNCTION ops.audit_row() FROM nt_owner;
RESET ROLE;

-- migrate:down
