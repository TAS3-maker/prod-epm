-- Tasks can have several assignees (was a single assignee_id). A join table holds them; the old column stays as the
-- "primary" assignee for anything not yet migrated, kept in step with the first assignee on write.
CREATE TABLE task_assignees (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, user_id)
);
ALTER TABLE task_assignees ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_assignees FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON task_assignees USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
-- Account Managers only see assignees of tasks they can already see.
CREATE POLICY account_limit ON task_assignees AS RESTRICTIVE USING (
  (SELECT NULLIF(current_setting('app.scope_user', true), '')) IS NULL OR task_id IN (SELECT k.id FROM tasks k)
);
-- Carry existing single assignees over.
INSERT INTO task_assignees (tenant_id, task_id, user_id) SELECT tenant_id, id, assignee_id FROM tasks WHERE assignee_id IS NOT NULL;
