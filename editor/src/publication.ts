import type { D1Database, R2Bucket, R2ObjectBody } from '@cloudflare/workers-types';
import { normalizeTitle } from '@cartazes/normalize';
import { colorFamilies, definitiveOrigin, editorialColumns, derivativeFilename, derivativePath, responsiveWidths, shareDimensions, tables, zoomWidth } from '@cartazes/publication';
import { publicDesign } from '@cartazes/publication/design';
import { rightsStatement } from '@cartazes/publication/rights';
import type { Archive, ArchiveRow, PendingImage, PublicationStatus, Snapshot, Table } from '@cartazes/publication';
import { z } from 'zod';
import { bearerAuthorized } from './auth.ts';
import type { Env } from './env.ts';
import { boundedBytes, imageType, maxImageBytes } from './input.ts';
import { fixedUpload } from './fixed-upload.ts';
import { checksumError, storeVerified, verifyStored } from './r2.ts';
import { deleteWithdrawnDerivatives, masterErasePlan, masterErasures, finishMasterErase, pendingMasterErase } from './withdrawal.ts';
import { cleanLaunch, launchInventory, testFlags } from './launch.ts';
import { changeFilmSlug, changeFilmTitle, mergeFilms, publicIdPattern, slugPattern } from './film-urls.ts';

const mentionsTmdb = (column: string) => `(instr(lower(coalesce(${column}, '')), 'tmdb') > 0
  OR instr(lower(coalesce(${column}, '')), 'themoviedb') > 0)`;
const tmdbSource = `(provenance = 'tmdb_api' OR ${mentionsTmdb('name')} OR ${mentionsTmdb('url')})`;
export const restricted = `(f.metadata_origin = 'tmdb_api' OR ${mentionsTmdb('r.input_url')} OR EXISTS (
  SELECT 1 FROM sources WHERE reproduction_id = r.id AND ${tmdbSource}))`;
const hasFilmMetadata = 'f.year IS NOT NULL AND json_array_length(f.directors) > 0';

const publishable = `SELECT p.id FROM posters p
  JOIN reproductions r ON r.poster_id = p.id AND r.is_displayed = 1
  JOIN films f ON p.film_id = f.id
  WHERE f.merged_into IS NULL AND NOT ${restricted} AND ${hasFilmMetadata}
  AND p.editorial_status = 'published' AND p.withdrawn_at IS NULL AND r.image_status = 'ready'`;
export const collectionPosters = `${publishable} AND p.is_primary = 1`;
const actionableQueue = `FROM publication_queue q WHERE EXISTS (SELECT 1 FROM reproductions r WHERE r.poster_id = q.poster_id AND r.is_displayed = 1 AND r.image_status = 'ready')
  OR NOT EXISTS (SELECT 1 FROM posters p WHERE p.id = q.poster_id
    AND p.editorial_status = 'published' AND p.withdrawn_at IS NULL)`;
const changedCollections = 'FROM collections WHERE revision IS NOT published_revision';
const waiting = `FROM publication_queue q JOIN posters p ON p.id = q.poster_id
  JOIN films f ON p.film_id = f.id
  JOIN reproductions r ON r.poster_id = p.id AND r.is_displayed = 1
  WHERE f.merged_into IS NULL AND ${hasFilmMetadata} AND p.editorial_status = 'published' AND p.withdrawn_at IS NULL AND r.image_status IN ('pending', 'ready')`;

export async function editorPublicationStatus(db: D1Database) {
  const [state, queue] = await db.batch<ArchiveRow>([
    db.prepare('SELECT published_at FROM publication_state WHERE id = 1'),
    db.prepare(`SELECT count(*) AS awaiting ${waiting}`),
  ]);
  return { lastPublishedAt: state.results[0]?.published_at as string | undefined, awaiting: Number(queue.results[0].awaiting) };
}

const masterInputs = `FROM reproductions r JOIN posters p ON p.id = r.poster_id
  WHERE r.upload_key IS NOT NULL AND r.upload_cleared_at IS NULL AND r.discarded = 0 AND p.master_erase_committed_at IS NULL`;

export async function cleanupDiscardedUploads(db: D1Database, masters: R2Bucket, posterId?: string) {
  const { results } = await db.prepare(`SELECT id, upload_key FROM reproductions
    WHERE discarded = 1 AND master IS NULL AND upload_key IS NOT NULL AND upload_cleared_at IS NULL
      ${posterId ? 'AND poster_id = ?' : ''} LIMIT 100`).bind(...(posterId ? [posterId] : [])).all<{ id: string; upload_key: string }>();
  if (!results.length) return;
  await masters.delete(results.map(row => row.upload_key));
  await db.prepare(`UPDATE reproductions SET upload_cleared_at = CURRENT_TIMESTAMP
    WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(results.map(row => row.id))).run();
}

async function status({ DB: db, MASTERS }: Env): Promise<PublicationStatus> {
  const [state, queue, ready, pending, errors] = await db.batch<ArchiveRow>([
    db.prepare('SELECT published_at, digest FROM publication_state WHERE id = 1'),
    db.prepare(`SELECT EXISTS (SELECT 1 FROM launch_state WHERE completed = 0) AS launch_pending, (SELECT count(*) ${waiting}) + (SELECT count(*) ${changedCollections}) AS awaiting,
      EXISTS (SELECT 1 FROM posters WHERE ${pendingMasterErase}) AS master_erasures_pending,
      EXISTS (SELECT 1 FROM reproductions WHERE discarded = 1 AND master IS NULL AND upload_key IS NOT NULL
        AND upload_cleared_at IS NULL) AS discarded_uploads_pending,
      EXISTS (SELECT 1 ${masterInputs} AND r.image_status = 'ready') AS master_inputs_pending`),
    db.prepare(`SELECT q.poster_id AS id, (SELECT f.title FROM posters p JOIN films f ON p.film_id = f.id
      WHERE p.id = q.poster_id) AS title ${actionableQueue}
      UNION ALL SELECT id, title ${changedCollections} ORDER BY title, id`),
    db.prepare(`SELECT r.id, f.title, r.input_url, ${restricted} AS restricted FROM reproductions r JOIN posters p ON p.id = r.poster_id
      JOIN films f ON f.id = p.film_id WHERE f.merged_into IS NULL AND ${hasFilmMetadata} AND p.editorial_status = 'published' AND p.withdrawn_at IS NULL
      AND (r.is_displayed = 1 OR r.replacement = 1) AND r.image_status = 'pending' ORDER BY r.id`),
    db.prepare(`SELECT f.title, r.image_error FROM reproductions r JOIN posters p ON p.id = r.poster_id
      JOIN films f ON f.id = p.film_id WHERE f.merged_into IS NULL AND (r.is_displayed = 1 OR r.replacement = 1) AND p.withdrawn_at IS NULL AND r.image_status = 'error' ORDER BY r.id`),
  ]);
  if (queue.results[0].discarded_uploads_pending) await cleanupDiscardedUploads(db, MASTERS);
  const masterInputsPending = queue.results[0].master_inputs_pending ||
    (await MASTERS.list({ prefix: 'masters/', limit: 1 })).objects.length > 0;
  return {
    lastPublishedAt: (state.results[0]?.published_at as string | undefined) ?? null,
    publishedDigest: (state.results[0]?.digest as string | undefined) ?? null,
    awaiting: Number(queue.results[0].awaiting),
    readyChanges: ready.results.length,
    readyItems: ready.results as PublicationStatus['readyItems'],
    pending: pending.results as unknown as PendingImage[],
    errors: errors.results as PublicationStatus['errors'],
    ...(queue.results[0].launch_pending ? { launchPending: true } : {}),
    ...(masterInputsPending ? { masterInputsPending: true } : {}),
    ...(queue.results[0].master_erasures_pending ? { masterErasuresPending: true } : {}),
  };
}

async function snapshot(db: D1Database, withdrawalDate: string): Promise<Snapshot> {
  const scopes = {
    films: `id IN (SELECT film_id FROM posters WHERE id IN (${publishable}))`,
    posters: `id IN (${publishable})`,
    reproductions: `poster_id IN (${publishable}) AND is_displayed = 1 AND image_status = 'ready'`,
    sources: `superseded_at IS NULL AND NOT ${tmdbSource} AND (poster_id IN (${publishable}) OR reproduction_id IN
      (SELECT id FROM reproductions WHERE poster_id IN (${publishable}) AND is_displayed = 1 AND image_status = 'ready'))`,
    credits: `poster_id IN (${publishable})`,
    agents: `id IN (SELECT agent_id FROM credits WHERE agent_id IS NOT NULL AND poster_id IN (${publishable}))`,
    external_ids: `source IN ('ancine', 'wikidata') AND film_id IN (SELECT film_id FROM posters WHERE id IN (${publishable}))`,
  };
  const [, , ...results] = await db.batch<ArchiveRow>([
    db.prepare(`UPDATE OR IGNORE agents SET slug = slug_seed WHERE slug IS NULL AND ${scopes.agents}`),
    // Each fallback ends in its own public ID. Existing friendly slugs may still occupy that candidate.
    db.prepare(`UPDATE agents SET slug = (
      WITH RECURSIVE candidates(n, candidate) AS (
        SELECT 1, slug_seed || '-' || public_id
        UNION ALL SELECT n + 1, slug_seed || '-' || (n + 1) || '-' || public_id
        FROM candidates WHERE EXISTS (SELECT 1 FROM agents AS taken WHERE taken.slug = candidate)
      )
      SELECT candidate FROM candidates ORDER BY n DESC LIMIT 1
    ) WHERE slug IS NULL AND ${scopes.agents}`),
    ...tables.map(table => {
      if (table === 'collections') {
        return db.prepare(`SELECT id, public_id, slug, title, description,
          (SELECT json_group_array(value ORDER BY key) FROM json_each(collections.poster_ids)
            WHERE value IN (${collectionPosters})) AS poster_ids
          FROM collections WHERE unpublished_at IS NULL ORDER BY id`);
      }
      if (table === 'films') {
        const fields = editorialColumns(table);
        const addressFields = new Set(['id', 'public_id', 'slug', 'slug_history', 'merged_into']);
        return db.prepare(`SELECT ${fields.join(', ')} FROM films WHERE ${scopes.films}
          UNION ALL SELECT ${fields.map(field => addressFields.has(field) ? field : 'NULL').join(', ')} FROM films
          WHERE slug IS NOT NULL AND NOT (${scopes.films}) AND (merged_into IS NOT NULL OR EXISTS
            (SELECT 1 FROM posters WHERE film_id = films.id AND withdrawn_at IS NOT NULL)) ORDER BY id`);
      }
      return db.prepare(`SELECT ${editorialColumns(table).join(', ')} FROM ${table} WHERE ${scopes[table]} ORDER BY id`);
    }),
    db.prepare(`SELECT q.poster_id AS id, q.revision ${actionableQueue}
      UNION ALL SELECT id, revision ${changedCollections} ORDER BY id`),
    db.prepare(`SELECT f.public_id, 'poster' AS kind, f.slug, coalesce(p.withdrawal_published_at, ?) AS at
      FROM posters p JOIN films f ON f.id = p.film_id
      WHERE p.is_primary = 1 AND f.merged_into IS NULL AND p.withdrawn_at IS NOT NULL AND f.slug IS NOT NULL
      UNION ALL SELECT p.public_id, 'additional_poster', f.slug, coalesce(p.withdrawal_published_at, ?)
      FROM posters p JOIN films f ON f.id = p.film_id
      WHERE p.is_primary = 0 AND p.public_id IS NOT NULL AND p.withdrawn_at IS NOT NULL AND f.slug IS NOT NULL
        AND EXISTS (SELECT 1 FROM reproductions WHERE poster_id = p.id AND image_status = 'ready')
      UNION ALL SELECT public_id, 'agent', slug, '' FROM agents WHERE slug IS NOT NULL AND NOT ${scopes.agents}
      UNION ALL SELECT public_id, 'collection', slug, coalesce(unpublish_published_at, ?)
      FROM collections WHERE ever_published = 1 AND unpublished_at IS NOT NULL
      ORDER BY public_id`).bind(withdrawalDate, withdrawalDate, withdrawalDate),
    db.prepare(`SELECT p.id FROM posters p JOIN publication_queue q ON q.poster_id = p.id
      WHERE p.withdrawn_at IS NOT NULL ORDER BY p.id`),
    db.prepare(`SELECT id, CASE WHEN unpublished_at IS NULL THEN NULL ELSE ? END AS unpublishedOn
      FROM collections
      WHERE (unpublished_at IS NULL AND (ever_published = 0 OR unpublish_published_at IS NOT NULL))
        OR (unpublished_at IS NOT NULL AND ever_published = 1 AND unpublish_published_at IS NULL)
      ORDER BY id`).bind(withdrawalDate),
    db.prepare('SELECT origin, launched_at, cleaned FROM launch_state WHERE id = 1'),
    db.prepare('SELECT path FROM published_paths ORDER BY path'),
    db.prepare(`SELECT p.public_id, f.slug FROM posters p JOIN films f ON p.film_id = f.id
      WHERE f.merged_into IS NOT NULL AND f.slug IS NOT NULL AND p.public_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM reproductions r WHERE r.poster_id = p.id AND r.image_status = 'ready')
      ORDER BY p.public_id`),
  ]);
  const archive: Archive = Object.fromEntries(tables.map((table, index) => [table, results[index].results])) as Record<Table, ArchiveRow[]>;
  const notices = results[tables.length + 1].results as unknown as NonNullable<Archive['withdrawal_notices']>;
  if (notices.length) archive.withdrawal_notices = notices;
  for (const poster of archive.posters) {
    poster.design = publicDesign(poster.design as string | null);
    const rights = rightsStatement(poster.rights_statement);
    poster.rights_statement = rights.code;
    poster.rights_statement_uri = rights.uri;
  }
  for (const source of archive.sources) {
    if (typeof source.url !== 'string') continue;
    try {
      const url = new URL(source.url);
      source.url = url.protocol === 'https:' && !url.username && !url.password ? url.origin + url.pathname : null;
    } catch {
      source.url = null;
    }
  }
  const withdrawalIds = results[tables.length + 2].results.map(row => String(row.id));
  const collectionPublications = results[tables.length + 3].results as Snapshot['collectionPublications'];
  const launch = results[tables.length + 4].results[0];
  if (launch) {
    if (!launch.cleaned) throw new Error('Conclua a limpeza do lançamento antes de exportar.');
    archive.launch = { origin: String(launch.origin), launched_at: String(launch.launched_at) };
    archive.published_paths = results[tables.length + 5].results.map(row => String(row.path));
  }
  const mergedPosters = results[tables.length + 6].results as unknown as NonNullable<Archive['merged_posters']>;
  if (mergedPosters.length) archive.merged_posters = mergedPosters;
  return { archive, ready: results[tables.length].results as Snapshot['ready'],
    ...(withdrawalIds.length ? { withdrawalIds } : {}),
    ...(collectionPublications?.length ? { collectionPublications } : {}),
    ...(withdrawalIds.length || collectionPublications?.some(item => item.unpublishedOn) ? { withdrawalDate } : {}) };
}

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const idPattern = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const imageExtension = z.enum(['jpg', 'png', 'tif', 'webp']);
const masterKey = /^masters\/([a-f0-9]{64})\.(jpg|png|tif|webp)$/;
const masterType = { jpg: 'image/jpeg', png: 'image/png', tif: 'image/tiff', webp: 'image/webp' } as const;
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
export const contentHash = async (bytes: ArrayBuffer | Uint8Array<ArrayBuffer>) => hex(await crypto.subtle.digest('SHA-256', bytes));
const dimensions = z.number().int().positive();
const colorResult = z.object({
  palette: z.array(z.object({
    hex: z.string().regex(/^#[a-f0-9]{6}$/i), proportion: z.number().positive().max(1),
    oklab: z.tuple([z.number().min(0).max(1), z.number().min(-1).max(1), z.number().min(-1).max(1)]),
  })).min(1).max(6),
  color_families: z.array(z.custom<string>(value => typeof value === 'string' && Object.hasOwn(colorFamilies, value))).max(11),
  color_count: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal('4+')]),
  chromatic_mode: z.enum(['black_and_white', 'monochromatic', 'duotone', 'polychromatic']),
  temperature: z.enum(['warm', 'cool', 'neutral']),
  hue_order: z.number().min(0).max(360).nullable(),
  lightness: z.enum(['light', 'medium', 'dark']),
  contrast: z.enum(['low', 'medium', 'high']),
  saturation: z.enum(['desaturated', 'moderate', 'saturated']),
});
const imageResult = z.discriminatedUnion('image_status', [
  z.object({ image_status: z.literal('error'), image_error: z.string().min(1).max(300) }),
  z.object({
    image_status: z.literal('ready'),
    master: z.object({
      sha256, format: imageExtension, bytes: dimensions.max(maxImageBytes),
      width: dimensions, height: dimensions, icc_profile: z.boolean(), bit_depth: dimensions.nullable(),
    }),
    color: colorResult.optional(),
    derivatives: z.array(z.object({
      path: z.string().max(90), width: dimensions, height: dimensions, format: z.enum(['jpeg', 'avif']),
      bytes: dimensions.max(maxImageBytes), sha256,
      kind: z.enum(['zoom', 'share']).optional(),
      recipe: z.object({
        quality: z.number().int().min(1).max(100),
        sharp: z.string().regex(/^\d+\.\d+\.\d+$/), libvips: z.string().regex(/^\d+\.\d+\.\d+$/),
      }).optional(),
    })).min(1).max(20),
  }),
]);
function matchesAspectRatio(width: number, height: number, sourceWidth: number, sourceHeight: number) {
  if (width === sourceWidth) return height === sourceHeight;
  // Sharp can round a fractional target height differently depending on the decoder.
  return Math.abs(height - sourceHeight * width / sourceWidth) <= 1;
}

function validDerivatives({ master, derivatives, color }: Extract<z.infer<typeof imageResult>, { image_status: 'ready' }>) {
  const original = [[master.width, master.height], [master.height, master.width]];
  const [first] = derivatives;
  if (derivatives.length === 1 && first.path === `p/${master.sha256.slice(0, 12)}/${derivativeFilename(first)}`) {
    return first.format === 'jpeg' && !first.kind && original.some(([width, height]) => {
      const expectedWidth = Math.min(960, width);
      return first.width === expectedWidth && matchesAspectRatio(first.width, first.height, width, height);
    });
  }

  // Modern manifests record the encoder recipe so a restore can reproduce the same URLs (ADR-0005).
  if (!color || derivatives.some(item => !item.recipe)) return false;
  const filenames = new Map<string, typeof first>();
  for (const item of derivatives) {
    const filename = derivativeFilename(item);
    if (filenames.has(filename) || item.path !== `p/${item.sha256}/${filename}`) return false;
    filenames.set(filename, item);
  }
  const share = filenames.get('share.jpg');
  if (share?.format !== 'jpeg' || share.width !== shareDimensions.width || share.height !== shareDimensions.height) return false;
  return original.some(([width, height]) => {
    const responsive = responsiveWidths(width);
    const zoom = zoomWidth(width);
    const matches = (size: number, format: 'jpeg' | 'avif', kind?: 'zoom') => {
      const item = filenames.get(derivativeFilename({ width: size, format, kind }));
      return item && item.kind === kind && matchesAspectRatio(size, item.height, width, height);
    };
    return filenames.size === 1 + responsive.length * 2 + Number(Boolean(zoom)) &&
      responsive.every(size => matches(size, 'jpeg') && matches(size, 'avif')) &&
      (!zoom || matches(zoom, 'jpeg', 'zoom'));
  });
}
const day = z.iso.date();
const publishedPaths = z.array(z.string().max(400).regex(/^\/(?:[a-z0-9-]+\/)*$/));
const recordPublishedPaths = (db: D1Database, paths: string[]) => db.prepare(`INSERT OR IGNORE INTO published_paths
  SELECT value FROM json_each(?) WHERE EXISTS (SELECT 1 FROM launch_state WHERE cleaned = 1)`).bind(JSON.stringify(paths));
const publicationResult = z.object({
  digest: sha256,
  deployed: z.boolean(),
  publishedPaths: publishedPaths.optional(),
  ready: z.array(z.object({ id: z.string().regex(idPattern), revision: z.string().regex(/^[a-f0-9]{32}$/) })),
  withdrawalDate: day.optional(),
  withdrawalIds: z.array(z.string().regex(idPattern)).optional(),
  collectionPublications: z.array(z.object({ id: z.string().regex(idPattern), unpublishedOn: day.nullable() })).optional(),
});
const withdrawalRequest = publicationResult.pick({ withdrawalIds: true }).required();

async function chooseSlug(db: D1Database, film: { id: string; title_normalized: string; year: number | null; directors: string }) {
  const slugWords = (text: string) => text.match(/[a-z0-9]+/g)?.join('-');
  const base = [slugWords(film.title_normalized) || 'filme', film.year].filter(Boolean).join('-');
  const directors: string[] = JSON.parse(film.directors);
  const surname = slugWords(normalizeTitle(directors[0]?.trim().split(/\s+/).at(-1) ?? ''));
  const isUsed = (slug: string) => db.prepare('SELECT id FROM films WHERE slug = ? OR ? IN (SELECT value FROM json_each(slug_history))').bind(slug, slug).first();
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
  if (method === 'GET' && path === '/launch') {
    return respond(await launchInventory(env, publishable));
  }
  if (method === 'POST' && path === '/launch') {
    const body = await jsonBody(request, 1024) as { origin?: unknown; inventory?: unknown; allowEmpty?: unknown } | null;
    const origin = definitiveOrigin(body?.origin);
    if (!origin) return respond({ error: 'Confirme a origem HTTPS definitiva.' }, 400);
    const inventory = await launchInventory(env, publishable);
    if (body?.inventory !== await contentHash(new TextEncoder().encode(JSON.stringify(inventory)))) {
      return respond({ error: 'O inventário mudou. Confira novamente a simulação.' }, 409);
    }
    if (!inventory.cleaned && !inventory.realPublished && body.allowEmpty !== true) {
      return respond({ error: 'Nenhum Cartaz real publicado. Confirme o lançamento vazio explicitamente.' }, 409);
    }
    await db.prepare(`INSERT INTO launch_state (id, origin, launched_at) VALUES (1, ?, ?)
      ON CONFLICT (id) DO UPDATE SET origin = excluded.origin WHERE launch_state.cleaned = 0`)
      .bind(origin, new Date().toISOString()).run();
    const launch = await db.prepare('SELECT origin, cleaned FROM launch_state WHERE id = 1')
      .first<{ origin: string; cleaned: number }>();
    if (launch?.origin !== origin) return respond({ error: 'O domínio do lançamento já foi registrado.' }, 409);
    if (!launch.cleaned) await cleanLaunch(env, inventory);
    return respond({ ok: true });
  }
  const testFlag = /^\/test-flag(?:\/([^/]+))?$/.exec(path);
  if (testFlag && (!testFlag[1] || idPattern.test(testFlag[1]))) {
    if (method === 'GET') return respond(await testFlags(db, testFlag[1]));
    if (method === 'POST' && testFlag[1]) {
      const value = await jsonBody(request, 16);
      if (typeof value !== 'boolean') return respond({ error: 'Classificação inválida.' }, 400);
      const changed = await db.prepare(`UPDATE posters SET is_test = ?
        WHERE id = ? AND NOT EXISTS (SELECT 1 FROM launch_state) RETURNING id`).bind(Number(value), testFlag[1]).first();
      return changed ? respond({ ok: true }) : respond({ error: 'Cartaz indisponível para classificação.' }, 409);
    }
  }
  const film = /^\/films\/([^/]+)\/(title|slug|merge)$/.exec(path);
  if (method === 'POST' && film && publicIdPattern.test(film[1])) {
    const value = await jsonBody(request, 4096);
    if (typeof value !== 'string' || !value.trim() || value.length > 200) return respond({ error: 'Valor inválido.' }, 400);
    const [, id, operation] = film;
    let changed;
    if (operation === 'title') changed = await changeFilmTitle(db, id, value.trim());
    else if (operation === 'slug' && slugPattern.test(value)) changed = await changeFilmSlug(db, id, value);
    else if (operation === 'merge' && value !== id && publicIdPattern.test(value)) changed = await mergeFilms(db, id, value, publishable);
    else return respond({ error: 'Endereço ou Filme inválido.' }, 400);
    return changed ? respond({ ok: true }) : respond({ error: 'Filme indisponível ou slug reservado.' }, 409);
  }
  if (method === 'POST' && path === '/published-paths') {
    const paths = publishedPaths.safeParse(await jsonBody(request, 4 * 1024 * 1024));
    if (!paths.success) return respond({ error: 'Inventário de URLs inválido.' }, 400);
    await recordPublishedPaths(db, paths.data).run();
    return respond({ ok: true });
  }
  if (method === 'GET' && path === '/status') return respond(await status(env));
  if (method === 'GET' && path === '/snapshot') {
    const previousDay = day.safeParse(new URL(request.url).searchParams.get('withdrawalDate'));
    return respond(await snapshot(db, previousDay.success ? previousDay.data : new Date().toISOString().slice(0, 10)));
  }
  if (method === 'POST' && path === '/withdrawals') {
    const result = withdrawalRequest.safeParse(await jsonBody(request, 4 * 1024 * 1024));
    if (!result.success) return respond({ error: 'Retirada inválida.' }, 400);
    await deleteWithdrawnDerivatives(env, JSON.stringify(result.data.withdrawalIds));
    return respond({ ok: true });
  }
  if (method === 'GET' && path === '/master-erasures') return respond(await masterErasures(db));
  const eraseId = /^\/master-erasures\/([^/]+)$/.exec(path)?.[1];
  if (eraseId && idPattern.test(eraseId)) {
    if (method === 'GET') return respond(await masterErasePlan(db, eraseId));
    if (method === 'POST') {
      await finishMasterErase(env, eraseId);
      return respond({ ok: true });
    }
  }
  if (method === 'GET' && path === '/masters') {
    const { results } = await db.prepare(`SELECT DISTINCT r.master FROM reproductions r JOIN posters p ON p.id = r.poster_id
      WHERE r.master IS NOT NULL AND p.erase_master = 0 AND p.master_erase_committed_at IS NULL ORDER BY r.master`)
      .all<{ master: string }>();
    return respond(results.map(row => row.master));
  }
  function privateInput(object: R2ObjectBody | null, key?: string) {
    if (!object) return respond({ error: 'Matriz indisponível.' }, 404);
    return new Response(object.body as unknown as ReadableStream, { headers: {
      'Content-Length': String(object.size), 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex',
      'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', ETag: object.httpEtag,
      ...(key ? { 'X-Upload-Key': key } : {}),
      ...(object.customMetadata?.sha256 ? { 'X-Master-SHA256': object.customMetadata.sha256 } : {}),
    } });
  }

  if (method === 'GET' && path === '/master-inputs') {
    const { results: uploads } = await db.prepare(`SELECT r.id,
      CASE WHEN r.image_status = 'ready' THEN r.master END AS master ${masterInputs}
      ORDER BY r.id`).all<{ id: string; master: string | null }>();
    return respond(uploads);
  }
  if (method === 'GET' && path === '/legacy-masters') {
    const cursor = new URL(request.url).searchParams.get('cursor') ?? undefined;
    const page = await env.MASTERS.list({ prefix: 'masters/', cursor });
    return respond({ names: page.objects.map(object => object.key.slice('masters/'.length))
      .filter(name => masterKey.test(`masters/${name}`)), cursor: page.truncated ? page.cursor : null });
  }
  if (path.startsWith('/objects/') && masterKey.test(path.slice('/objects/'.length))) {
    const key = path.slice('/objects/'.length);
    if (method === 'GET') return privateInput(await env.MASTERS.get(key));
    if (method === 'DELETE') {
      // A CLI autenticada atesta a conferência local e envia o ETag que leu.
      const object = await env.MASTERS.head(key);
      if (object && (request.headers.get('X-Verified-Master-SHA256') !== masterKey.exec(key)?.[1] ||
          request.headers.get('If-Match') !== object.httpEtag)) {
        return respond({ error: 'A verificação da Matriz está ausente ou o objeto mudou.' }, 409);
      }
      if (object) await env.MASTERS.delete(key);
      return respond({ ok: true });
    }
  }
  if (method === 'GET' && path === '/lookup-snapshots') {
    const { results } = await db.prepare(`
      SELECT f.id AS film_id, f.title, e.source, e.external_id, e.snapshot
      FROM external_ids e JOIN films f ON f.id = e.film_id
      WHERE e.source IN ('ancine', 'wikidata') ORDER BY e.source, e.external_id
    `).all();
    return respond(results);
  }
  if (method === 'POST' && path === '/complete') {
    const result = publicationResult.safeParse(await jsonBody(request, 4 * 1024 * 1024));
    if (!result.success) return respond({ error: 'Publicação inválida.' }, 400);
    const revisions = JSON.stringify(result.data.ready);
    const now = new Date().toISOString();
    await db.batch([
      ...(result.data.deployed && result.data.publishedPaths ? [
        recordPublishedPaths(db, result.data.publishedPaths),
        db.prepare('UPDATE launch_state SET completed = 1 WHERE cleaned = 1'),
      ] : []),
      ...(result.data.deployed ? [db.prepare(`INSERT INTO publication_state VALUES (1, ?, ?) ON CONFLICT (id) DO
        UPDATE SET published_at = excluded.published_at, digest = excluded.digest
        WHERE publication_state.digest <> excluded.digest`).bind(now, result.data.digest)] : []),
      ...(result.data.withdrawalDate && result.data.withdrawalIds?.length ? [db.prepare(`UPDATE posters
        SET withdrawal_published_at = coalesce(withdrawal_published_at, ?)
        WHERE withdrawn_at IS NOT NULL AND id IN (SELECT value FROM json_each(?))`)
        .bind(result.data.withdrawalDate, JSON.stringify(result.data.withdrawalIds)), db.prepare(`UPDATE posters
        SET master_erase_committed_at = coalesce(master_erase_committed_at, ?)
        WHERE erase_master = 1 AND withdrawal_published_at IS NOT NULL AND id IN (SELECT poster_id FROM publication_queue
          WHERE (poster_id, revision) IN
            (SELECT json_extract(value, '$.id'), json_extract(value, '$.revision') FROM json_each(?)))`)
        .bind(now, revisions)] : []),
      db.prepare(`DELETE FROM publication_queue WHERE (poster_id, revision) IN
        (SELECT json_extract(value, '$.id'), json_extract(value, '$.revision') FROM json_each(?))`)
        .bind(revisions),
      // A newer editorial revision does not undo an address made public by this snapshot.
      ...(result.data.collectionPublications?.length ? [db.prepare(`UPDATE collections AS c
        SET ever_published = 1,
          unpublish_published_at = CASE WHEN changes.unpublished_on IS NULL THEN NULL
            ELSE coalesce(c.unpublish_published_at, changes.unpublished_on) END
        FROM (SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.unpublishedOn') AS unpublished_on
          FROM json_each(?)) AS changes WHERE c.id = changes.id`)
        .bind(JSON.stringify(result.data.collectionPublications))] : []),
      db.prepare(`UPDATE collections SET published_revision = revision WHERE (id, revision) IN
        (SELECT json_extract(value, '$.id'), json_extract(value, '$.revision') FROM json_each(?))`).bind(revisions),
    ]);
    return respond({ ok: true });
  }

  const image = /^\/images\/([^/]+)(\/input)?$/.exec(path);
  if (image && idPattern.test(image[1])) {
    const id = image[1];
    if (image[2] && (method === 'GET' || method === 'DELETE')) {
      const row = await db.prepare(`SELECT r.upload_key, r.master, r.image_status FROM reproductions r
        JOIN posters p ON p.id = r.poster_id WHERE r.id = ? AND r.upload_cleared_at IS NULL AND r.discarded = 0
        AND p.master_erase_committed_at IS NULL`).bind(id)
        .first<{ upload_key: string | null; master: string | null; image_status: string }>();
      const key = row?.upload_key;
      if (method === 'GET') return privateInput(key ? await env.MASTERS.get(key) : null, key ?? undefined);
      if (!key) return respond({ ok: true });
      if (row.image_status !== 'ready' || !row.master) return respond({ error: 'A entrada ainda está pendente.' }, 409);
      const hash = JSON.parse(row.master).sha256;
      if (request.headers.get('X-Verified-Master-SHA256') !== hash) {
        return respond({ error: 'A verificação da Matriz está ausente.' }, 409);
      }
      const original = await env.MASTERS.head(key);
      const etag = request.headers.get('If-Match');
      if (original && ((etag && original.httpEtag !== etag) || !await verifyStored(env.MASTERS, original, hash))) {
        return respond({ error: 'SHA-256 divergente na entrada.' }, 409);
      }
      await env.MASTERS.delete(key);
      await db.prepare('UPDATE reproductions SET upload_cleared_at = ? WHERE id = ? AND upload_key = ?')
        .bind(new Date().toISOString(), id, key).run();
      return respond({ ok: true });
    }

    if (method === 'POST' && !image[2]) {
      const result = imageResult.safeParse(await jsonBody(request, 16 * 1024));
      if (!result.success) return respond({ error: 'Resultado da imagem inválido.' }, 400);
      const data = result.data;
      if (data.image_status === 'error') {
        await db.prepare("UPDATE reproductions SET image_status = 'error', image_error = ? WHERE id = ? AND image_status = 'pending'")
          .bind(data.image_error, id).run();
      } else {
        if (!validDerivatives(data)) return respond({ error: 'Conjunto de derivados inválido.' }, 400);
        const film = await db.prepare(`SELECT f.id, f.slug, f.title_normalized, f.year, f.directors, r.upload_key
          FROM films f JOIN posters p ON p.film_id = f.id JOIN reproductions r ON r.poster_id = p.id
          WHERE f.merged_into IS NULL AND NOT ${restricted} AND r.id = ? AND r.image_status = 'pending'`).bind(id)
          .first<{ id: string; slug: string | null; title_normalized: string; year: number | null; directors: string; upload_key: string | null }>();
        if (!film) {
          const row = await db.prepare(`SELECT r.master, r.derivatives FROM reproductions r
            JOIN posters p ON p.id = r.poster_id JOIN films f ON f.id = p.film_id
            WHERE f.merged_into IS NULL AND NOT ${restricted} AND r.id = ? AND r.image_status = 'ready'`).bind(id)
            .first<{ master: string; derivatives: string }>();
          if (row?.master !== JSON.stringify(data.master) || row?.derivatives !== JSON.stringify(data.derivatives)) {
            return respond({ error: 'Reprodução indisponível para publicação.' }, 409);
          }
        } else {
          const master = data.master;
          const derivatives = data.derivatives;
          const matches = async (bucket: R2Bucket | undefined, path: string, bytes: number, sha: string, mime: string) => {
            const object = await bucket?.head(path);
            if (object?.size !== bytes || object.customMetadata?.sha256 !== sha ||
                object.httpMetadata?.contentType !== mime) return false;
            return bucket && await verifyStored(bucket, object, sha);
          };
          const originalMatches = async (uploadKey: string) => {
            const original = await env.MASTERS.head(uploadKey);
            return original?.size === master.bytes && await verifyStored(env.MASTERS, original, master.sha256);
          };
          const verified = await Promise.all([
            film.upload_key ? originalMatches(film.upload_key)
              : matches(env.MASTERS, `masters/${master.sha256}.${master.format}`, master.bytes, master.sha256, masterType[master.format]),
            ...derivatives.map(item => matches(env.DERIVATIVES, item.path, item.bytes, item.sha256, `image/${item.format}`)),
          ]);
          if (verified.includes(false)) return respond({ error: 'Matriz ou derivado ausente ou inconsistente.' }, 409);
          const slug = film.slug ?? await chooseSlug(db, film);
          const color = data.color ? JSON.stringify(data.color) : null;
          await db.batch([
            db.prepare('UPDATE films SET slug = ? WHERE id = ? AND slug IS NULL').bind(slug, film.id),
            db.prepare(`UPDATE reproductions SET image_status = 'ready', image_error = NULL, master = ?, derivatives = ?,
              color = CASE
                WHEN ? IS NULL THEN color
                WHEN json_extract(color, '$.design_reviewed') = 1 THEN
                  CASE WHEN json_type(color, '$.palette') = 'array' THEN color ELSE json_patch(?, color) END
                ELSE ? END
              WHERE id = ? AND image_status = 'pending'`).bind(JSON.stringify(data.master), JSON.stringify(data.derivatives),
                color, color, color, id),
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
    const size = Number(request.headers.get('Content-Length'));
    if (!request.body || !Number.isSafeInteger(size) || size < 1 || size > maxImageBytes) {
      return respond({ error: 'Arquivo inválido ou maior que 10 MiB.' }, 400);
    }
    const hashInPath = master?.[1] ?? /^p\/([a-f0-9]{64})\//.exec(key)?.[1];
    const hash = request.headers.get('X-Object-SHA256') ?? hashInPath;
    if (!hash || !/^[a-f0-9]{64}$/.test(hash) || (hashInPath && hash !== hashInPath)) {
      return respond({ error: 'SHA-256 divergente.' }, 400);
    }
    const contentType = master ? masterType[master[2] as keyof typeof masterType] : key.endsWith('.avif') ? 'image/avif' : 'image/jpeg';
    const reader = request.body.getReader({ mode: 'byob' });
    const prefix = new Uint8Array(Math.min(12, size));
    let offset = 0;
    while (offset < prefix.length) {
      const { value, done } = await reader.read(new Uint8Array(prefix.length - offset));
      if (done) break;
      prefix.set(value, offset);
      offset += value.length;
    }
    reader.releaseLock();
    const signature = imageType(prefix.subarray(0, offset));
    const avif = offset === 12 && new TextDecoder().decode(prefix.subarray(4)) === 'ftypavif';
    if (signature !== contentType && !(contentType === 'image/avif' && avif)) {
      await request.body.cancel();
      return respond({ error: 'O conteúdo não corresponde ao formato do arquivo.' }, 400);
    }
    const readable = fixedUpload(size, request.body, prefix.subarray(0, offset));
    try {
      if (!await storeVerified(bucket, key, readable, size, hash, {
        httpMetadata: { contentType, ...(master ? {} : { cacheControl: 'public, no-cache' }) },
        customMetadata: { sha256: hash },
      })) return respond({ error: 'Já existe um arquivo diferente nesse caminho.' }, 409);
    } catch (error) {
      if (checksumError(error)) return respond({ error: 'SHA-256 divergente.' }, 400);
      throw error;
    }
    return respond({ ok: true });
  }

  return respond({ error: 'Rota de publicação desconhecida.' }, 404);
}
