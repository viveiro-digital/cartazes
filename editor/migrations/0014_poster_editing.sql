ALTER TABLE sources ADD COLUMN superseded_at TEXT;
CREATE INDEX sources_url ON sources(url) WHERE url IS NOT NULL;

ALTER TABLE reproductions ADD COLUMN replacement INTEGER NOT NULL DEFAULT 0 CHECK (replacement IN (0, 1));
CREATE UNIQUE INDEX reproductions_replacement ON reproductions(poster_id) WHERE replacement = 1;

-- Keep the previous Reprodução and its inventory available for Retirada.
CREATE TRIGGER display_ready_replacement AFTER UPDATE OF image_status ON reproductions
WHEN OLD.replacement = 1 AND NEW.image_status = 'ready'
  AND EXISTS (SELECT 1 FROM posters WHERE id = NEW.poster_id AND withdrawn_at IS NULL)
BEGIN
  UPDATE reproductions SET is_displayed = 0 WHERE poster_id = NEW.poster_id AND is_displayed = 1;
  UPDATE reproductions SET is_displayed = 1, replacement = 0 WHERE id = NEW.id;
END;

ALTER TABLE posters ADD COLUMN public_id TEXT;
CREATE UNIQUE INDEX posters_public_id ON posters(public_id) WHERE public_id IS NOT NULL;

CREATE TRIGGER posters_public_id_insert BEFORE INSERT ON posters
WHEN NEW.public_id IS NOT NULL AND (
  EXISTS (SELECT 1 FROM films WHERE public_id = NEW.public_id)
  OR EXISTS (SELECT 1 FROM collections WHERE public_id = NEW.public_id)
  OR EXISTS (SELECT 1 FROM agents WHERE public_id = NEW.public_id))
BEGIN
  SELECT RAISE(ABORT, 'public_id already in use');
END;

CREATE TRIGGER films_poster_public_id_insert BEFORE INSERT ON films
WHEN EXISTS (SELECT 1 FROM posters WHERE public_id = NEW.public_id)
BEGIN
  SELECT RAISE(ABORT, 'public_id already in use');
END;

CREATE TRIGGER films_poster_public_id_update BEFORE UPDATE OF public_id ON films
WHEN EXISTS (SELECT 1 FROM posters WHERE public_id = NEW.public_id)
BEGIN
  SELECT RAISE(ABORT, 'public_id already in use');
END;

CREATE TRIGGER collections_poster_public_id_insert BEFORE INSERT ON collections
WHEN EXISTS (SELECT 1 FROM posters WHERE public_id = NEW.public_id)
BEGIN
  SELECT RAISE(ABORT, 'public_id already in use');
END;

CREATE TRIGGER collections_poster_public_id_update BEFORE UPDATE OF public_id ON collections
WHEN EXISTS (SELECT 1 FROM posters WHERE public_id = NEW.public_id)
BEGIN
  SELECT RAISE(ABORT, 'public_id already in use');
END;

CREATE TRIGGER agents_poster_public_id_insert BEFORE INSERT ON agents
WHEN EXISTS (SELECT 1 FROM posters WHERE public_id = NEW.public_id)
BEGIN
  SELECT RAISE(ABORT, 'public_id already in use');
END;

CREATE TRIGGER agents_poster_public_id_update BEFORE UPDATE OF public_id ON agents
WHEN EXISTS (SELECT 1 FROM posters WHERE public_id = NEW.public_id)
BEGIN
  SELECT RAISE(ABORT, 'public_id already in use');
END;
