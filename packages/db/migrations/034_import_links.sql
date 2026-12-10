-- Which old-system record each imported record came from (kind = client, project, task), so syncing again from the
-- old EPM updates what's already here instead of adding it twice.
CREATE TABLE IF NOT EXISTS import_links (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind text NOT NULL,
  old_id bigint NOT NULL,
  new_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, kind, old_id)
);
ALTER TABLE import_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_links FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'import_links' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON import_links USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eszy_app') THEN GRANT SELECT, INSERT, UPDATE, DELETE ON import_links TO eszy_app; END IF;
END $$;
