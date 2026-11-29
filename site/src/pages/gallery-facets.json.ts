import { readFilms } from '../lib/archive.ts';
import type { GalleryFacetIndex } from '../lib/gallery-data.ts';
import { galleryFacets, galleryFacetValues } from '../lib/gallery-facets.ts';

export function GET() {
  const films = readFilms();
  const facets: GalleryFacetIndex['facets'] = galleryFacets(films)
    .map(({ param, options }) => [param, options.map(({ slug }) => slug)]);
  const posters = Object.fromEntries(films.flatMap(film => {
    const values = galleryFacetValues(film);
    if (!Object.keys(values).length) return [];
    // Code 0 is unfilled; options use their one-based position in the dictionary.
    return [[film.public_id, facets.map(([param, slugs]) => slugs.indexOf(values[param]) + 1)]];
  }));
  return Response.json({ posters, facets } satisfies GalleryFacetIndex);
}
