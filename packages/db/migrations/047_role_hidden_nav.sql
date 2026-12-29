-- Per-role menu visibility: which sidebar items a role hides (by route). Empty = show everything the role's
-- permissions already allow. Managed from Roles & Permissions, so no role visibility is hardcoded in the app.
ALTER TABLE roles ADD COLUMN IF NOT EXISTS hidden_nav text[] NOT NULL DEFAULT '{}';
