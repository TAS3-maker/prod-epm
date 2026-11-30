-- Round 15: project set-up as in the Lead to Payment guide.
-- Billing terms: Hourly, Fixed price (milestones) or Retainer; a currency per project; Direct client or a marketplace;
-- invoices created automatically or by the billing manager; an overall cap on the hours the client pays for.
-- Employee hour authorization: how much employees can log each week or month, shared or per employee.
-- Clients get a legal name and default payment terms.

-- ---------- projects ----------
ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_type_check;
ALTER TABLE projects ADD CONSTRAINT projects_type_check CHECK (type IN ('hourly','fixed','retainer'));
ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_check;
ALTER TABLE projects ADD CONSTRAINT projects_check CHECK (
  (type = 'hourly' AND billing_type IS NOT NULL) OR (type = 'fixed' AND fixed_option IS NOT NULL) OR type = 'retainer');
ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_status_check;
ALTER TABLE projects ADD CONSTRAINT projects_status_check CHECK (status IN ('active','awaiting_payment','paused','ended'));

ALTER TABLE projects
  ADD COLUMN currency char(3),                                         -- null = the company currency
  ADD COLUMN billing_channel text NOT NULL DEFAULT 'direct' CHECK (billing_channel IN ('direct','marketplace')),
  ADD COLUMN marketplace text NOT NULL DEFAULT '',                     -- e.g. Upwork, Fiverr
  ADD COLUMN contract_ref text NOT NULL DEFAULT '',                    -- the marketplace contract ID
  ADD COLUMN invoice_mode text NOT NULL DEFAULT 'auto' CHECK (invoice_mode IN ('auto','manual')),
  ADD COLUMN client_cap_minutes int CHECK (client_cap_minutes IS NULL OR client_cap_minutes > 0),  -- hourly: most hours the client pays for in total
  ADD COLUMN time_tracking boolean NOT NULL DEFAULT true,               -- off: hidden from employees' sheets
  ADD COLUMN auth_scope text NOT NULL DEFAULT 'shared' CHECK (auth_scope IN ('shared','per_employee')),
  ADD COLUMN internal_tag text NOT NULL DEFAULT '',                    -- internal work: In-House, Product-Lab…
  ADD COLUMN retainer_kind text CHECK (retainer_kind IN ('hours','flat')),
  ADD COLUMN retainer_minutes int CHECK (retainer_minutes IS NULL OR retainer_minutes > 0);   -- hourly retainer: hours each period
-- Existing projects keep billing as they are, in the company currency.
UPDATE projects p SET currency = upper(coalesce(s.data #>> '{locale,currency}', 'USD'))
FROM company_settings s WHERE s.tenant_id = p.tenant_id AND p.currency IS NULL;
UPDATE projects SET currency = 'USD' WHERE currency IS NULL;
UPDATE projects SET internal_tag = 'In-House' WHERE is_internal AND system_kind IS NULL AND internal_tag = '';

-- ---------- clients ----------
ALTER TABLE clients
  ADD COLUMN legal_name text NOT NULL DEFAULT '',
  ADD COLUMN due_days int CHECK (due_days IS NULL OR due_days BETWEEN 0 AND 365);

-- ---------- invoices ----------
ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_kind_check;
ALTER TABLE invoices ADD CONSTRAINT invoices_kind_check CHECK (kind IN ('fixed','prepaid','postpaid','extra','manual','retainer'));
