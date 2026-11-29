import { agentPath, collectionPath, filmPath } from './archive.ts';
import { galleryPageSize, galleryPath } from './gallery.ts';

// The export has no change date yet (ticket 15). Films gain `lastmod` there without changing this module.
export interface SitemapFilm {
  slug: string;
  lastmod?: string;
}

const latest = (films: SitemapFilm[]) => films.every(film => film.lastmod)
  ? films.map(film => film.lastmod!).sort().at(-1)
  : undefined;

export function sitemapEntries(films: SitemapFilm[], collections: { slug: string }[] = [], agents: { slug: string }[] = []) {
  const pages = Math.max(1, Math.ceil(films.length / galleryPageSize));
  return [
    ...Array.from({ length: pages }, (_, index) => ({
      path: galleryPath(index + 1),
      lastmod: latest(films.slice(index * galleryPageSize, (index + 1) * galleryPageSize)),
    })),
    ...films.map(film => ({ path: filmPath(film.slug), lastmod: film.lastmod })),
    ...agents.map(agent => ({ path: agentPath(agent.slug), lastmod: undefined })),
    ...collections.map(collection => ({ path: collectionPath(collection.slug), lastmod: undefined })),
  ];
}

export function sitemapXml(films: SitemapFilm[], site?: URL, collections: { slug: string }[] = [], agents: { slug: string }[] = []) {
  const urls = site ? sitemapEntries(films, collections, agents).map(({ path, lastmod }) =>
    `  <url><loc>${new URL(path, site).href}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`) : [];
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, '</urlset>'].join('\n');
}
