-- migrate:up
-- Fonctions étroites de compte, appelées par nt_auth (docs/gate-0/01-schema-noyau.md, partie 1).
-- Les durées viennent de modules/identity/src/durations.ts. Un refus ne rend aucune ligne, sans dire pourquoi.
GRANT SELECT (email, display_name), INSERT (email, email_verified_at, display_name)
  ON iam.user_identity TO nt_definer;
GRANT SELECT (user_id, secret_hash), INSERT (user_id, secret_hash), UPDATE (secret_hash, changed_at)
  ON iam.credential TO nt_definer;
GRANT SELECT (user_id, token_hash, active_tenant_id, last_seen_at, expires_at, revoked_at),
  INSERT (user_id, token_hash, active_tenant_id, expires_at),
  UPDATE (active_tenant_id, last_seen_at, revoked_at)
  ON iam.session TO nt_definer;
GRANT SELECT (purpose, email, user_id, token_hash, expires_at, used_at),
  INSERT (purpose, email, user_id, token_hash, expires_at),
  UPDATE (used_at)
  ON iam.account_token TO nt_definer;
GRANT SELECT (default_locale), INSERT (id, tenant_id, name, country_code, timezone, currency)
  ON iam.tenant TO nt_definer;
GRANT SELECT (locale, version), INSERT (tenant_id, user_id, created_by),
  UPDATE (status, joined_at, revoked_at, version)
  ON iam.tenant_membership TO nt_definer;
GRANT INSERT (tenant_id, membership_id, role_code, scope, org_node_id, created_by)
  ON iam.role_assignment TO nt_definer;
GRANT SELECT (id, tenant_id, email, role_code, scope, org_node_id, token_hash, created_by, expires_at,
    accepted_at, cancelled_at, version),
  UPDATE (accepted_at, cancelled_at, version)
  ON iam.invitation TO nt_definer;

-- L'empreinte du mot de passe d'une identité active. Seul le serveur la lit, pour la comparer.
CREATE FUNCTION iam.find_credential(p_email text)
RETURNS TABLE (user_id uuid, secret_hash text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.id, c.secret_hash
  FROM iam.user_identity u JOIN iam.credential c ON c.user_id = u.id
  WHERE lower(u.email) = lower(p_email) AND u.status = 'ACTIVE'
$$;

-- p_secret_hash est l'empreinte qui vient d'être vérifiée. Le verrou attend un changement de mot de passe en
-- cours : l'ancien n'ouvre alors plus rien. Un seul client possible : il devient le client actif.
CREATE FUNCTION iam.open_session(
  p_user_id uuid, p_secret_hash text, p_token_hash bytea, p_lifetime_seconds integer
) RETURNS TABLE (opened boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM FROM iam.credential c WHERE c.user_id = p_user_id AND c.secret_hash = p_secret_hash FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY
    INSERT INTO iam.session (user_id, token_hash, active_tenant_id, expires_at)
    SELECT u.id, p_token_hash,
      (SELECT CASE WHEN count(*) = 1 THEN min(l.tenant_id::text)::uuid END
       FROM iam.list_memberships(u.id) l
       WHERE l.tenant_status = 'ACTIVE' AND l.membership_status = 'ACTIVE'),
      now() + make_interval(secs => p_lifetime_seconds)
    FROM iam.user_identity u WHERE u.id = p_user_id AND u.status = 'ACTIVE'
    RETURNING true;
END
$$;

-- Relit à chaque requête l'identité, le client et l'appartenance : une suspension agit tout de suite.
-- Sans accès au client actif, la session reste ouverte, mais sans client.
CREATE FUNCTION iam.read_session(p_token_hash bytea, p_idle_seconds integer)
RETURNS TABLE (
  user_id uuid, email text, display_name text, locale text, tenant_id uuid, access_kind text, membership_id uuid
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN QUERY
    SELECT u.id, u.email, u.display_name, coalesce(m.locale, t.default_locale), t.tenant_id, a.kind, a.membership_id
    FROM iam.session s
    JOIN iam.user_identity u ON u.id = s.user_id AND u.status = 'ACTIVE'
    LEFT JOIN LATERAL iam.resolve_access(u.id, s.active_tenant_id) a ON true
    LEFT JOIN iam.tenant t ON t.tenant_id = s.active_tenant_id AND a.kind IS NOT NULL
    LEFT JOIN iam.tenant_membership m ON m.id = a.membership_id
    WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
      AND s.last_seen_at > statement_timestamp() - make_interval(secs => p_idle_seconds);
  -- Une écriture par minute au plus.
  IF FOUND THEN
    UPDATE iam.session s SET last_seen_at = statement_timestamp()
    WHERE s.token_hash = p_token_hash AND s.last_seen_at < statement_timestamp() - interval '1 minute';
  END IF;
END
$$;

CREATE FUNCTION iam.close_sessions(p_token_hash bytea, p_everywhere boolean) RETURNS TABLE (closed boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE iam.session s SET revoked_at = now()
  FROM iam.session mine
  WHERE mine.token_hash = p_token_hash AND mine.revoked_at IS NULL AND s.revoked_at IS NULL
    AND (s.token_hash = mine.token_hash OR (p_everywhere AND s.user_id = mine.user_id))
  RETURNING true
$$;

-- Le client demandé vient de la requête : seul resolve_access décide.
CREATE FUNCTION iam.switch_tenant(p_token_hash bytea, p_tenant_id uuid) RETURNS TABLE (switched boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE iam.session s SET active_tenant_id = p_tenant_id
  WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
    AND EXISTS (SELECT FROM iam.resolve_access(s.user_id, p_tenant_id))
  RETURNING true
$$;

-- Aucune ligne : un compte existe déjà (SIGNUP), ou aucun compte actif n'existe (RECOVERY).
-- Réponse lue par le worker seulement : la personne qui demande reçoit toujours la même.
CREATE FUNCTION iam.create_account_token(
  p_purpose text, p_email text, p_token_hash bytea, p_lifetime_seconds integer
) RETURNS TABLE (created boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO iam.account_token (purpose, email, user_id, token_hash, expires_at)
  SELECT p_purpose, CASE WHEN u.id IS NULL THEN p_email END, u.id, p_token_hash,
    now() + make_interval(secs => p_lifetime_seconds)
  FROM (SELECT) one
  LEFT JOIN iam.user_identity u ON lower(u.email) = lower(p_email)
  WHERE (p_purpose = 'SIGNUP' AND u.id IS NULL) OR (p_purpose = 'RECOVERY' AND u.status = 'ACTIVE')
  RETURNING true
$$;

-- La mise à jour prend le jeton une seule fois : une seconde demande simultanée attend, puis ne trouve rien.
CREATE FUNCTION iam.complete_signup(
  p_token_hash bytea, p_display_name text, p_secret_hash text,
  p_tenant_name text, p_country_code text, p_timezone text, p_currency text
) RETURNS TABLE (tenant_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_email text;
  v_user_id uuid;
  v_tenant_id uuid := uuidv7();
  v_membership_id uuid;
BEGIN
  UPDATE iam.account_token k SET used_at = now()
  WHERE k.token_hash = p_token_hash AND k.purpose = 'SIGNUP' AND k.used_at IS NULL
    AND k.expires_at > clock_timestamp()
  RETURNING k.email INTO v_email;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO iam.user_identity (email, email_verified_at, display_name)
  VALUES (v_email, now(), p_display_name)
  ON CONFLICT DO NOTHING RETURNING id INTO v_user_id;
  IF v_user_id IS NULL THEN RETURN; END IF; -- un compte a été créé depuis l'envoi
  INSERT INTO iam.credential (user_id, secret_hash) VALUES (v_user_id, p_secret_hash);
  INSERT INTO iam.tenant (id, tenant_id, name, country_code, timezone, currency)
  VALUES (v_tenant_id, v_tenant_id, p_tenant_name, p_country_code, p_timezone, p_currency);
  INSERT INTO iam.tenant_membership AS m (tenant_id, user_id) VALUES (v_tenant_id, v_user_id)
  RETURNING m.id INTO v_membership_id;
  INSERT INTO iam.role_assignment (tenant_id, membership_id, role_code, scope)
  VALUES (v_tenant_id, v_membership_id, 'TENANT_ADMIN', 'TENANT');
  RETURN QUERY SELECT v_tenant_id;
END
$$;

-- Rend l'adresse à prévenir. Ferme toutes les sessions et annule les autres jetons de récupération.
CREATE FUNCTION iam.complete_recovery(p_token_hash bytea, p_secret_hash text) RETURNS TABLE (email text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user_id uuid;
BEGIN
  UPDATE iam.account_token k SET used_at = now()
  FROM iam.user_identity u
  WHERE k.token_hash = p_token_hash AND k.purpose = 'RECOVERY' AND k.used_at IS NULL
    AND k.expires_at > clock_timestamp() AND u.id = k.user_id AND u.status = 'ACTIVE'
  RETURNING k.user_id INTO v_user_id;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE iam.credential c SET secret_hash = p_secret_hash, changed_at = now() WHERE c.user_id = v_user_id;
  UPDATE iam.session s SET revoked_at = now() WHERE s.user_id = v_user_id AND s.revoked_at IS NULL;
  UPDATE iam.account_token k SET used_at = now() WHERE k.user_id = v_user_id AND k.used_at IS NULL;
  RETURN QUERY SELECT u.email FROM iam.user_identity u WHERE u.id = v_user_id;
END
$$;

-- p_current_hash est l'empreinte qui vient d'être vérifiée. Ne garde que la session qui demande.
CREATE FUNCTION iam.change_password(p_token_hash bytea, p_current_hash text, p_new_hash text)
RETURNS TABLE (changed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user_id uuid;
BEGIN
  UPDATE iam.credential c SET secret_hash = p_new_hash, changed_at = now()
  FROM iam.session s
  WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
    AND c.user_id = s.user_id AND c.secret_hash = p_current_hash
  RETURNING c.user_id INTO v_user_id;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE iam.session s SET revoked_at = now()
  WHERE s.user_id = v_user_id AND s.token_hash <> p_token_hash AND s.revoked_at IS NULL;
  UPDATE iam.account_token k SET used_at = now() WHERE k.user_id = v_user_id AND k.used_at IS NULL;
  RETURN QUERY SELECT true;
END
$$;

-- Le client d'une invitation en cours, pour y vérifier les droits de son auteur.
CREATE FUNCTION iam.find_invitation(p_token_hash bytea)
RETURNS TABLE (tenant_id uuid, invitation_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT i.tenant_id, i.id FROM iam.invitation i JOIN iam.tenant t ON t.tenant_id = i.tenant_id
  WHERE i.token_hash = p_token_hash AND i.accepted_at IS NULL AND i.cancelled_at IS NULL
    AND i.expires_at > statement_timestamp() AND t.status = 'ACTIVE'
$$;

-- À appeler pendant que l'application tient le verrou du client et vient de vérifier les droits de l'auteur
-- (modules/identity/src/invitations.ts). p_user_id vient de la session vérifiée, NULL sans session.
-- Le jeton prouve l'adresse ; un compte existant doit en plus être connecté.
CREATE FUNCTION iam.accept_invitation(
  p_token_hash bytea, p_user_id uuid, p_display_name text, p_secret_hash text
) RETURNS TABLE (outcome text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_invitation record;
  v_user_id uuid;
  v_membership_id uuid;
BEGIN
  SELECT i.id, i.tenant_id, i.email, i.role_code, i.scope, i.org_node_id, i.created_by INTO v_invitation
  FROM iam.invitation i
  JOIN iam.tenant t ON t.tenant_id = i.tenant_id AND t.status = 'ACTIVE'
  JOIN iam.tenant_membership m ON m.tenant_id = i.tenant_id AND m.id = i.created_by AND m.status = 'ACTIVE'
  JOIN iam.user_identity author ON author.id = m.user_id AND author.status = 'ACTIVE'
  WHERE i.token_hash = p_token_hash AND i.accepted_at IS NULL AND i.cancelled_at IS NULL
    AND i.expires_at > clock_timestamp()
  FOR UPDATE OF i;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT u.id INTO v_user_id FROM iam.user_identity u WHERE lower(u.email) = lower(v_invitation.email);
  IF p_user_id IS NOT NULL AND p_user_id IS DISTINCT FROM v_user_id THEN
    RETURN QUERY SELECT 'WRONG_ACCOUNT'; RETURN;
  ELSIF v_user_id IS NOT NULL AND p_user_id IS NULL THEN
    RETURN QUERY SELECT 'LOGIN_REQUIRED'; RETURN;
  ELSIF v_user_id IS NULL AND p_secret_hash IS NULL THEN
    RETURN QUERY SELECT 'ACCOUNT_REQUIRED'; RETURN;
  ELSIF v_user_id IS NULL THEN
    INSERT INTO iam.user_identity AS u (email, email_verified_at, display_name)
    VALUES (v_invitation.email, now(), p_display_name)
    ON CONFLICT DO NOTHING RETURNING u.id INTO v_user_id;
    -- Un compte vient d'être créé au même moment, par une inscription.
    IF v_user_id IS NULL THEN RETURN QUERY SELECT 'LOGIN_REQUIRED'; RETURN; END IF;
    INSERT INTO iam.credential (user_id, secret_hash) VALUES (v_user_id, p_secret_hash);
  END IF;

  -- Un membre révoqué revient, sans ses anciens rôles. Un membre actif ou suspendu ne change pas.
  INSERT INTO iam.tenant_membership AS m (tenant_id, user_id, created_by)
  VALUES (v_invitation.tenant_id, v_user_id, v_invitation.created_by)
  ON CONFLICT (tenant_id, user_id) DO UPDATE
    SET status = 'ACTIVE', joined_at = now(), revoked_at = NULL, version = m.version + 1
    WHERE m.status = 'REVOKED'
  RETURNING m.id INTO v_membership_id;
  IF v_membership_id IS NULL THEN RETURN QUERY SELECT 'ALREADY_MEMBER'; RETURN; END IF;

  INSERT INTO iam.role_assignment (tenant_id, membership_id, role_code, scope, org_node_id, created_by)
  VALUES (v_invitation.tenant_id, v_membership_id, v_invitation.role_code, v_invitation.scope,
    v_invitation.org_node_id, v_invitation.created_by);
  -- Les autres invitations de cette adresse tombent : gardées, elles rouvriraient la porte après une révocation.
  UPDATE iam.invitation i
  SET accepted_at = CASE WHEN i.id = v_invitation.id THEN now() END,
    cancelled_at = CASE WHEN i.id <> v_invitation.id THEN now() END,
    version = i.version + 1
  WHERE i.tenant_id = v_invitation.tenant_id AND lower(i.email) = lower(v_invitation.email)
    AND i.accepted_at IS NULL AND i.cancelled_at IS NULL;
  RETURN QUERY SELECT 'ACCEPTED';
END
$$;

GRANT CREATE ON SCHEMA iam TO nt_definer;
DO $$
DECLARE
  narrow regprocedure;
BEGIN
  FOREACH narrow IN ARRAY ARRAY[
    'iam.find_credential(text)', 'iam.open_session(uuid, text, bytea, integer)',
    'iam.read_session(bytea, integer)', 'iam.close_sessions(bytea, boolean)',
    'iam.switch_tenant(bytea, uuid)', 'iam.create_account_token(text, text, bytea, integer)',
    'iam.complete_signup(bytea, text, text, text, text, text, text)',
    'iam.complete_recovery(bytea, text)', 'iam.change_password(bytea, text, text)',
    'iam.find_invitation(bytea)', 'iam.accept_invitation(bytea, uuid, text, text)'
  ]::regprocedure[] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nt_auth', narrow);
    EXECUTE format('ALTER FUNCTION %s OWNER TO nt_definer', narrow);
  END LOOP;
END
$$;
REVOKE CREATE ON SCHEMA iam FROM nt_definer;

-- migrate:down
