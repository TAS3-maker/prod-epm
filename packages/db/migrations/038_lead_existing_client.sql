-- A lead is for a new client (made once it's won) or for one the company already has, picked when the lead is added.
ALTER TABLE leads ADD COLUMN existing_client boolean NOT NULL DEFAULT false;
