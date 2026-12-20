-- migrate:up
-- Fonctions étroites appelées par nt_auth, avant que le client soit connu
-- (docs/gate-0/01-schema-noyau.md, partie 1). Elles contournent la RLS : liste fermée dans isolation.json.
GRANT SELECT (id, status) ON iam.user_identity TO nt_definer;
GRANT SELECT (tenant_id, name, status) ON iam.tenant TO nt_definer;
GRANT SELECT (id, tenant_id, user_id, status) ON iam.tenant_membership TO nt_definer;
GRANT SELECT (tenant_id, user_id, expires_at, revoked_at) ON iam.support_access_grant TO nt_definer;

-- Les clients d'une personne dont l'identité est vérifiée. Une appartenance révoquée n'apparaît plus.
CREATE FUNCTION iam.list_memberships(p_user_id uuid)
RETURNS TABLE (tenant_id uuid, tenant_name text, tenant_status text, membership_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT t.tenant_id, t.name, t.status, m.status
  FROM iam.user_identity u
  JOIN iam.tenant_membership m ON m.user_id = u.id
  JOIN iam.tenant t ON t.tenant_id = m.tenant_id
  WHERE u.id = p_user_id AND u.status = 'ACTIVE' AND m.status <> 'REVOKED'
  ORDER BY t.name, t.tenant_id
$$;

-- À quel titre une personne entre chez un client. Aucune ligne dans tous les autres cas, sans dire
-- lequel : client inconnu ou suspendu, appartenance suspendue, accès support expiré.
-- Un accès support ne rouvre jamais la porte à un membre suspendu ou révoqué.
CREATE FUNCTION iam.resolve_access(p_user_id uuid, p_tenant_id uuid)
RETURNS TABLE (kind text, membership_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN m.id IS NULL THEN 'SUPPORT' ELSE 'MEMBER' END, m.id
  FROM iam.user_identity u
  JOIN iam.tenant t ON t.tenant_id = p_tenant_id
  LEFT JOIN iam.tenant_membership m ON m.tenant_id = t.tenant_id AND m.user_id = u.id
  WHERE u.id = p_user_id AND u.status = 'ACTIVE' AND t.status = 'ACTIVE'
    AND (m.status = 'ACTIVE' OR (m.id IS NULL AND EXISTS (
      SELECT FROM iam.support_access_grant g
      WHERE g.tenant_id = t.tenant_id AND g.user_id = u.id
        AND g.revoked_at IS NULL AND g.expires_at > statement_timestamp()
    )))
$$;

GRANT EXECUTE ON FUNCTION iam.list_memberships(uuid), iam.resolve_access(uuid, uuid) TO nt_auth;
GRANT CREATE ON SCHEMA iam TO nt_definer;
ALTER FUNCTION iam.list_memberships(uuid) OWNER TO nt_definer;
ALTER FUNCTION iam.resolve_access(uuid, uuid) OWNER TO nt_definer;
REVOKE CREATE ON SCHEMA iam FROM nt_definer;

-- migrate:down
