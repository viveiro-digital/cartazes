import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { normalizeTitle } from '@cartazes/normalize';
import { ulid } from 'ulid';
import type { z } from 'zod';
import { imageType, posterSchema } from './input.ts';
import { restricted } from './publication.ts';

export interface PosterRow {
  id: string;
  title: string;
  year: number | null;
  editorial_status: string;
  image_status: string;
  image_error: string | null;
  image_kind: string;
  awaiting: number;
  publication_blocked: number;
}

export async function listPosters(db: D1Database) {
  const result = await db.prepare(`
    SELECT p.id, f.title, f.year, p.editorial_status, r.image_status, r.image_error,
           (q.poster_id IS NOT NULL) AS awaiting, ${restricted} AS publication_blocked,
           CASE WHEN r.upload_key IS NOT NULL THEN 'file' ELSE 'link' END AS image_kind
    FROM posters p
    JOIN films f ON f.id = p.film_id
    JOIN reproductions r ON r.poster_id = p.id AND r.is_displayed = 1
    LEFT JOIN publication_queue q ON q.poster_id = p.id
    ORDER BY p.created_at DESC, p.id DESC
  `).all<PosterRow>();
  return result.results;
}

export async function savePoster(db: D1Database, masters: R2Bucket, id: string,
  input: z.infer<typeof posterSchema>, design: string, staged?: ArrayBuffer) {
  const exists = () => db.prepare('SELECT id FROM posters WHERE id = ?').bind(id).first();
  if (await exists()) return;

  const filmId = ulid();
  const reproductionId = ulid();
  const publicId = Array.from(crypto.getRandomValues(new Uint8Array(7)),
    value => '0123456789abcdefghjkmnpqrstvwxyz'[value & 31]).join('');
  const bytes = staged ?? await input.image_file?.arrayBuffer();
  const mime = bytes && imageType(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 12)));
  if (bytes && !mime) return 'Escolha uma imagem JPEG, PNG, TIFF ou WebP válida.';
  const uploadKey = bytes ? `uploads/${reproductionId}` : null;

  try {
    if (uploadKey && bytes && mime) {
      await masters.put(uploadKey, bytes, { httpMetadata: { contentType: mime } });
    }
    await db.batch([
      db.prepare(`INSERT INTO films (id, public_id, title, title_normalized, year, directors)
        VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(filmId, publicId, input.title, normalizeTitle(input.title), input.year, JSON.stringify(input.directors)),
      db.prepare(`INSERT INTO posters (id, film_id, caption, alt_text, design, editorial_status, is_test)
        VALUES (?, ?, ?, ?, ?, 'published', 1)`).bind(id, filmId, input.caption, input.alt_text, design),
      db.prepare(`INSERT INTO reproductions (id, poster_id, image_status, upload_key, input_url)
        VALUES (?, ?, 'pending', ?, ?)`).bind(reproductionId, id, uploadKey, input.image_url || null),
      db.prepare(`INSERT INTO sources (id, poster_id, kind, name, url, uses)
        VALUES (?, ?, 'other', ?, ?, '["identification"]')`).bind(ulid(), id, input.source_name, input.source_url || null),
      db.prepare(`INSERT INTO sources (id, reproduction_id, kind, name, url, uses)
        VALUES (?, ?, 'other', ?, ?, '["reproduction"]')`)
        .bind(ulid(), reproductionId, input.image_url ? 'Procedência não identificada' : input.image_source_name,
          input.image_url || input.image_source_url || null),
    ]);
  } catch (error) {
    // Either write can succeed before its response fails. Keep any object referenced by the winning row.
    const saved = await db.prepare('SELECT upload_key FROM reproductions WHERE poster_id = ? AND is_displayed = 1')
      .bind(id).first<{ upload_key: string | null }>();
    if (uploadKey && saved?.upload_key !== uploadKey) await masters.delete(uploadKey);
    if (!saved) throw error;
  }
}

export function readPosterDesign(db: D1Database, id: string) {
  return db.prepare(`SELECT p.id, f.title, p.design FROM posters p JOIN films f ON f.id = p.film_id
    WHERE p.id = ?`).bind(id).first<{ id: string; title: string; design: string }>();
}

export async function listDesignNotes(db: D1Database) {
  const result = await db.prepare(`SELECT p.id, f.title, note.key AS field, note.value AS note
    FROM posters p JOIN films f ON f.id = p.film_id
    JOIN json_each(p.design, '$.manual_notes') note
    WHERE note.type = 'text'
    ORDER BY f.title_normalized, p.id, note.key`).all<{ id: string; title: string; field: string; note: string }>();
  return result.results;
}

export async function updatePosterDesign(db: D1Database, id: string, previous: string, patch: string) {
  // json_patch removes null keys but leaves an empty manual_notes object behind.
  return db.prepare(`UPDATE posters SET design = CASE
      WHEN json_extract(json_patch(design, ?1), '$.manual_notes') = '{}' THEN json_remove(json_patch(design, ?1), '$.manual_notes')
      ELSE json_patch(design, ?1) END
    WHERE id = ?2 AND design = ?3 RETURNING id`).bind(patch, id, previous).first();
}
