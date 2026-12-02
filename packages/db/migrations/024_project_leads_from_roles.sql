-- Projects imported from the old EPM listed everyone on a project as a plain member, so no project had a
-- Project Manager or Team Lead and PM/TL reports came out empty. The old system put the PM and TL in the same
-- assignee list; their role tells them apart. Members who hold the Project Manager role become the project's PM,
-- members who hold the Team Lead role become its TL. Projects that already have a PM or TL set are left as they are.

-- Members with the Project Manager role → PM (only on projects with no PM yet).
UPDATE project_members m SET role = 'pm'
FROM projects p
WHERE p.id = m.project_id AND m.role = 'member' AND p.pm_user_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM project_members x WHERE x.project_id = m.project_id AND x.role = 'pm')
  AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = m.user_id AND r.key = 'project_manager');

-- One of them is the project's PM (the first one added).
UPDATE projects p SET pm_user_id = x.user_id
FROM (SELECT DISTINCT ON (project_id) project_id, user_id FROM project_members WHERE role = 'pm' ORDER BY project_id, assigned_at, user_id) x
WHERE x.project_id = p.id AND p.pm_user_id IS NULL;

-- Members with the Team Lead role (and not the project's PM) → TL. A project can have several TLs.
UPDATE project_members m SET role = 'tl'
WHERE m.role = 'member'
  AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = m.project_id AND p.pm_user_id = m.user_id)
  AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = m.user_id AND r.key = 'team_lead');

-- Keep the PM/TL history in step, so handovers and "PMs and Team Leads over time" show them.
INSERT INTO project_role_history (tenant_id, project_id, user_id, role, started_at)
SELECT m.tenant_id, m.project_id, m.user_id, m.role, m.assigned_at FROM project_members m
WHERE m.role IN ('pm','tl')
  AND NOT EXISTS (SELECT 1 FROM project_role_history h WHERE h.project_id = m.project_id AND h.user_id = m.user_id AND h.role = m.role AND h.ended_at IS NULL);
