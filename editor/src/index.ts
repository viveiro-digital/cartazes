import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { ulid } from 'ulid';
import { authenticate, loginSchema, sessionSeconds, sign, verify } from './auth.ts';
import type { AuthConfig } from './auth.ts';
import { listDesignNotes, listPosters, readPosterDesign, savePoster, updatePosterDesign } from './archive.ts';
import { authorizeUpload, directUploadScript, readStagedImage, uploadOrigin } from './direct-upload.ts';
import type { UploadConfig } from './direct-upload.ts';
import { boundedForm, maxImageBytes, posterSchema, uploadSizeSchema, validationPortuguese } from './input.ts';
import { editorPublicationStatus, publicationApi } from './publication.ts';
import { designFormData, designInput } from './design.ts';
import { designEditorPage, designNotesPage, editorPage, loginPage } from './view.ts';

export interface Env extends AuthConfig, UploadConfig {
  DB: D1Database;
  MASTERS: R2Bucket;
  DERIVATIVES?: R2Bucket;
  PUBLICATION_TOKEN?: string;
}

const cookieName = '__Host-cartazes_session';
const formOverhead = 32 * 1024;
const loginWindow = 15 * 60;
const pagePolicy = "default-src 'none'; style-src 'unsafe-inline'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

function respond(body: string | null, status = 200, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': pagePolicy,
    ...headers,
  } });
}

function redirect(location: string, token?: string) {
  return respond(null, 303, {
    Location: location,
    ...(token === undefined ? {} : {
      'Set-Cookie': `${cookieName}=${token}; Path=/; Max-Age=${token ? sessionSeconds : 0}; Secure; HttpOnly; SameSite=Strict`,
    }),
  });
}

async function login(request: Request, env: Env) {
  const form = await boundedForm(request, 16 * 1024);
  const input = loginSchema.safeParse(form && Object.fromEntries(form), validationPortuguese);
  const now = Math.floor(Date.now() / 1000);
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  await env.DB.prepare('DELETE FROM login_attempts WHERE expires_at <= ?').bind(now).run();
  const rate = await env.DB.prepare(`
    INSERT INTO login_attempts (key, attempts, expires_at, generation) VALUES (?, 1, ?, ?)
    ON CONFLICT (key) DO UPDATE SET attempts = attempts + 1
    WHERE attempts - reset_through < 5
    RETURNING generation, attempts
  `).bind(ip, now + loginWindow, crypto.randomUUID()).first<{ generation: string; attempts: number }>();
  if (!rate) {
    return respond(loginPage(env.TURNSTILE_SITE_KEY, 'Muitas tentativas. Tente novamente em até 15 minutos.'), 429);
  }
  if (!input.success || !await authenticate(env, input.data)) {
    return respond(loginPage(env.TURNSTILE_SITE_KEY, 'Confira o e-mail, a senha e a verificação de segurança.'), 401);
  }
  const session = crypto.randomUUID();
  const token = await sign(env.SESSION_SECRET, 'session', session, sessionSeconds);
  const issuedAt = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM editor_sessions WHERE expires_at <= ?').bind(issuedAt),
    env.DB.prepare('INSERT INTO editor_sessions (id, expires_at) VALUES (?, ?)').bind(session, issuedAt + sessionSeconds),
    // A concurrent attempt reserved after this success still counts in the new window.
    env.DB.prepare(`UPDATE login_attempts SET reset_through = ?, expires_at = ?
      WHERE key = ? AND generation = ? AND reset_through < ?`)
      .bind(rate.attempts, issuedAt + loginWindow, ip, rate.generation, rate.attempts),
  ]);
  return redirect('/', token);
}

async function handle(request: Request, env: Env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const { method } = request;
  if (path.startsWith('/api/publication/')) {
    return publicationApi(request, env, path.slice('/api/publication'.length));
  }
  if (method !== 'GET' && request.headers.get('Origin') !== url.origin) {
    return respond('Origem da requisição recusada.', 403);
  }
  if (method === 'GET' && path === '/robots.txt') {
    return respond('User-agent: *\nDisallow: /\n', 200, { 'Content-Type': 'text/plain; charset=utf-8' });
  }
  if (method === 'GET' && path === '/entrar') return respond(loginPage(env.TURNSTILE_SITE_KEY));
  if (method === 'GET' && path === '/envio.js') {
    return respond(directUploadScript, 200, { 'Content-Type': 'text/javascript; charset=utf-8' });
  }
  if (method === 'POST' && path === '/entrar') {
    if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) return respond('Editor indisponível.', 503);
    return login(request, env);
  }

  const cookie = request.headers.get('Cookie')?.split(';')
    .map(value => value.trim()).find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  const session = cookie && env.SESSION_SECRET && await verify(env.SESSION_SECRET, 'session', cookie);
  if (!session || !await env.DB.prepare('SELECT id FROM editor_sessions WHERE id = ? AND expires_at > ?')
      .bind(session, Math.floor(Date.now() / 1000)).first()) return redirect('/entrar');

  if (method === 'POST' && path === '/sair') {
    await env.DB.prepare('DELETE FROM editor_sessions WHERE id = ?').bind(session).run();
    return redirect('/entrar', '');
  }

  const origin = uploadOrigin(env);
  const editor = async (data: Record<string, unknown> = {}, errors = {}, status = 200, message = '') => {
    const token = await sign(env.SESSION_SECRET, `poster:${session}`, ulid(), sessionSeconds);
    const [posters, publication] = await Promise.all([listPosters(env.DB), editorPublicationStatus(env.DB)]);
    const html = editorPage(posters, publication, token, data, errors, url.searchParams.get('salvo') === '1', message, Boolean(origin));
    return respond(html, status, origin ? { 'Content-Security-Policy': `${pagePolicy}; connect-src 'self' ${origin}` } : {});
  };

  if (method === 'GET' && path === '/') return editor();
  if (method === 'GET' && path === '/notas-de-design') {
    return respond(designNotesPage(await listDesignNotes(env.DB)));
  }
  const designId = /^\/design\/([0-9A-HJKMNP-TV-Z]{26})$/.exec(path)?.[1];
  if (designId && (method === 'GET' || method === 'POST')) {
    const poster = await readPosterDesign(env.DB, designId);
    if (!poster) return respond('Cartaz não encontrado.', 404);
    const scope = `design:${session}:${designId}`;
    const token = await sign(env.SESSION_SECRET, scope, designId, sessionSeconds);
    if (method === 'GET') {
      return respond(designEditorPage(poster, token, designFormData(poster.design), {}, url.searchParams.get('salvo') === '1'));
    }

    const form = await boundedForm(request, formOverhead);
    if (!form) return respond('Confira os campos do formulário.', 400);
    const data = Object.fromEntries(form);
    if (typeof data.token !== 'string' || !await verify(env.SESSION_SECRET, scope, data.token)) {
      return respond(designEditorPage(poster, token, data, {}, false, 'O formulário expirou. Confira os dados e envie novamente.'), 403);
    }
    const design = designInput(data);
    if (Object.keys(design.errors).length) return respond(designEditorPage(poster, token, data, design.errors), 422);
    await updatePosterDesign(env.DB, designId, design.patch);
    return redirect(path + '?salvo=1');
  }

  if (method === 'POST' && path.startsWith('/cartazes/')) {
    const [token, operation, extra] = path.slice('/cartazes/'.length).split('/');
    const id = await verify(env.SESSION_SECRET, `poster:${session}`, token);
    const scope = `upload:${session}:${id}`;
    if (operation === 'upload' && extra === undefined) {
      if (!origin || !id) return respond('Autorização de envio indisponível.', 403);
      const form = await boundedForm(request, 1024);
      if (!uploadSizeSchema.safeParse(form?.get('size')).success) {
        return respond('Escolha uma imagem de até 10 MiB.', 422);
      }
      return respond(JSON.stringify(await authorizeUpload(env, origin, env.SESSION_SECRET, scope)),
        200, { 'Content-Type': 'application/json; charset=utf-8' });
    }
    if (operation !== undefined) return respond('Página não encontrada.', 404);
    // Bound the multipart envelope as well as the file itself.
    const form = await boundedForm(request, origin ? formOverhead : maxImageBytes + formOverhead);
    const data = form ? Object.fromEntries(form) : {};
    // A blank file control can arrive as text or an empty File.
    if (data.image_file === '' ||
      (data.image_file instanceof File && data.image_file.size === 0)) delete data.image_file;
    if (!id) return editor(data, {}, 403, 'O formulário expirou. Confira os dados e envie novamente.');
    if (!form) return editor({}, {}, 400, 'Use uma imagem de até 10 MiB e confira os campos do formulário.');

    const result = posterSchema.safeParse(data, validationPortuguese);
    const design = designInput(data);
    if (!result.success || Object.keys(design.errors).length) {
      return editor(data, { ...(!result.success && result.error.flatten().fieldErrors), ...design.errors }, 422);
    }

    if (origin && result.data.image_file) return editor(data, { image_file: ['Envie o arquivo pelo formulário do editor.'] }, 422);
    let staged: ArrayBuffer | undefined;
    if (result.data.upload_receipt) {
      const upload = origin && await verify(env.SESSION_SECRET, scope, result.data.upload_receipt);
      const bytes = upload && await readStagedImage(env.MASTERS, upload);
      if (!bytes) return editor(data, { image_file: ['Selecione e envie novamente uma imagem de até 10 MiB.'] }, 422);
      staged = bytes;
    }
    const error = await savePoster(env.DB, env.MASTERS, id, result.data, design.json, staged);
    if (error) return editor(data, { image_file: [error] }, 422);
    return redirect('/?salvo=1');
  }

  return respond('Página não encontrada.', 404);
}

export default {
  async fetch(request: Request, env: Env) {
    try {
      return await handle(request, env);
    } catch (error) {
      console.error('Editor request failed', error instanceof Error ? error.name : 'Unknown error');
      return respond('O editor não conseguiu concluir a operação. Tente novamente.', 500);
    }
  },
};
