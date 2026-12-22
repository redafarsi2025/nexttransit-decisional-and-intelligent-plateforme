-- migrate:up
-- Début et fin du suivi d'un actif (étape 2, mission 2.6 ; document maître §11.6, FL-01, ARB-38). La disponibilité ne
-- se compte qu'entre l'activation et la sortie : sans ces deux heures, un actif activé hier compterait comme
-- disponible tout le mois. Elles viennent de la base, jamais d'une saisie.

ALTER TABLE assets.asset ADD COLUMN activated_at timestamptz, ADD COLUMN retired_at timestamptz;

-- Actifs déjà activés ou sortis : l'heure du passage est dans le journal d'audit, posé avec la table. Client par
-- client, pour rester sous la RLS et laisser l'audit écrire ce rattrapage (acteur PLATFORM).
ALTER TABLE iam.tenant NO FORCE ROW LEVEL SECURITY;
ALTER TABLE assets.asset DISABLE TRIGGER asset_guard;
DO $$
DECLARE
  client uuid;
BEGIN
  FOR client IN SELECT t.tenant_id FROM iam.tenant t LOOP
    PERFORM set_config('app.tenant_id', client::text, true);
    UPDATE assets.asset a SET
      -- Sans trace, rien n'est affirmé sur le passé : le suivi commence maintenant.
      activated_at = coalesce((
        SELECT min(l.at) FROM ops.audit_log l
        WHERE l.tenant_id = a.tenant_id AND l.object_type = 'assets.asset' AND l.object_id = a.id
          AND l.after ->> 'lifecycle' <> 'DRAFT'
      ), statement_timestamp()),
      retired_at = CASE WHEN a.lifecycle = 'RETIRED' THEN coalesce((
        SELECT min(l.at) FROM ops.audit_log l
        WHERE l.tenant_id = a.tenant_id AND l.object_type = 'assets.asset' AND l.object_id = a.id
          AND l.after ->> 'lifecycle' = 'RETIRED'
      ), statement_timestamp()) END
    WHERE a.tenant_id = client AND a.lifecycle <> 'DRAFT';
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$$;
ALTER TABLE assets.asset ENABLE TRIGGER asset_guard;
ALTER TABLE iam.tenant FORCE ROW LEVEL SECURITY;

ALTER TABLE assets.asset
  ADD CONSTRAINT asset_activated_check CHECK ((lifecycle = 'DRAFT') = (activated_at IS NULL)),
  ADD CONSTRAINT asset_retired_check CHECK ((lifecycle = 'RETIRED') = (retired_at IS NOT NULL)),
  ADD CONSTRAINT asset_tracking_order_check CHECK (retired_at >= activated_at);

-- La garde de la 2.1, inchangée, plus les deux heures. Un transfert n'interrompt pas le suivi.
CREATE OR REPLACE FUNCTION assets.guard_asset() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.activated_at := CASE WHEN NEW.lifecycle <> 'DRAFT' THEN statement_timestamp() END;
    NEW.retired_at := CASE WHEN NEW.lifecycle = 'RETIRED' THEN statement_timestamp() END;
    IF NOT EXISTS (
      SELECT FROM org.operational_entity e
      JOIN org.org_node n ON n.tenant_id = e.tenant_id AND n.id = e.org_node_id
      WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.entity_id AND e.entity_type = 'ASSET' AND n.type = 'SITE'
    ) THEN
      IF EXISTS (SELECT FROM org.operational_entity e WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.entity_id) THEN
        RAISE EXCEPTION 'Entité hors site' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_entity_site';
      END IF;
      RETURN NEW; -- entité d'un autre client ou inexistante : la clé étrangère refuse
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.lifecycle = 'RETIRED' THEN
    RAISE EXCEPTION 'Actif sorti' USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_retired';
  END IF;
  IF NEW.lifecycle IS DISTINCT FROM OLD.lifecycle AND NOT (
    (OLD.lifecycle = 'DRAFT' AND NEW.lifecycle = 'ACTIVE')
    OR (OLD.lifecycle = 'ACTIVE' AND NEW.lifecycle IN ('IN_TRANSFER', 'RETIRED'))
    OR (OLD.lifecycle = 'IN_TRANSFER' AND NEW.lifecycle = 'ACTIVE')
  ) THEN
    RAISE EXCEPTION 'Changement de cycle de vie refusé'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'asset_lifecycle_transition';
  END IF;
  NEW.activated_at := CASE
    WHEN OLD.lifecycle = 'DRAFT' AND NEW.lifecycle <> 'DRAFT' THEN statement_timestamp() ELSE OLD.activated_at END;
  NEW.retired_at := CASE WHEN NEW.lifecycle = 'RETIRED' THEN statement_timestamp() END;
  RETURN NEW;
END
$$;

-- migrate:down
