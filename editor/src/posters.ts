import { tmdbImageOrigin } from '@cartazes/lookup';
import { colorFamilies } from '@cartazes/publication';
import type { ColorFamily } from '@cartazes/publication';
import { ulid } from 'ulid';
import { listPosters, readPosterTarget, repeatedSources, saveColorFamilies, savePoster, type PosterTarget } from './archive.ts';
import { sessionSeconds, sign, verify } from './auth.ts';
import { authorizeUpload, readStagedImage, uploadOrigin } from './direct-upload.ts';
import { designInput } from './design.ts';
import type { Env } from './env.ts';
import { pagePolicy, redirect, respond } from './http.ts';
import { boundedForm, maxImageBytes, maxMetadataBytes, posterSchema, uploadSizeSchema, validationPortuguese } from './input.ts';
import { readLookupRecord } from './lookup.ts';
import { editorPublicationStatus } from './publication.ts';
import { editorPage } from './view.ts';

function posterRoute(target?: PosterTarget) {
  if (target?.mode === 'edit') return `/cartazes/editar/${target.id}`;
  if (target?.mode === 'additional') return `/filmes/${target.id}/novo-cartaz`;
  return '/cartazes';
}

function posterScope(session: string, target?: PosterTarget) {
  return target ? `poster:${session}:${posterRoute(target)}` : `poster:${session}`;
}

async function editorResponse(request: Request, env: Env, session: string, origin: string | null, target?: PosterTarget) {
  const [record, launch] = await Promise.all([target && readPosterTarget(env.DB, target),
    env.DB.prepare('SELECT 1 FROM launch_state').first()]);
  if (target && !record) return { error: respond('Ficha não encontrada.', 404) } as const;
  if (record?.withdrawn_at) return { error: redirect(`/direitos/${target!.id}`) } as const;
  const initial = record ? {
    title: record.title, year: record.year ?? '', directors: JSON.parse(record.directors).join('\n'),
    reproduction_credit: record.reproduction_credit,
    is_test: String(record.is_test), caption: record.caption, alt_text: record.alt_text, source_name: record.source_name, source_url: record.source_url,
  } : {};

  const saved = new URL(request.url).searchParams.get('salvo');
  const connect = origin ? `'self' ${origin}` : "'self'";
  const headers = { 'Content-Security-Policy': `${pagePolicy}; connect-src ${connect}${env.LOOKUP ? "; img-src 'self' " + tmdbImageOrigin : ''}` };
  const render = async (
    data: Record<string, unknown> = initial,
    errors: Record<string, string[]> = {},
    status = 200,
    message = '',
    existingFilm = '',
    duplicate?: { posters: Awaited<ReturnType<typeof repeatedSources>>; key: string; token: string },
  ) => {
    const token = duplicate?.token ?? await sign(env.SESSION_SECRET, posterScope(session, target), ulid(), sessionSeconds);
    const [posters, publication] = await Promise.all([listPosters(env.DB), editorPublicationStatus(env.DB)]);
    const html = editorPage({
      posters,
      publication,
      action: `${posterRoute(target)}/${token}`,
      target: target && record ? { ...target, filmId: record.film_id, title: record.title } : undefined,
      duplicate,
      form: { ...data, ...lockedFilm },
      errors,
      saved: saved === 'rascunho' ? 'draft' : saved === '1' ? 'queued' : null,
      message,
      existingFilm,
      directUpload: Boolean(origin),
      lookupEnabled: !target && Boolean(env.LOOKUP),
      testFlagEnabled: !launch,
    });
    return respond(html, status, headers);
  };
  const lockedFilm = record ? { title: initial.title, year: String(initial.year), directors: initial.directors, lookup_reference: '' } : {};
  return { render, lockedFilm, record, launch } as const;
}

export async function showEditor(request: Request, env: Env, session: string, target?: PosterTarget) {
  const page = await editorResponse(request, env, session, uploadOrigin(env), target);
  return page.error ?? page.render();
}

export async function authorizePosterUpload(request: Request, env: Env, session: string, token: string, target?: PosterTarget) {
  const origin = uploadOrigin(env);
  const id = await verify(env.SESSION_SECRET, posterScope(session, target), token);
  if (!origin || !id) return respond('Autorização de envio indisponível.', 403);

  const form = await boundedForm(request, 1024);
  const checksum = form?.get('sha256');
  if (!uploadSizeSchema.safeParse(form?.get('size')).success ||
      typeof checksum !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(checksum)) {
    return respond('Escolha uma imagem de até 10 MiB.', 422);
  }

  const authorization = await authorizeUpload(env, origin, env.SESSION_SECRET, `upload:${session}:${id}`, checksum);
  return respond(JSON.stringify(authorization), 200, { 'Content-Type': 'application/json; charset=utf-8' });
}

export async function submitPoster(request: Request, env: Env, session: string, token: string, target?: PosterTarget) {
  const origin = uploadOrigin(env);
  const id = await verify(env.SESSION_SECRET, posterScope(session, target), token);
  const page = await editorResponse(request, env, session, origin, target);
  if (page.error) return page.error;
  const { render, lockedFilm, record, launch } = page;
  // Bound the multipart envelope as well as the file itself.
  const form = await boundedForm(request, maxMetadataBytes + (origin ? 0 : maxImageBytes));
  const data = form ? Object.fromEntries(form) : {};
  // A blank file control can arrive as text or an empty File.
  if (data.image_file === '' ||
    (data.image_file instanceof File && data.image_file.size === 0)) delete data.image_file;
  if (!id) return render(data, {}, 403, 'O formulário expirou. Confira os dados e envie novamente.');
  if (!form) return render({}, {}, 400, 'Use uma imagem de até 10 MiB e confira os campos do formulário.');

  const editing = target?.mode === 'edit';
  const result = posterSchema(Boolean(target), editing).safeParse({ reproduction_credit: record?.reproduction_credit ?? '', ...data, ...lockedFilm, is_test: launch ? String(record?.is_test ?? 0) : data.is_test }, validationPortuguese);
  const design = designInput(editing ? {} : data);
  if (!result.success || Object.keys(design.errors).length) {
    return render(data, { ...(!result.success && result.error.flatten().fieldErrors), ...design.errors }, 422);
  }
  const reference = result.data.lookup_reference;
  const lookup = reference ? await readLookupRecord(env.LOOKUP, reference) : null;
  if (reference && !lookup) {
    return render({ ...data, lookup_reference: '' }, {}, 422, 'Busque e selecione o filme novamente ou cadastre manualmente.');
  }
  if (lookup && lookup.year !== null && result.data.year === null) {
    return render(data, { year: ['Informe um ano com quatro dígitos.'] }, 422);
  }
  if (lookup?.directors.length && !result.data.directors.length) {
    return render(data, { directors: ['Informe a direção do filme.'] }, 422);
  }

  if (origin && result.data.image_file) return render(data, { image_file: ['Envie o arquivo pelo formulário do editor.'] }, 422);
  let staged: Awaited<ReturnType<typeof readStagedImage>> = null;
  if (result.data.upload_receipt) {
    const upload = origin && await verify(env.SESSION_SECRET, `upload:${session}:${id}`, result.data.upload_receipt);
    staged = upload ? await readStagedImage(env.MASTERS, upload) : null;
    if (!staged) return render(data, { image_file: ['Selecione e envie novamente uma imagem de até 10 MiB.'] }, 422);
  }
  const posters = await repeatedSources(env.DB, result.data, editing ? target.id : id,
    editing ? [record?.source_url ?? null, record?.image_source_url ?? null] : []);
  const key = JSON.stringify([result.data.source_url, result.data.image_source_url, result.data.image_url, posters.map(poster => poster.id)]);
  if (posters.length && data.duplicate_confirmation !== key) {
    return render(data, {}, 409, '', '', { posters, key, token });
  }
  const saved = await savePoster(env.DB, env.MASTERS, id, result.data, design.json, staged ?? undefined, lookup, target);
  if (saved && typeof saved !== 'string' && saved.withdrawn) return redirect(`/direitos/${target!.id}`);
  if (typeof saved === 'string') return render(data, { image_file: [saved] }, 422);
  if (saved?.existing) {
    // Nada é gravado: o formulário volta com o que a Giu digitou e o link para a ficha.
    return render(data, {}, 409, 'Este filme já está no acervo. Nada foi salvo; os dados que você digitou continuam abaixo.',
      saved.existing);
  }
  return redirect(`${editing ? posterRoute(target) : '/'}?salvo=${saved?.draft ? 'rascunho' : '1'}`);
}

export async function submitColorFamilies(request: Request, env: Env, session: string, reproductionId: string) {
  const form = await boundedForm(request, 4096);
  const families = [...new Set(form?.getAll('color_family'))];
  if (!form || families.some(value => typeof value !== 'string' || !Object.hasOwn(colorFamilies, value))) {
    const page = await editorResponse(request, env, session, uploadOrigin(env));
    return page.error ?? page.render({}, {}, 422, 'Confira as Famílias de cor.');
  }
  const result = await saveColorFamilies(env.DB, reproductionId, families as ColorFamily[]);
  if (!result.meta.changes) return respond('Reprodução não encontrada.', 404);
  return redirect('/?salvo=1');
}
