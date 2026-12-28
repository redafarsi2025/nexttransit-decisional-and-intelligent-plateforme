-- migrate:up

-- Mission 3.12 : les six règles CAE (annexe H du document maître) et cinq indicateurs du premier lot (§16.3). Tout repose
-- sur ce qui existe : le moteur de la mission 3.25, le registre de la 3.37, et les données déjà saisies. Aucune table
-- nouvelle, aucune télématique. Les règles sont éteintes au départ et aucune valeur n'est écrite ni proposée ici : les
-- limites viennent du client. Une règle signale un fait à vérifier, jamais une cause, une personne ni un gain.

-- ————— Les règles —————

ALTER TABLE decision.rule DROP CONSTRAINT rule_code_check;
ALTER TABLE decision.rule ADD CONSTRAINT rule_code_check CHECK (code ~ '^(CAE|[A-Z0-9]{2}-[A-Z]{3})-[0-9]{2}$');

INSERT INTO decision.rule (code, domain, source, permissions, suggested_severity, raises, position) VALUES
  -- Un entretien est bientôt dû, dû ou en retard, d'après le préavis et la tolérance de son plan (P0-PM-01 et 02 y sont).
  ('CAE-01', 'EQUIPMENT', 'ENGINE', '{asset.read}', 'HIGH', true, 15),
  -- Un équipement coûte plus que tant de fois la médiane de sa classe.
  ('CAE-02', 'SPENDING', 'ENGINE', '{asset.read,expense.read}', 'MEDIUM', true, 16),
  -- Le même système du même équipement est réparé plusieurs fois (P2-REP-01 y est).
  ('CAE-03', 'EQUIPMENT', 'ENGINE', '{asset.read}', 'MEDIUM', true, 17),
  -- Un équipement est à l'arrêt trop longtemps, ou en panne sans ordre de travail.
  ('CAE-04', 'EQUIPMENT', 'ENGINE', '{asset.read}', 'HIGH', true, 18),
  -- Un document est expiré, ou proche de sa fin d'après le préavis du client (P0-DOC-01 à 03 y sont).
  ('CAE-05', 'OBLIGATION', 'ENGINE', '{asset.read}', 'HIGH', true, 19),
  -- Un relevé de compteur est en quarantaine et attend une correction (DQ-ODO-02 y est).
  ('CAE-06', 'DATA', 'ENGINE', '{asset.read}', 'MEDIUM', true, 20);
INSERT INTO decision.rule_version (rule_code, version, since) VALUES
  ('CAE-01', 1, '2026-12-28'), ('CAE-02', 1, '2026-12-28'), ('CAE-03', 1, '2026-12-28'),
  ('CAE-04', 1, '2026-12-28'), ('CAE-05', 1, '2026-12-28'), ('CAE-06', 1, '2026-12-28');

-- Un même fait n'a qu'une règle : DQ-RDG-01, qui remplissait le registre sans alerter, devient CAE-06. Son registre et ses
-- réglages suivent, chez tous les clients. Elle n'a jamais pu lever d'alerte ; s'il y en avait une, la suppression échouerait.
DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['rule_setting', 'rule_run', 'rule_exception', 'rule_evaluation'] LOOP
    EXECUTE format('ALTER TABLE decision.%I NO FORCE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE decision.%I DISABLE TRIGGER USER', name);
    EXECUTE format('UPDATE decision.%I SET rule_code = ''CAE-06'' WHERE rule_code = ''DQ-RDG-01''', name);
  END LOOP;
  -- Un constat dit désormais ce qui réduit sa fiabilité ; les anciens n'en savaient rien.
  UPDATE decision.rule_exception SET facts = facts || '{"doubt": null}' WHERE rule_code = 'CAE-06';
  UPDATE decision.rule_evaluation SET facts = facts || '{"doubt": null}' WHERE rule_code = 'CAE-06';
  FOREACH name IN ARRAY ARRAY['rule_setting', 'rule_run', 'rule_exception', 'rule_evaluation'] LOOP
    EXECUTE format('ALTER TABLE decision.%I ENABLE TRIGGER USER', name);
    EXECUTE format('ALTER TABLE decision.%I FORCE ROW LEVEL SECURITY', name);
  END LOOP;
END
$$;
DELETE FROM decision.rule_version WHERE rule_code = 'DQ-RDG-01';
DELETE FROM decision.rule WHERE code = 'DQ-RDG-01';

-- ————— Ce que chaque client règle —————

-- Un nombre de fois et un nombre d'enregistrements s'ajoutent aux unités.
ALTER TABLE decision.rule_parameter DROP CONSTRAINT rule_parameter_unit_check;
ALTER TABLE decision.rule_parameter ADD CONSTRAINT rule_parameter_unit_check
  CHECK (unit IN ('KM', 'HOURS', 'MONEY', 'DAYS', 'TIMES', 'COUNT'));
-- Bornes de saisie, contre une faute de frappe : pas un seuil métier. Une médiane ne dit rien à moins de trois.
INSERT INTO decision.rule_parameter (rule_code, code, unit, minimum, maximum, choice, position) VALUES
  ('CAE-02', 'costMultiple', 'TIMES', 1, 100, 'multiple', 1),
  ('CAE-02', 'minimumGroup', 'COUNT', 3, 1000, 'group', 2),
  ('CAE-02', 'periodDays', 'DAYS', 7, 1095, 'period', 3),
  ('CAE-03', 'repairCount', 'COUNT', 2, 100, 'count', 1),
  ('CAE-03', 'windowDays', 'DAYS', 1, 365, 'window', 2),
  -- L'une des deux suffit.
  ('CAE-04', 'stoppedDays', 'DAYS', 1, 365, 'duration', 1),
  ('CAE-04', 'withoutOrderDays', 'DAYS', 0, 365, 'duration', 2);

-- Reprend le déclencheur de la mission 3.23 : seul change le contrôle des nombres entiers.
CREATE OR REPLACE FUNCTION decision.guard_alert_setting() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  catalogue record;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_setting_support';
  END IF;
  IF actor IS NOT NULL AND NEW.created_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'alert_setting_actor';
  END IF;
  IF TG_TABLE_NAME = 'rule_setting' THEN
    SELECT r.source, r.raises INTO catalogue FROM decision.rule r WHERE r.code = NEW.rule_code;
    IF catalogue.source <> 'ENGINE' OR (NEW.mode = 'ACTIVE' AND NOT catalogue.raises) THEN
      RAISE EXCEPTION 'Règle sans alerte' USING ERRCODE = 'check_violation', CONSTRAINT = 'rule_setting_raises';
    END IF;
    IF NEW.mode = 'ACTIVE' AND NOT EXISTS (SELECT FROM decision.alert_policy p WHERE p.tenant_id = NEW.tenant_id) THEN
      RAISE EXCEPTION 'Délais non confirmés' USING ERRCODE = 'check_violation', CONSTRAINT = 'rule_setting_policy';
    END IF;
    -- Une valeur que la règle ne demande pas, mal écrite ou hors bornes.
    IF EXISTS (
      SELECT FROM jsonb_each(NEW.parameters) g
      LEFT JOIN decision.rule_parameter p ON p.rule_code = NEW.rule_code AND p.code = g.key
      WHERE CASE
        WHEN p.code IS NULL OR jsonb_typeof(g.value) <> 'string' THEN true
        WHEN g.value #>> '{}' !~ (CASE WHEN p.unit IN ('DAYS', 'COUNT') THEN '^\d{1,4}$' ELSE '^\d{1,13}(\.\d{1,2})?$' END) THEN true
        ELSE (g.value #>> '{}')::numeric NOT BETWEEN p.minimum AND p.maximum
      END
    ) THEN
      RAISE EXCEPTION 'Valeur de règle refusée' USING ERRCODE = 'check_violation', CONSTRAINT = 'rule_setting_parameter';
    END IF;
    IF NEW.mode = 'ACTIVE' AND EXISTS (
      SELECT FROM decision.rule_parameter p WHERE p.rule_code = NEW.rule_code
      GROUP BY p.choice HAVING NOT bool_or(NEW.parameters ? p.code)
    ) THEN
      RAISE EXCEPTION 'Règle sans réglage' USING ERRCODE = 'check_violation', CONSTRAINT = 'rule_setting_awaiting';
    END IF;
    -- Verrou partagé : un départ simultané attend, ou se voit.
    PERFORM FROM iam.tenant_membership m
    WHERE m.tenant_id = NEW.tenant_id AND m.id IN (NEW.responsible_id, NEW.escalation_id) FOR SHARE;
    IF EXISTS (SELECT FROM iam.tenant_membership m
      WHERE m.tenant_id = NEW.tenant_id AND m.id IN (NEW.responsible_id, NEW.escalation_id) AND m.status <> 'ACTIVE') THEN
      RAISE EXCEPTION 'Responsable parti' USING ERRCODE = 'check_violation', CONSTRAINT = 'rule_setting_responsible';
    END IF;
  END IF;
  -- Deux réglages écrits au même moment se suivent : le dernier est toujours le même.
  PERFORM pg_advisory_xact_lock(hashtextextended('decision.' || TG_TABLE_NAME || ':' || NEW.tenant_id::text, 0));
  NEW.created_at := clock_timestamp();
  RETURN NEW;
END
$$;

-- ————— Un équipement en cause, des faits qui se lisent plus haut —————

-- CAE-02 compare un équipement à ceux d'autres sites : le constat garde l'équipement pour sujet, et se lit au niveau de
-- l'entité juridique. L'entité et le lieu ne s'excluent donc plus ; quand le lieu est écrit, c'est lui qui porte les droits.
ALTER TABLE decision.rule_exception DROP CONSTRAINT rule_exception_scope;
ALTER TABLE decision.rule_exception ADD CONSTRAINT rule_exception_scope CHECK (num_nonnulls(entity_id, org_node_id) >= 1);
ALTER TABLE decision.alert DROP CONSTRAINT alert_scope;
ALTER TABLE decision.alert ADD CONSTRAINT alert_scope CHECK (num_nonnulls(entity_id, org_node_id) >= 1);

-- Reprend le déclencheur de la mission 3.25 : deux alertes d'un même équipement se rapprochent, où qu'elles se lisent.
CREATE OR REPLACE FUNCTION decision.follow_alert() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  place uuid := coalesce(NEW.org_node_id, (SELECT e.org_node_id FROM org.operational_entity e
    WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.entity_id));
BEGIN
  INSERT INTO decision.alert_event (tenant_id, alert_id, kind, actor_id, owner_id)
  VALUES (NEW.tenant_id, NEW.id, 'RAISED', NEW.raised_by, NEW.owner_id);
  INSERT INTO decision.alert_link (tenant_id, alert_id, related_id, reason)
  SELECT NEW.tenant_id, NEW.id, a.id, CASE WHEN x.same_subject THEN 'SAME_SUBJECT' ELSE 'SAME_PLACE' END
  FROM decision.alert a
  LEFT JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
  CROSS JOIN LATERAL (
    SELECT a.entity_id IS NOT DISTINCT FROM NEW.entity_id
        AND (NEW.entity_id IS NOT NULL OR a.org_node_id IS NOT DISTINCT FROM NEW.org_node_id) AS same_subject,
      coalesce(a.org_node_id, e.org_node_id) = place AS same_place
  ) x
  WHERE a.tenant_id = NEW.tenant_id AND a.id <> NEW.id AND a.status <> 'CLOSED'
    AND daterange(a.window_from, a.window_to, '[]') && daterange(NEW.window_from, NEW.window_to, '[]')
    AND (x.same_subject OR (x.same_place AND (a.domain <> NEW.domain OR a.org_node_id IS NOT NULL OR NEW.org_node_id IS NOT NULL)));
  RETURN NULL;
END
$$;

-- ————— Les indicateurs —————

-- SHARE : une part d'un nombre d'enregistrements ; COUNT : ce nombre ; USE_PER_FAILURE : l'usage entre deux pannes.
ALTER TABLE kpi.kpi_definition DROP CONSTRAINT kpi_definition_unit_check;
ALTER TABLE kpi.kpi_definition ADD CONSTRAINT kpi_definition_unit_check
  CHECK (unit IN ('PERCENT', 'DURATION', 'MONEY', 'MONEY_PER_USE', 'LITRES_PER_USE', 'SHARE', 'COUNT', 'USE_PER_FAILURE'));
ALTER TABLE kpi.kpi_input_link DROP CONSTRAINT kpi_input_link_unit_check;
ALTER TABLE kpi.kpi_input_link ADD CONSTRAINT kpi_input_link_unit_check
  CHECK (unit IN ('DURATION', 'MONEY', 'LITRES', 'COUNT', 'USE'));
-- Une formule peut dépendre d'une valeur de départ de l'annexe P (« SD-18 »), pas seulement d'une question ouverte.
ALTER TABLE kpi.kpi_version DROP CONSTRAINT kpi_version_assumption_check;
ALTER TABLE kpi.kpi_version ADD CONSTRAINT kpi_version_assumption_check CHECK (assumption ~ '^(O|SD)-[0-9]{2}$');

INSERT INTO kpi.kpi_definition
  (code, domain, steward, unit, direction, nature, aggregation, subjects, permissions, accepts_target, highlighted, position)
VALUES
  ('FL-03', 'EQUIPMENT', 'MAINTENANCE', 'SHARE', 'UP', 'CALCULATED', 'RATIO', '{ALL,NODE,ASSET}', '{asset.read}', true, false, 8),
  ('FL-04', 'EQUIPMENT', 'MAINTENANCE', 'COUNT', 'DOWN', 'CALCULATED', 'SUM', '{ALL,NODE,ASSET}', '{asset.read}', false, true, 9),
  -- MT-01, réparation réussie du premier coup, se lit comme 100 % moins FL-07 : jamais calculé à part (ARB-47).
  ('FL-07', 'EQUIPMENT', 'MAINTENANCE', 'SHARE', 'DOWN', 'CALCULATED', 'RATIO', '{ALL,NODE,ASSET}', '{asset.read}', true, false, 10),
  ('FL-14', 'EQUIPMENT', 'MAINTENANCE', 'DURATION', 'DOWN', 'CALCULATED', 'RATIO', '{ALL,NODE,ASSET}', '{asset.read}', false, false, 11),
  -- Se demande sur un équipement et se calcule sur sa classe : les pannes d'un seul sont trop peu pour conclure.
  ('FL-15', 'EQUIPMENT', 'MAINTENANCE', 'USE_PER_FAILURE', 'UP', 'CALCULATED', 'RATIO', '{ASSET}', '{asset.read}', false, true, 12);
INSERT INTO kpi.kpi_version (kpi_code, version, since, assumption) VALUES
  ('FL-03', 1, '2026-12-28', NULL),
  ('FL-04', 1, '2026-12-28', NULL),
  ('FL-07', 1, '2026-12-28', NULL),
  ('FL-14', 1, '2026-12-28', NULL),
  -- L'effectif minimal de cinq pannes est une valeur de départ, à confirmer.
  ('FL-15', 1, '2026-12-28', 'SD-18');

-- Une cible en pourcentage a les mêmes bornes, que la part se compte en temps ou en enregistrements.
CREATE OR REPLACE FUNCTION kpi.guard_setting() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  definition record;
  member_status text;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'kpi_setting_support';
  END IF;
  IF actor IS NOT NULL AND NEW.created_by <> actor THEN
    RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'kpi_setting_actor';
  END IF;
  SELECT d.accepts_target, d.unit INTO definition FROM kpi.kpi_definition d WHERE d.code = NEW.kpi_code;
  IF NEW.target IS NOT NULL AND NOT definition.accepts_target THEN
    RAISE EXCEPTION 'Indicateur sans cible' USING ERRCODE = 'check_violation', CONSTRAINT = 'kpi_setting_target';
  END IF;
  -- Un taux s'arrondit vers le bas au dixième : une cible plus fine ne se comparerait pas à ce qui s'affiche.
  IF definition.unit IN ('PERCENT', 'SHARE') AND (NEW.target <= 0 OR NEW.target > 100 OR scale(trim_scale(NEW.target)) > 1) THEN
    RAISE EXCEPTION 'Cible en pourcentage invalide'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'kpi_setting_percent';
  END IF;
  -- Verrou partagé : un départ simultané attend, ou se voit.
  SELECT m.status INTO member_status FROM iam.tenant_membership m
  WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.responsible_id FOR SHARE;
  IF member_status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Responsable parti' USING ERRCODE = 'check_violation', CONSTRAINT = 'kpi_setting_responsible';
  END IF;
  -- Deux réglages écrits au même moment se suivent : le dernier est toujours le même.
  PERFORM pg_advisory_xact_lock(hashtextextended('kpi.kpi_setting:' || NEW.tenant_id::text || NEW.kpi_code, 0));
  NEW.created_at := clock_timestamp();
  RETURN NEW;
END
$$;

-- migrate:down
