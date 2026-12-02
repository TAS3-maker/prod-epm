-- Comments (with @mentions, replies and reactions) on leads too, not just projects and clients.
ALTER TABLE comments ADD COLUMN IF NOT EXISTS lead_id uuid REFERENCES leads(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS comments_lead_idx ON comments (lead_id, created_at DESC);
CREATE INDEX IF NOT EXISTS comments_client_idx ON comments (client_id, created_at DESC);
ALTER TABLE comments DROP CONSTRAINT IF EXISTS comments_check;
ALTER TABLE comments ADD CONSTRAINT comments_check CHECK (project_id IS NOT NULL OR task_id IS NOT NULL OR client_id IS NOT NULL OR lead_id IS NOT NULL);
