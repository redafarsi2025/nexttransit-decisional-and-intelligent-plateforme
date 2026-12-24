-- migrate:up
-- Système touché (étape 3, mission 3.3 ; docs/gate-0/01-schema-noyau.md, parties 3.1 et 3.2). Une anomalie et un constat
-- de réparation nomment le système de l'équipement (freins, moteur, hydraulique…), pris dans une liste commune à tous
-- les clients et aux trois secteurs. Sans ce nom, rien ne dit si la même panne revient (CAE-03, M-09).

-- ————— Listes communes —————

-- Écrites par les migrations seulement. Un code ne s'efface pas et ne change pas de sens : il se retire, et continue de
-- nommer ce qui l'a cité. Les trois libellés sont des données de la liste, montrés tels quels.
CREATE TABLE packs.taxonomy_item (
  taxonomy text NOT NULL CHECK (taxonomy ~ '^[A-Z]+(_[A-Z]+)*$'),
  code text NOT NULL CHECK (code ~ '^[A-Z][A-Z0-9_]*$' AND length(code) <= 40),
  -- Un code plus large de la même liste ; aucun pour l'instant.
  parent_code text CHECK (parent_code <> code),
  position smallint NOT NULL CHECK (position > 0),
  label_fr text NOT NULL CHECK (btrim(label_fr) <> ''),
  label_ar text NOT NULL CHECK (btrim(label_ar) <> ''),
  label_en text NOT NULL CHECK (btrim(label_en) <> ''),
  -- Ce que le code couvre, pour choisir sans hésiter ; dans les trois langues, ou dans aucune.
  examples_fr text CHECK (btrim(examples_fr) <> ''),
  examples_ar text CHECK (btrim(examples_ar) <> ''),
  examples_en text CHECK (btrim(examples_en) <> ''),
  retired_at timestamptz,
  PRIMARY KEY (taxonomy, code),
  CONSTRAINT taxonomy_item_position_key UNIQUE (taxonomy, position),
  CONSTRAINT taxonomy_item_parent_fkey FOREIGN KEY (taxonomy, parent_code) REFERENCES packs.taxonomy_item (taxonomy, code),
  CONSTRAINT taxonomy_item_examples_check CHECK (num_nulls(examples_fr, examples_ar, examples_en) IN (0, 3))
);
GRANT SELECT ON packs.taxonomy_item TO nt_app, nt_worker;

-- PROPOSÉ, à confirmer par Akram ; textes arabes à relire (O-35).
INSERT INTO packs.taxonomy_item
  (taxonomy, code, position, label_fr, label_ar, label_en, examples_fr, examples_ar, examples_en)
VALUES
  ('ASSET_SYSTEM', 'ENGINE', 1,
   'Moteur', 'المحرك', 'Engine',
   'Huile, courroies, distribution', 'الزيت، الأحزمة، التوقيت', 'Oil, belts, timing'),
  ('ASSET_SYSTEM', 'COOLING', 2,
   'Refroidissement', 'التبريد', 'Cooling',
   'Radiateur, pompe à eau, liquide', 'الرادياتير، مضخة الماء، سائل التبريد', 'Radiator, water pump, coolant'),
  ('ASSET_SYSTEM', 'FUEL_SYSTEM', 3,
   'Alimentation en carburant', 'نظام الوقود', 'Fuel system',
   'Réservoir, filtre, injection', 'الخزان، المرشح، الحقن', 'Tank, filter, injection'),
  ('ASSET_SYSTEM', 'EXHAUST', 4,
   'Échappement et dépollution', 'العادم ومعالجة الانبعاثات', 'Exhaust and emissions',
   'Filtre à particules, turbo', 'مرشح الجسيمات، التوربو', 'Particulate filter, turbo'),
  ('ASSET_SYSTEM', 'TRANSMISSION', 5,
   'Transmission', 'ناقل الحركة', 'Transmission',
   'Embrayage, boîte, pont', 'القابض، علبة السرعات، محور الدفع', 'Clutch, gearbox, drive axle'),
  ('ASSET_SYSTEM', 'BRAKES', 6,
   'Freins', 'الفرامل', 'Brakes',
   'Plaquettes, disques, circuit d’air', 'بطانات الفرامل، الأقراص، دارة الهواء', 'Pads, discs, air circuit'),
  ('ASSET_SYSTEM', 'WHEELS_TYRES', 7,
   'Roues et pneus', 'العجلات والإطارات', 'Wheels and tyres',
   'Pression, profondeur, écrous', 'الضغط، عمق المداس، الصواميل', 'Pressure, tread depth, wheel nuts'),
  ('ASSET_SYSTEM', 'UNDERCARRIAGE', 8,
   'Train de chenilles', 'مجموعة الجنازير', 'Tracks and undercarriage',
   'Chaînes, galets, barbotins', 'السلاسل، البكرات، العجلات المسننة', 'Chains, rollers, sprockets'),
  ('ASSET_SYSTEM', 'STEERING', 9,
   'Direction', 'التوجيه', 'Steering',
   'Assistance, rotules', 'التوجيه المعزز، المفاصل الكروية', 'Power steering, ball joints'),
  ('ASSET_SYSTEM', 'SUSPENSION', 10,
   'Suspension', 'نظام التعليق', 'Suspension',
   'Lames, coussins, amortisseurs', 'النوابض الورقية، الوسائد الهوائية، ممتصات الصدمات', 'Leaf springs, air springs, shock absorbers'),
  ('ASSET_SYSTEM', 'ELECTRICAL', 11,
   'Batterie et électricité', 'البطارية والكهرباء', 'Battery and electrics',
   'Batterie, alternateur, éclairage', 'البطارية، المولد، الإضاءة', 'Battery, alternator, lighting'),
  ('ASSET_SYSTEM', 'HYDRAULICS', 12,
   'Hydraulique', 'النظام الهيدروليكي', 'Hydraulics',
   'Pompe, vérins, flexibles', 'المضخة، الأسطوانات، الخراطيم', 'Pump, cylinders, hoses'),
  ('ASSET_SYSTEM', 'WORK_EQUIPMENT', 13,
   'Équipement de travail', 'معدات العمل', 'Work equipment',
   'Godet, flèche, benne, hayon, groupe froid', 'الدلو، الذراع، الصندوق القلاب، باب الرفع الخلفي، وحدة التبريد', 'Bucket, boom, tipper body, tail lift, refrigeration unit'),
  ('ASSET_SYSTEM', 'BODY', 14,
   'Châssis et carrosserie', 'الهيكل والبدن', 'Chassis and body',
   'Attelage, structure', 'وصلة القطر، البنية', 'Coupling, structure'),
  ('ASSET_SYSTEM', 'CAB_SAFETY', 15,
   'Cabine et sécurité', 'المقصورة والسلامة', 'Cab and safety',
   'Ceinture, rétroviseurs, extincteur', 'حزام الأمان، المرايا، مطفأة الحريق', 'Seat belt, mirrors, fire extinguisher');

-- ————— Anomalie, historique du tri, constat —————

-- La clé vise la liste des systèmes et elle seule : `system_taxonomy` est une constante, que personne ne peut écrire
-- autrement. NULL dans `system_code` : non précisé. Les lignes d'avant cette migration le restent.
-- Sans l'obligation levée pour le propriétaire, la clé se poserait sans lire aucune ligne (database/README.md) : un code
-- hors de la liste, déjà là, passerait sans erreur.
ALTER TABLE maintenance.defect NO FORCE ROW LEVEL SECURITY;
ALTER TABLE maintenance.defect
  ADD COLUMN system_taxonomy text NOT NULL DEFAULT 'ASSET_SYSTEM'
    CONSTRAINT defect_system_taxonomy CHECK (system_taxonomy = 'ASSET_SYSTEM'),
  ADD CONSTRAINT defect_system_fkey FOREIGN KEY (system_taxonomy, system_code)
    REFERENCES packs.taxonomy_item (taxonomy, code);
ALTER TABLE maintenance.defect FORCE ROW LEVEL SECURITY;
GRANT UPDATE (system_code) ON maintenance.defect TO nt_app;

ALTER TABLE maintenance.defect_transition ADD COLUMN from_system_code text, ADD COLUMN to_system_code text;
GRANT INSERT (from_system_code, to_system_code) ON maintenance.defect_transition TO nt_app;

ALTER TABLE maintenance.repair_finding
  ADD COLUMN system_code text,
  ADD COLUMN system_taxonomy text NOT NULL DEFAULT 'ASSET_SYSTEM'
    CONSTRAINT repair_finding_system_taxonomy CHECK (system_taxonomy = 'ASSET_SYSTEM'),
  ADD CONSTRAINT repair_finding_system_fkey FOREIGN KEY (system_taxonomy, system_code)
    REFERENCES packs.taxonomy_item (taxonomy, code);
GRANT INSERT (system_code) ON maintenance.repair_finding TO nt_app;

-- Un code retiré ne se choisit plus. Une ligne qui le portait déjà le garde : son tri ou son ordre continue.
CREATE FUNCTION maintenance.guard_system() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.system_code IS NOT DISTINCT FROM OLD.system_code THEN
      RETURN NEW;
    END IF;
  END IF;
  IF EXISTS (
    SELECT FROM packs.taxonomy_item i
    WHERE i.taxonomy = NEW.system_taxonomy AND i.code = NEW.system_code AND i.retired_at <= statement_timestamp()
  ) THEN
    RAISE EXCEPTION 'Système retiré de la liste'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_system_retired';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER defect_system_guard BEFORE INSERT OR UPDATE ON maintenance.defect FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_system();
CREATE TRIGGER repair_finding_system_guard BEFORE INSERT ON maintenance.repair_finding FOR EACH ROW
  EXECUTE FUNCTION maintenance.guard_system();

-- Le système se corrige au tri, et l'historique garde l'ancien. Repris de la migration 20261222220000, avec le système en
-- plus : il ne change ni au rejet, ni dès que l'anomalie est rattachée à un ordre.
CREATE OR REPLACE FUNCTION maintenance.guard_defect() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  state text;
  kind text := NULLIF(current_setting('app.actor_kind', true), '');
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  reason text;
  order_status text;
  order_actor uuid;
BEGIN
  IF kind = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_support';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.severity <> NEW.reported_severity OR NEW.status <> 'REPORTED' OR NEW.triaged_by IS NOT NULL
      OR NEW.triaged_at IS NOT NULL OR NEW.rejection_reason IS NOT NULL OR NEW.triage_reason IS NOT NULL
      OR NEW.work_order_id IS NOT NULL THEN
      RAISE EXCEPTION 'Anomalie triée à sa création' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_new';
    END IF;
    IF actor IS NOT NULL AND NEW.reported_by <> actor THEN
      RAISE EXCEPTION 'Déclarant inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_actor';
    END IF;
    IF NEW.observed_at > statement_timestamp() THEN
      RAISE EXCEPTION 'Anomalie future' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_future';
    END IF;
    SELECT a.lifecycle INTO state FROM assets.asset a
    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.asset_id FOR SHARE;
    IF state = 'RETIRED' THEN
      RAISE EXCEPTION 'Actif sorti' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_asset_retired';
    END IF;
    RETURN NEW;
  END IF;
  -- Une modification qui ne change rien n'est ni un tri ni une étape : rien n'est écrit dans l'historique.
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF OLD.status IN ('REJECTED', 'RESOLVED') THEN
    RAISE EXCEPTION 'Anomalie close' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_closed';
  END IF;
  IF NEW.status IN ('LINKED', 'RESOLVED') OR OLD.status = 'LINKED' THEN
    -- Le chemin de l'ordre de travail : ni gravité, ni système, ni tri, ni rejet ne changent en même temps. Le système
    -- est donc figé dès le rattachement ; le constat, lui, peut en nommer un autre.
    IF NEW.severity <> OLD.severity OR NEW.system_code IS DISTINCT FROM OLD.system_code
      OR NEW.triaged_by IS DISTINCT FROM OLD.triaged_by
      OR NEW.rejection_reason IS NOT NULL OR NEW.triage_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Changement d''état refusé' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_transition';
    END IF;
    SELECT w.status, w.status_by INTO order_status, order_actor FROM maintenance.work_order w
    WHERE w.tenant_id = NEW.tenant_id AND w.id = coalesce(NEW.work_order_id, OLD.work_order_id) FOR SHARE;
    -- Ordre absent chez ce client : la clé étrangère refusera.
    IF order_status IS NULL THEN
      RETURN NEW;
    END IF;
    IF NOT (
      (OLD.status = 'TRIAGED' AND NEW.status = 'LINKED' AND order_status = 'PROPOSED')
      OR (OLD.status = 'LINKED' AND NEW.status = 'RESOLVED' AND NEW.work_order_id = OLD.work_order_id
        AND order_status = 'CLOSED')
      OR (OLD.status = 'LINKED' AND NEW.status = 'TRIAGED' AND NEW.work_order_id IS NULL AND order_status = 'CANCELLED')
    ) THEN
      RAISE EXCEPTION 'Changement d''état refusé' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_transition';
    END IF;
    NEW.version := OLD.version + 1;
    INSERT INTO maintenance.defect_transition
      (tenant_id, defect_id, from_status, to_status, from_severity, to_severity, from_system_code, to_system_code,
       actor_id, reason)
    VALUES (NEW.tenant_id, NEW.id, OLD.status, NEW.status, OLD.severity, NEW.severity, OLD.system_code, NEW.system_code,
      coalesce(actor, order_actor), NULL);
    RETURN NEW;
  END IF;
  -- 2.3 : tri et rejet, sans ordre de travail.
  IF NOT (OLD.status IN ('REPORTED', 'TRIAGED') AND NEW.status IN ('TRIAGED', 'REJECTED'))
    OR (NEW.status = 'REJECTED'
      AND (NEW.severity <> OLD.severity OR NEW.system_code IS DISTINCT FROM OLD.system_code))
    OR (NEW.status <> 'REJECTED' AND NEW.rejection_reason IS NOT NULL)
    OR NEW.work_order_id IS NOT NULL THEN
    RAISE EXCEPTION 'Changement d''état refusé' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_transition';
  END IF;
  IF NEW.triaged_by IS NULL OR (actor IS NOT NULL AND NEW.triaged_by <> actor) THEN
    RAISE EXCEPTION 'Auteur du tri inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_actor';
  END IF;
  IF maintenance.severity_rank(NEW.severity) < maintenance.severity_rank(OLD.severity)
    AND NEW.triaged_by = OLD.reported_by THEN
    RAISE EXCEPTION 'Le déclarant ne baisse pas la gravité'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'defect_reporter_lowers';
  END IF;
  reason := CASE WHEN NEW.status = 'REJECTED' THEN NEW.rejection_reason ELSE NEW.triage_reason END;
  NEW.triage_reason := NULL;
  NEW.triaged_at := statement_timestamp();
  NEW.version := OLD.version + 1;
  -- La contrainte de l'historique refuse une baisse ou un rejet sans motif.
  INSERT INTO maintenance.defect_transition
    (tenant_id, defect_id, from_status, to_status, from_severity, to_severity, from_system_code, to_system_code,
     actor_id, reason)
  VALUES (NEW.tenant_id, NEW.id, OLD.status, NEW.status, OLD.severity, NEW.severity, OLD.system_code, NEW.system_code,
    NEW.triaged_by, reason);
  RETURN NEW;
END
$$;

-- migrate:down
