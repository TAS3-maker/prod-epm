-- Sheets imported from the old EPM before the import kept their times all got the moment of the import as their
-- "submitted" and "decided" times, which put a whole history in one place on the activity timelines. Such sheets were
-- submitted and decided in the same instant they were created (a real one is saved, then submitted later), long after
-- the day they're for. Give them the evening of their own day instead, decided an hour later.
UPDATE sheets
   SET submitted_at = (date + time '19:00') AT TIME ZONE 'Asia/Kolkata',
       decided_at = CASE WHEN decided_at IS NOT NULL THEN (date + time '20:00') AT TIME ZONE 'Asia/Kolkata' END
 WHERE submitted_at = created_at
   AND (decided_at IS NULL OR decided_at = created_at)
   AND created_at > (date + 3)::timestamptz;
