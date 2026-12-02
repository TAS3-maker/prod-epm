-- Everyone under a person: who reports to them, who reports to those people, and so on (a PM sees the employees
-- under their TLs). Reports, leave reporting, timesheets and people pages use it so a TL, reporting manager or
-- PM sees only their own team. Approving sheets and leave stays with the direct approver.
CREATE OR REPLACE FUNCTION reports_under(manager uuid) RETURNS SETOF uuid LANGUAGE sql STABLE AS $$
  WITH RECURSIVE tree AS (
    SELECT u.id, 1 AS depth FROM users u LEFT JOIN teams t ON t.id = u.team_id
    WHERE u.id <> manager AND (u.reporting_manager_id = manager OR (u.reporting_manager_id IS NULL AND t.lead_user_id = manager))
    UNION
    SELECT u.id, tree.depth + 1 FROM tree JOIN users u ON u.id <> manager LEFT JOIN teams t ON t.id = u.team_id
    WHERE tree.depth < 6 AND (u.reporting_manager_id = tree.id OR (u.reporting_manager_id IS NULL AND t.lead_user_id = tree.id))
  )
  SELECT DISTINCT id FROM tree
$$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eszy_app') THEN GRANT EXECUTE ON FUNCTION reports_under(uuid) TO eszy_app; END IF;
END $$;

-- "See reports" and "See people" mean the whole company. The built-in PM, Reporting Manager and Team Lead roles
-- don't get them any more: their reports and people pages show their own team. HR, Billing and Admin keep them.
UPDATE roles SET permissions = array_remove(array_remove(permissions, 'reports.view'), 'users.view')
WHERE key IN ('project_manager','reporting_manager','team_lead');
UPDATE roles SET permissions = array_remove(permissions, 'standup.view_all') WHERE key IN ('project_manager','reporting_manager');
