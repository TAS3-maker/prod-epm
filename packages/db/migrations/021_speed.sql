-- Speed for large companies (thousands of projects, tens of thousands of timesheet entries).

-- JIT compilation adds ~300 ms to every big report query and never pays back on queries this size.
-- Turned off for the whole database when the migration runs as its owner; the app also asks for it per connection.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET jit = off', current_database());
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'Not the database owner: JIT stays as configured (the app turns it off per connection).';
END $$;

-- Look-ups the project, client and report lists do for every row.
CREATE INDEX IF NOT EXISTS tasks_project ON tasks (project_id);
CREATE INDEX IF NOT EXISTS project_members_user ON project_members (user_id);
CREATE INDEX IF NOT EXISTS projects_client ON projects (client_id);
CREATE INDEX IF NOT EXISTS clients_tenant ON clients (tenant_id);
CREATE INDEX IF NOT EXISTS time_entries_sheet ON time_entries (sheet_id);
CREATE INDEX IF NOT EXISTS billing_lines_invoice ON billing_lines (invoice_id) WHERE invoice_id IS NOT NULL;

-- 001 and 006 each created unnamed copies of indexes 012 later added by name; the copies only slow down writes.
DROP INDEX IF EXISTS time_entries_user_id_date_idx;
DROP INDEX IF EXISTS time_entries_user_id_date_idx1;
DROP INDEX IF EXISTS time_entries_project_id_date_idx;
DROP INDEX IF EXISTS time_entries_project_id_date_idx1;

-- Fresh statistics so the planner picks the indexes (a restored dump has none until autovacuum runs).
ANALYZE;
