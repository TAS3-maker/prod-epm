-- 045 only touched system HR roles, but imported companies (migrate:tas) have HR without is_system set,
-- so reports.view was left on. Remove it from any seeded HR role (custom roles use custom_* keys, not 'hr').
UPDATE roles
   SET permissions = array_remove(permissions, 'reports.view')
 WHERE key = 'hr' AND 'reports.view' = ANY(permissions);
