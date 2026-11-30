-- Round 16: invoices can be created at any interval: every n days, weeks or months,
-- written "<n>_<day|week|month>" (e.g. "10_day", "3_week", "2_month") next to the existing presets.
DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'projects'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%invoice_frequency%';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE projects DROP CONSTRAINT %I', c); END IF;
END $$;
ALTER TABLE projects ADD CONSTRAINT projects_invoice_frequency_check CHECK (
  invoice_frequency IS NULL
  OR invoice_frequency IN ('week','two_weeks','month','quarter','half_year','year')
  OR invoice_frequency ~ '^[1-9][0-9]{0,2}_(day|week|month)$'
);
