ALTER TABLE collections ADD COLUMN unpublished_at TEXT;
ALTER TABLE collections ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1));
