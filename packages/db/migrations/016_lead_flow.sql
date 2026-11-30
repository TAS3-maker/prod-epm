-- Round 15: lead approval and pipeline stages, global lead fields, editable industry / service / lost-reason lists,
-- tax registration on clients, and services, contracts (NDA, MSA) and an onboarding checklist on each project.

-- ---------- editable lists ----------
CREATE TABLE industries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL, active boolean NOT NULL DEFAULT true, UNIQUE (tenant_id, name)
);
CREATE TABLE services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL, active boolean NOT NULL DEFAULT true, UNIQUE (tenant_id, name)
);
CREATE TABLE lost_reasons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL, active boolean NOT NULL DEFAULT true, UNIQUE (tenant_id, name)
);
INSERT INTO industries (tenant_id, name) SELECT t.id, n FROM tenants t,
  unnest(ARRAY['Retail and e-commerce','Hospitality','Manufacturing','Technology','Healthcare','Professional services','Real estate','Education']) n ON CONFLICT DO NOTHING;
INSERT INTO services (tenant_id, name) SELECT t.id, n FROM tenants t,
  unnest(ARRAY['Website','Mobile app','SEO','Paid ads','Branding','Maintenance','Custom software']) n ON CONFLICT DO NOTHING;
INSERT INTO lost_reasons (tenant_id, name) SELECT t.id, n FROM tenants t,
  unnest(ARRAY['Price too high','Chose a competitor','No budget','No response','Timing','Not a fit']) n ON CONFLICT DO NOTHING;

-- ---------- leads ----------
-- Every new lead waits in Pending approval until the Sales TL approves it (it becomes New) or rejects it with a comment.
-- Qualified, Proposal sent and Negotiation are set by hand; calls still move a lead to Contacted, Follow-up and Converted.
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_status_check;
ALTER TABLE leads ADD CONSTRAINT leads_status_check CHECK (status IN
  ('pending_approval','rejected','new','contacted','follow_up','qualified','proposal_sent','negotiation','converted','lost','onboarded'));
ALTER TABLE leads
  ADD COLUMN direction text NOT NULL DEFAULT 'inbound' CHECK (direction IN ('inbound','outbound')),
  ADD COLUMN source_id uuid REFERENCES project_sources(id) ON DELETE SET NULL,
  ADD COLUMN source_detail text NOT NULL DEFAULT '',      -- campaign, job post or who referred them
  ADD COLUMN external_ref text NOT NULL DEFAULT '',       -- ID or profile link on the platform it came from
  ADD COLUMN website text NOT NULL DEFAULT '',
  ADD COLUMN industry_id uuid REFERENCES industries(id) ON DELETE SET NULL,
  ADD COLUMN service_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN budget_currency text NOT NULL DEFAULT '',    -- currency of estimated_value_minor; '' = the company currency
  ADD COLUMN priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
  ADD COLUMN consent boolean NOT NULL DEFAULT false,      -- consent to contact (GDPR)
  ADD COLUMN consent_at timestamptz,
  ADD COLUMN lost_reason_id uuid REFERENCES lost_reasons(id) ON DELETE SET NULL,
  ADD COLUMN lost_note text NOT NULL DEFAULT '',
  ADD COLUMN lost_at timestamptz,
  ADD COLUMN reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,   -- who approved or rejected it
  ADD COLUMN reviewed_at timestamptz,
  ADD COLUMN rejection_comment text NOT NULL DEFAULT '';
-- Leads that already exist were never reviewed; they keep their status. Their free-text source is matched to the list.
UPDATE leads l SET source_id = s.id FROM project_sources s WHERE s.tenant_id = l.tenant_id AND lower(s.name) = lower(l.source) AND l.source_id IS NULL;
CREATE INDEX ON leads(tenant_id, lower(email)) WHERE email <> '';
CREATE INDEX ON leads(tenant_id, lower(company)) WHERE company <> '';

-- ---------- clients ----------
ALTER TABLE clients ADD COLUMN tax_not_registered boolean NOT NULL DEFAULT false;

-- ---------- projects ----------
-- Contracts and onboarding belong to each project: one client can sign a new SOW, NDA or MSA per piece of work.
ALTER TABLE projects
  ADD COLUMN service_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN nda_status text NOT NULL DEFAULT 'not_needed' CHECK (nda_status IN ('not_needed','to_send','sent','signed')),
  ADD COLUMN nda_signed_on date,
  ADD COLUMN msa_status text NOT NULL DEFAULT 'not_needed' CHECK (msa_status IN ('not_needed','to_send','sent','signed')),
  ADD COLUMN msa_signed_on date,
  ADD COLUMN onboarding jsonb NOT NULL DEFAULT '{}';      -- ticked checklist items, e.g. {"payment": true, "kickoff": true}

-- ---------- permission: approve new leads ----------
UPDATE roles SET permissions = array_append(permissions, 'leads.approve')
WHERE key IN ('admin', 'sales_tl') AND NOT ('leads.approve' = ANY(permissions));

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['industries','services','lost_reasons'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eszy_app') THEN EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO eszy_app', t); END IF;
  END LOOP;
END $$;
