import { accessMode, accessSession } from './access.ts';
import { editCollection, showCollections } from './collections.ts';
import { editAgent } from './agents.ts';
import { editCredits } from './credits.ts';
import { editPosterDesign, showDesignNotes } from './design.ts';
import { editFilm } from './films.ts';
import type { Env } from './env.ts';
import { redirect, respond } from './http.ts';
import { expireLookupCache, lookupMatches, lookupUpload, readLookup } from './lookup.ts';
import { lookupScript } from './lookup-client.ts';
import { authorizePosterUpload, showEditor, submitColorFamilies, submitPoster } from './posters.ts';
import { editRights } from './rights.ts';
import { publicationApi } from './publication.ts';
import { login, logout, readSession, showLogin } from './session.ts';
import { posterTestScript } from './poster-test-client.ts';
import { directUploadScript } from './upload-client.ts';

export type { Env } from './env.ts';

async function handle(request: Request, env: Env) {
  const { origin, pathname: path } = new URL(request.url);
  const { method } = request;
  const access = accessMode(env) === 'on';
  if (path.startsWith('/api/publication/')) {
    return publicationApi(request, env, path.slice('/api/publication'.length));
  }
  if (path.startsWith('/api/lookup/')) return lookupUpload(request, env);

  if (method !== 'GET' && request.headers.get('Origin') !== origin) {
    return respond('Origem da requisição recusada.', 403);
  }
  if (method === 'GET') {
    switch (path) {
      case '/robots.txt':
        return respond('User-agent: *\nDisallow: /\n', 200, { 'Content-Type': 'text/plain; charset=utf-8' });
      case '/entrar':
        return access ? redirect('/') : showLogin(env);
      case '/teste.js':
        return respond(posterTestScript, 200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      case '/envio.js':
        return respond(directUploadScript, 200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      case '/busca.js':
        return respond(lookupScript, 200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    }
  }
  if (method === 'POST' && path === '/entrar') return access ? respond('Entrada pelo Cloudflare Access.', 404) : login(request, env);

  const session = access ? await accessSession(request, env) : await readSession(request, env);
  if (!session) return access ? respond('Acesso ao editor recusado.', 403) : redirect('/entrar');

  if (method === 'GET' && path === '/') return showEditor(request, env, session);
  if (method === 'GET' && path === '/colecoes') return showCollections(env);
  const collectionId = /^\/colecoes\/([0-9A-HJKMNP-TV-Z]{26})$/.exec(path)?.[1];
  if ((path === '/colecoes/nova' || collectionId) && (method === 'GET' || method === 'POST')) {
    return editCollection(request, env, session, collectionId);
  }
  if (method === 'GET' && path === '/notas-de-design') return showDesignNotes(env);
  const agentId = /^\/agentes\/([0-9A-HJKMNP-TV-Z]{26})$/.exec(path)?.[1];
  if (agentId && (method === 'GET' || method === 'POST')) return editAgent(request, env, session, agentId);
  const creditPosterId = /^\/creditos\/([0-9A-HJKMNP-TV-Z]{26})$/.exec(path)?.[1];
  if (creditPosterId && (method === 'GET' || method === 'POST')) return editCredits(request, env, session, creditPosterId);
  const rightsId = /^\/direitos\/([0-9A-HJKMNP-TV-Z]{26})$/.exec(path)?.[1];
  if (rightsId && (method === 'GET' || method === 'POST')) return editRights(request, env, session, rightsId);
  const designId = /^\/design\/([0-9A-HJKMNP-TV-Z]{26})$/.exec(path)?.[1];
  if (designId && (method === 'GET' || method === 'POST')) return editPosterDesign(request, env, session, designId);
  if (method === 'POST' && path === '/sair') return access ? redirect('/cdn-cgi/access/logout') : logout(env, session);
  const reproductionId = /^\/cores\/([0-9A-HJKMNP-TV-Z]{26})$/.exec(path)?.[1];
  if (method === 'POST' && reproductionId) return submitColorFamilies(request, env, session, reproductionId);
  if (method === 'GET' && path === '/base-de-apoio') return readLookup(env);
  if (method === 'POST' && path === '/base-de-apoio/vinculos') return lookupMatches(request, env.DB);
  const filmId = /^\/filmes\/([0-9A-HJKMNP-TV-Z]{26})$/.exec(path)?.[1];
  if (filmId && (method === 'GET' || method === 'POST')) return editFilm(request, env, session, filmId);
  const edit = /^\/cartazes\/editar\/([0-9A-HJKMNP-TV-Z]{26})(?:\/([^/]+)(\/upload)?)?$/.exec(path);
  const additional = /^\/filmes\/([0-9A-HJKMNP-TV-Z]{26})\/novo-cartaz(?:\/([^/]+)(\/upload)?)?$/.exec(path);
  const matched = edit ?? additional;
  if (matched) {
    const target = { mode: edit ? 'edit' : 'additional', id: matched[1] } as const;
    if (method === 'GET' && !matched[2]) return showEditor(request, env, session, target);
    if (method === 'POST' && matched[2]) {
      const save = matched[3] ? authorizePosterUpload : submitPoster;
      return save(request, env, session, matched[2], target);
    }
  }
  const create = /^\/cartazes\/([^/]+)(\/upload)?$/.exec(path);
  if (method === 'POST' && create) {
    const save = create[2] ? authorizePosterUpload : submitPoster;
    return save(request, env, session, create[1]);
  }

  return respond('Página não encontrada.', 404);
}

export default {
  async scheduled(_event: unknown, env: Env) {
    if (env.LOOKUP) await expireLookupCache(env.LOOKUP);
  },
  async fetch(request: Request, env: Env) {
    if (accessMode(env) === 'invalid') {
      console.error('Configuração do Access inválida. Defina ACCESS_ISSUER e ACCESS_AUD.');
      return respond('Configuração do Access inválida. Defina ACCESS_ISSUER e ACCESS_AUD.', 503);
    }
    try {
      return await handle(request, env);
    } catch (error) {
      console.error('Editor request failed', error instanceof Error ? error.name : 'Unknown error');
      return respond('O editor não conseguiu concluir a operação. Tente novamente.', 500);
    }
  },
};
