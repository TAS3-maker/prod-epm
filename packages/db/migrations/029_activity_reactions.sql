-- Emoji reactions on anything in an activity feed that isn't a comment: a submitted sheet, an approval, a change, a call.
-- "target" is the feed item's id (e.g. "<sheet id>:s" for a submitted sheet).
CREATE TABLE IF NOT EXISTS activity_reactions (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  target text NOT NULL CHECK (char_length(target) <= 80),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji text NOT NULL CHECK (char_length(emoji) <= 16),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, target, user_id, emoji)
);
CREATE INDEX IF NOT EXISTS activity_reactions_target_idx ON activity_reactions (target);
ALTER TABLE activity_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_reactions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON activity_reactions USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eszy_app') THEN GRANT SELECT, INSERT, DELETE ON activity_reactions TO eszy_app; END IF; END $$;
