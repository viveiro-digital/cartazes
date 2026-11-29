import { readCollections, readFilms } from '../lib/archive.ts';
import { sitemapXml } from '../lib/sitemap.ts';

export function GET({ site }: { site?: URL }) {
  return new Response(sitemapXml(readFilms(), site, readCollections()), { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
}
