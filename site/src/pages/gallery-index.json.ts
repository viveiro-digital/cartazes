import { minimumSwatch, toOKLab } from '../lib/gallery-search.ts';
import { readFilms } from '../lib/archive.ts';
import type { GalleryEntry } from '../lib/gallery-search.ts';

export function GET() {
  const entries: GalleryEntry[] = readFilms().map(film => [
    film.public_id, film.slug, film.title, film.year, film.directors.join(' '), film.caption, film.alt_text,
    [film.poster.width, film.poster.height],
    film.variants.map(({ path, width, format }) => [path, width, format === 'avif' ? 1 : 0]),
    (film.color.palette ?? []).flatMap(({ hex, oklab, proportion }) => {
      if (proportion < minimumSwatch) return [];
      const lab = oklab ?? toOKLab(hex);
      return lab ? [[...lab, proportion]] : [];
    }),
    film.color.color_families ?? [],
  ]);
  return new Response(JSON.stringify(entries), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' },
  });
}
