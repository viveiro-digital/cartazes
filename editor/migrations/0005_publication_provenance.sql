ALTER TABLE films ADD COLUMN metadata_origin TEXT NOT NULL DEFAULT 'unknown'
  CHECK (metadata_origin IN ('unknown', 'editorial', 'ancine', 'wikidata', 'tmdb_api'));

ALTER TABLE sources ADD COLUMN provenance TEXT NOT NULL DEFAULT 'unknown'
  CHECK (provenance IN ('unknown', 'editorial', 'tmdb_api'));

INSERT INTO publication_queue
SELECT id, lower(hex(randomblob(16))) FROM posters
WHERE editorial_status = 'published'
ON CONFLICT (poster_id) DO NOTHING;
