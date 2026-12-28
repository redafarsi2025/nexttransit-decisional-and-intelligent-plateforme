-- migrate:up
-- Position d'un site (étape 3, mission 3.40) : facultative, posée ou corrigée à la main sur la carte, avec son auteur et
-- sa date. C'est le lieu d'un site, jamais celui d'une personne ni d'un véhicule. Un site sans position reste « à placer ».

-- Degrés décimaux WGS 84, à six décimales (environ dix centimètres).
ALTER TABLE org.org_node ADD COLUMN latitude numeric(8, 6);
ALTER TABLE org.org_node ADD COLUMN longitude numeric(9, 6);
ALTER TABLE org.org_node ADD COLUMN positioned_at timestamptz;
ALTER TABLE org.org_node ADD COLUMN positioned_by uuid;
ALTER TABLE org.org_node ADD CONSTRAINT org_node_position_whole
  CHECK (num_nonnulls(latitude, longitude, positioned_at, positioned_by) IN (0, 4));
ALTER TABLE org.org_node ADD CONSTRAINT org_node_position_range
  CHECK (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180);
ALTER TABLE org.org_node ADD CONSTRAINT org_node_position_site CHECK (type = 'SITE' OR latitude IS NULL);
ALTER TABLE org.org_node ADD CONSTRAINT org_node_positioned_by_fkey
  FOREIGN KEY (tenant_id, positioned_by) REFERENCES iam.tenant_membership (tenant_id, id);
GRANT UPDATE (latitude, longitude, positioned_by) ON org.org_node TO nt_app;

-- L'heure est celle de la base et l'auteur est la personne qui agit. Un changement de nom ou de rattachement ne touche
-- pas à la position ; la retirer efface l'auteur et la date, que le journal d'audit garde.
CREATE FUNCTION org.stamp_position() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.latitude, NEW.longitude) IS NOT DISTINCT FROM (OLD.latitude, OLD.longitude) THEN
    NEW.positioned_at := OLD.positioned_at;
    NEW.positioned_by := OLD.positioned_by;
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND num_nonnulls(NEW.latitude, NEW.longitude, NEW.positioned_at, NEW.positioned_by) = 0 THEN
    RETURN NEW;
  END IF;
  IF NULLIF(current_setting('app.actor_kind', true), '') = 'SUPPORT' THEN
    RAISE EXCEPTION 'Un accès support n''écrit pas' USING ERRCODE = 'check_violation', CONSTRAINT = 'org_node_position_support';
  END IF;
  -- Un lieu terminé, ou placé sous un lieu terminé, se lit et ne se modifie plus.
  IF EXISTS (
    WITH RECURSIVE line AS (
      SELECT NEW.parent_id AS parent_id, NEW.valid_to AS valid_to
      UNION ALL
      SELECT n.parent_id, n.valid_to FROM line JOIN org.org_node n ON n.tenant_id = NEW.tenant_id AND n.id = line.parent_id
    )
    SELECT FROM line WHERE valid_to <= statement_timestamp()
  ) THEN
    RAISE EXCEPTION 'Ce lieu est terminé' USING ERRCODE = 'check_violation', CONSTRAINT = 'org_node_position_closed';
  END IF;
  IF NEW.latitude IS NULL AND NEW.longitude IS NULL THEN
    NEW.positioned_at := NULL;
    NEW.positioned_by := NULL;
  ELSE
    IF actor IS NOT NULL AND NEW.positioned_by IS DISTINCT FROM actor THEN
      RAISE EXCEPTION 'Auteur inconnu' USING ERRCODE = 'check_violation', CONSTRAINT = 'org_node_position_actor';
    END IF;
    NEW.positioned_at := clock_timestamp();
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER org_node_position BEFORE INSERT OR UPDATE ON org.org_node FOR EACH ROW
  EXECUTE FUNCTION org.stamp_position();

-- migrate:down
