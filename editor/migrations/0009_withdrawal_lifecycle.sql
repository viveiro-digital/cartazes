ALTER TABLE posters ADD COLUMN withdrawal_published_at TEXT;
ALTER TABLE posters ADD COLUMN master_erase_committed_at TEXT;
ALTER TABLE posters ADD COLUMN master_erased_at TEXT;

-- Earlier exports displayed the request date, the only date stored for those notices.
UPDATE posters SET withdrawal_published_at = date(withdrawn_at)
  WHERE withdrawn_at IS NOT NULL AND id NOT IN (SELECT poster_id FROM publication_queue);

-- Requests recorded before the confirmation step must be confirmed again.
UPDATE posters SET erase_master = 0 WHERE erase_master = 1;

-- Operational acknowledgments must not create a new editorial revision.
DROP TRIGGER publication_posters_update;
CREATE TRIGGER publication_posters_update AFTER UPDATE OF
  film_id, is_primary, designation, territory, year, official_evidence, printing,
  caption, alt_text, rights_statement, rights_holder, design, editorial_status,
  is_test, withdrawn_at, withdrawal_note, created_at, erase_master ON posters
BEGIN
  INSERT INTO publication_queue SELECT NEW.id, lower(hex(randomblob(16))) WHERE NEW.id IS NOT NULL
  ON CONFLICT (poster_id) DO UPDATE SET revision = excluded.revision;
END;
