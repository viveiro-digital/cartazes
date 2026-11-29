ALTER TABLE reproductions ADD COLUMN upload_cleared_at TEXT;

-- A confirmação da limpeza no R2 não reabre a fila editorial.
DROP TRIGGER publication_reproductions_update;
CREATE TRIGGER publication_reproductions_update AFTER UPDATE OF
  id, poster_id, is_displayed, image_status, upload_key, input_url, master, derivatives,
  physical_dimensions_cm, reproduction_credit, color, image_error ON reproductions
BEGIN
  INSERT INTO publication_queue SELECT NEW.poster_id, lower(hex(randomblob(16))) WHERE NEW.poster_id IS NOT NULL
  ON CONFLICT (poster_id) DO UPDATE SET revision = excluded.revision;
END;
