ALTER TABLE reproductions ADD COLUMN discarded INTEGER NOT NULL DEFAULT 0 CHECK (discarded IN (0, 1));
CREATE INDEX reproductions_discarded_upload ON reproductions(poster_id)
  WHERE discarded = 1 AND upload_key IS NOT NULL AND upload_cleared_at IS NULL;

-- Recover only unused replacements left behind by the earlier editor.
UPDATE reproductions SET discarded = 1, image_status = 'error', image_error = 'Substituída por outra imagem.'
  WHERE is_displayed = 0 AND replacement = 0 AND image_status IN ('pending', 'error') AND master IS NULL;
