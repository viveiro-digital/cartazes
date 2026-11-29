import { filmPath, readFilms } from '../lib/archive.ts';
import { galleryPageNumber, galleryPath } from '../lib/gallery.ts';

export function GET({ site }: { site?: URL }) {
  const films = readFilms();
  const total = galleryPageNumber(Math.max(0, films.length - 1));
  const paths = [
    ...Array.from({ length: total }, (_, index) => galleryPath(index + 1)),
    ...films.map(film => filmPath(film.slug)),
  ];
  const urls = site ? paths.map(path => `  <url><loc>${new URL(path, site).href}</loc></url>`) : [];
  return new Response([
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    '</urlset>',
  ].join('\n'), { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
}
