CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  slug TEXT UNIQUE,
  slug_seed TEXT NOT NULL DEFAULT 'agente',
  name TEXT NOT NULL,
  name_variants TEXT NOT NULL DEFAULT '[]',
  kind TEXT NOT NULL CHECK (kind IN ('person', 'studio')),
  external_ids TEXT NOT NULL DEFAULT '[]',
  revision TEXT NOT NULL DEFAULT (lower(hex(randomblob(16))))
);

CREATE TABLE credits (
  id TEXT PRIMARY KEY,
  poster_id TEXT NOT NULL REFERENCES posters(id) ON DELETE CASCADE,
  agent_id TEXT REFERENCES agents(id),
  name_as_recorded TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('design', 'illustration', 'photography', 'art_direction', 'printer', 'studio', 'other')),
  attribution_source TEXT NOT NULL,
  certainty TEXT NOT NULL CHECK (certainty IN ('recorded', 'signature_visible', 'attributed')),
  revision TEXT NOT NULL DEFAULT (lower(hex(randomblob(16))))
);
CREATE INDEX credits_by_poster ON credits(poster_id);
CREATE INDEX credits_by_agent ON credits(agent_id);

CREATE TRIGGER publication_credits_insert AFTER INSERT ON credits
BEGIN
  INSERT INTO publication_queue VALUES (NEW.poster_id, lower(hex(randomblob(16))))
  ON CONFLICT (poster_id) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER publication_credits_update AFTER UPDATE ON credits
BEGIN
  INSERT INTO publication_queue VALUES (NEW.poster_id, lower(hex(randomblob(16))))
  ON CONFLICT (poster_id) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER publication_credits_delete AFTER DELETE ON credits
BEGIN
  INSERT INTO publication_queue VALUES (OLD.poster_id, lower(hex(randomblob(16))))
  ON CONFLICT (poster_id) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER publication_agents_update AFTER UPDATE OF name, name_variants, kind ON agents
BEGIN
  INSERT INTO publication_queue
  SELECT poster_id, lower(hex(randomblob(16))) FROM credits WHERE agent_id = NEW.id GROUP BY poster_id
  ON CONFLICT (poster_id) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER films_agent_public_id_insert BEFORE INSERT ON films
WHEN EXISTS (SELECT 1 FROM agents WHERE public_id = NEW.public_id)
BEGIN
  SELECT RAISE(ABORT, 'public_id already in use');
END;

CREATE TRIGGER films_agent_public_id_update BEFORE UPDATE OF public_id ON films
WHEN EXISTS (SELECT 1 FROM agents WHERE public_id = NEW.public_id)
BEGIN
  SELECT RAISE(ABORT, 'public_id already in use');
END;

CREATE TRIGGER collections_agent_public_id_insert BEFORE INSERT ON collections
WHEN EXISTS (SELECT 1 FROM agents WHERE public_id = NEW.public_id)
BEGIN
  SELECT RAISE(ABORT, 'public_id already in use');
END;

CREATE TRIGGER collections_agent_public_id_update BEFORE UPDATE OF public_id ON collections
WHEN EXISTS (SELECT 1 FROM agents WHERE public_id = NEW.public_id)
BEGIN
  SELECT RAISE(ABORT, 'public_id already in use');
END;

CREATE TRIGGER agents_agent_public_id_insert BEFORE INSERT ON agents
WHEN EXISTS (SELECT 1 FROM films WHERE public_id = NEW.public_id) OR EXISTS (SELECT 1 FROM collections WHERE public_id = NEW.public_id)
BEGIN
  SELECT RAISE(ABORT, 'public_id already in use');
END;

CREATE TRIGGER agents_agent_public_id_update BEFORE UPDATE OF public_id ON agents
WHEN EXISTS (SELECT 1 FROM films WHERE public_id = NEW.public_id) OR EXISTS (SELECT 1 FROM collections WHERE public_id = NEW.public_id)
BEGIN
  SELECT RAISE(ABORT, 'public_id already in use');
END;
