-- A person's department now follows their team's. Bring everyone in a team with a department into line once.
UPDATE users u SET department_id = t.department_id
FROM teams t
WHERE t.id = u.team_id AND t.department_id IS NOT NULL AND u.department_id IS DISTINCT FROM t.department_id;
