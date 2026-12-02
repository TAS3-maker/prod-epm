-- Only people who log hours fill a daily sheet: employees, or anyone switched on under their access
-- ("Fills a daily timesheet"). Admins, PMs, TLs, sales, HR and billing don't, so they must not count as
-- unfilled or lower a team's fill rate and utilization.

-- 1. The built-in roles other than Employee no longer include filling a sheet. Companies' own roles are left alone.
UPDATE roles SET permissions = array_remove(permissions, 'time.own')
WHERE key IN ('admin','billing_manager','sales_tl','sales','project_manager','team_lead','reporting_manager','hr');

-- 2. People who hold another role as well as Employee (a TL, PM, salesperson…) got Employee only so they could
--    fill sheets. Take it off them, unless they actually logged hours in the last 60 days: those keep it.
DELETE FROM user_roles ur USING roles r
WHERE r.id = ur.role_id AND r.key = 'employee'
  AND EXISTS (SELECT 1 FROM user_roles o JOIN roles r2 ON r2.id = o.role_id WHERE o.user_id = ur.user_id AND r2.key <> 'employee')
  AND NOT EXISTS (SELECT 1 FROM time_entries e WHERE e.user_id = ur.user_id AND e.date >= current_date - 60);
