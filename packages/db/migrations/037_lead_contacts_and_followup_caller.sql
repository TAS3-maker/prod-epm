-- Phone numbers and emails on leads are for sales: everyone else sees the lead without them. The person who brought a
-- lead and its caller always see them. Changed for a role under Roles and permissions.
UPDATE roles SET permissions = array_append(permissions, 'leads.contacts')
WHERE key IN ('admin', 'sales_tl', 'sales') AND NOT ('leads.contacts' = ANY(permissions));

-- Who makes the next call, picked when a call is logged.
ALTER TABLE lead_calls ADD COLUMN next_caller_id uuid REFERENCES users(id) ON DELETE SET NULL;
