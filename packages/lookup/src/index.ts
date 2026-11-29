import { normalizeTitle } from '@cartazes/normalize';
import { z } from 'zod';

export const maxLookupBytes = 16 * 1024 * 1024;
export const maxLookupRecordBytes = 16 * 1024;
export const lookupIdentity = z.object({
  ids: z.strictObject({ ancine: z.string().regex(/^B\d{12,13}$/) }),
  title_normalized: z.string().max(300),
  year: z.number().int().min(1000).max(9999).nullable(),
});

export const lookupSnapshot = z.strictObject({
  ...lookupIdentity.shape,
  key: z.string(),
  title: z.string().min(1).max(300).refine(title => title.trim() === title),
  title_source: z.literal('ancine'),
  directors: z.array(z.string().min(1).refine(name => !/[\r\n]/.test(name)))
    .refine(names => names.join('\n').length <= 500),
  countries: z.array(z.string().regex(/^[A-Z]{2}$/)).refine(countries => countries.includes('BR')),
  work_type: z.enum(['fiction', 'documentary', 'animation']),
  runtime_min: z.number().nonnegative().nullable(),
  poster_suggestions: z.tuple([]),
}).refine(record => record.key === 'ancine:' + record.ids.ancine, { path: ['key'] })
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
    const cpb = parsed.data.ids.ancine;
    if (seen.has(cpb)) throw new Error(`Base de apoio: CPB duplicado (${cpb}).`);
    seen.add(cpb);
  }
}
