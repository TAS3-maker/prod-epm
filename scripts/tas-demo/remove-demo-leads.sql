-- Takes out the demo leads added by seed-demo-leads.sql (and their calls and comments). Real leads aren't touched.
-- Run on the server:  docker compose exec -T postgres psql -U eszy_owner -d eszy -v slug=techarchsoftwares < scripts/tas-demo/remove-demo-leads.sql
\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('app.tenant_id', coalesce((SELECT id::text FROM tenants WHERE slug = :'slug'), ''), true) IS NOT NULL AS ok \gset
DELETE FROM leads WHERE tenant_id = nullif(current_setting('app.tenant_id'), '')::uuid AND external_ref = 'demo-seed' AND client_id IS NULL AND project_id IS NULL;
SELECT count(*) AS demo_leads_left FROM leads WHERE tenant_id = nullif(current_setting('app.tenant_id'), '')::uuid AND external_ref = 'demo-seed';
COMMIT;
