import { normalizeTitle } from '@cartazes/normalize';
import { ulid } from 'ulid';
import { sessionSeconds, sign, verify } from './auth.ts';
import type { Env } from './env.ts';
import { redirect, respond } from './http.ts';
import { boundedForm, maxMetadataBytes } from './input.ts';
import { newPublicId } from './public-id.ts';
import { collectionPosters } from './publication.ts';
import { escape, formField, page } from './view.ts';

interface CollectionContent {
  title: string;
  description: string;
  poster_ids: string;
}

interface Collection extends CollectionContent {
  id: string;
  revision: string;
}

const titleLimit = 300;
const descriptionLimit = 1000;
const slugLimit = 80;
const collectionPath = (id: string) => `/colecoes/${id}`;

function shortenSlug(slug: string, limit: number) {
  if (slug.length <= limit) return slug;
  const boundary = slug.lastIndexOf('-', limit);
  return boundary > 0 ? slug.slice(0, boundary) : 'colecao';
}

export async function showCollections({ DB }: Env) {
  const { results } = await DB.prepare(`SELECT id, title, revision IS NOT published_revision AS awaiting
    FROM collections ORDER BY title, id`).all<{ id: string; title: string; awaiting: number }>();
  return respond(page(`<p><a href="/">Voltar ao editor</a></p>
    <h1>Coleções</h1>
    <p><a class="queue-link" href="/colecoes/nova">Criar Coleção</a></p>
    ${results.length ? `<ul class="posters">${results.map(({ id, title, awaiting }) =>
      `<li><a href="${collectionPath(id)}">${escape(title)}</a>${awaiting ? '<span class="meta">Aguardando Publicação</span>' : ''}</li>`).join('')}</ul>` : '<p>Nenhuma Coleção criada.</p>'}`, true));
}

export async function editCollection(request: Request, env: Env, session: string, id?: string) {
  const db = env.DB;
  const stored = id ? await db.prepare('SELECT * FROM collections WHERE id = ?').bind(id).first<Collection>() : null;
  const path = stored ? collectionPath(stored.id) : '/colecoes/nova';
  if (request.method === 'GET' && id && !stored) return respond('Coleção não encontrada.', 404);

  const { results: available } = await db.prepare(`SELECT p.id, f.title, f.year, p.caption
    FROM posters p JOIN films f ON f.id = p.film_id WHERE p.id IN (${collectionPosters})
    ORDER BY f.title_normalized, f.year, p.id`).all<{ id: string; title: string; year: number | null; caption: string }>();
  const posters = new Map(available.map(poster => [poster.id, poster]));
  const scope = `collection:${session}:${id ?? 'new'}`;
  const query = new URL(request.url).searchParams;
  let token = '';
  let values = { title: stored?.title ?? '', description: stored?.description ?? '' };
  let ids: string[] = stored ? JSON.parse(stored.poster_ids) : [];

  function render(status = 200, message = '', focus?: string, currentPath = path) {
    const field = formField(values, {}, message);
    const locked = status === 409 || status === 403;
    const remaining = available.filter(poster => !ids.includes(poster.id));
    const label = (poster: typeof available[number]) => `${poster.title}${poster.year ? ` (${poster.year})` : ''}`;
    const action = (verb: string, name: string, posterId: string, disabled = false) =>
      `<button type="submit" name="action" value="${verb}:${escape(posterId)}" aria-describedby="poster-${escape(posterId)}" formnovalidate${disabled ? ' disabled' : ''}>${name}</button>`;
    return respond(page(`<section class="design-edit collection-edit">
    <p><a class="queue-link" href="/colecoes">Voltar às Coleções</a></p>
    <h1 id="collection-title">${stored ? 'Editar Coleção' : 'Criar Coleção'}</h1>
    ${message ? `<p class="notice error" tabindex="-1" autofocus>${escape(message)}</p>` : ''}
    ${query.has('salvo') && request.method === 'GET' ? '<p class="notice" role="status" tabindex="-1" autofocus>Coleção marcada para a próxima Publicação.</p>' : ''}
    <form method="post" action="${path}" aria-labelledby="collection-title">
      ${locked ? `<p><a href="${currentPath}" target="_blank" rel="noopener">Abrir formulário em outra aba</a></p>` :
        '<button type="submit" name="action" value="publish" hidden>Marcar Coleção para publicar</button>'}
      <input type="hidden" name="token" value="${escape(token)}">
      ${field('title', 'Título da Coleção (obrigatório)', `required maxlength="${titleLimit}"`)}
      ${field('description', 'Texto curto (obrigatório)', `required maxlength="${descriptionLimit}" rows="4"`, '', true)}
      <fieldset${locked ? ' disabled' : ''}>
        <legend>Cartazes na ordem da Coleção</legend>
        ${ids.length ? `<ol class="collection-posters">${ids.map((posterId, index) => {
          const poster = posters.get(posterId);
          return `<li>
            <div${focus === posterId ? ' tabindex="-1" autofocus' : ''}><strong id="poster-${escape(posterId)}">${escape(poster ? label(poster) : 'Cartaz indisponível')}</strong>
            ${poster ? `<p>${escape(poster.caption)}</p>` : ''}</div>
            <input type="hidden" name="poster" value="${escape(posterId)}">
            <div class="lookup-actions">
              ${action('up', 'Subir', posterId, index === 0)}
              ${action('down', 'Descer', posterId, index === ids.length - 1)}
              ${action('remove', 'Remover', posterId)}
            </div>
          </li>`;
        }).join('')}</ol>` : '<p>Nenhum Cartaz selecionado.</p>'}
        ${remaining.length ? `<div class="field"><label for="add-poster">Escolher Cartaz publicado</label>
          <select id="add-poster" name="add_poster" ${focus === 'picker' ? 'autofocus' : ''}>
            <option value="">Selecione um Cartaz</option>
            ${remaining.map(poster => `<option value="${escape(poster.id)}">${escape(label(poster))}</option>`).join('')}
          </select></div>
          <button type="submit" name="action" value="add" formnovalidate>Adicionar</button>` : ''}
      </fieldset>
      ${locked ? '' : '<button type="submit" name="action" value="publish">Marcar Coleção para publicar</button>'}
    </form></section>`, true), status);
  }

  if (request.method === 'GET') {
    token = await sign(env.SESSION_SECRET, scope, stored?.revision ?? ulid(), sessionSeconds);
    return render();
  }

  const form = await boundedForm(request, maxMetadataBytes);
  if (!form) return respond('Confira os campos do formulário.', 400);
  token = String(form.get('token') ?? '');
  const submitted = await verify(env.SESSION_SECRET, scope, token);
  values = { title: String(form.get('title') ?? ''), description: String(form.get('description') ?? '') };
  ids = [...new Set(form.getAll('poster').map(String))].filter(value => /^[0-9A-HJKMNP-TV-Z]{26}$/.test(value));
  if (!submitted) return render(403, 'O formulário expirou. Abra a Coleção em outra aba e copie suas alterações.');
  const conflict = (currentPath = path) =>
    render(409, 'A Coleção já foi salva. Abra a versão atual em outra aba e copie suas alterações.', undefined, currentPath);
  if (id && submitted !== stored?.revision) return conflict();

  const command = String(form.get('action') ?? 'publish');
  if (command === 'add') {
    const selected = String(form.get('add_poster') ?? '');
    if (!posters.has(selected) || ids.includes(selected)) return render(422, 'Escolha um Cartaz publicado para adicionar.');
    ids.push(selected);
    return render(200, '', selected);
  }

  const [verb, posterId] = command.split(':');
  const index = ids.indexOf(posterId);
  if (index >= 0 && verb === 'remove') {
    ids.splice(index, 1);
    return render(200, '', ids[Math.min(index, ids.length - 1)] ?? 'picker');
  }
  if (index >= 0 && (verb === 'up' || verb === 'down')) {
    const target = index + (verb === 'up' ? -1 : 1);
    if (target >= 0 && target < ids.length) [ids[index], ids[target]] = [ids[target], ids[index]];
    return render(200, '', posterId);
  }
  if (command !== 'publish') return render(422, 'Confira a ordem dos Cartazes e tente novamente.');

  const title = values.title.trim();
  const description = values.description.trim().replaceAll('\r\n', '\n');
  const posterIds = JSON.stringify(ids);
  const readPrevious = () => db.prepare('SELECT title, description, poster_ids FROM collections WHERE id = ?')
    .bind(submitted).first<CollectionContent>();
  const savedPath = collectionPath(id ?? submitted);
  function handleRetry(previous: CollectionContent) {
    if (previous.title !== title || previous.description !== description || previous.poster_ids !== posterIds) {
      return conflict(savedPath);
    }
    return redirect(`${savedPath}?salvo=1`);
  }
  if (!stored) {
    const previous = await readPrevious();
    if (previous) return handleRetry(previous);
  }

  if (!title || title.length > titleLimit || !description || description.length > descriptionLimit) {
    return render(422, `Preencha o título (até ${titleLimit} caracteres) e o texto curto (até ${descriptionLimit} caracteres).`);
  }
  if (!ids.length || ids.some(posterId => !posters.has(posterId))) {
    return render(422, 'Escolha pelo menos um Cartaz publicado e remova os que estão indisponíveis.');
  }

  const validPosters = `NOT EXISTS (SELECT 1 FROM json_each(?) WHERE value NOT IN (${collectionPosters}))`;
  const revision = crypto.randomUUID().replaceAll('-', '');
  if (stored) {
    const result = await db.prepare(`UPDATE collections SET title = ?, description = ?, poster_ids = ?, revision = ?
      WHERE id = ? AND revision = ? AND ${validPosters}`)
      .bind(title, description, posterIds, revision, id, submitted, posterIds).run();
    if (!result.meta.changes) return conflict();
  } else {
    const publicId = newPublicId();
    const normalized = normalizeTitle(title).match(/[a-z0-9]+/g)?.join('-') || 'colecao';
    const base = shortenSlug(normalized, slugLimit);
    const alternate = `${shortenSlug(base, slugLimit - publicId.length - 1)}-${publicId}`;
    const result = await db.prepare(`INSERT INTO collections (id, public_id, slug, title, description, poster_ids, revision)
      SELECT ?, ?, CASE WHEN EXISTS (SELECT 1 FROM collections WHERE slug = ?) THEN ? ELSE ? END, ?, ?, ?, ?
      WHERE ${validPosters} AND NOT EXISTS (SELECT 1 FROM films WHERE public_id = ?)
      AND NOT EXISTS (SELECT 1 FROM agents WHERE public_id = ?)
      ON CONFLICT DO NOTHING`)
      .bind(submitted, publicId, base, alternate, base, title, description, posterIds, revision, posterIds, publicId, publicId).run();
    if (!result.meta.changes) {
      const previous = await readPrevious();
      if (previous) return handleRetry(previous);
      return render(409, 'Não foi possível salvar a Coleção. Abra um novo formulário e copie suas alterações.');
    }
  }
  return redirect(`${savedPath}?salvo=1`);
}
