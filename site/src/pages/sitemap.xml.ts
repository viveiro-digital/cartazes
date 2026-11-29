import { readCollections, readDesigners, readFilms } from '../lib/archive.ts';
import { sitemapXml } from '../lib/sitemap.ts';

export function GET({ site }: { site?: URL }) {
  const films = readFilms();
  const posterIds = new Set(films.map(film => film.poster_id));
  const collections = readCollections().filter(collection => collection.posterIds.some(id => posterIds.has(id)));
  return new Response(sitemapXml(films, site, collections, readDesigners()), { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
}
