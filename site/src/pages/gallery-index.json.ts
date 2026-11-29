import { normalizeTitle } from '@cartazes/normalize';
import { minimumSwatch, toOKLab } from '../lib/gallery-search.ts';
import { readFilms } from '../lib/archive.ts';
import type { GalleryEntry } from '../lib/gallery-data.ts';
import { galleryFacetValues } from '../lib/gallery-facets.ts';

export function GET() {
  const entries = readFilms().map(film => {
    const entry: GalleryEntry = [
      film.public_id, normalizeTitle(film.title), film.year, normalizeTitle(film.directors.join(' ')),
      (film.color.palette ?? []).flatMap(({ hex, oklab, proportion }) => {
        if (proportion < minimumSwatch) return [];
        const lab = oklab ?? toOKLab(hex);
        return lab ? [[...lab, proportion]] : [];
      }),
      film.color.color_families ?? [],
      normalizeTitle([...new Set(film.credits.flatMap(credit => [
        credit.name_as_recorded, ...(credit.agent ? [credit.agent.name, ...credit.agent.name_variants] : []),
      ]))].join(' ')),
    ];
    if (film.altTitles.length) entry[7] = film.altTitles.map(normalizeTitle);
    const facets = galleryFacetValues(film);
    if (Object.keys(facets).length) {
      entry[7] ??= null;
      entry[8] = facets;
    }
    return entry;
  });
  return Response.json(entries);
}
