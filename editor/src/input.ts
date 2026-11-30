import { z } from 'zod';

export const maxImageBytes = 10 * 1024 * 1024;
// Covers multipart metadata and the URL-encoded design form, including all 16 notes.
export const maxMetadataBytes = 64 * 1024;

export const validationPortuguese = { error: z.locales.pt().localeError };

function optionalUrl(message: string) {
  return z.string().trim().max(2048, message).refine(value => {
    if (!value) return true;
    const url = URL.parse(value);
    return url?.protocol === 'https:' && !url.username && !url.password;
  }, message);
}

export const altTitlesLimit = 2000;
export const altTitlesSchema = z.string().max(altTitlesLimit)
  .transform(value => [...new Set(value.split(/\r?\n/).map(title => title.trim()).filter(Boolean))])
  .refine(titles => titles.every(title => title.length <= 300), 'Use até 300 caracteres por título.');

const posterFields = z.object({
  is_test: z.enum(['0', '1']).default('0').transform(Number),
  lookup_reference: z.string().max(100).default(''),
  title: z.string().trim().min(1, 'Informe o título do filme.').max(300),
  alt_titles: altTitlesSchema.prefault(''),
  year: z.union([z.literal('').transform(() => null),
    z.string().regex(/^\d{4}$/, 'Informe um ano com quatro dígitos.')
      .transform(Number).pipe(z.number().min(1000, 'Informe um ano válido.').max(9999))]),
  directors: z.string().max(500).transform(value => value.split('\n').map(name => name.trim()).filter(Boolean)),
  image_file: z.file().max(maxImageBytes, 'Escolha um arquivo de até 10 MiB.').optional(),
  upload_receipt: z.string().max(150).default(''),
  image_url: optionalUrl('Informe um endereço HTTPS válido.'),
  image_source_name: z.string().trim().max(300).default(''),
  image_source_url: optionalUrl('Informe um link HTTPS válido para a procedência do arquivo.').default(''),
  reproduction_credit: z.string().trim().max(300).default(''),
  source_name: z.string().trim().min(1, 'Informe a fonte do cartaz.').max(300),
  source_url: optionalUrl('Informe um link HTTPS válido para a fonte.'),
  caption: z.string().trim().min(1, 'Escreva a legenda para marcar para publicação.').max(1000),
  alt_text: z.string().trim().min(1, 'Escreva a descrição visual para marcar para publicação.').max(1000),
});

export type PosterInput = z.infer<typeof posterFields>;

export function posterSchema(existing: boolean, editing: boolean) {
  return posterFields.superRefine((input, ctx) => {
    if (!existing && !input.lookup_reference && input.year === null) {
      ctx.addIssue({ code: 'custom', path: ['year'], message: 'Informe um ano com quatro dígitos.' });
    }
    if (!existing && !input.lookup_reference && !input.directors.length) {
      ctx.addIssue({ code: 'custom', path: ['directors'], message: 'Informe a direção do filme.' });
    }
    const file = Boolean(input.image_file || input.upload_receipt);
    if ((!editing && !file && !input.image_url) || (file && input.image_url) || (input.image_file && input.upload_receipt)) {
      ctx.addIssue({ code: 'custom', path: ['image_url'], message: 'Escolha um arquivo ou informe um link, preenchendo apenas uma opção.' });
    }
    if (file && !input.image_source_name) {
      ctx.addIssue({ code: 'custom', path: ['image_source_name'], message: 'Informe a procedência do arquivo.' });
    }
  });
}

export const uploadSizeSchema = z.string().regex(/^\d{1,8}$/).transform(Number)
  .pipe(z.number().min(1).max(maxImageBytes));

export function imageType(bytes: Uint8Array) {
  const starts = (signature: number[], offset = 0) =>
    signature.every((byte, index) => bytes[offset + index] === byte);

  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts([0x49, 0x49, 0x2a, 0]) || starts([0x4d, 0x4d, 0, 0x2a])) return 'image/tiff';
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  return null;
}

export async function boundedBytes(request: Request | Response, limit: number) {
  if (Number(request.headers.get('Content-Length')) > limit || !request.body) return null;

  const reader = request.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(new Uint8Array(value));
    }
    return new Blob(chunks).bytes();
  } catch {
    return null;
  }
}

export async function boundedForm(request: Request, limit: number) {
  try {
    const bytes = await boundedBytes(request, limit);
    return bytes && await new Response(bytes, {
      headers: { 'Content-Type': request.headers.get('Content-Type') ?? '' },
    }).formData();
  } catch {
    return null;
  }
}
