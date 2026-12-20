-- migrate:up
CREATE SCHEMA iam; CREATE SCHEMA events; CREATE SCHEMA ops;
GRANT USAGE ON SCHEMA iam,events,ops TO nt_app,nt_worker; GRANT USAGE ON SCHEMA iam,events TO nt_auth,nt_definer,nt_worker; GRANT USAGE ON SCHEMA iam,events,ops TO nt_backup;
CREATE TABLE iam.user_identity(id uuid PRIMARY KEY DEFAULT uuidv7(), email text NOT NULL, display_name text NOT NULL);
CREATE UNIQUE INDEX ON iam.user_identity(lower(email));
CREATE TABLE iam.tenant(id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id uuid NOT NULL GENERATED ALWAYS AS (id) STORED, name text NOT NULL, default_locale text NOT NULL DEFAULT 'fr' CHECK (default_locale IN ('fr','ar','en')));
CREATE TABLE iam.tenant_membership(tenant_id uuid NOT NULL REFERENCES iam.tenant(id), id uuid NOT NULL DEFAULT uuidv7(), user_id uuid NOT NULL REFERENCES iam.user_identity(id), status text NOT NULL DEFAULT 'ACTIVE', PRIMARY KEY(id), UNIQUE(tenant_id,id), UNIQUE(tenant_id,user_id));
CREATE TABLE events.event_log(tenant_id uuid NOT NULL, tenant_sequence bigint NOT NULL, event_type text NOT NULL, asset_id uuid, payload jsonb NOT NULL, PRIMARY KEY(tenant_id,tenant_sequence));
CREATE TABLE events.outbox_event(tenant_id uuid NOT NULL, id uuid PRIMARY KEY DEFAULT uuidv7(), payload jsonb NOT NULL, published_at timestamptz);
CREATE TABLE ops.asset_state_current(tenant_id uuid NOT NULL, asset_id uuid NOT NULL, lifecycle text NOT NULL, meter numeric, last_sequence bigint NOT NULL, PRIMARY KEY(tenant_id,asset_id));
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['iam.tenant','iam.tenant_membership','events.event_log','events.outbox_event','ops.asset_state_current'] LOOP
EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY',t); EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY',t);
EXECUTE format($p$CREATE POLICY tenant_isolation ON %s USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)$p$,t); END LOOP; END $$;
GRANT SELECT ON iam.tenant,iam.tenant_membership TO nt_app,nt_worker; GRANT SELECT,INSERT ON events.event_log,events.outbox_event TO nt_app,nt_worker;
GRANT SELECT,INSERT,UPDATE,DELETE ON ops.asset_state_current TO nt_app,nt_worker;
GRANT SELECT,INSERT ON iam.user_identity,iam.tenant,iam.tenant_membership TO nt_definer; GRANT SELECT ON events.outbox_event TO nt_definer;
GRANT SELECT ON ALL TABLES IN SCHEMA iam,events,ops TO nt_backup;
CREATE FUNCTION iam.list_memberships(p_user uuid) RETURNS TABLE(tenant_id uuid,status text) LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$SELECT m.tenant_id,m.status FROM iam.tenant_membership m WHERE m.user_id=p_user$$;
CREATE FUNCTION iam.register(p_email text,p_name text,p_org text) RETURNS TABLE(user_id uuid,tenant_id uuid) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$DECLARE u uuid; t uuid; BEGIN INSERT INTO iam.user_identity(email,display_name) VALUES(p_email,p_name) RETURNING id INTO u; INSERT INTO iam.tenant(name) VALUES(p_org) RETURNING id INTO t; INSERT INTO iam.tenant_membership(tenant_id,user_id) VALUES(t,u); RETURN QUERY SELECT u,t; END$$;
CREATE FUNCTION events.tenants_with_pending() RETURNS SETOF uuid LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$SELECT DISTINCT o.tenant_id FROM events.outbox_event o WHERE o.published_at IS NULL$$;
REVOKE ALL ON FUNCTION iam.list_memberships(uuid),iam.register(text,text,text),events.tenants_with_pending() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION iam.list_memberships(uuid),iam.register(text,text,text) TO nt_auth; GRANT EXECUTE ON FUNCTION events.tenants_with_pending() TO nt_worker;
GRANT CREATE ON SCHEMA iam,events TO nt_definer;
ALTER FUNCTION iam.list_memberships(uuid) OWNER TO nt_definer; ALTER FUNCTION iam.register(text,text,text) OWNER TO nt_definer; ALTER FUNCTION events.tenants_with_pending() OWNER TO nt_definer;
REVOKE CREATE ON SCHEMA iam,events FROM nt_definer;
-- migrate:down
