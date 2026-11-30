-- Round 17: a source account's own ID on the platform (e.g. the Etsy shop or Upwork agency ID "1046"),
-- shown with its name in the pickers as "ID: 1046 (creative studio 99)".
ALTER TABLE project_accounts ADD COLUMN IF NOT EXISTS account_ref text NOT NULL DEFAULT '';
