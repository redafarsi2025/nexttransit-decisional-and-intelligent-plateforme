-- migrate:up
-- Le prix de l'attente (étape 3, mission 3.13 ; document maître §13.7, §14.9, §14.13). Réparer, reporter, remplacer ou ne
-- rien faire : chaque option d'un dossier porte ses lignes de coût, et la base en fait le total. À la revue, le coût réel
-- se relève ligne par ligne et se compare au coût prévu.
-- Trois genres de lignes : une dépense à engager, des journées d'arrêt, une valeur reprise ou revendue, qui se déduit.
-- Une ligne sans montant est « non estimée » : le total l'est alors aussi, jamais zéro. Aucun montant n'est proposé, et le
-- risque de panne d'un équipement qui roule encore n'est jamais chiffré : la base dit seulement qu'il existe.
-- Un dossier sans équipement (contrat, chantier, lieu) se chiffre pareil, sans journée d'arrêt.

-- ————— Coût d'une journée d'arrêt, et d'un arrêt —————

-- Celui de l'actif, sinon celui de sa classe, donné par le client et en vigueur ce jour-là (mission 3.1). NULL : aucun.
CREATE FUNCTION decision.daily_stop_cost(p_tenant uuid, p_asset uuid, p_day date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('amount', trim_scale(r.daily_cost)::text, 'currency', r.currency,
    'validFrom', to_char(r.valid_from, 'YYYY-MM-DD'), 'scope', r.scope)
  FROM (
    -- La dernière écrite du dernier jour donné ; retirée (sans montant), elle laisse place à celle de la classe.
    SELECT DISTINCT ON (w.scope) w.scope, w.valid_from, w.daily_cost, w.currency
    FROM assets.asset a
    JOIN LATERAL (
      SELECT CASE WHEN d.asset_id IS NOT NULL THEN 'ASSET' ELSE 'CLASS' END AS scope, d.*
      FROM maintenance.downtime_rate d
      WHERE d.tenant_id = a.tenant_id AND (d.asset_id = a.id OR d.class_id = a.class_id) AND d.valid_from <= p_day
    ) w ON true
    WHERE a.tenant_id = p_tenant AND a.id = p_asset
    ORDER BY w.scope, w.valid_from DESC, w.created_at DESC, w.id DESC
  ) r
  WHERE r.daily_cost IS NOT NULL ORDER BY r.scope LIMIT 1
$$;

-- Les journées d'un arrêt entre deux instants, et leur coût, chaque partie au coût en vigueur ce jour-là. Montant NULL :
-- une partie n'a pas de coût, ou il change de devise en route. Toutes les journées comptent, prévues ou non : l'option
-- choisie les avait toutes comptées.
CREATE FUNCTION decision.stop_cost(p_tenant uuid, p_asset uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (days numeric, amount numeric, currency text)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH cuts AS (
    SELECT p_from AS at
    UNION
    SELECT r.valid_from::timestamp AT TIME ZONE t.timezone
    FROM assets.asset a JOIN iam.tenant t ON t.tenant_id = a.tenant_id
    JOIN maintenance.downtime_rate r ON r.tenant_id = a.tenant_id AND (r.asset_id = a.id OR r.class_id = a.class_id)
    WHERE a.tenant_id = p_tenant AND a.id = p_asset
      AND r.valid_from::timestamp AT TIME ZONE t.timezone > p_from AND r.valid_from::timestamp AT TIME ZONE t.timezone < p_to
  ), parts AS (
    SELECT extract(epoch FROM lead(c.at, 1, p_to) OVER (ORDER BY c.at) - c.at) AS seconds,
      decision.daily_stop_cost(p_tenant, p_asset, decision.local_day(p_tenant, c.at)) AS daily
    FROM cuts c
  )
  SELECT round(sum(p.seconds) / 86400, 2),
    CASE WHEN bool_and(p.daily IS NOT NULL) AND count(DISTINCT p.daily ->> 'currency') = 1
      THEN round(sum(p.seconds * (p.daily ->> 'amount')::numeric) / 86400, 2) END,
    CASE WHEN bool_and(p.daily IS NOT NULL) AND count(DISTINCT p.daily ->> 'currency') = 1 THEN min(p.daily ->> 'currency') END
  FROM parts p
$$;

-- Un montant exact, écrit en texte ; NULL : non estimé. Une autre écriture est refusée par l'appelant.
CREATE FUNCTION decision.is_amount(p_value jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_typeof(p_value) = 'null' OR (jsonb_typeof(p_value) = 'string' AND p_value #>> '{}' ~ '^\d{1,12}(\.\d{1,2})?$'), false)
$$;
GRANT EXECUTE ON FUNCTION decision.daily_stop_cost(uuid, uuid, date),
  decision.stop_cost(uuid, uuid, timestamptz, timestamptz), decision.is_amount(jsonb) TO nt_app, nt_worker;

-- ————— Une option et ses lignes —————

ALTER TABLE decision.decision_option
  -- Ce que fait une option d'agir, quand elle est l'un des choix comparés. « Ne rien faire » est déjà un genre d'option.
  ADD COLUMN course text CHECK (course IN ('REPAIR', 'POSTPONE', 'REPLACE')),
  -- NULL : pas de lignes, le coût estimé est donné d'un bloc ou inconnu. Sinon réécrites par la base, avec leurs montants.
  ADD COLUMN cost_lines jsonb,
  -- Posé par la base, avec les lignes : dépenses et journées d'arrêt, moins ce qui se reprend. Peut être négatif.
  -- `estimated_cost` reste l'argent à engager, donc les seules dépenses : c'est lui que le plafond compare. Sans coût
  -- d'arrêt réglé, le total est inconnu mais la dépense, elle, se décide encore.
  ADD COLUMN net_cost numeric(18, 2),
  -- Posé par la base : l'équipement du dossier était à l'arrêt à l'ajout ; NULL : pas d'équipement, ou option d'avant.
  ADD COLUMN subject_stopped boolean,
  -- L'option que celle-ci corrige. Rien ne s'efface : l'ancienne reste au dossier, mais ne se choisit plus.
  ADD COLUMN replaces_id uuid,
  ADD CONSTRAINT decision_option_course CHECK (course IS NULL OR kind = 'ACT'),
  ADD CONSTRAINT decision_option_net CHECK (net_cost IS NULL OR cost_lines IS NOT NULL),
  ADD CONSTRAINT decision_option_replaces_fkey FOREIGN KEY (tenant_id, replaces_id, case_id)
    REFERENCES decision.decision_option (tenant_id, id, case_id),
  ADD CONSTRAINT decision_option_replaces_key UNIQUE (tenant_id, replaces_id);
GRANT INSERT (course, cost_lines, replaces_id) ON decision.decision_option TO nt_app;

-- Avant `decision_option_guard`, qui vérifie l'auteur et l'état du dossier, puis pose la devise du client.
CREATE FUNCTION decision.price_option() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  subject record;
  home text;
  daily jsonb;
  line jsonb;
  lines jsonb := '[]';
  stops integer := 0;
  said boolean := false;
  value numeric;
  spent numeric := 0;
  net numeric := 0;
BEGIN
  NEW.net_cost := NULL;
  NEW.subject_stopped := NULL;
  SELECT c.asset_id INTO subject FROM decision.control_case c WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.case_id;
  -- Dossier absent chez ce client : la clé étrangère refusera.
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF subject.asset_id IS NOT NULL THEN
    NEW.subject_stopped := EXISTS (SELECT FROM maintenance.downtime_event e
      WHERE e.tenant_id = NEW.tenant_id AND e.asset_id = subject.asset_id AND e.ended_at IS NULL);
  END IF;
  IF NEW.cost_lines IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.estimated_cost IS NOT NULL THEN
    RAISE EXCEPTION 'Le total vient des lignes' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_option_lines';
  END IF;
  IF jsonb_typeof(NEW.cost_lines) <> 'array' OR jsonb_array_length(NEW.cost_lines) NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'Lignes de coût mal formées' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_option_lines';
  END IF;
  SELECT t.currency INTO home FROM iam.tenant t WHERE t.tenant_id = NEW.tenant_id;
  FOR line IN SELECT l FROM jsonb_array_elements(NEW.cost_lines) WITH ORDINALITY AS e (l, n) ORDER BY n LOOP
    IF line ->> 'kind' IN ('EXPENSE', 'RECOVERY') THEN
      IF NOT decision.is_amount(line -> 'amount') OR jsonb_typeof(line -> 'label') IS DISTINCT FROM 'string'
        OR btrim(line ->> 'label') = '' OR length(line ->> 'label') > 200 THEN
        RAISE EXCEPTION 'Ligne de coût mal formée' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_option_lines';
      END IF;
      value := round((line ->> 'amount')::numeric, 2);
      lines := lines || jsonb_build_object('kind', line ->> 'kind', 'label', line ->> 'label', 'amount', value::text, 'currency', home);
    ELSIF line ->> 'kind' = 'STOP' THEN
      stops := stops + 1;
      IF NOT coalesce(jsonb_typeof(line -> 'days') = 'null'
        OR (jsonb_typeof(line -> 'days') = 'string' AND line ->> 'days' ~ '^\d{1,4}(\.\d)?$'), false) THEN
        RAISE EXCEPTION 'Journées d''arrêt mal formées' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_option_lines';
      END IF;
      -- Le coût du jour, celui que le client a donné : jamais celui qu'une saisie prétendrait.
      daily := decision.daily_stop_cost(NEW.tenant_id, subject.asset_id, decision.today(NEW.tenant_id));
      value := round((line ->> 'days')::numeric * (daily ->> 'amount')::numeric, 2);
      -- Aucune journée d'arrêt ne coûte rien, même sans coût réglé.
      IF (line ->> 'days')::numeric = 0 THEN
        value := 0;
      ELSIF daily ->> 'currency' <> home THEN
        value := NULL;
      END IF;
      lines := lines || jsonb_build_object('kind', 'STOP', 'days', trim_scale((line ->> 'days')::numeric)::text, 'daily', daily, 'amount', value::text);
    ELSE
      RAISE EXCEPTION 'Ligne de coût inconnue' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_option_lines';
    END IF;
    -- Une seule ligne non estimée, et le total ne l'est plus : NULL se propage.
    net := net + CASE WHEN line ->> 'kind' = 'RECOVERY' THEN -value ELSE value END;
    IF line ->> 'kind' = 'EXPENSE' THEN
      said := true;
      spent := spent + value;
    END IF;
  END LOOP;
  -- Pour un équipement, les journées d'arrêt se disent toujours, même « non estimées » ; ailleurs, il n'y en a pas.
  IF stops <> (subject.asset_id IS NOT NULL)::int THEN
    RAISE EXCEPTION 'Journées d''arrêt absentes, en double ou sans équipement'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_option_stop';
  END IF;
  -- Aucune dépense dite n'est pas une dépense nulle : il faut l'écrire, à zéro. Sinon le plafond laisserait passer un
  -- devis oublié. « Ne rien faire » n'engage rien.
  IF NOT said AND NEW.kind <> 'DO_NOTHING' THEN
    spent := NULL;
    net := NULL;
  END IF;
  NEW.cost_lines := lines;
  NEW.estimated_cost := spent;
  NEW.net_cost := net;
  RETURN NEW;
END
$$;
CREATE TRIGGER decision_option_cost BEFORE INSERT ON decision.decision_option FOR EACH ROW
  EXECUTE FUNCTION decision.price_option();

-- Une option corrigée ne compte plus pour soumettre, et ne se choisit plus.
CREATE FUNCTION decision.is_replaced(p_tenant uuid, p_option uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM decision.decision_option o WHERE o.tenant_id = p_tenant AND o.replaces_id = p_option)
$$;
GRANT EXECUTE ON FUNCTION decision.is_replaced(uuid, uuid) TO nt_app, nt_worker;

CREATE OR REPLACE FUNCTION decision.case_missing(p_tenant uuid, p_case uuid) RETURNS text[]
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN NOT EXISTS (SELECT FROM decision.case_item i
      WHERE i.tenant_id = p_tenant AND i.case_id = p_case) THEN 'EVIDENCE' END,
    CASE WHEN NOT EXISTS (SELECT FROM decision.decision_option o
      WHERE o.tenant_id = p_tenant AND o.case_id = p_case AND o.kind <> 'DO_NOTHING' AND NOT decision.is_replaced(o.tenant_id, o.id)) THEN 'OPTION' END,
    CASE WHEN NOT EXISTS (SELECT FROM decision.decision_option o
      WHERE o.tenant_id = p_tenant AND o.case_id = p_case AND o.kind = 'DO_NOTHING' AND NOT decision.is_replaced(o.tenant_id, o.id)) THEN 'DO_NOTHING' END
  ], NULL)
$$;

CREATE FUNCTION decision.guard_choice() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.option_id IS NOT NULL AND decision.is_replaced(NEW.tenant_id, NEW.option_id) THEN
    RAISE EXCEPTION 'Option corrigée depuis' USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_option_replaced';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER decision_choice BEFORE INSERT ON decision.decision FOR EACH ROW EXECUTE FUNCTION decision.guard_choice();

-- Celle de 20261225150000_de_la_decision_au_resultat.sql, plus ce qui chiffre chaque option. Une décision déjà prise
-- garde la forme de ses données d'entrée.
CREATE OR REPLACE FUNCTION decision.case_inputs(p_tenant uuid, p_case uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'format', 'case_inputs/6',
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

-- ————— Coût réel, à la revue —————

ALTER TABLE decision.outcome
  -- Ce que la décision a coûté depuis le jour où elle a été prise, relevé par la base ; NULL : pas relevé.
  ADD COLUMN cost_lines jsonb,
  -- COMPLETE : la personne dit que tout y est ; PARTIAL : il en manque, et le total ne se compare pas au coût prévu.
  ADD COLUMN cost_state text CHECK (cost_state IN ('PARTIAL', 'COMPLETE')),
  -- Posés par la base. NULL : une ligne n'a pas de montant, ou il est dans une autre devise.
  ADD COLUMN actual_cost numeric(18, 2),
  ADD COLUMN currency char(3),
  ADD CONSTRAINT outcome_cost_said CHECK ((cost_lines IS NULL) = (cost_state IS NULL)),
  ADD CONSTRAINT outcome_cost_currency CHECK ((actual_cost IS NULL) = (currency IS NULL));
GRANT INSERT (cost_lines, cost_state) ON decision.outcome TO nt_app;

-- Avant `outcome_guard`, qui vérifie l'auteur, la date et l'étape.
CREATE FUNCTION decision.price_outcome() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  home text;
  choice record;
  line jsonb;
  lines jsonb := '[]';
  source record;
  value numeric;
  total numeric := 0;
BEGIN
  NEW.actual_cost := NULL;
  NEW.currency := NULL;
  IF NEW.cost_lines IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT c.asset_id, c.org_node_id, c.contract_id, d.decided_at, decision.local_day(d.tenant_id, d.decided_at) AS day
  INTO choice FROM decision.decision d JOIN decision.control_case c ON c.tenant_id = d.tenant_id AND c.id = d.case_id
  WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.decision_id AND d.case_id = NEW.case_id;
  -- Décision absente chez ce client ou d'un autre dossier : la clé étrangère refusera.
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF jsonb_typeof(NEW.cost_lines) <> 'array' OR jsonb_array_length(NEW.cost_lines) > 200 THEN
    RAISE EXCEPTION 'Lignes de coût mal formées' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_cost_lines';
  END IF;
  -- Un enregistrement ne se compte qu'une fois.
  IF EXISTS (SELECT FROM jsonb_array_elements(NEW.cost_lines) l
    WHERE l ->> 'kind' = 'STOP' OR (l ->> 'kind' = 'EXPENSE' AND l ->> 'expenseId' IS NOT NULL)
    GROUP BY l ->> 'kind', CASE l ->> 'kind' WHEN 'STOP' THEN (l ->> 'downtimeId')::uuid ELSE (l ->> 'expenseId')::uuid END
    HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Enregistrement compté deux fois' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_cost_record';
  END IF;
  SELECT t.currency INTO home FROM iam.tenant t WHERE t.tenant_id = NEW.tenant_id;
  FOR line IN SELECT l FROM jsonb_array_elements(NEW.cost_lines) WITH ORDINALITY AS e (l, n) ORDER BY n LOOP
    IF line ->> 'kind' = 'EXPENSE' AND line ->> 'expenseId' IS NOT NULL THEN
      -- Une dépense faite depuis la décision, pour ce que vise le dossier : la même règle que pour prouver une action.
      SELECT e.amount, e.currency, to_char(e.spent_on, 'YYYY-MM-DD') AS spent_on, (SELECT g.name FROM assets.expense_category g
        WHERE g.tenant_id = e.tenant_id AND g.id = e.category_id) AS category INTO source FROM assets.expense e
      WHERE e.tenant_id = NEW.tenant_id AND e.id = (line ->> 'expenseId')::uuid AND e.cancelled_at IS NULL AND e.spent_on >= choice.day
        AND (e.asset_id = choice.asset_id
          OR (choice.org_node_id IS NOT NULL AND e.org_node_id IN (SELECT decision.places_under(NEW.tenant_id, choice.org_node_id)))
          OR e.contract_code = (SELECT k.code FROM commercial.contract k WHERE k.tenant_id = NEW.tenant_id AND k.id = choice.contract_id))
      FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Dépense d''ailleurs, annulée ou d''avant la décision'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_cost_record';
      END IF;
      value := CASE WHEN source.currency = home THEN source.amount END;
      lines := lines || jsonb_build_object('kind', 'EXPENSE', 'expenseId', (line ->> 'expenseId')::uuid, 'spentOn', source.spent_on, 'category', source.category,
        'amount', trim_scale(source.amount)::text, 'currency', source.currency);
      total := total + value;
    ELSIF line ->> 'kind' = 'STOP' THEN
      -- Un arrêt du même équipement, pour sa seule part d'après la décision ; encore en cours, il s'arrête à maintenant.
      SELECT greatest(e.started_at, choice.decided_at) AS since, e.ended_at IS NULL AS ongoing, e.planned, cost.days, cost.amount, cost.currency
      INTO source FROM maintenance.downtime_event e
      CROSS JOIN LATERAL decision.stop_cost(e.tenant_id, e.asset_id, greatest(e.started_at, choice.decided_at), coalesce(e.ended_at, statement_timestamp())) cost
      WHERE e.tenant_id = NEW.tenant_id AND e.id = (line ->> 'downtimeId')::uuid AND e.asset_id = choice.asset_id
        AND coalesce(e.ended_at, 'infinity') > choice.decided_at;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Arrêt d''ailleurs ou d''avant la décision' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_cost_record';
      END IF;
      value := CASE WHEN source.currency = home THEN source.amount END;
      lines := lines || jsonb_build_object('kind', 'STOP', 'downtimeId', (line ->> 'downtimeId')::uuid, 'since', decision.utc_text(source.since),
        'ongoing', source.ongoing, 'planned', source.planned, 'days', source.days::text, 'amount', source.amount::text, 'currency', source.currency);
      total := total + value;
    ELSIF line ->> 'kind' IN ('EXPENSE', 'RECOVERY') THEN
      -- À défaut d'enregistrement : un montant déclaré, montré comme tel.
      IF NOT decision.is_amount(line -> 'amount') OR jsonb_typeof(line -> 'amount') = 'null' OR jsonb_typeof(line -> 'label') IS DISTINCT FROM 'string'
        OR btrim(line ->> 'label') = '' OR length(line ->> 'label') > 200 THEN
        RAISE EXCEPTION 'Montant déclaré mal formé' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_cost_lines';
      END IF;
      value := round((line ->> 'amount')::numeric, 2);
      lines := lines || jsonb_build_object('kind', line ->> 'kind', 'label', line ->> 'label', 'amount', value::text, 'currency', home);
      total := total + CASE WHEN line ->> 'kind' = 'RECOVERY' THEN -value ELSE value END;
    ELSE
      RAISE EXCEPTION 'Ligne de coût inconnue' USING ERRCODE = 'check_violation', CONSTRAINT = 'outcome_cost_lines';
    END IF;
  END LOOP;
  NEW.cost_lines := lines;
  NEW.actual_cost := round(total, 2);
  NEW.currency := CASE WHEN total IS NOT NULL THEN home END;
  RETURN NEW;
END
$$;
CREATE TRIGGER outcome_cost BEFORE INSERT ON decision.outcome FOR EACH ROW EXECUTE FUNCTION decision.price_outcome();

-- migrate:down
