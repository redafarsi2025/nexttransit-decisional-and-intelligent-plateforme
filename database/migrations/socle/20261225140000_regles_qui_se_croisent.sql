-- migrate:up

-- Mission 3.23, première partie : quatre règles qui rapprochent deux faits déjà enregistrés et qui se contredisent
-- (docs/gate-0/08-regles-du-moteur.md, règles 1, 3, 4 et 5, acceptées le 22/12/2026). Elles entrent au catalogue du
-- moteur de la mission 3.25, sans table de données nouvelle : elles lisent les arrêts, les dépenses, les compteurs, les
-- ordres et les dossiers. Éteintes au départ, comme les autres.
--
-- Trois d'entre elles dépendent d'une mesure que seul le client connaît : la marge d'un compteur, la distance entre deux
-- pleins, le montant qui mérite un ordre. Aucune valeur n'est proposée ni écrite ici : sans réglage, la règle ne juge rien
-- et l'écran dit « en attente de réglage ».

-- Le constat d'une personne reste en dernier dans la liste.
UPDATE decision.rule SET position = 99 WHERE code = 'HU-OBS-01';
INSERT INTO decision.rule (code, domain, source, permissions, suggested_severity, raises, position) VALUES
  -- Un équipement déclaré à l'arrêt prend du carburant, ou son compteur avance.
  ('CX-STP-01', 'EQUIPMENT', 'ENGINE', '{asset.read,expense.read}', 'HIGH', true, 6),
  -- Un équipement roule ou travaille sans plein enregistré.
  ('CX-FUL-01', 'EQUIPMENT', 'ENGINE', '{asset.read,expense.read}', 'MEDIUM', true, 7),
  -- Une dépense de réparation n'a aucun ordre de travail proche.
  ('CX-WKO-01', 'SPENDING', 'ENGINE', '{asset.read,expense.read}', 'MEDIUM', true, 8),
  -- Un dossier prêt n'a personne pour le décider, à part ceux qui l'ont préparé.
  ('CX-DEC-01', 'DECISION', 'ENGINE', '{decision_case.read}', 'MEDIUM', true, 9);
INSERT INTO decision.rule_version (rule_code, version, since) VALUES
  ('CX-STP-01', 1, '2026-12-23'), ('CX-FUL-01', 1, '2026-12-23'), ('CX-WKO-01', 1, '2026-12-23'), ('CX-DEC-01', 1, '2026-12-23');

-- ————— Ce que chaque client règle —————

-- Les mesures qu'une règle demande au client. Commune à tous les clients, écrite par les migrations seulement.
CREATE TABLE decision.rule_parameter (
  rule_code text NOT NULL REFERENCES decision.rule (code),
  code text NOT NULL CHECK (code ~ '^[a-z]+([A-Z][a-z]+)*$'),
  unit text NOT NULL CHECK (unit IN ('KM', 'HOURS', 'MONEY', 'DAYS')),
  -- Bornes de saisie, contre une faute de frappe : pas un seuil métier.
  minimum numeric NOT NULL,
  maximum numeric NOT NULL,
  -- Une règle est réglée quand chaque groupe a au moins une valeur : des kilomètres ou des heures suffisent.
  choice text NOT NULL,
  position smallint NOT NULL,
  PRIMARY KEY (rule_code, code),
  UNIQUE (rule_code, position),
  CHECK (minimum <= maximum)
);
GRANT SELECT ON decision.rule_parameter TO nt_app, nt_worker;
INSERT INTO decision.rule_parameter (rule_code, code, unit, minimum, maximum, choice, position) VALUES
  -- Ce qu'un compteur peut avancer à l'arrêt sans rien vouloir dire : un déplacement dans la cour, un essai à l'atelier.
  ('CX-STP-01', 'marginKm', 'KM', 0, 100000, 'margin', 1),
  ('CX-STP-01', 'marginHours', 'HOURS', 0, 10000, 'margin', 2),
  -- Ce qu'un équipement peut faire depuis son dernier plein.
  ('CX-FUL-01', 'usedKm', 'KM', 1, 100000, 'used', 1),
  ('CX-FUL-01', 'usedHours', 'HOURS', 1, 10000, 'used', 2),
  -- Le montant à partir duquel une réparation demande un ordre, dans la devise du client, et l'écart de dates permis.
  ('CX-WKO-01', 'minimumAmount', 'MONEY', 1, 1000000000000, 'amount', 1),
  ('CX-WKO-01', 'nearbyDays', 'DAYS', 0, 365, 'days', 2);

-- Les valeurs du client, avec le reste du réglage : en ajout seul, la dernière ligne vaut. Un texte par valeur, car ce sont
-- des décimales exactes. Une valeur absente reste absente : elle n'est jamais lue comme zéro.
ALTER TABLE decision.rule_setting ADD COLUMN parameters jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(parameters) = 'object');
GRANT INSERT (parameters) ON decision.rule_setting TO nt_app;

-- Reprend le déclencheur de la mission 3.25 et y ajoute le contrôle des valeurs.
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
        WHEN g.value #>> '{}' !~ (CASE p.unit WHEN 'DAYS' THEN '^\d{1,4}$' ELSE '^\d{1,13}(\.\d{1,2})?$' END) THEN true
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

-- ————— Ce que le moteur lit —————

-- La même lecture des compteurs que le coût au kilomètre : relevés valides et compteurs écrits sur les dépenses.
GRANT EXECUTE ON FUNCTION assets.meter_points(uuid, uuid, text) TO nt_worker;

-- migrate:down
