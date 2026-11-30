ALTER TABLE posters ADD COLUMN updated_at TEXT;
UPDATE posters SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', created_at);

-- Editorial changes and displayed Reproductions already enqueue a revision.
CREATE TRIGGER poster_revision_created AFTER INSERT ON publication_queue
BEGIN
  UPDATE posters SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.poster_id;
END;
CREATE TRIGGER poster_revision_changed AFTER UPDATE OF revision ON publication_queue
BEGIN
  UPDATE posters SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.poster_id;
END;

CREATE TABLE launch_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  origin TEXT NOT NULL,
  launched_at TEXT NOT NULL,
  cleaned INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE published_paths (path TEXT PRIMARY KEY NOT NULL);

-- A cleanup interrupted after recording the launch can be retried. Freeze new test data
-- and prevent a Cartaz already in the cleanup inventory from changing classification.
CREATE TRIGGER launch_posters_insert BEFORE INSERT ON posters
WHEN NEW.is_test = 1 AND EXISTS (SELECT 1 FROM launch_state)
BEGIN SELECT RAISE(ABORT, 'O Acervo já foi lançado.'); END;
CREATE TRIGGER launch_posters_update BEFORE UPDATE OF is_test ON posters
WHEN OLD.is_test <> NEW.is_test AND EXISTS (SELECT 1 FROM launch_state)
BEGIN SELECT RAISE(ABORT, 'O Acervo já foi lançado.'); END;
CREATE TRIGGER launch_collections_insert BEFORE INSERT ON collections
WHEN NEW.is_test = 1 AND EXISTS (SELECT 1 FROM launch_state)
BEGIN SELECT RAISE(ABORT, 'O Acervo já foi lançado.'); END;
CREATE TRIGGER launch_collections_update BEFORE UPDATE OF is_test ON collections
WHEN OLD.is_test <> NEW.is_test AND EXISTS (SELECT 1 FROM launch_state)
BEGIN SELECT RAISE(ABORT, 'O Acervo já foi lançado.'); END;
