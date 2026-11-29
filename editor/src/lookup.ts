
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { lookupIdentity, lookupRecord, maxLookupBytes, maxLookupRecordBytes } from '@cartazes/lookup';
import type { LookupIdentity, LookupRecord } from '@cartazes/lookup';
import { normalizeTitle } from '@cartazes/normalize';
import { z } from 'zod';
import { bearerAuthorized } from './auth.ts';
import { respond } from './http.ts';
import { boundedBytes } from './input.ts';
import { fixedUpload } from './fixed-upload.ts';
import { checksumError, storedChecksum, storeVerified } from './r2.ts';
import { filmPage } from './view.ts';

export interface LookupEnv {
  DB: D1Database;
  LOOKUP?: R2Bucket;
  LOOKUP_UPLOAD_TOKEN?: string;
  LOOKUP_WRITE_ENV?: string;
}

const versionPattern = /^[a-f0-9]{64}$/;
const privateHeaders = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
  'X-Content-Type-Options': 'nosniff',
};
const versionKey = (version: string, kind: string) => 'lookup-' + version + '.json' + (kind === 'gzip' ? '.gz' : '');

export async function lookupUpload(request: Request, env: LookupEnv) {
  const reply = (status: number) => new Response(null, { status, headers: privateHeaders });
  const bucket = env.LOOKUP;
  if (env.LOOKUP_WRITE_ENV !== 'test' || !bucket) return reply(404);
  if (!await bearerAuthorized(env.LOOKUP_UPLOAD_TOKEN, request.headers.get('Authorization'))) return reply(401);
  const match = /^\/api\/lookup\/([a-f0-9]{64})(\/records)?$/.exec(new URL(request.url).pathname);
  if (request.method !== 'PUT' || !match) return reply(404);
  const [, version, isRecords] = match;
  const size = Number(request.headers.get('Content-Length'));
  if (!request.body || !Number.isSafeInteger(size) || size < 1 || size > maxLookupBytes) return reply(413);
  const digest = isRecords ? version : request.headers.get('X-Gzip-SHA256');
  if (!digest || !versionPattern.test(digest)) return reply(422);
  const recordsKey = versionKey(version, 'records');
  if (!isRecords && storedChecksum(await bucket.head(recordsKey)) !== version) return reply(409);
  const key = isRecords ? recordsKey : versionKey(version, 'gzip');
  try {
    // Reenviar a versão ativa permite completar os checksums das Bases antigas.
    if (!await storeVerified(bucket, key, fixedUpload(size, request.body), size, digest, {}, true)) return reply(409);
  } catch (error) {
    if (checksumError(error)) return reply(422);
    throw error;
  }
  if (!isRecords) await bucket.put('current', version);
  return reply(204);
}

export async function readLookup(env: LookupEnv) {
  const pointer = await env.LOOKUP?.get('current');
  const version = await pointer?.text();
  const gzip = version && versionPattern.test(version) && await env.LOOKUP?.get(versionKey(version, 'gzip'));
  if (!gzip) return new Response(null, { status: 404, headers: privateHeaders });
  const response: ResponseInit & { encodeBody: 'manual' } = {
    encodeBody: 'manual',
    headers: { ...privateHeaders, 'Content-Type': 'application/json; charset=utf-8',
      'Content-Encoding': 'gzip', 'X-Lookup-Version': version },
  };
  return new Response(gzip.body as unknown as ReadableStream, response);
}

export async function readLookupRecord(bucket: R2Bucket | undefined, reference: string): Promise<LookupRecord | null> {
  const match = /^([0-9a-f]{64}):(\d{1,8}):(\d{1,5})$/.exec(reference);
  if (!bucket || !match) return null;
  const [, version, start, size] = match;
  const offset = Number(start);
  const length = Number(size);
  if (offset < 1 || length < 2 || length > maxLookupRecordBytes || offset + length >= maxLookupBytes) return null;
  const key = versionKey(version, 'records');
  // Inclui os delimitadores do array para verificar o intervalo enviado pelo navegador.
  const object = await bucket.get(key, { range: { offset: offset - 1, length: length + 2 } }).catch(error => {
    if (error instanceof Error && /range/i.test(error.message)) return null;
    throw error;
  });
  if (!object) return null;
  if (offset + length >= object.size) {
    await object.body.cancel();
    return null;
  }
  const bytes = new Uint8Array(await object.arrayBuffer());
  if (bytes.length !== length + 2 || ![0x5b, 0x2c].includes(bytes[0]) ||
      ![0x2c, 0x5d].includes(bytes.at(-1)!)) return null;
  try {
    const record = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(1, -1)));
    // The upload CLI validates all records before R2 checks the content-addressed version.
    // Keep schema validation for older objects, where that provenance is unavailable.
    if (storedChecksum(object) === version && record && record.key === 'ancine:' + record.ids?.ancine &&
        typeof record.title === 'string' && typeof record.title_normalized === 'string' &&
        Array.isArray(record.directors) && Array.isArray(record.countries)) return record as LookupRecord;
    return lookupRecord.parse(record);
  } catch {
    return null;
  }
}

export async function existingFilm(db: D1Database, record: LookupIdentity & { title?: string }) {
  const film = await db.prepare(`
    SELECT id FROM films WHERE id = (
      SELECT film_id FROM external_ids WHERE source = 'ancine' AND external_id = ?
    ) OR (title_normalized = ? AND year = ? AND (title_normalized <> '' OR title = ?) AND NOT EXISTS (
      SELECT 1 FROM external_ids WHERE film_id = films.id AND source = 'ancine'
    ))
    ORDER BY (id = (SELECT film_id FROM external_ids WHERE source = 'ancine' AND external_id = ?)) DESC, id
    LIMIT 1
  `).bind(record.ids.ancine, record.title_normalized, record.year, record.title ?? null, record.ids.ancine).first<{ id: string }>();
  if (film || record.year === null || !record.title_normalized.includes(' e ')) return film?.id;
  const legacy = await db.prepare(`
    SELECT id, title FROM films WHERE year = ? AND instr(title, '&') > 0 AND NOT EXISTS (
      SELECT 1 FROM external_ids WHERE film_id = films.id AND source = 'ancine'
    ) ORDER BY id
  `).bind(record.year).all<{ id: string; title: string }>();
  return legacy.results.find(candidate => normalizeTitle(candidate.title) === record.title_normalized)?.id;
}

export async function showFilm(db: D1Database, filmId: string) {
  const film = await db.prepare(`
    SELECT f.id, f.title, f.year, f.directors, e.external_id AS cpb
    FROM films f LEFT JOIN external_ids e ON e.film_id = f.id AND e.source = 'ancine' WHERE f.id = ?
  `).bind(filmId).first<Parameters<typeof filmPage>[0]>();
  if (!film) return respond('Filme não encontrado.', 404);
  const posters = await db.prepare(`SELECT id, caption, is_primary, withdrawn_at FROM posters
    WHERE film_id = ? ORDER BY is_primary DESC, id`).bind(filmId).all<Parameters<typeof filmPage>[1][number]>();
  return respond(filmPage(film, posters.results));
}

export async function lookupMatches(request: Request, db: D1Database) {
  const bytes = await boundedBytes(request, 16 * 1024);
  let body: unknown;
  try {
    body = bytes && JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return new Response(null, { status: 400, headers: privateHeaders });
  }
  const input = z.array(lookupIdentity.extend({ title: z.string().max(300).optional() })).max(8).safeParse(body);
  if (!input.success) return new Response(null, { status: 400, headers: privateHeaders });
  const ids = await Promise.all(input.data.map(record => existingFilm(db, record)));
  return Response.json(ids, { headers: privateHeaders });
}
