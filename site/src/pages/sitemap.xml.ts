import { readDesigners, readFilms, readListedCollections } from '../lib/archive.ts';
import { sitemapXml } from '../lib/sitemap.ts';

export function GET({ site }: { site?: URL }) {
  const films = readFilms();
  const collections = readListedCollections(films);
  return new Response(sitemapXml(films, site, collections, readDesigners()), { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
}
