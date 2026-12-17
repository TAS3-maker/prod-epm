-- The Inbox also has mentions written outside comments: task details, project descriptions and notes, lead notes, calls.
-- Such an item has no comment; it keeps where it was written, by whom, and the part of the text that names the person.
ALTER TABLE inbox_items ALTER COLUMN comment_id DROP NOT NULL;
ALTER TABLE inbox_items
  ADD COLUMN source text,
  ADD COLUMN body text,
  ADD COLUMN created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN project_id uuid REFERENCES projects(id) ON DELETE CASCADE,
  ADD COLUMN task_id uuid REFERENCES tasks(id) ON DELETE CASCADE,
  ADD COLUMN client_id uuid REFERENCES clients(id) ON DELETE CASCADE,
  ADD COLUMN lead_id uuid REFERENCES leads(id) ON DELETE CASCADE,
  ADD CONSTRAINT inbox_items_from CHECK (comment_id IS NOT NULL OR (source IS NOT NULL AND num_nonnulls(project_id, client_id, lead_id) = 1));
