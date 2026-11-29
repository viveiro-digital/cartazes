import { readDesigners, readFilms, readListedCollections } from '../lib/archive.ts';
import { sitemapXml } from '../lib/sitemap.ts';

export function GET({ site }: { site?: URL }) {
  const allPosters = readFilms(true);
  const films = allPosters.filter(poster => poster.is_primary === 1);
  const collections = readListedCollections(films);
  const additional = allPosters.filter(poster => poster.poster_public_id);
  return new Response(sitemapXml(films, site, collections, readDesigners(allPosters), additional), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
}
