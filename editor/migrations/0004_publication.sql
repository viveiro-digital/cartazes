ALTER TABLE reproductions ADD COLUMN image_error TEXT;

CREATE TABLE publication_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  published_at TEXT NOT NULL,
  digest TEXT NOT NULL
);

CREATE TABLE publication_queue (
  poster_id TEXT PRIMARY KEY,
  revision TEXT NOT NULL
);
INSERT INTO publication_queue SELECT id, lower(hex(randomblob(16))) FROM posters;

CREATE TRIGGER publication_posters_insert AFTER INSERT ON posters
BEGIN
  INSERT INTO publication_queue SELECT NEW.id, lower(hex(randomblob(16))) WHERE NEW.id IS NOT NULL
  ON CONFLICT (poster_id) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER publication_posters_update AFTER UPDATE ON posters
BEGIN
  INSERT INTO publication_queue SELECT NEW.id, lower(hex(randomblob(16))) WHERE NEW.id IS NOT NULL
  ON CONFLICT (poster_id) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER publication_posters_delete AFTER DELETE ON posters
BEGIN
  INSERT INTO publication_queue SELECT OLD.id, lower(hex(randomblob(16))) WHERE OLD.id IS NOT NULL
  ON CONFLICT (poster_id) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER publication_films_update AFTER UPDATE ON films
BEGIN
  INSERT INTO publication_queue SELECT id, lower(hex(randomblob(16))) FROM posters WHERE film_id = NEW.id
  ON CONFLICT (poster_id) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER publication_reproductions_insert AFTER INSERT ON reproductions
BEGIN
  INSERT INTO publication_queue SELECT NEW.poster_id, lower(hex(randomblob(16))) WHERE NEW.poster_id IS NOT NULL
  ON CONFLICT (poster_id) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER publication_reproductions_update AFTER UPDATE ON reproductions
BEGIN
  INSERT INTO publication_queue SELECT NEW.poster_id, lower(hex(randomblob(16))) WHERE NEW.poster_id IS NOT NULL
  ON CONFLICT (poster_id) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER publication_reproductions_delete AFTER DELETE ON reproductions
BEGIN
  INSERT INTO publication_queue SELECT OLD.poster_id, lower(hex(randomblob(16))) WHERE OLD.poster_id IS NOT NULL
  ON CONFLICT (poster_id) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER publication_sources_insert AFTER INSERT ON sources
BEGIN
  INSERT INTO publication_queue SELECT coalesce(NEW.poster_id, (SELECT poster_id FROM reproductions WHERE id = NEW.reproduction_id)), lower(hex(randomblob(16))) WHERE coalesce(NEW.poster_id, (SELECT poster_id FROM reproductions WHERE id = NEW.reproduction_id)) IS NOT NULL
  ON CONFLICT (poster_id) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER publication_sources_update AFTER UPDATE ON sources
BEGIN
  INSERT INTO publication_queue SELECT coalesce(NEW.poster_id, (SELECT poster_id FROM reproductions WHERE id = NEW.reproduction_id)), lower(hex(randomblob(16))) WHERE coalesce(NEW.poster_id, (SELECT poster_id FROM reproductions WHERE id = NEW.reproduction_id)) IS NOT NULL
  ON CONFLICT (poster_id) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER publication_sources_delete AFTER DELETE ON sources
BEGIN
  INSERT INTO publication_queue SELECT coalesce(OLD.poster_id, (SELECT poster_id FROM reproductions WHERE id = OLD.reproduction_id)), lower(hex(randomblob(16))) WHERE coalesce(OLD.poster_id, (SELECT poster_id FROM reproductions WHERE id = OLD.reproduction_id)) IS NOT NULL
  ON CONFLICT (poster_id) DO UPDATE SET revision = excluded.revision;
END;
