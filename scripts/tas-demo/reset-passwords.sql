-- Sets every person's password in one company to Admin@123, except the company's owner.
-- Run on the server:  docker compose exec -T postgres psql -U eszy_owner -d eszy -v slug=techarchsoftwares < scripts/tas-demo/reset-passwords.sql
\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('app.tenant_id', coalesce((SELECT id::text FROM tenants WHERE slug = :'slug'), ''), true) IS NOT NULL AS ok \gset
DO $$ BEGIN IF current_setting('app.tenant_id', true) IS NULL OR current_setting('app.tenant_id', true) = '' THEN RAISE EXCEPTION 'No company with that slug'; END IF; END $$;
-- The bcrypt hash of Admin@123 (cost 11, as the app uses).
UPDATE users SET password_hash = '$2b$11$sPuWlE.G8GPYBJVSQRONaed6ZVRCmLFqwia/dd542Z/DC7j3JshBe'
 WHERE tenant_id = current_setting('app.tenant_id')::uuid AND NOT is_owner;
-- Signed-in sessions stay signed in; they just use the new password next time.
SELECT count(*) FILTER (WHERE NOT is_owner) AS passwords_changed, string_agg(name, ', ') FILTER (WHERE is_owner) AS kept_owner
  FROM users WHERE tenant_id = current_setting('app.tenant_id')::uuid;
COMMIT;
