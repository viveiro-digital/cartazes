import { readFile } from 'node:fs/promises';
import type { LookupRecord } from '@cartazes/lookup';
import { normalizeTitle } from '@cartazes/normalize';

type Value = { value: string; 'xml:lang'?: string };
type Row = Record<string, Value | undefined>;

export async function readWikidata(input: string) {
  const query = await readFile(new URL('../sources/wikidata.rq', import.meta.url), 'utf8');
  let data: { results: { bindings: Row[] } };
  if (input === 'live') {
    const endpoint = 'https://query-next.wikidata.org/sparql?' + new URLSearchParams({ query });
    const response = await fetch(endpoint, {
      headers: { Accept: 'application/sparql-results+json', 'User-Agent': 'AcervoCartazes/1.0 (https://github.com/viveiro-digital/cartazes)' },
      signal: AbortSignal.timeout(90_000),
    });
    if (!response.ok) throw new Error(`Wikidata: HTTP ${response.status}.`);
    data = await response.json() as typeof data;
  } else {
    data = JSON.parse(await readFile(input, 'utf8'));
  }
  const films = new Map<string, { titles: Map<string, string>; years: Set<number>;
    directors: Map<string, Value>; tmdb: Set<string>; workType: LookupRecord['work_type'] }>();
  for (const row of data.results.bindings) {
    const qid = /^https?:\/\/www\.wikidata\.org\/entity\/(Q[1-9]\d*)$/.exec(row.film?.value ?? '')?.[1];
    const title = row.title?.value.trim();
    if (!qid || !title || title.length > 300) continue;
    const film = films.get(qid) ?? {
      titles: new Map(), years: new Set(), directors: new Map(), tmdb: new Set(),
      workType: row.documentary?.value === 'true' ? 'documentary' as const
        : row.animation?.value === 'true' ? 'animation' as const : null,
    };
    films.set(qid, film);
    film.titles.set(row.title?.['xml:lang'] ?? 'pt', title);
    const year = /^([1-9]\d{3})-/.exec(row.date?.value ?? '');
    if (year) film.years.add(Number(year[1]));
    const director = row.director?.value;
    const name = row.directorLabel;
    if (director && name && name.value.trim() && !/[\r\n]/.test(name.value) &&
        (!film.directors.has(director) || name['xml:lang'] === 'pt')) film.directors.set(director, name);
    if (/^[1-9]\d{0,9}$/.test(row.tmdb?.value ?? '')) film.tmdb.add(row.tmdb!.value);
  }
  return [...films].sort(([a], [b]) => a.localeCompare(b)).map(([qid, film]): LookupRecord => {
    const title = (film.titles.get('pt-br') ?? film.titles.get('pt'))!;
    const directors = [...new Set([...film.directors.values()].map(name => name.value.trim()))].sort();
    return {
      key: `wikidata:${qid}`, ids: { wikidata: qid, ...(film.tmdb.size === 1 ? { tmdb: [...film.tmdb][0] } : {}) },
      title, title_normalized: normalizeTitle(title), title_source: 'wikidata',
      year: film.years.size ? Math.min(...film.years) : null,
      directors: directors.join('\n').length <= 500 ? directors : [],
      countries: ['BR'], work_type: film.workType, runtime_min: null, poster_suggestions: [],
    };
  });
}

function sameDirector(a: string, b: string) {
  const parts = (name: string) => normalizeTitle(name).replace(/ (filho|junior|neto|sobrinho)$/, '').split(' ');
  const left = parts(a);
  const right = parts(b);
  return left.length > 1 && right.length > 1 && left[0] === right[0] && left.at(-1) === right.at(-1);
}

export function mergeWikidata(ancine: LookupRecord[], wikidata: LookupRecord[]) {
  const titles = new Map<string, LookupRecord[]>();
  for (const record of ancine) {
    const group = titles.get(record.title_normalized) ?? [];
    group.push(record);
    titles.set(record.title_normalized, group);
  }
  const proposals = new Map<LookupRecord, LookupRecord[]>();
  const exclusive: LookupRecord[] = [];
  for (const film of wikidata) {
    const candidates = (titles.get(film.title_normalized) ?? []).filter(row =>
      row.year === null || film.year === null || Math.abs(row.year - film.year) <= 1);
    if (!candidates.length) {
      exclusive.push(film);
      continue;
    }
    const matches = candidates.filter(row => row.year !== null && film.year !== null &&
      row.directors.some(a => film.directors.some(b => sameDirector(a, b))));
    if (matches.length !== 1) continue;
    const others = proposals.get(matches[0]) ?? [];
    others.push(film);
    proposals.set(matches[0], others);
  }
  let matched = 0;
  const mergedQids = new Set<string>();
  const records = ancine.map(record => {
    const candidates = proposals.get(record);
    if (candidates?.length !== 1) return record;
    matched++;
    const [film] = candidates;
    if (film.ids.wikidata) mergedQids.add(film.ids.wikidata);
    return { ...record, ids: { ...record.ids, ...film.ids }, title: film.title, title_source: film.title_source };
  }).concat(exclusive);
  const exclusiveRows = new Set(exclusive);
  const unmatched = wikidata.filter(film => !exclusiveRows.has(film) && !mergedQids.has(film.ids.wikidata ?? ''));
  return { records, matched, exclusive: exclusive.length, ambiguous: unmatched.length, unmatched };
}
