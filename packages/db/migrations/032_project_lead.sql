-- The Project Lead: the person who leads the work on a project day to day. Anyone can be it (often an employee who
-- also logs hours on it), next to the Project Managers and Team Leads.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS lead_user_id uuid REFERENCES users(id) ON DELETE SET NULL;

-- Sheets imported from the old EPM all carry the moment of the import as their "submitted" (and "decided") time.
-- 031 caught them only where that equalled their creation time; this catches every bulk import: hundreds of sheets
-- submitted in the very same instant, long after their own day. Give them their own day's evening instead.
WITH bulk AS (SELECT submitted_at FROM sheets WHERE submitted_at IS NOT NULL GROUP BY submitted_at HAVING count(*) >= 20)
UPDATE sheets s
   SET submitted_at = (s.date + time '19:00') AT TIME ZONE 'Asia/Kolkata',
       decided_at = CASE WHEN s.decided_at IS NOT NULL THEN (s.date + time '20:00') AT TIME ZONE 'Asia/Kolkata' END
 WHERE s.submitted_at IN (SELECT submitted_at FROM bulk)
   AND s.submitted_at > (s.date + 3)::timestamptz;
