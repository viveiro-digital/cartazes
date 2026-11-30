import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { tmdbImageOrigin } from '@cartazes/lookup';
import type { LookupRecord } from '@cartazes/lookup';
import { normalizeTitle } from '@cartazes/normalize';
import { defaultRightsStatement } from '@cartazes/publication/rights';
import type { ReproductionColor } from '@cartazes/publication';
import { ulid } from 'ulid';
import { imageType, type PosterInput } from './input.ts';
import { newPublicId } from './public-id.ts';
import { cleanupDiscardedUploads, contentHash, restricted } from './publication.ts';
import type { readStagedImage } from './direct-upload.ts';
import { existingFilm } from './lookup.ts';

export interface PosterRow {
  id: string;
  film_id: string;
  caption: string | null;
  is_primary: number;
  is_test: number;
  replacement_status: string | null;
  replacement_error: string | null;
  reproduction_id: string;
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
    SELECT p.id, p.film_id, p.caption, p.is_primary, p.is_test, next.image_status AS replacement_status,
           next.image_error AS replacement_error, r.id AS reproduction_id, r.color, f.title, f.year, (json_array_length(f.directors) > 0) AS has_directors,
           p.editorial_status, p.withdrawn_at, r.image_status, r.image_error,
           (q.poster_id IS NOT NULL) AS awaiting, ${restricted} AS publication_blocked,
           CASE WHEN r.upload_key IS NOT NULL THEN 'file' ELSE 'link' END AS image_kind
    FROM posters p
    JOIN films f ON f.id = p.film_id
    JOIN reproductions r ON r.poster_id = p.id AND r.is_displayed = 1
    LEFT JOIN reproductions next ON next.poster_id = p.id AND next.replacement = 1
    LEFT JOIN publication_queue q ON q.poster_id = p.id
    ORDER BY p.created_at DESC, p.id DESC
  `).all<PosterRow>();
  return result.results;
}

export type PosterTarget = { mode: 'edit' | 'additional'; id: string };

const currentSource = `superseded_at IS NULL AND uses = '["identification"]'`;

export async function readPosterTarget(db: D1Database, target: PosterTarget) {
  const film = 'f.id AS film_id, f.title, f.year, f.directors';
  if (target.mode === 'additional') {
    const row = await db.prepare(`SELECT ${film}, p.is_test FROM films f JOIN posters p ON p.film_id = f.id AND p.is_primary = 1
      WHERE f.id = ? AND f.merged_into IS NULL`)
      .bind(target.id).first<{ film_id: string; title: string; year: number | null; directors: string; is_test: number }>();
    return row && { ...row, caption: '', alt_text: '', source_name: '', source_url: '', withdrawn_at: null, reproduction_credit: null, image_source_url: null };
  }
  return db.prepare(`SELECT ${film}, p.caption, p.alt_text, p.withdrawn_at, p.is_test,
      s.name AS source_name, s.url AS source_url, r.reproduction_credit,
      coalesce(r.input_url, (SELECT url FROM sources WHERE reproduction_id = r.id AND url IS NOT NULL ORDER BY id DESC LIMIT 1)) AS image_source_url
    FROM posters p JOIN films f ON f.id = p.film_id
    LEFT JOIN reproductions r ON r.poster_id = p.id AND r.is_displayed = 1
    LEFT JOIN sources s ON s.id = (SELECT id FROM sources WHERE poster_id = p.id AND ${currentSource} ORDER BY id DESC LIMIT 1)
    WHERE p.id = ?`).bind(target.id).first<{
    film_id: string; title: string; year: number | null; directors: string; is_test: number;
    caption: string | null; alt_text: string | null; source_name: string | null; source_url: string | null; withdrawn_at: string | null;
    reproduction_credit: string | null; image_source_url: string | null;
  }>();
}

export async function repeatedSources(db: D1Database, input: PosterInput, editedId: string, ownUrls: (string | null)[] = []) {
  const urls = [...new Set([input.source_url, input.image_url || (input.image_file || input.upload_receipt ? input.image_source_url : '')].filter(url => url && !ownUrls.includes(url)))];
  if (!urls.length) return [];
  const { results } = await db.prepare(`SELECT DISTINCT p.id, f.title, p.caption
    FROM sources s LEFT JOIN reproductions r ON r.id = s.reproduction_id
    JOIN posters p ON p.id = coalesce(s.poster_id, r.poster_id) JOIN films f ON f.id = p.film_id
    WHERE (s.url IN (SELECT value FROM json_each(?1)) OR r.input_url IN (SELECT value FROM json_each(?1)))
      AND p.id IS NOT ?2
    ORDER BY p.id`).bind(JSON.stringify(urls), editedId).all<{ id: string; title: string; caption: string | null }>();
  return results;
}

export async function savePoster(db: D1Database, masters: R2Bucket, id: string,
  input: PosterInput, design: string, staged?: NonNullable<Awaited<ReturnType<typeof readStagedImage>>>,
  lookup?: LookupRecord | null, target?: PosterTarget) {
  const editing = target?.mode === 'edit';
  const posterId = editing ? target.id : id;
  const replacement = editing && Boolean(staged || input.image_file || input.image_url);
  const reproductionId = replacement ? id : ulid();
  const attempt = () => editing
    ? db.prepare(`SELECT r.upload_key, p.editorial_status FROM reproductions r JOIN posters p ON p.id = r.poster_id
        WHERE r.id = ? AND p.id = ?`).bind(id, posterId).first<{ upload_key: string | null; editorial_status: string }>()
    : db.prepare(`SELECT r.upload_key, p.editorial_status FROM posters p LEFT JOIN reproductions r
        ON r.poster_id = p.id AND r.id = ? WHERE p.id = ?`).bind(reproductionId, id)
      .first<{ upload_key: string | null; editorial_status: string }>();
  const previous = await attempt();
  if (previous) return { draft: previous.editorial_status === 'in_review' };
  const existing = !target && lookup && await existingFilm(db, lookup);
  if (existing) return { existing };

  const filmId = target?.mode === 'additional' ? target.id : ulid();
  const bytes = await input.image_file?.arrayBuffer();
  const mime = bytes && imageType(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 12)));
  if (bytes && !mime) return 'Escolha uma imagem JPEG, PNG, TIFF ou WebP válida.';
  const uploadKey = staged || bytes ? `uploads/${replacement ? ulid() : reproductionId}` : null;
  const hostname = URL.parse(input.image_url)?.hostname ?? '';
  const fromTmdb = /(?:^|\.)(?:tmdb|themoviedb)\.org$/.test(hostname);
  const snapshot = lookup && JSON.stringify({
    ...lookup, poster_suggestions: [], tmdb_fetched_at: undefined,
  });
  const draft = input.year === null || !input.directors.length;
  const active = 'EXISTS (SELECT 1 FROM posters WHERE id = ? AND withdrawn_at IS NULL)';
  const sourceUrl = input.source_url || null;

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

    const [posterWrite] = await db.batch([
      ...(!target ? [
        db.prepare(`INSERT INTO films (id, public_id, title, title_normalized, alt_titles, year, directors, year_kind, countries, work_type, runtime_min, metadata_origin)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(filmId, newPublicId(), input.title, normalizeTitle(input.title), JSON.stringify(input.alt_titles), input.year, JSON.stringify(input.directors),
            input.year !== null && lookup?.year === input.year ? (lookup.ids.ancine ? 'production' : 'release') : 'unknown', JSON.stringify(lookup?.countries ?? []),
            lookup?.work_type ?? null, lookup?.runtime_min ?? null, lookup ? lookup.ids.ancine ? 'ancine' : 'wikidata' : 'unknown'),
        ...(['ancine', 'wikidata'] as const).flatMap(source => {
          const externalId = lookup?.ids[source];
          return externalId ? [db.prepare(`INSERT INTO external_ids (id, film_id, source, external_id, snapshot)
            VALUES (?, ?, ?, ?, ?)`).bind(ulid(), filmId, source, externalId, snapshot)] : [];
        }),
      ] : []),
      ...(editing ? [
        db.prepare('UPDATE posters SET caption = ?, alt_text = ?, is_test = ? WHERE id = ? AND withdrawn_at IS NULL')
          .bind(input.caption, input.alt_text, input.is_test, posterId),
        db.prepare(`UPDATE sources SET superseded_at = CURRENT_TIMESTAMP WHERE poster_id = ? AND ${currentSource}
          AND (name IS NOT ? OR url IS NOT ?) AND ${active}`).bind(posterId, input.source_name, sourceUrl, posterId),
      ] : [
        db.prepare(`INSERT INTO posters (id, film_id, is_primary, public_id, caption, alt_text, design, editorial_status, rights_statement, is_test)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(posterId, filmId, target ? 0 : 1, target ? newPublicId() : null, input.caption, input.alt_text, design,
            draft ? 'in_review' : 'published', defaultRightsStatement, input.is_test),
      ]),
      db.prepare(`INSERT INTO sources (id, poster_id, kind, name, url, uses)
        SELECT ?, ?, 'other', ?, ?, '["identification"]' WHERE ${active}
        AND NOT EXISTS (SELECT 1 FROM sources WHERE poster_id = ? AND ${currentSource})`)
        .bind(ulid(), posterId, input.source_name, sourceUrl, posterId, posterId),
      ...(replacement ? [db.prepare(`UPDATE reproductions SET replacement = 0, discarded = 1,
        image_status = 'error', image_error = 'Substituída por outra imagem.'
        WHERE poster_id = ? AND replacement = 1 AND image_status IN ('pending', 'error') AND master IS NULL AND ${active}`).bind(posterId, posterId)] : []),
      ...(!editing || replacement ? [
        db.prepare(`INSERT INTO reproductions (id, poster_id, image_status, upload_key, input_url, is_displayed, replacement, reproduction_credit)
          SELECT ?, ?, 'pending', ?, ?, ?, ?, ? WHERE ${active}`)
          .bind(reproductionId, posterId, uploadKey, input.image_url || null, editing ? 0 : 1, editing ? 1 : 0, input.reproduction_credit || null, posterId),
        db.prepare(`INSERT INTO sources (id, reproduction_id, kind, name, url, uses, provenance)
          SELECT ?, id, 'other', ?, ?, '["reproduction"]', ? FROM reproductions WHERE id = ? AND ${active}`)
          .bind(ulid(), fromTmdb ? 'tmdb' : input.image_url ? 'Procedência não identificada' : input.image_source_name,
            fromTmdb ? tmdbImageOrigin : input.image_url || input.image_source_url || null,
            fromTmdb ? 'tmdb_api' : 'unknown', reproductionId, posterId),
        ...(staged ? [db.prepare(`INSERT INTO reproduction_objects (poster_id, kind, path)
          SELECT poster_id, 'upload', ? FROM reproductions WHERE id = ? AND ${active}`).bind(`staging/${staged.id}`, reproductionId, posterId)] : []),
      ] : []),
      ...(!editing && draft ? [db.prepare('DELETE FROM publication_queue WHERE poster_id = ?').bind(posterId)] : []),
    ]);
    if (editing && !posterWrite.meta.changes) {
      if (uploadKey) await masters.delete(uploadKey);
      return { withdrawn: true };
    }
  } catch (error) {
    // A write can succeed before its response fails. Keep any object referenced by the winning row.
    const saved = await attempt();
    if (uploadKey && saved?.upload_key !== uploadKey) await masters.delete(uploadKey);
    if (!saved) {
      const existing = !target && lookup && await existingFilm(db, lookup);
      if (existing) return { existing };
      throw error;
    }
    return { draft: saved.editorial_status === 'in_review' };
  }
  if (replacement) {
    try {
      await cleanupDiscardedUploads(db, masters, posterId);
    } catch {
      // The marked entry stays eligible for cleanup during Publicação.
      console.error('Limpeza de envio substituído pendente.');
    }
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
