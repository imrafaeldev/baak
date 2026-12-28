ALTER TABLE journal ADD COLUMN batch_id TEXT;
CREATE INDEX IF NOT EXISTS journal_by_object ON journal(project, item_id, at, seq);
