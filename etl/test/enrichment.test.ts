import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cacheAge, validateLookupRecords } from '@cartazes/lookup';
import type { LookupRecord } from '@cartazes/lookup';
import { tmdbCache } from '../src/tmdb.ts';
import { mergeWikidata, readWikidata } from '../src/wikidata.ts';

const ancine: LookupRecord = {
  key: 'ancine:B000123456789', ids: { ancine: 'B000123456789' }, title: 'Luz do Cais', title_normalized: 'luz do cais',
  title_source: 'ancine', year: 1980, directors: ['ANA DA LUZ FILHO'], countries: ['BR', 'AR'],
  work_type: 'fiction', runtime_min: 90, poster_suggestions: [],
};

test('cruza título, ano e direção, conservando CPB e QID e mantendo Filmes exclusivos', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'cartazes-wikidata-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const film = (id: number, title: string, date: string) => ({
    film: { value: 'http://www.wikidata.org/entity/Q' + id },
    title: { value: title, 'xml:lang': 'pt' }, date: { value: date },
    director: { value: 'http://www.wikidata.org/entity/Q123' },
    directorLabel: { value: 'Ana Luz', 'xml:lang': 'pt' }, tmdb: { value: '70001' },
  });
  const path = join(dir, 'wikidata.json');
  await writeFile(path, JSON.stringify({ results: { bindings: [
    film(9001, 'Luz do cais', '1984-01-01'), film(9001, 'Luz do cais', '1981-01-01'),
    film(9002, 'Longe da Luz', '1991-01-01'),
  ] } }));
  const wikidata = await readWikidata(path);
  const { records, matched, exclusive } = mergeWikidata([ancine], wikidata);
  validateLookupRecords(records);
  assert.equal(matched, 1);
  assert.equal(exclusive, 1);
  assert.deepEqual(records[0], {
    ...ancine, title: 'Luz do cais', title_source: 'wikidata',
    ids: { ancine: ancine.ids.ancine, wikidata: 'Q9001', tmdb: '70001' },
  });
  assert.equal(records[1].key, 'wikidata:Q9002');
  assert.equal(wikidata[0].year, 1981);
  const ambiguous = mergeWikidata([ancine], [wikidata[0], { ...wikidata[0], ids: { wikidata: 'Q9003' } }]);
  assert.equal(ambiguous.ambiguous, 2);
  assert.deepEqual(ambiguous.records, [ancine]);
});

test('homônimos de décadas diferentes entram como Filmes separados', () => {
  const recent = { ...ancine, title: 'O CANGACEIRO', title_normalized: 'o cangaceiro', year: 1997 };
  const older: LookupRecord = { ...recent, key: 'wikidata:Q9501', ids: { wikidata: 'Q9501' },
    title: 'O Cangaceiro', title_source: 'wikidata', year: 1953, directors: ['Lima Barreto'] };
  assert.deepEqual(mergeWikidata([recent], [older]), {
    records: [recent, older], exclusive: 1, matched: 0, ambiguous: 0, unmatched: [],
  });
  const near = { ...older, year: 1996 };
  assert.equal(mergeWikidata([recent], [near]).ambiguous, 1);
  assert.equal(mergeWikidata([recent], [{ ...near, year: 1995 }]).exclusive, 1);
  assert.equal(mergeWikidata([recent], [{ ...near, year: null }]).ambiguous, 1);
});

test('TMDB usa cache por requisição, renova no quinto mês e recusa vencido', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'cartazes-tmdb-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const original = process.env.TMDB_READ_ACCESS_TOKEN;
  process.env.TMDB_READ_ACCESS_TOKEN = 'synthetic';
  t.after(() => {
    if (original === undefined) delete process.env.TMDB_READ_ACCESS_TOKEN;
    else process.env.TMDB_READ_ACCESS_TOKEN = original;
  });
  const fixture = JSON.parse(await readFile(new URL('./fixtures/tmdb.json', import.meta.url), 'utf8'));
  let now = Date.parse('2026-01-31T12:00:00Z');
  let unavailable = false;
  const requests: string[] = [];
  const fetcher = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    requests.push(url.pathname);
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer synthetic');
    if (unavailable) return new Response(null, { status: 429, headers: { 'Retry-After': '30' } });
    if (url.pathname.endsWith('/search/movie')) return Response.json(fixture.search);
    assert.equal(url.searchParams.get('include_image_language'), 'pt,null');
    return Response.json(fixture.images);
  };
  const enrich = await tmdbCache(directory, fetcher, () => now);
  const first = await enrich(ancine);
  assert.deepEqual(first.poster_suggestions, ['/sintetico.jpg', '/semIdioma.jpg']);
  assert.deepEqual(first.ids, ancine.ids);
  assert.deepEqual(await enrich(ancine), first);
  assert.equal(requests.length, 2);
  now = Date.parse('2026-06-30T12:00:00Z');
  assert.equal(cacheAge(first.tmdb_fetched_at!, now), 'renew');
  const renewed = await enrich(ancine);
  assert.equal(renewed.tmdb_fetched_at, new Date(now).toISOString());
  assert.equal(requests.length, 4);
  now = Date.parse('2026-12-30T12:00:00Z');
  assert.equal(cacheAge(renewed.tmdb_fetched_at!, now), 'expired');
  unavailable = true;
  await writeFile(join(directory, 'a'.repeat(64) + '.json'), '{"fetchedAt":');
  const warning = t.mock.method(console, 'warn', () => {});
  const expired = await tmdbCache(directory, fetcher, () => now);
  assert.match(String(warning.mock.calls[0].arguments[0]), /cache corrompido/);
  assert.deepEqual(await readdir(directory), []);
  await assert.rejects(expired(ancine), /TMDB: HTTP 429\. Aguarde 30 s/);
});
