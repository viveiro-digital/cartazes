
CREATE TABLE external_ids (
  id TEXT PRIMARY KEY NOT NULL,
  film_id TEXT NOT NULL REFERENCES films(id),
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  linked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (source, external_id)
);
CREATE INDEX external_ids_film ON external_ids(film_id);
CREATE INDEX films_title_year ON films(title_normalized, year);
