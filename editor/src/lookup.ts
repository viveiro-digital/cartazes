
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { z } from 'zod';
import { bearerAuthorized } from './auth.ts';
import { respond } from './http.ts';
import { boundedBytes } from './input.ts';
import { filmPage } from './view.ts';

export interface LookupEnv {
  DB: D1Database;
  LOOKUP?: R2Bucket;
  LOOKUP_UPLOAD_TOKEN?: string;
}

const versionPattern = /^[a-f0-9]{64}$/;
const maxBytes = 16 * 1024 * 1024;
const maxRecordBytes = 16 * 1024;
const cpb = z.string().regex(/^[A-Za-z0-9]{1,64}$/);
const lookupIdentity = z.object({
  ids: z.object({ ancine: cpb }),
  title_normalized: z.string().min(1).max(300),
  year: z.number().int().min(1000).max(9999).nullable(),
});
const recordSchema = lookupIdentity.extend({
  key: z.string(),
  title: z.string().min(1).max(300),
  title_source: z.literal('ancine'),
  directors: z.array(z.string()),
  countries: z.array(z.string().regex(/^[A-Z]{2}$/)).refine(countries => countries.includes('BR')),
  work_type: z.enum(['fiction', 'documentary', 'animation']),
  runtime_min: z.number().nonnegative().nullable(),
  poster_suggestions: z.tuple([]),
}).refine(record => record.key === 'ancine:' + record.ids.ancine);
export type LookupRecord = z.infer<typeof recordSchema>;

const privateHeaders = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
  'X-Content-Type-Options': 'nosniff',
};
const versionKey = (version: string, kind: string) => 'lookup-' + version + '.json' + (kind === 'gzip' ? '.gz' : '');

export async function lookupUpload(request: Request, env: LookupEnv) {
  const headers = privateHeaders;
  if (!await bearerAuthorized(env.LOOKUP_UPLOAD_TOKEN, request.headers.get('Authorization'))) {
    return new Response(null, { status: 401, headers });
  }
  if (!env.LOOKUP) return new Response(null, { status: 503, headers });
  const { pathname } = new URL(request.url);
  const [version, kind, extra] = pathname.slice('/api/lookup/'.length).split('/');
  if (request.method !== 'PUT' || !versionPattern.test(version) || extra !== undefined) {
    return new Response(null, { status: 404, headers });
  }
  if (kind === 'current') {
    if (!(await Promise.all(['gzip', 'records'].map(format => env.LOOKUP!.head(versionKey(version, format))))).every(Boolean)) {
      return new Response(null, { status: 409, headers });
    }
    await env.LOOKUP.put('current', version);
  } else if (kind === 'gzip' || kind === 'records') {
    const bytes = await boundedBytes(request, maxBytes);
    if (!bytes?.length) return new Response(null, { status: 413, headers });
    if (kind === 'gzip' && (bytes[0] !== 0x1f || bytes[1] !== 0x8b)) {
      return new Response(null, { status: 422, headers });
    }
    if (kind === 'records') {
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      if (hex !== version || bytes[0] !== 0x5b || bytes.at(-1) !== 0x5d) {
        return new Response(null, { status: 422, headers });
      }
    }
    await env.LOOKUP.put(versionKey(version, kind), bytes, { onlyIf: { etagDoesNotMatch: '*' } });
  } else {
    return new Response(null, { status: 404, headers });
  }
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
  if (offset < 1 || length < 2 || length > maxRecordBytes || offset + length >= maxBytes) return null;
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
    return recordSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(1, -1))));
  } catch {
    return null;
  }
}

export async function existingFilm(db: D1Database, record: z.infer<typeof lookupIdentity>) {
  const film = await db.prepare(`
    SELECT id FROM films WHERE id = (
      SELECT film_id FROM external_ids WHERE source = 'ancine' AND external_id = ?
    ) OR (title_normalized = ? AND year = ? AND NOT EXISTS (
      SELECT 1 FROM external_ids WHERE film_id = films.id AND source = 'ancine'
    ))
    ORDER BY (id = (SELECT film_id FROM external_ids WHERE source = 'ancine' AND external_id = ?)) DESC, id
    LIMIT 1
  `).bind(record.ids.ancine, record.title_normalized, record.year, record.ids.ancine).first<{ id: string }>();
  return film?.id;
}

export async function showFilm(db: D1Database, filmId: string) {
  const film = await db.prepare(`
    SELECT f.title, f.year, f.directors, e.external_id AS cpb, p.caption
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
  const input = z.array(lookupIdentity).max(8).safeParse(body);
  if (!input.success) return new Response(null, { status: 400, headers: privateHeaders });
  const ids = await Promise.all(input.data.map(record => existingFilm(db, record)));
  return Response.json(ids, { headers: privateHeaders });
}
