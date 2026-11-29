import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { tmdbImageOrigin } from '@cartazes/lookup';
import type { LookupRecord } from '@cartazes/lookup';
import { normalizeTitle } from '@cartazes/normalize';
import { defaultRightsStatement } from '@cartazes/publication/rights';
import type { ReproductionColor } from '@cartazes/publication';
import { ulid } from 'ulid';
import type { z } from 'zod';
import { imageType, posterSchema } from './input.ts';
import { newPublicId } from './public-id.ts';
import { contentHash, restricted } from './publication.ts';
import type { readStagedImage } from './direct-upload.ts';
import { existingFilm } from './lookup.ts';

export interface PosterRow {
  id: string;
  reproduction_id: string;
  film_id: string;
  color: string;
  title: string;
  year: number | null;
  has_directors: number;
  editorial_status: string;
  withdrawn_at: string | null;
  image_status: string;
  image_error: string | null;
  image_kind: string;
  awaiting: number;
  publication_blocked: number;
}

export async function listPosters(db: D1Database) {
  const result = await db.prepare(`
    SELECT p.id, r.id AS reproduction_id, r.color, f.id AS film_id, f.title, f.year, (json_array_length(f.directors) > 0) AS has_directors,
           p.editorial_status, p.withdrawn_at, r.image_status, r.image_error,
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
  input: z.infer<typeof posterSchema>, design: string, staged?: NonNullable<Awaited<ReturnType<typeof readStagedImage>>>, lookup?: LookupRecord | null) {
  const status = await db.prepare('SELECT editorial_status FROM posters WHERE id = ?')
    .bind(id).first<{ editorial_status: string }>();
  if (status) return { draft: status.editorial_status === 'in_review' };
  const existing = lookup && await existingFilm(db, lookup);
  if (existing) return { existing };

  const filmId = ulid();
  const reproductionId = ulid();
  const publicId = newPublicId();
  const bytes = await input.image_file?.arrayBuffer();
  const mime = bytes && imageType(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 12)));
  if (bytes && !mime) return 'Escolha uma imagem JPEG, PNG, TIFF ou WebP válida.';
  const uploadKey = staged || bytes ? `uploads/${reproductionId}` : null;
  const hostname = URL.parse(input.image_url)?.hostname ?? '';
  const fromTmdb = /(?:^|\.)(?:tmdb|themoviedb)\.org$/.test(hostname);
  const snapshot = lookup && JSON.stringify({
    ...lookup, poster_suggestions: [], tmdb_fetched_at: undefined,
  });
  const draft = input.year === null || !input.directors.length;

  try {
    if (uploadKey && staged) {
      const source = await masters.get(staged.key, { onlyIf: { etagMatches: staged.etag } });
      if (!source || !('body' in source)) return 'O arquivo enviado mudou. Envie novamente.';
      await masters.put(uploadKey, source.body, {
        httpMetadata: { contentType: staged.mime }, customMetadata: { sha256: staged.sha256 }, sha256: staged.sha256,
      });
    } else if (uploadKey && bytes && mime) {
      const sha256 = await contentHash(bytes);
      await masters.put(uploadKey, bytes, { httpMetadata: { contentType: mime }, customMetadata: { sha256 }, sha256 });
    }
    await db.batch([
      db.prepare(`INSERT INTO films (id, public_id, title, title_normalized, alt_titles, year, directors, year_kind, countries, work_type, runtime_min, metadata_origin)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(filmId, publicId, input.title, normalizeTitle(input.title), JSON.stringify(input.alt_titles), input.year, JSON.stringify(input.directors),
          input.year !== null && lookup?.year === input.year ? (lookup.ids.ancine ? 'production' : 'release') : 'unknown', JSON.stringify(lookup?.countries ?? []),
          lookup?.work_type ?? null, lookup?.runtime_min ?? null, lookup ? lookup.ids.ancine ? 'ancine' : 'wikidata' : 'unknown'),
      ...(['ancine', 'wikidata'] as const).flatMap(source => {
        const externalId = lookup?.ids[source];
        return externalId ? [db.prepare(`INSERT INTO external_ids (id, film_id, source, external_id, snapshot)
          VALUES (?, ?, ?, ?, ?)`).bind(ulid(), filmId, source, externalId, snapshot)] : [];
      }),
      db.prepare(`INSERT INTO posters (id, film_id, caption, alt_text, design, editorial_status, rights_statement, is_test)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1)`).bind(id, filmId, input.caption, input.alt_text, design, draft ? 'in_review' : 'published', defaultRightsStatement),
      db.prepare(`INSERT INTO reproductions (id, poster_id, image_status, upload_key, input_url)
        VALUES (?, ?, 'pending', ?, ?)`).bind(reproductionId, id, uploadKey, input.image_url || null),
      ...(staged ? [db.prepare(`INSERT INTO reproduction_objects (poster_id, kind, path) VALUES (?, 'upload', ?)`)
        .bind(id, `staging/${staged.id}`)] : []),
      db.prepare(`INSERT INTO sources (id, poster_id, kind, name, url, uses)
        VALUES (?, ?, 'other', ?, ?, '["identification"]')`).bind(ulid(), id, input.source_name, input.source_url || null),
      db.prepare(`INSERT INTO sources (id, reproduction_id, kind, name, url, uses, provenance)
        VALUES (?, ?, 'other', ?, ?, '["reproduction"]', ?)`)
        .bind(ulid(), reproductionId, fromTmdb ? 'tmdb' : input.image_url ? 'Procedência não identificada' : input.image_source_name,
          fromTmdb ? tmdbImageOrigin : input.image_url || input.image_source_url || null, fromTmdb ? 'tmdb_api' : 'unknown'),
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

export function readPosterDesign(db: D1Database, id: string) {
  return db.prepare(`SELECT p.id, f.title, p.design FROM posters p JOIN films f ON f.id = p.film_id
    WHERE p.id = ?`).bind(id).first<{ id: string; title: string; design: string }>();
}

export async function listDesignedPosters(db: D1Database) {
  const result = await db.prepare(`SELECT p.id, f.title, p.design FROM posters p JOIN films f ON f.id = p.film_id
    WHERE p.design <> '{}' ORDER BY f.title_normalized, p.id`).all<{ id: string; title: string; design: string }>();
  return result.results;
}

export async function updatePosterDesign(db: D1Database, id: string, previous: string, patch: string) {
  // json_patch removes null keys but leaves an empty manual_notes object behind.
  return db.prepare(`UPDATE posters SET design = CASE
      WHEN json_extract(json_patch(design, ?1), '$.manual_notes') = '{}' THEN json_remove(json_patch(design, ?1), '$.manual_notes')
      ELSE json_patch(design, ?1) END
    WHERE id = ?2 AND design = ?3 RETURNING id`).bind(patch, id, previous).first();
}

export async function saveColorFamilies(db: D1Database, id: string, families: ReproductionColor['color_families']) {
  return db.prepare(`UPDATE reproductions SET color = json_patch(color, ?)
    WHERE id = ? AND is_displayed = 1`)
    .bind(JSON.stringify({ color_families: families, design_reviewed: true }), id).run();
}
