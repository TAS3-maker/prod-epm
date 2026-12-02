-- Dashboard widgets each have their own permission, so a role decides which ones its people see.
UPDATE roles SET permissions = (SELECT array_agg(DISTINCT p) FROM unnest(permissions || ARRAY[
  'dashboard.revenue','dashboard.projects','dashboard.clients','dashboard.leads','dashboard.people']) p)
WHERE key = 'admin';
UPDATE roles SET permissions = (SELECT array_agg(DISTINCT p) FROM unnest(permissions || ARRAY['dashboard.revenue','dashboard.projects','dashboard.clients']) p)
WHERE key = 'billing_manager';
UPDATE roles SET permissions = (SELECT array_agg(DISTINCT p) FROM unnest(permissions || ARRAY['dashboard.leads','dashboard.clients','dashboard.projects']) p)
WHERE key = 'sales_tl';
UPDATE roles SET permissions = (SELECT array_agg(DISTINCT p) FROM unnest(permissions || ARRAY['dashboard.projects','dashboard.clients']) p)
WHERE key = 'project_manager';
UPDATE roles SET permissions = (SELECT array_agg(DISTINCT p) FROM unnest(permissions || ARRAY['dashboard.people']) p)
WHERE key = 'hr';

-- Payment methods are a company list (Masters), not a fixed set.
CREATE TABLE IF NOT EXISTS payment_methods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL, active boolean NOT NULL DEFAULT true, UNIQUE (tenant_id, name)
);
INSERT INTO payment_methods (tenant_id, name) SELECT t.id, n FROM tenants t,
  unnest(ARRAY['Bank transfer','UPI','Card','PayPal','Upwork','Wise','Stripe','Cash','Cheque','Other']) n ON CONFLICT DO NOTHING;
DO $$ BEGIN
  ALTER TABLE payment_methods ENABLE ROW LEVEL SECURITY;
  ALTER TABLE payment_methods FORCE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation ON payment_methods USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eszy_app') THEN GRANT SELECT, INSERT, UPDATE, DELETE ON payment_methods TO eszy_app; END IF;
END $$;

-- Per-invoice discount, tax choice and signature.
-- subtotal_minor stays the taxable amount (after the discount), so revenue reports need no change.
ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS discount_minor bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_label text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS tax_mode text NOT NULL DEFAULT 'company' CHECK (tax_mode IN ('company','none','custom')),
  ADD COLUMN IF NOT EXISTS show_signature boolean;
