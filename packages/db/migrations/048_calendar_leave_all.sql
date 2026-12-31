-- New permission calendar.leave_all controls whether the Calendar shows the whole company's
-- leave & WFH or only the person's own. The calendar previously showed everyone's to all,
-- so grant it to every existing role to preserve that behaviour. Admins can untick it per role
-- (e.g. for Employee) to restrict them to their own leave on the calendar.
UPDATE roles
SET permissions = array_append(permissions, 'calendar.leave_all')
WHERE NOT ('calendar.leave_all' = ANY(permissions));
