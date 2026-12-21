-- migrate:up
-- Second facteur : TOTP et codes de secours (document maître, §30.3 et §35.6 ; mission 1.3b).
-- Le secret est chiffré par l'application avant d'arriver ici : la base ne le voit jamais en clair.

-- Un module qui ajoute une permission dit si elle est privilégiée. HYPOTHÈSE à confirmer par Redha.
ALTER TABLE iam.permission ADD COLUMN privileged boolean NOT NULL DEFAULT false;
UPDATE iam.permission SET privileged = true
WHERE code IN ('organization.manage', 'member.manage', 'role.assign', 'settings.manage', 'support.grant');

-- Global, comme le mot de passe. Un seul facteur par personne ; NULL dans confirmed_at : pas encore confirmé.
CREATE TABLE iam.mfa_factor (
  user_id uuid PRIMARY KEY REFERENCES iam.user_identity (id),
  kind text NOT NULL CHECK (kind = 'TOTP'),
  -- Version de la clé, vecteur, étiquette et secret chiffré (modules/identity/src/second-factor.ts).
  secret_encrypted bytea NOT NULL CHECK (octet_length(secret_encrypted) BETWEEN 49 AND 128),
  confirmed_at timestamptz,
  -- Dernière période de 30 secondes acceptée : un code ne sert qu'une fois.
  last_used_step bigint CHECK (last_used_step >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE iam.mfa_recovery_code (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL REFERENCES iam.user_identity (id),
  code_hash bytea NOT NULL CHECK (octet_length(code_hash) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz,
  UNIQUE (user_id, code_hash)
);

-- NONE : mot de passe seul, sans facteur actif. PENDING : le code est attendu, la session ne sert à rien d'autre.
-- VERIFIED : facteur vérifié dans cette session.
ALTER TABLE iam.session ADD COLUMN factor_status text NOT NULL DEFAULT 'NONE'
  CHECK (factor_status IN ('NONE', 'PENDING', 'VERIFIED'));

GRANT SELECT (user_id, secret_encrypted, confirmed_at, last_used_step),
  INSERT (user_id, kind, secret_encrypted),
  UPDATE (secret_encrypted, confirmed_at, last_used_step, created_at),
  DELETE
  ON iam.mfa_factor TO nt_definer;
GRANT SELECT (user_id, code_hash, used_at), INSERT (user_id, code_hash), UPDATE (used_at), DELETE
  ON iam.mfa_recovery_code TO nt_definer;
GRANT SELECT (factor_status), INSERT (factor_status), UPDATE (factor_status, token_hash, expires_at)
  ON iam.session TO nt_definer;
GRANT SELECT (tenant_id, membership_id, role_code, valid_from, valid_to) ON iam.role_assignment TO nt_definer;
GRANT SELECT ON iam.role_permission TO nt_definer;
GRANT SELECT (code, privileged) ON iam.permission TO nt_definer;

-- Quatre fonctions de la 1.3 sont remplacées. Seul leur propriétaire peut les retirer ; elles sont recréées
-- plus bas comme les autres, puis rendues à nt_definer.
SET ROLE nt_definer;
DROP FUNCTION iam.open_session(uuid, text, bytea, integer);
DROP FUNCTION iam.read_session(bytea, integer);
DROP FUNCTION iam.switch_tenant(bytea, uuid);
DROP FUNCTION iam.change_password(bytea, text, text);
RESET ROLE;

-- Avec un facteur confirmé, la session attend le code, p_pending_seconds au plus.
CREATE FUNCTION iam.open_session(
  p_user_id uuid, p_secret_hash text, p_token_hash bytea, p_lifetime_seconds integer, p_pending_seconds integer
) RETURNS TABLE (pending boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Attend une activation en cours : elle ferme les autres sessions, celle-ci comprise.
  PERFORM FROM iam.credential c WHERE c.user_id = p_user_id AND c.secret_hash = p_secret_hash FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY
    INSERT INTO iam.session AS s (user_id, token_hash, active_tenant_id, expires_at, factor_status)
    SELECT u.id, p_token_hash,
      (SELECT CASE WHEN count(*) = 1 THEN min(l.tenant_id::text)::uuid END
       FROM iam.list_memberships(u.id) l
       WHERE l.tenant_status = 'ACTIVE' AND l.membership_status = 'ACTIVE'),
      now() + make_interval(secs => CASE WHEN f.user_id IS NULL THEN p_lifetime_seconds ELSE p_pending_seconds END),
      CASE WHEN f.user_id IS NULL THEN 'NONE' ELSE 'PENDING' END
    FROM iam.user_identity u
    LEFT JOIN iam.mfa_factor f ON f.user_id = u.id AND f.confirmed_at IS NOT NULL
    WHERE u.id = p_user_id AND u.status = 'ACTIVE'
    RETURNING s.factor_status = 'PENDING';
END
$$;

-- Comme avant, plus le second facteur. Une personne privilégiée chez le client actif (un rôle en cours qui
-- porte une permission privilégiée, ou un accès support) sans facteur vérifié dans cette session n'y entre
-- pas : client, accès et appartenance restent NULL, et factor_required le dit. Une session en attente ne
-- rend rien.
CREATE FUNCTION iam.read_session(p_token_hash bytea, p_idle_seconds integer)
RETURNS TABLE (
  user_id uuid, email text, display_name text, locale text, tenant_id uuid, access_kind text, membership_id uuid,
  factor_enabled boolean, factor_required boolean
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN QUERY
    WITH found AS (
      SELECT u.id AS user_id, u.email, u.display_name, s.factor_status, s.active_tenant_id,
        a.kind, a.membership_id,
        EXISTS (SELECT FROM iam.mfa_factor f WHERE f.user_id = u.id AND f.confirmed_at IS NOT NULL) AS enabled,
        (a.kind = 'SUPPORT' OR EXISTS (
          SELECT FROM iam.role_assignment r
          JOIN iam.role_permission rp ON rp.role_code = r.role_code
          JOIN iam.permission p ON p.code = rp.permission_code AND p.privileged
          WHERE r.tenant_id = s.active_tenant_id AND r.membership_id = a.membership_id
            AND r.valid_from <= statement_timestamp()
            AND (r.valid_to IS NULL OR r.valid_to > statement_timestamp())
        )) AS privileged
      FROM iam.session s
      JOIN iam.user_identity u ON u.id = s.user_id AND u.status = 'ACTIVE'
      LEFT JOIN LATERAL iam.resolve_access(u.id, s.active_tenant_id) a ON true
      WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
        AND s.last_seen_at > statement_timestamp() - make_interval(secs => p_idle_seconds)
        AND s.factor_status <> 'PENDING'
    ), decided AS (
      SELECT found.*, found.kind IS NOT NULL AND found.privileged AND found.factor_status <> 'VERIFIED' AS blocked
      FROM found
    )
    SELECT d.user_id, d.email, d.display_name,
      -- La langue suit l'accès résolu, même bloqué : elle sert aux e-mails de la personne elle-même.
      CASE WHEN d.kind IS NOT NULL THEN coalesce(m.locale, t.default_locale) END,
      CASE WHEN NOT d.blocked THEN t.tenant_id END,
      CASE WHEN NOT d.blocked THEN d.kind END,
      CASE WHEN NOT d.blocked THEN d.membership_id END,
      d.enabled, coalesce(d.blocked, false)
    FROM decided d
    LEFT JOIN iam.tenant t ON t.tenant_id = d.active_tenant_id AND d.kind IS NOT NULL
    LEFT JOIN iam.tenant_membership m ON m.id = d.membership_id;
  -- Une écriture par minute au plus.
  IF FOUND THEN
    UPDATE iam.session s SET last_seen_at = statement_timestamp()
    WHERE s.token_hash = p_token_hash AND s.last_seen_at < statement_timestamp() - interval '1 minute';
  END IF;
END
$$;

-- Une session en attente du code ne change pas de client.
CREATE FUNCTION iam.switch_tenant(p_token_hash bytea, p_tenant_id uuid) RETURNS TABLE (switched boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE iam.session s SET active_tenant_id = p_tenant_id
  WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
    AND s.factor_status <> 'PENDING'
    AND EXISTS (SELECT FROM iam.resolve_access(s.user_id, p_tenant_id))
  RETURNING true
$$;

-- Une session en attente du code ne change pas le mot de passe : le mot de passe seul n'y suffit pas.
CREATE FUNCTION iam.change_password(p_token_hash bytea, p_current_hash text, p_new_hash text)
RETURNS TABLE (changed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user_id uuid;
BEGIN
  UPDATE iam.credential c SET secret_hash = p_new_hash, changed_at = now()
  FROM iam.session s
  WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
    AND s.factor_status <> 'PENDING'
    AND c.user_id = s.user_id AND c.secret_hash = p_current_hash
  RETURNING c.user_id INTO v_user_id;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE iam.session s SET revoked_at = now()
  WHERE s.user_id = v_user_id AND s.token_hash <> p_token_hash AND s.revoked_at IS NULL;
  UPDATE iam.account_token k SET used_at = now() WHERE k.user_id = v_user_id AND k.used_at IS NULL;
  RETURN QUERY SELECT true;
END
$$;

-- Le facteur de la personne d'une session vivante, en attente du code ou non, pour vérifier un code.
CREATE FUNCTION iam.read_second_factor(p_token_hash bytea)
RETURNS TABLE (user_id uuid, secret_encrypted bytea, confirmed boolean, pending boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.id, f.secret_encrypted, f.confirmed_at IS NOT NULL, s.factor_status = 'PENDING'
  FROM iam.session s
  JOIN iam.user_identity u ON u.id = s.user_id AND u.status = 'ACTIVE'
  JOIN iam.mfa_factor f ON f.user_id = u.id
  WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
$$;

-- Pose un nouveau secret à confirmer. Refusé si un facteur est déjà confirmé.
CREATE FUNCTION iam.start_second_factor(p_token_hash bytea, p_secret_encrypted bytea)
RETURNS TABLE (started boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO iam.mfa_factor AS f (user_id, kind, secret_encrypted)
  SELECT u.id, 'TOTP', p_secret_encrypted
  FROM iam.session s JOIN iam.user_identity u ON u.id = s.user_id AND u.status = 'ACTIVE'
  WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
    AND s.factor_status <> 'PENDING'
  ON CONFLICT (user_id) DO UPDATE
    SET secret_encrypted = EXCLUDED.secret_encrypted, last_used_step = NULL, created_at = now()
    WHERE f.confirmed_at IS NULL
  RETURNING true
$$;

-- p_secret_hash est l'empreinte du mot de passe, p_secret_encrypted le secret, p_step la période du code :
-- tous trois viennent d'être vérifiés par le serveur. Rend l'adresse à prévenir. Ferme les autres sessions, et
-- la session prend un nouveau jeton : un cookie volé avant l'activation n'ouvre rien après.
CREATE FUNCTION iam.confirm_second_factor(
  p_token_hash bytea, p_new_token_hash bytea, p_secret_hash text, p_secret_encrypted bytea, p_step bigint,
  p_code_hashes bytea[]
) RETURNS TABLE (email text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user_id uuid;
BEGIN
  IF coalesce(cardinality(p_code_hashes), 0) = 0 THEN RETURN; END IF;
  SELECT s.user_id INTO v_user_id
  FROM iam.session s JOIN iam.user_identity u ON u.id = s.user_id AND u.status = 'ACTIVE'
  WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
    AND s.factor_status <> 'PENDING';
  IF NOT FOUND THEN RETURN; END IF;
  -- Verrou : une connexion au même moment attend, puis voit le facteur et attend le code.
  PERFORM FROM iam.credential c WHERE c.user_id = v_user_id AND c.secret_hash = p_secret_hash FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE iam.mfa_factor f SET confirmed_at = now(), last_used_step = p_step
  WHERE f.user_id = v_user_id AND f.confirmed_at IS NULL AND f.secret_encrypted = p_secret_encrypted
    AND (f.last_used_step IS NULL OR f.last_used_step < p_step);
  IF NOT FOUND THEN RETURN; END IF;
  DELETE FROM iam.mfa_recovery_code c WHERE c.user_id = v_user_id;
  INSERT INTO iam.mfa_recovery_code (user_id, code_hash) SELECT v_user_id, h FROM unnest(p_code_hashes) h;
  UPDATE iam.session s SET revoked_at = now()
  WHERE s.user_id = v_user_id AND s.token_hash <> p_token_hash AND s.revoked_at IS NULL;
  UPDATE iam.session s SET factor_status = 'VERIFIED', token_hash = p_new_token_hash
  WHERE s.token_hash = p_token_hash;
  RETURN QUERY SELECT u.email FROM iam.user_identity u WHERE u.id = v_user_id;
END
$$;

-- Consomme un code : soit la période d'un code TOTP vérifié avec ce secret, soit l'empreinte d'un code de
-- secours. Usage interne seulement : aucun droit d'exécution n'est donné.
CREATE FUNCTION iam.spend_second_factor(
  p_user_id uuid, p_secret_encrypted bytea, p_step bigint, p_code_hash bytea
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (p_step IS NULL) = (p_code_hash IS NULL) THEN RETURN false; END IF;
  IF p_step IS NOT NULL THEN
    UPDATE iam.mfa_factor f SET last_used_step = p_step
    WHERE f.user_id = p_user_id AND f.confirmed_at IS NOT NULL AND f.secret_encrypted = p_secret_encrypted
      AND (f.last_used_step IS NULL OR f.last_used_step < p_step);
  ELSE
    UPDATE iam.mfa_recovery_code c SET used_at = now()
    WHERE c.user_id = p_user_id AND c.code_hash = p_code_hash AND c.used_at IS NULL
      AND EXISTS (SELECT FROM iam.mfa_factor f WHERE f.user_id = p_user_id AND f.confirmed_at IS NOT NULL);
  END IF;
  RETURN FOUND;
END
$$;

-- Le code de la session en attente. Juste : la session prend un nouveau jeton et sa durée normale.
-- Rend le nombre de codes de secours restants.
CREATE FUNCTION iam.verify_second_factor(
  p_token_hash bytea, p_new_token_hash bytea, p_secret_encrypted bytea, p_step bigint, p_code_hash bytea,
  p_lifetime_seconds integer
) RETURNS TABLE (recovery_codes_left integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user_id uuid;
BEGIN
  SELECT s.user_id INTO v_user_id
  FROM iam.session s JOIN iam.user_identity u ON u.id = s.user_id AND u.status = 'ACTIVE'
  WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
    AND s.factor_status = 'PENDING'
  FOR UPDATE OF s;
  IF NOT FOUND THEN RETURN; END IF;
  IF NOT iam.spend_second_factor(v_user_id, p_secret_encrypted, p_step, p_code_hash) THEN RETURN; END IF;
  UPDATE iam.session s
  SET token_hash = p_new_token_hash, factor_status = 'VERIFIED', last_seen_at = now(),
    expires_at = now() + make_interval(secs => p_lifetime_seconds)
  WHERE s.token_hash = p_token_hash;
  RETURN QUERY
    SELECT count(*)::integer FROM iam.mfa_recovery_code c WHERE c.user_id = v_user_id AND c.used_at IS NULL;
END
$$;

-- Retire le facteur. Il faut une session déjà vérifiée, le mot de passe et un code, vérifiés par le serveur.
-- La session redevient NONE ; les autres se ferment. Rend l'adresse à prévenir.
CREATE FUNCTION iam.remove_second_factor(
  p_token_hash bytea, p_secret_hash text, p_secret_encrypted bytea, p_step bigint, p_code_hash bytea
) RETURNS TABLE (email text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user_id uuid;
BEGIN
  SELECT s.user_id INTO v_user_id
  FROM iam.session s JOIN iam.user_identity u ON u.id = s.user_id AND u.status = 'ACTIVE'
  WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
    AND s.factor_status = 'VERIFIED';
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM FROM iam.credential c WHERE c.user_id = v_user_id AND c.secret_hash = p_secret_hash FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF NOT iam.spend_second_factor(v_user_id, p_secret_encrypted, p_step, p_code_hash) THEN RETURN; END IF;
  DELETE FROM iam.mfa_recovery_code c WHERE c.user_id = v_user_id;
  DELETE FROM iam.mfa_factor f WHERE f.user_id = v_user_id;
  UPDATE iam.session s SET factor_status = 'NONE' WHERE s.token_hash = p_token_hash;
  UPDATE iam.session s SET revoked_at = now()
  WHERE s.user_id = v_user_id AND s.token_hash <> p_token_hash AND s.revoked_at IS NULL;
  RETURN QUERY SELECT u.email FROM iam.user_identity u WHERE u.id = v_user_id;
END
$$;

GRANT CREATE ON SCHEMA iam TO nt_definer;
DO $$
DECLARE
  narrow regprocedure;
BEGIN
  FOREACH narrow IN ARRAY ARRAY[
    'iam.open_session(uuid, text, bytea, integer, integer)', 'iam.read_session(bytea, integer)',
    'iam.switch_tenant(bytea, uuid)', 'iam.change_password(bytea, text, text)',
    'iam.read_second_factor(bytea)', 'iam.start_second_factor(bytea, bytea)',
    'iam.confirm_second_factor(bytea, bytea, text, bytea, bigint, bytea[])',
    'iam.verify_second_factor(bytea, bytea, bytea, bigint, bytea, integer)',
    'iam.remove_second_factor(bytea, text, bytea, bigint, bytea)'
  ]::regprocedure[] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nt_auth', narrow);
    EXECUTE format('ALTER FUNCTION %s OWNER TO nt_definer', narrow);
  END LOOP;
END
$$;
-- Interne : appelée par les deux fonctions précédentes, jamais directement.
REVOKE EXECUTE ON FUNCTION iam.spend_second_factor(uuid, bytea, bigint, bytea) FROM PUBLIC;
ALTER FUNCTION iam.spend_second_factor(uuid, bytea, bigint, bytea) OWNER TO nt_definer;
REVOKE CREATE ON SCHEMA iam FROM nt_definer;

-- migrate:down
