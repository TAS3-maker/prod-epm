-- 031/032 moved imported sheets off the import moment only when that moment was 3+ days after the sheet's own day, so
-- the last few days before the import (e.g. 1-4 Dec for a 4 Dec import) still show the import time. A bulk import is
-- recognisable by itself: 20+ sheets submitted in the very same instant. Move those to their own day's evening too.
WITH bulk AS (SELECT submitted_at FROM sheets WHERE submitted_at IS NOT NULL GROUP BY submitted_at HAVING count(*) >= 20)
UPDATE sheets s
   SET submitted_at = (s.date + time '19:00') AT TIME ZONE 'Asia/Kolkata',
       decided_at = CASE WHEN s.decided_at IS NOT NULL THEN greatest((s.date + time '20:00') AT TIME ZONE 'Asia/Kolkata', (s.date + time '19:00') AT TIME ZONE 'Asia/Kolkata') END
 WHERE s.submitted_at IN (SELECT submitted_at FROM bulk);
