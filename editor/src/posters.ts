import { colorFamilies } from '@cartazes/publication';
import type { ColorFamily } from '@cartazes/publication';
import { ulid } from 'ulid';
import { listPosters, saveColorFamilies, savePoster } from './archive.ts';
import { sessionSeconds, sign, verify } from './auth.ts';
import { authorizeUpload, readStagedImage, uploadOrigin } from './direct-upload.ts';
import type { Env } from './env.ts';
import { pagePolicy, redirect, respond } from './http.ts';
import { boundedForm, maxImageBytes, posterSchema, uploadSizeSchema, validationPortuguese } from './input.ts';
import { editorPublicationStatus } from './publication.ts';
import { editorPage } from './view.ts';

const formOverhead = 32 * 1024;

function editorResponse(request: Request, env: Env, session: string, origin: string | null) {
  const saved = new URL(request.url).searchParams.get('salvo') === '1';
  const headers: Record<string, string> = origin ? { 'Content-Security-Policy': `${pagePolicy}; connect-src 'self' ${origin}` } : {};
  return async (
    data: Record<string, unknown> = {},
    errors: Record<string, string[]> = {},
    status = 200,
    message = '',
  ) => {
    const token = await sign(env.SESSION_SECRET, `poster:${session}`, ulid(), sessionSeconds);
    const [posters, publication] = await Promise.all([listPosters(env.DB), editorPublicationStatus(env.DB)]);
    const html = editorPage({
      posters,
      publication,
      token,
      form: data,
      errors,
      saved,
      message,
      directUpload: Boolean(origin),
    });
    return respond(html, status, headers);
  };
}

export function showEditor(request: Request, env: Env, session: string) {
  return editorResponse(request, env, session, uploadOrigin(env))();
}

export async function authorizePosterUpload(request: Request, env: Env, session: string, token: string) {
  const origin = uploadOrigin(env);
  const id = await verify(env.SESSION_SECRET, `poster:${session}`, token);
  if (!origin || !id) return respond('Autorização de envio indisponível.', 403);

  const form = await boundedForm(request, 1024);
  if (!uploadSizeSchema.safeParse(form?.get('size')).success) {
    return respond('Escolha uma imagem de até 10 MiB.', 422);
  }

  const authorization = await authorizeUpload(env, origin, env.SESSION_SECRET, `upload:${session}:${id}`);
  return respond(JSON.stringify(authorization), 200, { 'Content-Type': 'application/json; charset=utf-8' });
}

export async function submitPoster(request: Request, env: Env, session: string, token: string) {
  const origin = uploadOrigin(env);
  const id = await verify(env.SESSION_SECRET, `poster:${session}`, token);
  const render = editorResponse(request, env, session, origin);
  // Bound the multipart envelope as well as the file itself.
  const form = await boundedForm(request, origin ? formOverhead : maxImageBytes + formOverhead);
  const data = form ? Object.fromEntries(form) : {};
  // A blank file control can arrive as text or an empty File.
  if (data.image_file === '' ||
    (data.image_file instanceof File && data.image_file.size === 0)) delete data.image_file;
  if (!id) return render(data, {}, 403, 'O formulário expirou. Confira os dados e envie novamente.');
  if (!form) return render({}, {}, 400, 'Use uma imagem de até 10 MiB e confira os campos do formulário.');

  const result = posterSchema.safeParse(data, validationPortuguese);
  if (!result.success) return render(data, result.error.flatten().fieldErrors, 422);

  if (origin && result.data.image_file) return render(data, { image_file: ['Envie o arquivo pelo formulário do editor.'] }, 422);
  let staged: ArrayBuffer | undefined;
  if (result.data.upload_receipt) {
    const upload = origin && await verify(env.SESSION_SECRET, `upload:${session}:${id}`, result.data.upload_receipt);
    const bytes = upload && await readStagedImage(env.MASTERS, upload);
    if (!bytes) return render(data, { image_file: ['Selecione e envie novamente uma imagem de até 10 MiB.'] }, 422);
    staged = bytes;
  }
  const error = await savePoster(env.DB, env.MASTERS, id, result.data, staged);
  if (error) return render(data, { image_file: [error] }, 422);
  return redirect('/?salvo=1');
}

export async function submitColorFamilies(request: Request, env: Env, session: string, reproductionId: string) {
  const form = await boundedForm(request, 4096);
  const families = [...new Set(form?.getAll('color_family'))];
  if (!form || families.some(value => typeof value !== 'string' || !Object.hasOwn(colorFamilies, value))) {
    return editorResponse(request, env, session, uploadOrigin(env))({}, {}, 422, 'Confira as Famílias de cor.');
  }
  const result = await saveColorFamilies(env.DB, reproductionId, families as ColorFamily[]);
  if (!result.meta.changes) return respond('Reprodução não encontrada.', 404);
  return redirect('/?salvo=1');
}
