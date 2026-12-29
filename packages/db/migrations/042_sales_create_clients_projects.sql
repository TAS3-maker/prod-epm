-- Salespeople can now create clients and projects (they already see the projects they bring in, as the salesperson on them).
-- Grant the two permissions to every existing Salesperson role that doesn't already have them.
UPDATE roles
SET permissions = (
  SELECT array_agg(DISTINCT p)
  FROM unnest(permissions || ARRAY['clients.manage', 'projects.manage']) AS p
)
WHERE key = 'sales'
  AND NOT (permissions @> ARRAY['clients.manage', 'projects.manage']);
