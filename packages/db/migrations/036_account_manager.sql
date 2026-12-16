-- Account Manager: a Billing Manager for some clients only. They are given clients, projects, teams or departments, and
-- the database itself hides every other client, project, hour, invoice and payment from them (see "limits" below), so a
-- report, export or page added later can't show more by mistake.

-- ---------- the role ----------
INSERT INTO roles (tenant_id, key, name, is_system, permissions)
SELECT t.id, 'account_manager', 'Account Manager', true,
  ARRAY['dashboard.revenue','dashboard.projects','dashboard.clients','dashboard.view','users.view','clients.view','clients.manage','projects.view_all','projects.billing','projects.assign',
        'invoices.view','invoices.manage','payments.record','refunds.manage','money.view','expenses.manage','reports.view','performance.view','import_export','leave.request']
FROM tenants t ON CONFLICT (tenant_id, key) DO NOTHING;

-- ---------- what each Account Manager handles ----------
CREATE TABLE account_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id uuid REFERENCES clients(id) ON DELETE CASCADE,
  project_id uuid REFERENCES projects(id) ON DELETE CASCADE,
  team_id uuid REFERENCES teams(id) ON DELETE CASCADE,
  department_id uuid REFERENCES departments(id) ON DELETE CASCADE,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(client_id, project_id, team_id, department_id) = 1)
);
CREATE UNIQUE INDEX account_access_one ON account_access (user_id, coalesce(client_id, project_id, team_id, department_id));
ALTER TABLE account_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_access FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON account_access USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- Limited to their own accounts: an Account Manager, unless they own the company or another role already gives them
-- every amount (Admin, Billing Manager).
CREATE FUNCTION account_limited(uid uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = uid AND r.key = 'account_manager')
    AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = uid AND u.is_owner)
    AND NOT EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = uid AND r.key <> 'account_manager' AND 'money.view' = ANY(r.permissions))
$$;

-- The projects they handle: given by name, through a client, through a team or department (any project with one of its
-- people on it), or because they are on the project themselves.
CREATE FUNCTION account_projects(uid uuid) RETURNS SETOF uuid LANGUAGE sql STABLE AS $$
  SELECT p.id FROM projects p WHERE p.system_kind IS NULL AND (
    p.client_id IN (SELECT a.client_id FROM account_access a WHERE a.user_id = uid AND a.client_id IS NOT NULL)
    OR p.id IN (SELECT a.project_id FROM account_access a WHERE a.user_id = uid AND a.project_id IS NOT NULL)
    OR p.pm_user_id = uid OR p.sales_user_id = uid
    OR p.id IN (SELECT m.project_id FROM project_members m WHERE m.user_id = uid)
    OR p.id IN (
      SELECT m.project_id FROM project_members m JOIN users u ON u.id = m.user_id AND u.status <> 'disabled' LEFT JOIN teams t ON t.id = u.team_id
      JOIN account_access a ON a.user_id = uid AND (a.team_id = u.team_id OR a.department_id = u.department_id OR a.department_id = t.department_id))
  )
$$;

-- ---------- limits ----------
-- For an Account Manager the API sets app.scope_user, app.scope_projects and app.scope_clients at the start of each request.
-- For everyone else they are empty and these policies let every row of the company through.
DO $$
DECLARE
  off text := $q$(SELECT NULLIF(current_setting('app.scope_user', true), '')) IS NULL$q$;
  me text := $q$(SELECT NULLIF(current_setting('app.scope_user', true), '')::uuid)$q$;
  projects text := $q$(SELECT unnest(string_to_array(current_setting('app.scope_projects', true), ',')::uuid[]))$q$;
  clients text := $q$(SELECT unnest(string_to_array(current_setting('app.scope_clients', true), ',')::uuid[]))$q$;
  t text;
  rule text;
BEGIN
  EXECUTE format('CREATE POLICY account_limit ON projects AS RESTRICTIVE USING (%s OR id IN %s OR system_kind IS NOT NULL)', off, projects);
  EXECUTE format('CREATE POLICY account_limit ON clients AS RESTRICTIVE USING (%s OR id IN %s OR is_system)', off, clients);
  FOREACH t IN ARRAY ARRAY['invoices','billing_lines','expenses','tasks','project_files','project_notes','project_trackers','project_role_history'] LOOP
    EXECUTE format('CREATE POLICY account_limit ON %I AS RESTRICTIVE USING (%s OR project_id IN %s)', t, off, projects);
  END LOOP;
  -- Their own hours and places on projects stay theirs to see.
  FOREACH t IN ARRAY ARRAY['project_members','time_entries'] LOOP
    EXECUTE format('CREATE POLICY account_limit ON %I AS RESTRICTIVE USING (%s OR project_id IN %s OR user_id = %s)', t, off, projects, me);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['invoice_lines','invoice_taxes','payments','refunds'] LOOP
    EXECUTE format('CREATE POLICY account_limit ON %I AS RESTRICTIVE USING (%s OR invoice_id IN (SELECT i.id FROM invoices i))', t, off);
  END LOOP;
  EXECUTE format('CREATE POLICY account_limit ON time_allocations AS RESTRICTIVE USING (%s OR entry_id IN (SELECT e.id FROM time_entries e))', off);
  rule := format('(project_id IS NULL OR project_id IN %s) AND (client_id IS NULL OR client_id IN %s) AND (task_id IS NULL OR task_id IN (SELECT k.id FROM tasks k))', projects, clients);
  EXECUTE format('CREATE POLICY account_limit ON comments AS RESTRICTIVE USING (%s OR (%s))', off, rule);
  -- The change history: their own changes and those on their projects and clients. Writing to it is never blocked.
  EXECUTE format($p$CREATE POLICY account_limit ON audit_log AS RESTRICTIVE FOR SELECT USING (%s OR user_id = %s OR (entity IN ('project','projects') AND entity_id::text IN (SELECT x::text FROM %s x))
    OR data->>'projectId' IN (SELECT x::text FROM %s x) OR (entity IN ('client','clients') AND entity_id::text IN (SELECT x::text FROM %s x)))$p$, off, me, projects, projects, clients);
END $$;
