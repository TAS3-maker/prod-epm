-- Account manager can be set per project (not just per client). The level is chosen on the Account Manager role
-- (permission 'clients.am_per_project'); when it's on, the project form asks for the account manager and stores it here.
ALTER TABLE projects ADD COLUMN account_manager_id uuid REFERENCES users(id) ON DELETE SET NULL;
