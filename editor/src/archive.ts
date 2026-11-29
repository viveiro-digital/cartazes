import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import type { LookupRecord } from '@cartazes/lookup';
import { normalizeTitle } from '@cartazes/normalize';
import { ulid } from 'ulid';
import type { z } from 'zod';
import { imageType, posterSchema } from './input.ts';
import { restricted } from './publication.ts';
import { existingFilm } from './lookup.ts';

export interface PosterRow {
  title: string;
  year: number | null;
  has_directors: number;
  editorial_status: string;
  image_status: string;
  image_error: string | null;
  image_kind: string;
  awaiting: number;
  publication_blocked: number;
}

export async function listPosters(db: D1Database) {
  const result = await db.prepare(`
    SELECT f.title, f.year, (json_array_length(f.directors) > 0) AS has_directors,
           p.editorial_status, r.image_status, r.image_error,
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
  input: z.infer<typeof posterSchema>, staged?: ArrayBuffer, lookup?: LookupRecord | null) {
  const status = await db.prepare('SELECT editorial_status FROM posters WHERE id = ?')
    .bind(id).first<{ editorial_status: string }>();
  if (status) return { draft: status.editorial_status === 'in_review' };
  const existing = lookup && await existingFilm(db, lookup);
  if (existing) return { existing };

  const filmId = ulid();
  const reproductionId = ulid();
  const publicId = Array.from(crypto.getRandomValues(new Uint8Array(7)),
    value => '0123456789abcdefghjkmnpqrstvwxyz'[value & 31]).join('');
  const bytes = staged ?? await input.image_file?.arrayBuffer();
  const mime = bytes && imageType(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 12)));
  if (bytes && !mime) return 'Escolha uma imagem JPEG, PNG, TIFF ou WebP válida.';
  const uploadKey = bytes ? `uploads/${reproductionId}` : null;
  const draft = input.year === null || !input.directors.length;

  try {
    if (uploadKey && bytes && mime) {
      await masters.put(uploadKey, bytes, { httpMetadata: { contentType: mime } });
    }
    await db.batch([
      db.prepare(`INSERT INTO films (id, public_id, title, title_normalized, year, directors, year_kind, countries, work_type, runtime_min, metadata_origin)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(filmId, publicId, input.title, normalizeTitle(input.title), input.year, JSON.stringify(input.directors),
          input.year !== null && lookup?.year === input.year ? 'production' : 'unknown', JSON.stringify(lookup?.countries ?? []),
          lookup?.work_type ?? null, lookup?.runtime_min ?? null, lookup ? 'ancine' : 'unknown'),
      ...(lookup ? [db.prepare(`INSERT INTO external_ids (id, film_id, source, external_id, snapshot)
        VALUES (?, ?, 'ancine', ?, ?)`).bind(ulid(), filmId, lookup.ids.ancine, JSON.stringify(lookup))] : []),
      db.prepare(`INSERT INTO posters (id, film_id, caption, alt_text, editorial_status, is_test)
        VALUES (?, ?, ?, ?, ?, 1)`).bind(id, filmId, input.caption, input.alt_text, draft ? 'in_review' : 'published'),
      db.prepare(`INSERT INTO reproductions (id, poster_id, image_status, upload_key, input_url)
        VALUES (?, ?, 'pending', ?, ?)`).bind(reproductionId, id, uploadKey, input.image_url || null),
      db.prepare(`INSERT INTO sources (id, poster_id, kind, name, url, uses)
        VALUES (?, ?, 'other', ?, ?, '["identification"]')`).bind(ulid(), id, input.source_name, input.source_url || null),
      db.prepare(`INSERT INTO sources (id, reproduction_id, kind, name, url, uses)
        VALUES (?, ?, 'other', ?, ?, '["reproduction"]')`)
        .bind(ulid(), reproductionId, input.image_url ? 'Procedência não identificada' : input.image_source_name,
          input.image_url || input.image_source_url || null),
      ...(draft ? [db.prepare('DELETE FROM publication_queue WHERE poster_id = ?').bind(id)] : []),
    ]);
  } catch (error) {
    // Either write can succeed before its response fails. Keep any object referenced by the winning row.
    const saved = await db.prepare(`SELECT r.upload_key, p.editorial_status
      FROM reproductions r JOIN posters p ON p.id = r.poster_id WHERE r.poster_id = ? AND r.is_displayed = 1`)
      .bind(id).first<{ upload_key: string | null; editorial_status: string }>();
    if (uploadKey && saved?.upload_key !== uploadKey) await masters.delete(uploadKey);
    if (!saved) {
      const existing = lookup && await existingFilm(db, lookup);
      if (existing) return { existing };
      throw error;
    }
    return { draft: saved.editorial_status === 'in_review' };
  }
  return { draft };
}
