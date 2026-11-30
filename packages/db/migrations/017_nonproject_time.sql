-- Round 15: time not spent on a project. People log it on their sheet as "Non-project" with an activity
-- (no tasks assigned, waiting for the client, a team meeting…) and, if it relates to one, the project it was about.
-- Every hour still belongs to a project, so each company gets one hidden "Non-project time" project (and a hidden
-- internal client to hang it on). It's never billed and doesn't show in the project or client lists.

CREATE TABLE nonproject_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  category text NOT NULL DEFAULT 'no_work' CHECK (category IN ('inhouse','no_work')),  -- no work (idle, waiting) or in-house (meetings, research)
  active boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, name)
);
INSERT INTO nonproject_activities (tenant_id, name, category)
SELECT t.id, a.name, a.category FROM tenants t, (VALUES
  ('No tasks assigned','no_work'), ('Waiting for client','no_work'), ('Waiting for approval','no_work'), ('Blocked by dependency','no_work'),
  ('Team meeting','inhouse'), ('Research','inhouse'), ('Training','inhouse')) AS a(name, category)
ON CONFLICT DO NOTHING;

ALTER TABLE clients ADD COLUMN is_system boolean NOT NULL DEFAULT false;
ALTER TABLE projects ADD COLUMN system_kind text CHECK (system_kind IN ('nonproject'));
CREATE UNIQUE INDEX projects_one_nonproject ON projects(tenant_id) WHERE system_kind = 'nonproject';

ALTER TABLE time_entries
  ADD COLUMN nonproject_activity_id uuid REFERENCES nonproject_activities(id) ON DELETE SET NULL,
  ADD COLUMN related_project_id uuid REFERENCES projects(id) ON DELETE SET NULL;   -- e.g. the project they were waiting on

-- The hidden client and project for every company that exists now; new companies get theirs on first use.
INSERT INTO clients (tenant_id, name, company, country, is_system, status)
SELECT t.id, 'Internal', t.name, 'IN', true, 'inactive' FROM tenants t
WHERE NOT EXISTS (SELECT 1 FROM clients c WHERE c.tenant_id = t.id AND c.is_system);
INSERT INTO projects (tenant_id, client_id, name, type, billing_type, hourly_rate_minor, is_internal, status, system_kind, allow_offline_hours, description)
SELECT c.tenant_id, c.id, 'Non-project time', 'hourly', 'postpaid', 0, true, 'active', 'nonproject', false, 'Time not spent on a project: no work, meetings, research and training. Never billed.'
FROM clients c WHERE c.is_system AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.tenant_id = c.tenant_id AND p.system_kind = 'nonproject');

DO $$ BEGIN
  ALTER TABLE nonproject_activities ENABLE ROW LEVEL SECURITY;
  ALTER TABLE nonproject_activities FORCE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation ON nonproject_activities USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eszy_app') THEN GRANT SELECT, INSERT, UPDATE, DELETE ON nonproject_activities TO eszy_app; END IF;
END $$;
