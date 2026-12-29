-- HR should not see Team/Sheet reporting. Dropping reports.view from the HR role hides those,
-- while Leave reporting stays (HR keeps it through leave.manage). Only the seeded system HR role is touched.
UPDATE roles
   SET permissions = array_remove(permissions, 'reports.view')
 WHERE key = 'hr' AND is_system = true AND 'reports.view' = ANY(permissions);
