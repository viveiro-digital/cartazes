import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { creditRoles, creditCertainties, derivativePath, publicSource, schemaVersion } from '@cartazes/publication';
import type { Derivative, ReproductionColor, WithdrawalNotice } from '@cartazes/publication';

export const filmPath = (slug: string) => `/filmes/${slug}/`;
export const posterPath = (poster: { slug: string; poster_public_id?: string | null }) =>
  poster.poster_public_id ? `${filmPath(poster.slug)}${poster.poster_public_id}/` : filmPath(poster.slug);
export const agentPath = (slug: string) => `/design/${slug}/`;
export const collectionPath = (slug: string) => `/colecoes/${slug}/`;
export const permanentPath = (id: string) => `/id/${id}/`;

interface FilmRow {
  film_id: string;
  poster_id: string;
  updated_at: string | null;
  poster_public_id: string | null;
  is_primary: number;
  slug: string;
  public_id: string;
  title: string;
  alt_titles: string | null;
  year: number | null;
  directors: string;
  runtime_min: number | null;
  work_type: string | null;
  countries: string;
  caption: string;
  poster_year: number | null;
  alt_text: string;
  rights_statement: string;
  rights_statement_uri: string | null;
  rights_holder: string | null;
  reproduction_credit: string | null;
  derivatives: string;
  design: string;
  color: string;
}

function openArchive() {
  const db = new DatabaseSync(resolve(process.env.CARTAZES_ARCHIVE_SQLITE || '../data/archive.sqlite'), { readOnly: true });
  try {
    const version = db.prepare('SELECT schema_version FROM archive_metadata').get()?.schema_version;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || version > schemaVersion) {
      throw new Error('Versão do esquema do Acervo incompatível com o site.');
    }
    return { db, version };
  } catch (error) {
    db.close();
    throw error;
  }
}

function validateAddress(slug: string, publicId: string) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || !/^[0-9a-hjkmnp-tv-z]{7}$/.test(publicId)) {
    throw new Error('Identificador ou slug inválido no export.');
  }
}

interface AgentRow {
  id: string;
  slug: string;
  public_id: string;
  name: string;
  name_variants: string;
  kind: 'person' | 'studio';
  external_ids: string;
}

type Agent = Omit<AgentRow, 'name_variants' | 'external_ids'> & { name_variants: string[]; sameAs?: string[] };

const wikidataUrl = (qid: unknown) => typeof qid === 'string' && /^Q[1-9]\d*$/.test(qid)
  ? 'https://www.wikidata.org/wiki/' + qid : undefined;

function readFilmLinks(db: DatabaseSync) {
  const links = new Map<string, string[]>();
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'external_ids'").get()) return links;
  const rows = db.prepare(`
    SELECT film_id, external_id, CASE WHEN json_valid(snapshot) THEN
      CASE WHEN json_extract(snapshot, '$.ids.wikidata') = external_id
        THEN json_extract(snapshot, '$.ids.tmdb') END
      END AS tmdb FROM external_ids WHERE source = 'wikidata' ORDER BY external_id
  `).all() as { film_id: string; external_id: string; tmdb: unknown }[];
  for (const row of rows) {
    const wikidata = wikidataUrl(row.external_id);
    if (!wikidata) continue;
    const urls = links.get(row.film_id) ?? [];
    urls.push(wikidata);
    if (typeof row.tmdb === 'string' && /^[1-9]\d{0,9}$/.test(row.tmdb)) {
      urls.push('https://www.themoviedb.org/movie/' + row.tmdb);
    }
    links.set(row.film_id, urls);
  }
  return links;
}

interface CreditRow {
  poster_id: string;
  updated_at: string | null;
  agent_id: string | null;
  name_as_recorded: string;
  role: keyof typeof creditRoles;
  certainty: keyof typeof creditCertainties;
  attribution_source: string;
}

function readCredits(db: DatabaseSync, version: number) {
  const credits = new Map<string, (CreditRow & { agent: Agent | undefined })[]>();
  if (version < 5) return credits;
  const agents = new Map((db.prepare('SELECT id, slug, public_id, name, name_variants, kind, external_ids FROM agents')
    .all() as unknown as AgentRow[]).map(({ external_ids, ...agent }) => {
    validateAddress(agent.slug, agent.public_id);
    const ids: unknown = JSON.parse(external_ids ?? '[]');
    const urls = Array.isArray(ids) ? ids.flatMap(id => {
      const url = id?.source === 'wikidata' ? wikidataUrl(id.external_id) : undefined;
      return url ? [url] : [];
    }) : [];
    return [agent.id, { ...agent, sameAs: urls.length ? [...new Set(urls)] : undefined,
      name_variants: JSON.parse(agent.name_variants) as string[] }];
  }));
  for (const credit of db.prepare('SELECT * FROM credits ORDER BY id').all() as unknown as CreditRow[]) {
    const posterCredits = credits.get(credit.poster_id) ?? [];
    posterCredits.push({ ...credit, agent: credit.agent_id ? agents.get(credit.agent_id) : undefined });
    credits.set(credit.poster_id, posterCredits);
  }
  return credits;
}

function readSources(db: DatabaseSync) {
  const sources = new Map<string, ReturnType<typeof publicSource>[]>();
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'sources'").get()) return sources;
  const rows = db.prepare(`SELECT coalesce(s.poster_id, r.poster_id) AS poster_id, s.kind, s.name, s.url, s.identifier
    FROM sources s LEFT JOIN reproductions r ON r.id = s.reproduction_id
    WHERE s.reproduction_id IS NULL OR (r.is_displayed = 1 AND r.image_status = 'ready')
    ORDER BY s.id`).all();
  for (const row of rows) {
    const id = String(row.poster_id);
    const list = sources.get(id) ?? [];
    list.push(publicSource(row));
    sources.set(id, list);
  }
  return sources;
}

export function readFilms(includeAdditional = false) {
  const { db, version } = openArchive();
  try {
    const rows = db.prepare(`SELECT p.id AS poster_id, f.id AS film_id, ${version >= 6 ? 'p.public_id' : 'NULL'} AS poster_public_id,
        p.is_primary, f.slug, f.public_id, f.title, f.alt_titles, f.year, f.directors, f.runtime_min, f.work_type, f.countries,
        ${version >= 7 ? 'p.updated_at' : 'NULL'} AS updated_at,
        p.caption, p.year AS poster_year, p.alt_text, p.rights_statement, p.rights_statement_uri, p.rights_holder, p.design,
        r.reproduction_credit, r.derivatives, r.color
      FROM films f JOIN posters p ON p.film_id = f.id
      JOIN reproductions r ON r.poster_id = p.id AND r.is_displayed = 1
      WHERE f.merged_into IS NULL AND (${includeAdditional ? '1' : 'p.is_primary = 1'}) AND p.editorial_status = 'published' AND r.image_status = 'ready'
      ORDER BY f.title_normalized, f.id, p.id`).all() as unknown as FilmRow[];
    const credits = readCredits(db, version);
    const sources = readSources(db);
    const links = readFilmLinks(db);
    return rows.map(({ film_id, ...row }) => {
      validateAddress(row.slug, row.public_id);
      if (row.poster_public_id) validateAddress(row.slug, row.poster_public_id);
      const derivatives: Derivative[] = JSON.parse(row.derivatives);
      const variants = derivatives.filter(item => !item.kind).sort((a, b) => a.width - b.width);
      const poster = variants.findLast(item => item.format === 'jpeg');
      if (!poster || derivatives.some(item => !derivativePath.test(item.path) ||
        !Number.isInteger(item.width) || item.width < 1 || !Number.isInteger(item.height) || item.height < 1)) {
        throw new Error(`Derivado ausente ou inválido para ${row.slug}.`);
      }
      const share = derivatives.find(item => item.kind === 'share') ?? poster;
      return {
        ...row, lastmod: row.updated_at && Number.isFinite(Date.parse(row.updated_at))
          ? new Date(row.updated_at).toISOString() : undefined, sameAs: links.get(film_id), directors: JSON.parse(row.directors) as string[], countries: JSON.parse(row.countries) as string[],
        credits: credits.get(row.poster_id) ?? [],
        sources: sources.get(row.poster_id) ?? [],
        altTitles: JSON.parse(row.alt_titles ?? '[]') as string[],
        poster, derivatives, variants, share: { image: share, alt: row.alt_text },
        color: JSON.parse(row.color) as Partial<ReproductionColor>,
      };
    });
  } finally {
    db.close();
  }
}

export type PublishedFilm = ReturnType<typeof readFilms>[number];

export function readDesigners(films = readFilms(true)) {
  const designers = new Map<string, Agent & { films: PublishedFilm[] }>();
  for (const film of films) {
    const agents = new Map(film.credits.flatMap(credit => credit.agent ? [[credit.agent.id, credit.agent] as const] : []));
    for (const [id, agent] of agents) {
      const designer = designers.get(id) ?? { ...agent, films: [] };
      designer.films.push(film);
      designers.set(id, designer);
    }
  }
  return [...designers.values()];
}

interface CollectionRow {
  slug: string;
  public_id: string;
  title: string;
  description: string;
  poster_ids: string;
}

export function readCollections() {
  const { db, version } = openArchive();
  try {
    if (version === 1 || version === 2) return [];
    return (db.prepare('SELECT slug, public_id, title, description, poster_ids FROM collections ORDER BY slug')
      .all() as unknown as CollectionRow[]).map(({ poster_ids, ...collection }) => {
      validateAddress(collection.slug, collection.public_id);
      return { ...collection, posterIds: JSON.parse(poster_ids) as string[] };
    });
  } finally {
    db.close();
  }
}

export function readListedCollections(films = readFilms()) {
  const posterIds = new Set(films.map(film => film.poster_id));
  return readCollections().filter(collection => collection.posterIds.some(id => posterIds.has(id)));
}

export function readWithdrawalNotices(kind?: WithdrawalNotice['kind']) {
  const { db, version } = openArchive();
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'withdrawal_notices'").get()) return [];
    const fields = version === 3 ? "public_id, 'poster' AS kind, slug, withdrawn_at AS at" : 'public_id, kind, slug, at';
    const notices = db.prepare(`SELECT ${fields} FROM withdrawal_notices ORDER BY slug`)
      .all() as unknown as WithdrawalNotice[];
    for (const notice of notices) validateAddress(notice.slug, notice.public_id);
    return kind ? notices.filter(notice => notice.kind === kind) : notices;
  } finally {
    db.close();
  }
}

export function permanentLinks() {
  const posters = readFilms(true);
  return Object.fromEntries([
    ...posters.filter(film => film.poster_public_id || film.is_primary === 1)
      .map(film => [film.poster_public_id ?? film.public_id, posterPath(film)]),
    ...readWithdrawalNotices().map(notice => [notice.public_id, notice.kind === 'additional_poster'
      ? posterPath({ slug: notice.slug, poster_public_id: notice.public_id })
      : ({ collection: collectionPath, poster: filmPath, agent: agentPath })[notice.kind](notice.slug)]),
    ...readDesigners(posters).map(agent => [agent.public_id, agentPath(agent.slug)]),
    ...readCollections().map(collection => [collection.public_id, collectionPath(collection.slug)]),
  ]);
}

export function launchState() {
  const { db } = openArchive();
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'launch_state'").get()) return;
    return db.prepare('SELECT origin, launched_at FROM launch_state').get() as
      { origin: string; launched_at: string } | undefined;
  } finally {
    db.close();
  }
}

export function publishedPaths() {
  const { db } = openArchive();
  try {
    const rows = db.prepare('SELECT path FROM published_paths ORDER BY path').all() as { path: string }[];
    return rows.map(row => row.path);
  } finally {
    db.close();
  }
}

export function addressHistory(permanentLinks: Record<string, string>) {
  const links = { ...permanentLinks };
  const { db } = openArchive();
  try {
    const films = db.prepare('SELECT id, slug, slug_history, public_id, merged_into FROM films').all() as {
      id: string; slug: string; slug_history: string | null; public_id: string; merged_into: string | null;
    }[];
    const byId = new Map(films.map(film => [film.id, film]));
    const redirects: Record<string, string> = {};
    const postersBySlug = new Map<string, [string, string][]>();
    for (const [id, path] of Object.entries(links)) {
      const slug = /^\/filmes\/([^/]+)\/[^/]+\/$/.exec(path)?.[1];
      if (!slug) continue;
      const posters = postersBySlug.get(slug) ?? [];
      posters.push([id, path]);
      postersBySlug.set(slug, posters);
    }
    for (const film of films) {
      validateAddress(film.slug, film.public_id);
      let target = film;
      const visited = new Set([film.id]);
      while (target.merged_into) {
        const next = byId.get(target.merged_into);
        if (!next || visited.has(next.id)) throw new Error(`Fusão sem destino válido: ${film.slug}.`);
        visited.add(next.id);
        target = next;
      }
      const destination = links[target.public_id];
      if (!destination) continue;
      if (film.merged_into) {
        links[film.public_id] = destination;
        redirects[filmPath(film.slug)] = destination;
      }
      const posters = postersBySlug.get(film.slug) ?? [];
      for (const slug of JSON.parse(film.slug_history ?? '[]') as string[]) {
        validateAddress(slug, film.public_id);
        redirects[filmPath(slug)] = destination;
        for (const [id, path] of posters) redirects[posterPath({ slug, poster_public_id: id })] = path;
      }
    }
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'merged_posters'").get()) {
      const posters = db.prepare('SELECT public_id, slug FROM merged_posters').all() as { public_id: string; slug: string }[];
      const bySlug = new Map(films.map(film => [film.slug, film]));
      for (const { public_id, slug } of posters) {
        const film = bySlug.get(slug);
        if (!film || !links[film.public_id]) continue;
        validateAddress(slug, public_id);
        // A previously withdrawn Cartaz keeps its existing notice.
        if (links[public_id]) continue;
        links[public_id] = links[film.public_id];
        const slugs = [slug, ...JSON.parse(film.slug_history ?? '[]') as string[]];
        for (const previous of slugs) {
          validateAddress(previous, public_id);
          redirects[posterPath({ slug: previous, poster_public_id: public_id })] = links[public_id];
        }
      }
    }
    return { redirects, links };
  } finally {
    db.close();
  }
}
