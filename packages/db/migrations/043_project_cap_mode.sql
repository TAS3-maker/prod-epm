-- A project's cap can be soft (over-cap hours log but are non-billable) or hard (logging is blocked once the cap is hit).
-- Default soft, which matches how hourly and retainer behave today. Fixed-price projects hard-block via their milestone
-- hours today, so keep them hard to preserve current behaviour.
ALTER TABLE projects ADD COLUMN cap_mode text NOT NULL DEFAULT 'soft' CHECK (cap_mode IN ('soft', 'hard'));
UPDATE projects SET cap_mode = 'hard' WHERE type = 'fixed';
