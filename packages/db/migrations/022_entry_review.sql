-- Approve or reject single timesheet entries. A day (sheet) is approved once every entry is approved; if any entry is
-- rejected the day goes back to the employee with the reasons, and the entries already approved keep their tick.
ALTER TABLE time_entries ADD COLUMN IF NOT EXISTS review text CHECK (review IN ('approved', 'rejected'));
ALTER TABLE time_entries ADD COLUMN IF NOT EXISTS review_note text NOT NULL DEFAULT '';
ALTER TABLE time_entries ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL;
-- Approved days: every entry counts as approved.
UPDATE time_entries e SET review = 'approved' FROM sheets s WHERE s.id = e.sheet_id AND s.status = 'approved' AND e.review IS NULL;
