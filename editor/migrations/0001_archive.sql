CREATE TABLE films (
  id TEXT PRIMARY KEY NOT NULL,
  public_id TEXT NOT NULL UNIQUE,
  slug TEXT UNIQUE,
  slug_history TEXT NOT NULL DEFAULT '[]',
  merged_into TEXT REFERENCES films(id),
  title TEXT NOT NULL,
  title_normalized TEXT NOT NULL,
  alt_titles TEXT NOT NULL DEFAULT '[]',
  year INTEGER,
  year_kind TEXT NOT NULL DEFAULT 'unknown' CHECK (year_kind IN ('unknown', 'production', 'release')),
  directors TEXT NOT NULL DEFAULT '[]',
  countries TEXT NOT NULL DEFAULT '[]',
  work_type TEXT,
  runtime_min INTEGER
);

CREATE TABLE posters (
  id TEXT PRIMARY KEY NOT NULL,
  film_id TEXT NOT NULL REFERENCES films(id),
  is_primary INTEGER NOT NULL DEFAULT 1 CHECK (is_primary IN (0, 1)),
  designation TEXT NOT NULL DEFAULT 'release' CHECK (designation IN ('official', 'release')),
  territory TEXT,
  year INTEGER,
  official_evidence TEXT,
  printing TEXT,
  caption TEXT,
  alt_text TEXT,
  rights_statement TEXT NOT NULL DEFAULT 'copyright_not_evaluated',
  rights_holder TEXT,
  design TEXT NOT NULL DEFAULT '{}',
  editorial_status TEXT NOT NULL DEFAULT 'found'
    CHECK (editorial_status IN ('found', 'in_review', 'published', 'archived')),
  is_test INTEGER NOT NULL CHECK (is_test IN (0, 1)),
  withdrawn_at TEXT,
  withdrawal_note TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (editorial_status <> 'published' OR
    (length(trim(coalesce(caption, ''))) > 0 AND length(trim(coalesce(alt_text, ''))) > 0))
);

CREATE UNIQUE INDEX posters_primary ON posters(film_id) WHERE is_primary = 1;

CREATE TABLE reproductions (
  id TEXT PRIMARY KEY NOT NULL,
  poster_id TEXT NOT NULL REFERENCES posters(id),
  is_displayed INTEGER NOT NULL DEFAULT 1 CHECK (is_displayed IN (0, 1)),
  image_status TEXT NOT NULL DEFAULT 'no_file' CHECK (image_status IN ('no_file', 'pending', 'ready', 'error')),
  upload_key TEXT UNIQUE,
  input_url TEXT,
  master TEXT,
  derivatives TEXT NOT NULL DEFAULT '[]',
  physical_dimensions_cm TEXT,
  reproduction_credit TEXT,
  color TEXT NOT NULL DEFAULT '{}',
  CHECK (upload_key IS NULL OR input_url IS NULL)
);

CREATE UNIQUE INDEX reproductions_displayed ON reproductions(poster_id) WHERE is_displayed = 1;
CREATE INDEX reproductions_pending ON reproductions(image_status);

CREATE TABLE sources (
  id TEXT PRIMARY KEY NOT NULL,
  poster_id TEXT REFERENCES posters(id),
  reproduction_id TEXT REFERENCES reproductions(id),
  kind TEXT NOT NULL CHECK (kind IN ('institution_catalog', 'shop_auction', 'film_database', 'personal_collection', 'press', 'other')),
  name TEXT NOT NULL,
  url TEXT,
  identifier TEXT,
  uses TEXT NOT NULL,
  accessed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ((poster_id IS NULL) <> (reproduction_id IS NULL))
);

CREATE INDEX sources_poster ON sources(poster_id);
CREATE INDEX sources_reproduction ON sources(reproduction_id);
