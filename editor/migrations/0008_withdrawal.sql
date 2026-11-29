ALTER TABLE posters ADD COLUMN erase_master INTEGER NOT NULL DEFAULT 0 CHECK (erase_master IN (0, 1));

CREATE TABLE reproduction_objects (
  poster_id TEXT NOT NULL REFERENCES posters(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('derivative', 'master', 'upload')),
  path TEXT NOT NULL,
  PRIMARY KEY (poster_id, kind, path)
);
CREATE INDEX reproduction_objects_path ON reproduction_objects(kind, path);

CREATE VIEW current_reproduction_objects AS
  SELECT r.id, r.poster_id, 'derivative' AS kind, json_extract(value, '$.path') AS path
    FROM reproductions r, json_each(r.derivatives) WHERE json_extract(value, '$.path') IS NOT NULL
  UNION ALL
  SELECT id, poster_id, 'master', json_extract(master, '$.sha256') || '.' || json_extract(master, '$.format')
    FROM reproductions WHERE master IS NOT NULL
  UNION ALL
  SELECT id, poster_id, 'upload', upload_key FROM reproductions WHERE upload_key IS NOT NULL;

INSERT OR IGNORE INTO reproduction_objects SELECT poster_id, kind, path FROM current_reproduction_objects;

-- Keep ownership even when a newer manifest replaces these objects.
CREATE TRIGGER record_reproduction_objects AFTER UPDATE OF master, derivatives, upload_key, poster_id ON reproductions
BEGIN
  INSERT OR IGNORE INTO reproduction_objects
    SELECT poster_id, kind, path FROM current_reproduction_objects WHERE id = NEW.id;
END;

CREATE TRIGGER record_new_reproduction_objects AFTER INSERT ON reproductions
BEGIN
  INSERT OR IGNORE INTO reproduction_objects
    SELECT poster_id, kind, path FROM current_reproduction_objects WHERE id = NEW.id;
END;
