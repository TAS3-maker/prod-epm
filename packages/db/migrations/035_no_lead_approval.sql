-- New leads no longer wait for approval: they start in New and can be worked on straight away.
-- Leads still waiting move to New. Rejected leads stay as they are, with their comment.
UPDATE leads SET status = 'new', updated_at = now() WHERE status = 'pending_approval';

-- The permission to approve leads is gone from roles and from people's own access.
UPDATE roles SET permissions = array_remove(permissions, 'leads.approve') WHERE 'leads.approve' = ANY(permissions);
UPDATE users SET permission_overrides = permission_overrides - 'lead_approval' WHERE permission_overrides ? 'lead_approval';
