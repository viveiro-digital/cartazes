import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { normalizeTitle } from '@cartazes/normalize';
import { columns, tables } from '@cartazes/publication';
import { publicDesign } from '@cartazes/publication/design';
import type { Archive, ArchiveRow, PendingImage, PublicationStatus, Snapshot } from '@cartazes/publication';
import { z } from 'zod';
import { bearerAuthorized } from './auth.ts';
import type { Env } from './env.ts';
import { boundedBytes, imageType, maxImageBytes } from './input.ts';

const mentionsTmdb = (column: string) => `(instr(lower(coalesce(${column}, '')), 'tmdb') > 0
  OR instr(lower(coalesce(${column}, '')), 'themoviedb') > 0)`;
const tmdbSource = `(provenance = 'tmdb_api' OR ${mentionsTmdb('name')} OR ${mentionsTmdb('url')})`;
export const restricted = `(f.metadata_origin = 'tmdb_api' OR ${mentionsTmdb('r.input_url')} OR EXISTS (
  SELECT 1 FROM sources WHERE reproduction_id = r.id AND ${tmdbSource}))`;
const hasFilmMetadata = 'f.year IS NOT NULL AND json_array_length(f.directors) > 0';

const publishable = `SELECT p.id FROM posters p
  JOIN reproductions r ON r.poster_id = p.id AND r.is_displayed = 1
  JOIN films f ON p.film_id = f.id
  WHERE NOT ${restricted} AND ${hasFilmMetadata}
  AND p.editorial_status = 'published' AND p.withdrawn_at IS NULL AND r.image_status = 'ready'`;
const actionableQueue = `FROM publication_queue q WHERE EXISTS (SELECT 1 FROM reproductions r WHERE r.poster_id = q.poster_id AND r.is_displayed = 1 AND r.image_status = 'ready')
  OR NOT EXISTS (SELECT 1 FROM posters p WHERE p.id = q.poster_id
    AND p.editorial_status = 'published' AND p.withdrawn_at IS NULL)`;
const waiting = `FROM publication_queue q JOIN posters p ON p.id = q.poster_id
  JOIN films f ON p.film_id = f.id
  JOIN reproductions r ON r.poster_id = p.id AND r.is_displayed = 1
  WHERE ${hasFilmMetadata} AND p.editorial_status = 'published' AND p.withdrawn_at IS NULL AND r.image_status IN ('pending', 'ready')`;

export async function editorPublicationStatus(db: D1Database) {
  const [state, queue] = await db.batch<ArchiveRow>([
    db.prepare('SELECT published_at FROM publication_state WHERE id = 1'),
    db.prepare(`SELECT count(*) AS awaiting ${waiting}`),
  ]);
  return { lastPublishedAt: state.results[0]?.published_at as string | undefined, awaiting: Number(queue.results[0].awaiting) };
}

async function status(db: D1Database): Promise<PublicationStatus> {
  const [state, queue, ready, pending, errors] = await db.batch<ArchiveRow>([
    db.prepare('SELECT published_at, digest FROM publication_state WHERE id = 1'),
    db.prepare(`SELECT count(*) AS awaiting ${waiting}`),
    db.prepare(`SELECT q.poster_id AS id, (SELECT f.title FROM posters p JOIN films f ON p.film_id = f.id
      WHERE p.id = q.poster_id) AS title ${actionableQueue} ORDER BY title, id`),
    db.prepare(`SELECT r.id, f.title, r.input_url, ${restricted} AS restricted FROM reproductions r JOIN posters p ON p.id = r.poster_id
      JOIN films f ON f.id = p.film_id WHERE ${hasFilmMetadata} AND p.editorial_status = 'published' AND p.withdrawn_at IS NULL
      AND r.is_displayed = 1 AND r.image_status = 'pending' ORDER BY r.id`),
    db.prepare(`SELECT f.title, r.image_error FROM reproductions r JOIN posters p ON p.id = r.poster_id
      JOIN films f ON f.id = p.film_id WHERE r.is_displayed = 1 AND r.image_status = 'error' ORDER BY r.id`),
  ]);
  return {
    lastPublishedAt: (state.results[0]?.published_at as string | undefined) ?? null,
    publishedDigest: (state.results[0]?.digest as string | undefined) ?? null,
    awaiting: Number(queue.results[0].awaiting),
    readyChanges: ready.results.length,
    readyItems: ready.results as PublicationStatus['readyItems'],
    pending: pending.results as unknown as PendingImage[],
    errors: errors.results as PublicationStatus['errors'],
  };
}

async function snapshot(db: D1Database): Promise<Snapshot> {
  const scopes = {
    films: `id IN (SELECT film_id FROM posters WHERE id IN (${publishable}))`,
    posters: `id IN (${publishable})`,
    reproductions: `poster_id IN (${publishable}) AND is_displayed = 1 AND image_status = 'ready'`,
    sources: `NOT ${tmdbSource} AND (poster_id IN (${publishable}) OR reproduction_id IN
      (SELECT id FROM reproductions WHERE poster_id IN (${publishable}) AND is_displayed = 1 AND image_status = 'ready'))`,
    external_ids: `source = 'ancine' AND film_id IN (SELECT film_id FROM posters WHERE id IN (${publishable}))`,
  };
  const results = await db.batch<ArchiveRow>([
    ...tables.map(table => db.prepare(`SELECT ${columns(table).join(', ')} FROM ${table} WHERE ${scopes[table]} ORDER BY id`)),
    db.prepare(`SELECT q.poster_id AS id, q.revision ${actionableQueue} ORDER BY q.poster_id`),
  ]);
  const archive = Object.fromEntries(tables.map((table, index) => [table, results[index].results])) as Archive;
  for (const poster of archive.posters) poster.design = publicDesign(poster.design as string | null);
  for (const source of archive.sources) {
    if (typeof source.url !== 'string') continue;
    try {
      const url = new URL(source.url);
      source.url = url.protocol === 'https:' && !url.username && !url.password ? url.origin + url.pathname : null;
    } catch {
      source.url = null;
    }
  }
  return { archive, ready: results[tables.length].results as Snapshot['ready'] };
}

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const idPattern = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const imageExtension = z.enum(['jpg', 'png', 'tif', 'webp']);
const derivativePath = /^p\/[a-f0-9]{12}\/\d+\.(?:jpg|avif)$/;
const masterKey = /^masters\/([a-f0-9]{64})\.(jpg|png|tif|webp)$/;
const masterType = { jpg: 'image/jpeg', png: 'image/png', tif: 'image/tiff', webp: 'image/webp' } as const;
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
const contentHash = async (bytes: ArrayBuffer | Uint8Array<ArrayBuffer>) => hex(await crypto.subtle.digest('SHA-256', bytes));
const dimensions = z.number().int().positive();
const imageResult = z.discriminatedUnion('image_status', [
  z.object({ image_status: z.literal('error'), image_error: z.string().min(1).max(300) }),
  z.object({
    image_status: z.literal('ready'),
    master: z.object({
      sha256, format: imageExtension, bytes: dimensions.max(maxImageBytes),
      width: dimensions, height: dimensions, icc_profile: z.boolean(), bit_depth: dimensions.nullable(),
    }),
    derivatives: z.array(z.object({
      path: z.string().regex(derivativePath), width: dimensions, height: dimensions, format: z.enum(['jpeg', 'avif']), bytes: dimensions.max(maxImageBytes), sha256,
    })).min(1).max(20),
  }),
]);
const publicationResult = z.object({
  digest: sha256,
  deployed: z.boolean(),
  ready: z.array(z.object({ id: z.string().regex(idPattern), revision: z.string().regex(/^[a-f0-9]{32}$/) })),
});

async function chooseSlug(db: D1Database, film: { id: string; title_normalized: string; year: number | null; directors: string }) {
  const base = [film.title_normalized.replaceAll(' ', '-') || 'filme', film.year].filter(Boolean).join('-');
  const directors: string[] = JSON.parse(film.directors);
  const surname = normalizeTitle(directors[0]?.trim().split(/\s+/).at(-1) ?? '');
  const isUsed = (slug: string) => db.prepare('SELECT id FROM films WHERE slug = ?').bind(slug).first();
  if (!await isUsed(base)) return base;
  const variant = surname ? `${base}-${surname}` : base;
  if (surname && !await isUsed(variant)) return variant;
  for (let n = 2; ; n++) {
    const slug = `${variant}-${n}`;
    if (!await isUsed(slug)) return slug;
  }
}

async function jsonBody(request: Request, limit: number) {
  const bytes = await boundedBytes(request, limit);
  if (!bytes) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return null;
  }
}

export async function publicationApi(request: Request, env: Env, path: string) {
  const respond = (body: unknown, status = 200) => Response.json(body, {
    status, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff' },
  });
  if (!await bearerAuthorized(env.PUBLICATION_TOKEN, request.headers.get('Authorization'))) {
    return respond({ error: 'Acesso à publicação recusado.' }, 401);
  }

  const db = env.DB;
  const { method } = request;
  if (method === 'GET' && path === '/status') return respond(await status(db));
  if (method === 'GET' && path === '/snapshot') return respond(await snapshot(db));
  if (method === 'GET' && path === '/lookup-snapshots') {
    const { results } = await db.prepare(`
      SELECT f.id AS film_id, f.title, e.source, e.external_id, e.snapshot
      FROM external_ids e JOIN films f ON f.id = e.film_id
      WHERE e.source = 'ancine' ORDER BY e.source, e.external_id
    `).all();
    return respond(results);
  }
  if (method === 'POST' && path === '/complete') {
    const result = publicationResult.safeParse(await jsonBody(request, 4 * 1024 * 1024));
    if (!result.success) return respond({ error: 'Publicação inválida.' }, 400);
    await db.batch([
      ...(result.data.deployed ? [db.prepare(`INSERT INTO publication_state VALUES (1, ?, ?) ON CONFLICT (id) DO
        UPDATE SET published_at = excluded.published_at, digest = excluded.digest
        WHERE publication_state.digest <> excluded.digest`).bind(new Date().toISOString(), result.data.digest)] : []),
      db.prepare(`DELETE FROM publication_queue WHERE (poster_id, revision) IN
        (SELECT json_extract(value, '$.id'), json_extract(value, '$.revision') FROM json_each(?))`)
        .bind(JSON.stringify(result.data.ready)),
    ]);
    return respond({ ok: true });
  }

  const image = /^\/images\/([^/]+)(\/input)?$/.exec(path);
  if (image && idPattern.test(image[1])) {
    const id = image[1];
    if (method === 'GET' && image[2]) {
      const row = await db.prepare("SELECT upload_key FROM reproductions WHERE id = ? AND image_status = 'pending'")
        .bind(id).first<{ upload_key: string | null }>();
      const object = row?.upload_key && await env.MASTERS.get(row.upload_key);
      if (!object) return respond({ error: 'Arquivo enviado não encontrado.' }, 404);
      return new Response(object.body as unknown as ReadableStream, { headers: {
        'Content-Length': String(object.size), 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex',
        'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff',
      } });
    }

    if (method === 'POST' && !image[2]) {
      const result = imageResult.safeParse(await jsonBody(request, 16 * 1024));
      if (!result.success) return respond({ error: 'Resultado da imagem inválido.' }, 400);
      const data = result.data;
      if (data.image_status === 'error') {
        await db.prepare("UPDATE reproductions SET image_status = 'error', image_error = ? WHERE id = ? AND image_status = 'pending'")
          .bind(data.image_error, id).run();
      } else {
        const film = await db.prepare(`SELECT f.id, f.slug, f.title_normalized, f.year, f.directors, r.upload_key
          FROM films f JOIN posters p ON p.film_id = f.id JOIN reproductions r ON r.poster_id = p.id
          WHERE NOT ${restricted} AND r.id = ? AND r.image_status = 'pending'`).bind(id)
          .first<{ id: string; slug: string | null; title_normalized: string; year: number | null; directors: string; upload_key: string | null }>();
        if (!film) {
          const row = await db.prepare(`SELECT r.master, r.derivatives FROM reproductions r
            JOIN posters p ON p.id = r.poster_id JOIN films f ON f.id = p.film_id
            WHERE NOT ${restricted} AND r.id = ? AND r.image_status = 'ready'`).bind(id)
            .first<{ master: string; derivatives: string }>();
          if (row?.master !== JSON.stringify(data.master) || row?.derivatives !== JSON.stringify(data.derivatives)) {
            return respond({ error: 'Reprodução indisponível para publicação.' }, 409);
          }
        } else {
          const master = data.master;
          const derivatives = data.derivatives;
          if (new Set(derivatives.map(item => item.path)).size !== derivatives.length
              || derivatives.some(item => item.path !== `p/${master.sha256.slice(0, 12)}/${item.width}.${item.format === 'jpeg' ? 'jpg' : 'avif'}`)) {
            return respond({ error: 'Caminhos dos derivados inconsistentes com a matriz.' }, 400);
          }
          const matches = async (bucket: R2Bucket | undefined, path: string, bytes: number, sha: string, mime: string) => {
            const object = await bucket?.head(path);
            if (object?.size !== bytes || object.customMetadata?.sha256 !== sha ||
                object.httpMetadata?.contentType !== mime) return false;
            if (object.checksums.sha256) return hex(object.checksums.sha256) === sha;
            // Older uploads stored only the custom digest.
            const legacy = await bucket?.get(path, { onlyIf: { etagMatches: object.etag } });
            return Boolean(legacy && 'body' in legacy && await contentHash(await legacy.arrayBuffer()) === sha);
          };
          const originalMatches = async (uploadKey: string) => {
            const original = await env.MASTERS.get(uploadKey);
            return original?.size === master.bytes && await contentHash(await original.arrayBuffer()) === master.sha256;
          };
          const verified = await Promise.all([
            film.upload_key ? originalMatches(film.upload_key) : true,
            matches(env.MASTERS, `masters/${master.sha256}.${master.format}`, master.bytes, master.sha256, masterType[master.format]),
            ...derivatives.map(item => matches(env.DERIVATIVES, item.path, item.bytes, item.sha256, `image/${item.format}`)),
          ]);
          if (verified.includes(false)) return respond({ error: 'Matriz ou derivado ausente ou inconsistente.' }, 409);
          const slug = film.slug ?? await chooseSlug(db, film);
          await db.batch([
            db.prepare('UPDATE films SET slug = ? WHERE id = ? AND slug IS NULL').bind(slug, film.id),
            db.prepare(`UPDATE reproductions SET image_status = 'ready', image_error = NULL, master = ?, derivatives = ?
              WHERE id = ? AND image_status = 'pending'`).bind(JSON.stringify(data.master), JSON.stringify(data.derivatives), id),
          ]);
        }
      }
      return respond({ ok: true });
    }
  }

  if (method === 'PUT' && path.startsWith('/objects/')) {
    const key = path.slice('/objects/'.length);
    const master = masterKey.exec(key);
    const bucket = master ? env.MASTERS : derivativePath.test(key) ? env.DERIVATIVES : undefined;
    if (!bucket) return respond({ error: 'Destino do arquivo indisponível.' }, 404);
    const bytes = await boundedBytes(request, maxImageBytes);
    if (!bytes?.byteLength) return respond({ error: 'Arquivo inválido ou maior que 10 MiB.' }, 400);
    const sha = await contentHash(bytes);
    if (master && sha !== master[1]) return respond({ error: 'SHA-256 divergente.' }, 400);
    const contentType = master ? masterType[master[2] as keyof typeof masterType] : key.endsWith('.avif') ? 'image/avif' : 'image/jpeg';
    const signature = imageType(bytes);
    const avif = bytes.length >= 12 && new TextDecoder().decode(bytes.subarray(4, 12)) === 'ftypavif';
    if (signature !== contentType && !(contentType === 'image/avif' && avif)) {
      return respond({ error: 'O conteúdo não corresponde ao formato do arquivo.' }, 400);
    }
    const object = await bucket.put(key, bytes, {
      onlyIf: { etagDoesNotMatch: '*' },
      httpMetadata: { contentType, ...(master ? {} : { cacheControl: 'public, max-age=31536000, immutable' }) },
      customMetadata: { sha256: sha },
      sha256: sha,
    });
    if (!object && (await bucket.head(key))?.customMetadata?.sha256 !== sha) {
      return respond({ error: 'Já existe um arquivo diferente nesse caminho.' }, 409);
    }
    return respond({ ok: true });
  }

  return respond({ error: 'Rota de publicação desconhecida.' }, 404);
}
