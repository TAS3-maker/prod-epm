-- When a lead is won, the deal winner (leads.converter_id) and the client's account manager (who does the billing) are picked.
-- The client keeps its account manager, so the next won lead from that client starts with the same person.
ALTER TABLE clients ADD COLUMN account_manager_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE leads ADD COLUMN account_manager_id uuid REFERENCES users(id) ON DELETE SET NULL;
