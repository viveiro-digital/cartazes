import { readFilms } from '../lib/archive.ts';
import type { GalleryCard } from '../lib/gallery-data.ts';

export function GET() {
  const cards: GalleryCard[] = readFilms().map(film => [
    film.public_id, film.slug, film.title, film.year, film.caption, film.alt_text,
    [film.poster.width, film.poster.height],
    // Each modern Derivado has its own hash. The export also accepts 12-digit legacy hashes.
    film.variants.map(({ path, width, format }) => [path.split('/')[1], width, format === 'avif' ? 1 : 0]),
  ]);
  return Response.json(cards);
}
