
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { lookupIdentity, lookupRecord, maxLookupBytes, maxLookupRecordBytes } from '@cartazes/lookup';
import type { LookupIdentity, LookupRecord } from '@cartazes/lookup';
import { normalizeTitle } from '@cartazes/normalize';
import { z } from 'zod';
import { bearerAuthorized, toHex } from './auth.ts';
import { respond } from './http.ts';
import { boundedBytes } from './input.ts';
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

async function contentDigest(bytes: Uint8Array<ArrayBuffer>) {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

async function storeLookupObject(bucket: R2Bucket, key: string, bytes: Uint8Array<ArrayBuffer>, digest: string) {
  const written = await bucket.put(key, bytes, { onlyIf: { etagDoesNotMatch: '*' }, sha256: digest });
  if (written) return true;
  const existing = await bucket.head(key);
  if (!existing || existing.size !== bytes.length) return false;
  if (existing.checksums.sha256) return toHex(new Uint8Array(existing.checksums.sha256)) === digest;
  // Compatibilidade com objetos gravados antes dos checksums.
  const object = await bucket.get(key);
  return Boolean(object && await contentDigest(new Uint8Array(await object.arrayBuffer())) === digest);
}

export async function lookupUpload(request: Request, env: LookupEnv) {
  const headers = privateHeaders;
  if (env.LOOKUP_WRITE_ENV !== 'test' || !env.LOOKUP) return new Response(null, { status: 404, headers });
  if (!await bearerAuthorized(env.LOOKUP_UPLOAD_TOKEN, request.headers.get('Authorization'))) {
    return new Response(null, { status: 401, headers });
  }
  const version = new URL(request.url).pathname.slice('/api/lookup/'.length);
  if (request.method !== 'PUT' || !versionPattern.test(version)) return new Response(null, { status: 404, headers });

  const gzip = await boundedBytes(request, maxLookupBytes);
  if (!gzip?.length) return new Response(null, { status: 413, headers });
  const decoded = new Blob([gzip]).stream().pipeThrough(new DecompressionStream('gzip'));
  const records = await boundedBytes(new Response(decoded), maxLookupBytes);
  if (!records || records[0] !== 0x5b || records.at(-1) !== 0x5d || await contentDigest(records) !== version) {
    return new Response(null, { status: 422, headers });
  }

  if (!await storeLookupObject(env.LOOKUP, versionKey(version, 'gzip'), gzip, await contentDigest(gzip)) ||
      !await storeLookupObject(env.LOOKUP, versionKey(version, 'records'), records, version)) {
    return new Response(null, { status: 409, headers });
  }
  await env.LOOKUP.put('current', version);
  return new Response(null, { status: 204, headers });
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
  const head = await bucket.head(key);
  if (!head || offset + length >= head.size) return null;
  // Inclui os delimitadores do array para verificar o intervalo enviado pelo navegador.
  const object = await bucket.get(key, { range: { offset: offset - 1, length: length + 2 } });
  if (!object) return null;
  const bytes = new Uint8Array(await object.arrayBuffer());
  if (bytes.length !== length + 2 || ![0x5b, 0x2c].includes(bytes[0]) ||
      ![0x2c, 0x5d].includes(bytes.at(-1)!)) return null;
  try {
    return lookupRecord.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(1, -1))));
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
    SELECT f.title, f.year, f.directors, e.external_id AS cpb, p.caption, p.id AS poster_id
    FROM films f LEFT JOIN external_ids e ON e.film_id = f.id AND e.source = 'ancine'
    LEFT JOIN posters p ON p.film_id = f.id AND p.is_primary = 1 WHERE f.id = ?
  `).bind(filmId).first<Parameters<typeof filmPage>[0]>();
  return film ? respond(filmPage(film)) : respond('Filme não encontrado.', 404);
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
