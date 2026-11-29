import { normalizeTitle } from '@cartazes/normalize';
import { z } from 'zod';

export const maxLookupBytes = 16 * 1024 * 1024;
export const maxLookupRecordBytes = 16 * 1024;
export const posterPath = z.string().regex(/^\/[A-Za-z0-9_-]{1,100}\.(?:jpg|png|webp)$/);
export const tmdbImageOrigin = 'https://image.tmdb.org';
export const tmdbOriginal = tmdbImageOrigin + '/t/p/original';

export function cacheAge(fetchedAt: string, now = Date.now()) {
  const fetched = new Date(fetchedAt);
  if (!Number.isFinite(+fetched) || +fetched > now) return 'expired';
  for (const months of [6, 5]) {
    const end = new Date(fetched);
    const day = end.getUTCDate();
    end.setUTCDate(1);
    end.setUTCMonth(end.getUTCMonth() + months);
    const last = new Date(end);
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    end.setUTCDate(Math.min(day, last.getUTCDate()));
    if (now >= +end) return months === 6 ? 'expired' : 'renew';
  }
  return 'fresh';
}

export const lookupIdentity = z.object({
  ids: z.strictObject({
    ancine: z.string().regex(/^B\d{12,13}$/).optional(),
    wikidata: z.string().regex(/^Q[1-9]\d*$/).max(24).optional(),
    tmdb: z.string().regex(/^[1-9]\d{0,9}$/).optional(),
  }).refine(ids => (ids.ancine || ids.wikidata) && (!ids.tmdb || ids.wikidata)),
  title_normalized: z.string().max(300),
  year: z.number().int().min(1000).max(9999).nullable(),
});

export const lookupSnapshot = z.strictObject({
  ...lookupIdentity.shape,
  key: z.string(),
  title: z.string().min(1).max(300).refine(title => title.trim() === title),
  title_source: z.enum(['ancine', 'wikidata']),
  directors: z.array(z.string().min(1).refine(name => !/[\r\n]/.test(name)))
    .refine(names => names.join('\n').length <= 500),
  countries: z.array(z.string().regex(/^[A-Z]{2}$/)).refine(countries => countries.includes('BR')),
  work_type: z.enum(['fiction', 'documentary', 'animation']).nullable(),
  runtime_min: z.number().nonnegative().nullable(),
  poster_suggestions: z.array(posterPath).max(4),
  tmdb_fetched_at: z.iso.datetime().optional(),
}).refine(record => record.key === (record.ids.ancine ? 'ancine:' + record.ids.ancine : 'wikidata:' + record.ids.wikidata), { path: ['key'] })
  .refine(record => Boolean(record.ids[record.title_source]), { path: ['title_source'] })
  .refine(record => Boolean(record.poster_suggestions.length) === Boolean(record.tmdb_fetched_at), { path: ['tmdb_fetched_at'] })
  .refine(record => record.title_normalized === normalizeTitle(record.title), { path: ['title_normalized'] });

// Snapshots anteriores ao arredondamento no ETL podem guardar minutos fracionários.
export const lookupRecord = lookupSnapshot.safeExtend({
  runtime_min: z.number().int().nonnegative().nullable(),
});

export type LookupIdentity = z.infer<typeof lookupIdentity>;
export type LookupRecord = z.infer<typeof lookupRecord>;

export function validateLookupRecords(records: unknown): asserts records is LookupRecord[] {
  if (!Array.isArray(records)) throw new Error('Base de apoio: esperava uma lista de registros.');
  const encoder = new TextEncoder();
  const seen = new Set<string>();
  for (const [index, record] of records.entries()) {
    const parsed = lookupRecord.safeParse(record);
    if (!parsed.success) {
      const field = parsed.error.issues[0].path.join('.');
      throw new Error(`Base de apoio: registro ${index + 1} inválido (${field || 'campos'}).`);
    }
    if (encoder.encode(JSON.stringify(record)).length > maxLookupRecordBytes) {
      throw new Error(`Base de apoio: registro ${index + 1} excede o tamanho máximo.`);
    }
    for (const [source, id] of Object.entries(parsed.data.ids)) {
      if (!id || source === 'tmdb') continue;
      const key = source + ':' + id;
      if (seen.has(key)) throw new Error(`Base de apoio: ID duplicado (${key}).`);
      seen.add(key);
    }
  }
}
