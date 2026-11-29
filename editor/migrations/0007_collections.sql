CREATE TABLE collections (
  id TEXT PRIMARY KEY NOT NULL,
  public_id TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  poster_ids TEXT NOT NULL CHECK (json_valid(poster_ids) AND json_type(poster_ids) = 'array'),
  revision TEXT NOT NULL,
  published_revision TEXT
);

CREATE TRIGGER collections_public_id_insert BEFORE INSERT ON collections
WHEN EXISTS (SELECT 1 FROM films WHERE public_id = NEW.public_id)
BEGIN
  SELECT RAISE(ABORT, 'public_id already in use');
END;

CREATE TRIGGER films_collection_public_id_insert BEFORE INSERT ON films
WHEN EXISTS (SELECT 1 FROM collections WHERE public_id = NEW.public_id)
BEGIN
  SELECT RAISE(ABORT, 'public_id already in use');
END;

CREATE TRIGGER films_collection_public_id_update BEFORE UPDATE OF public_id ON films
WHEN EXISTS (SELECT 1 FROM collections WHERE public_id = NEW.public_id)
BEGIN
  SELECT RAISE(ABORT, 'public_id already in use');
END;
