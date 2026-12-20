-- migrate:up
CREATE SCHEMA assets; GRANT USAGE ON SCHEMA assets TO nt_app,nt_worker,nt_backup;
CREATE TABLE assets.asset(tenant_id uuid NOT NULL, id uuid PRIMARY KEY DEFAULT uuidv7(), internal_code text NOT NULL, UNIQUE(tenant_id,id), UNIQUE(tenant_id,internal_code));
CREATE TABLE assets.meter_reading(tenant_id uuid NOT NULL, id uuid PRIMARY KEY DEFAULT uuidv7(), asset_id uuid NOT NULL, value numeric NOT NULL CHECK(value>=0), FOREIGN KEY(tenant_id,asset_id) REFERENCES assets.asset(tenant_id,id));
CREATE TABLE assets.asset_assignment(tenant_id uuid NOT NULL, id uuid PRIMARY KEY DEFAULT uuidv7(), asset_id uuid NOT NULL, started_at timestamptz NOT NULL, ended_at timestamptz, CHECK(ended_at>=started_at), FOREIGN KEY(tenant_id,asset_id) REFERENCES assets.asset(tenant_id,id));
CREATE UNIQUE INDEX one_open_assignment ON assets.asset_assignment(tenant_id,asset_id) WHERE ended_at IS NULL;
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['assets.asset','assets.meter_reading','assets.asset_assignment'] LOOP
EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY',t); EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY',t);
EXECUTE format($p$CREATE POLICY tenant_isolation ON %s USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)$p$,t); END LOOP; END $$;
GRANT SELECT,INSERT,UPDATE ON assets.asset,assets.asset_assignment TO nt_app,nt_worker; GRANT SELECT,INSERT ON assets.meter_reading TO nt_app,nt_worker; GRANT SELECT ON ALL TABLES IN SCHEMA assets TO nt_backup;
-- migrate:down
