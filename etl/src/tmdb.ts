import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { cacheAge, posterPath } from '@cartazes/lookup';
import type { LookupRecord } from '@cartazes/lookup';
import { normalizeTitle } from '@cartazes/normalize';

type Cached = { fetchedAt: string; body: unknown };
type Movie = { id: number; title: string; original_title: string; release_date: string };
type Poster = { file_path: string; iso_639_1: string | null };

function parseCache(text: string, path: string): Cached | null {
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed?.fetchedAt === 'string' && Object.hasOwn(parsed, 'body')) return parsed as Cached;
  } catch {
    // A response interrupted while being stored can be fetched again.
  }
  console.warn(`TMDB: cache corrompido em ${path}, será renovado quando consultado.`);
  return null;
}

export async function tmdbCache(directory: string, fetcher: typeof fetch = fetch, now = Date.now) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  for (const name of await readdir(directory)) {
    if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
    const path = join(directory, name);
    const cached = parseCache(await readFile(path, 'utf8'), path);
    if (!cached || cacheAge(cached.fetchedAt, now()) === 'expired') await rm(path, { force: true });
  }
  let token: string | undefined;

  async function read<T>(route: string, params: Record<string, string>) {
    const url = 'https://api.themoviedb.org/3' + route + '?' + new URLSearchParams(params);
    const key = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url))).toString('hex');
    const path = join(directory, key + '.json');
    const stored = await readFile(path, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    const cached = stored !== null && parseCache(stored, path);
    if (cached && cacheAge(cached.fetchedAt, now()) === 'fresh') return cached as Cached & { body: T };

    token ??= process.env.TMDB_READ_ACCESS_TOKEN?.trim() || process.env.TMDB_TOKEN?.trim() || (() => {
      try {
        return execFileSync('security', ['find-generic-password', '-s', 'cartazes-tmdb', '-w'],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      } catch {
        throw new Error('Configure cartazes-tmdb no Keychain ou TMDB_READ_ACCESS_TOKEN no ambiente.');
      }
    })();
    await setTimeout(250);
    const response = await fetcher(url, {
      headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok && !(response.status === 404 && route.startsWith('/movie/'))) {
      await response.body?.cancel();
      const retryAfter = response.status === 429 && response.headers.get('Retry-After');
      const wait = retryAfter && /^\d+$/.test(retryAfter) ? `Aguarde ${retryAfter} s. `
        : retryAfter && Number.isFinite(Date.parse(retryAfter)) ? `Aguarde até ${new Date(retryAfter).toISOString()}. ` : '';
      throw new Error(`TMDB: HTTP ${response.status}. ${wait}Retome a montagem com o mesmo cache.`);
    }
    const body = response.ok ? await response.json() as T : null;
    const next = { fetchedAt: new Date(now()).toISOString(), body };
    const temporary = path + '.' + crypto.randomUUID() + '.tmp';
    try {
      await writeFile(temporary, JSON.stringify(next), { mode: 0o600 });
      await rename(temporary, path);
    } finally {
      await rm(temporary, { force: true });
    }
    return next;
  }

  return async function enrich(record: LookupRecord) {
    let id = record.ids.tmdb;
    let searchedAt: string | undefined;
    if (!id && record.year !== null && record.title_normalized) {
      const search = await read<{ results: Movie[]; total_pages: number }>('/search/movie',
        { query: record.title, language: 'pt-BR', include_adult: 'false' });
      searchedAt = search.fetchedAt;
      const candidates = search.body?.results.filter(movie =>
        Math.abs(Number(movie.release_date?.slice(0, 4)) - record.year!) <= 2 &&
        [movie.title, movie.original_title].some(title => normalizeTitle(title) === record.title_normalized)) ?? [];
      if (search.body?.total_pages === 1 && candidates.length === 1) id = String(candidates[0].id);
    }
    if (!id || !/^[1-9]\d{0,9}$/.test(id)) return record;
    const images = await read<{ posters: Poster[] }>(`/movie/${id}/images`, { language: 'pt-BR', include_image_language: 'pt,null' });
    const posters = images.body?.posters ?? [];
    const paths = [...new Set(posters.filter(p => (p.iso_639_1 === 'pt' || p.iso_639_1 === null) &&
      posterPath.safeParse(p.file_path).success).sort((a, b) => Number(b.iso_639_1 === 'pt') - Number(a.iso_639_1 === 'pt'))
      .map(p => p.file_path))].slice(0, 4);
    return paths.length ? { ...record, poster_suggestions: paths,
      tmdb_fetched_at: searchedAt && searchedAt < images.fetchedAt ? searchedAt : images.fetchedAt } : record;
  };
}
