ALTER TABLE collections ADD COLUMN ever_published INTEGER NOT NULL DEFAULT 0 CHECK (ever_published IN (0, 1));
ALTER TABLE collections ADD COLUMN unpublish_published_at TEXT;

-- Before visibility changes were supported, every completed Collection revision was public.
UPDATE collections SET ever_published = 1 WHERE published_revision IS NOT NULL AND unpublished_at IS NULL;
