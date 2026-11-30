import { sessionSeconds, sign, verify } from './auth.ts';
import type { Env } from './env.ts';
import { redirect, respond } from './http.ts';
import { altTitlesSchema, boundedForm, maxMetadataBytes, validationPortuguese } from './input.ts';
import { contentHash } from './publication.ts';
import { conflictDraft, filmPage } from './view.ts';

const revisionOf = async (titles: string) => (await contentHash(new TextEncoder().encode(titles))).slice(0, 32);
const displayTitles = (titles: string) => (JSON.parse(titles) as string[]).join('\n');

export async function editFilm(request: Request, env: Env, session: string, filmId: string) {
  const readFilm = () => env.DB.prepare(`
    SELECT f.id, f.title, f.alt_titles, f.year, f.directors, e.external_id AS cpb
    FROM films f LEFT JOIN external_ids e ON e.film_id = f.id AND e.source = 'ancine'
    WHERE f.id = ?
  `).bind(filmId).first<Parameters<typeof filmPage>[0]>();
  const film = await readFilm();
  if (!film) return respond('Filme não encontrado.', 404);

  const { results: posters } = await env.DB.prepare(`SELECT id, caption, is_primary, is_test, withdrawn_at FROM posters
    WHERE film_id = ? ORDER BY is_primary DESC, id`).bind(filmId).all<Parameters<typeof filmPage>[1][number]>();

  const scope = `film-titles:${session}:${filmId}`;
  const revision = await revisionOf(film.alt_titles);
  const tokenFor = (value: string) => sign(env.SESSION_SECRET, scope, value, sessionSeconds);
  if (request.method === 'GET') {
    const saved = new URL(request.url).searchParams.get('salvo') === '1';
    return respond(filmPage(film, posters, await tokenFor(revision), displayTitles(film.alt_titles), {}, saved));
  }

  const form = await boundedForm(request, maxMetadataBytes);
  if (!form) return respond('Confira os campos do formulário.', 400);
  const token = form.get('token');
  const value = form.get('alt_titles');
  const submittedRevision = typeof token === 'string' && await verify(env.SESSION_SECRET, scope, token);
  const conflict = async (status: number, message: string) => {
    const current = await readFilm();
    if (!current) return respond('Filme não encontrado.', 404);
    const currentToken = await tokenFor(await revisionOf(current.alt_titles));
    const draft = conflictDraft([['Títulos alternativos', value]]);
    return respond(filmPage(current, posters, currentToken, displayTitles(current.alt_titles), {}, false, message, draft), status);
  };
  if (!submittedRevision) return conflict(403, 'O formulário expirou.');
  if (submittedRevision !== revision) return conflict(409, 'Os títulos mudaram em outra aba ou sessão.');

  const titles = altTitlesSchema.safeParse(value, validationPortuguese);
  if (!titles.success) {
    return respond(filmPage(film, posters, String(token), typeof value === 'string' ? value : '',
      { alt_titles: [titles.error.issues[0].message] }), 422);
  }
  // Compare and save in one statement. The existing films trigger queues each Cartaz for Publicação.
  const updated = await env.DB.prepare('UPDATE films SET alt_titles = ? WHERE id = ? AND alt_titles = ? RETURNING id')
    .bind(JSON.stringify(titles.data), filmId, film.alt_titles).first();
  if (!updated) return conflict(409, 'Os títulos mudaram em outra aba ou sessão.');
  return redirect(`/filmes/${filmId}?salvo=1`);
}
