CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  slug TEXT UNIQUE,
  slug_seed TEXT NOT NULL DEFAULT 'agente',
  name TEXT NOT NULL,
  name_variants TEXT NOT NULL DEFAULT '[]',
  kind TEXT NOT NULL CHECK (kind IN ('person', 'studio')),
  external_ids TEXT NOT NULL DEFAULT '[]'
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
