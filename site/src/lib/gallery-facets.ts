import { designEntries, designFields, designOptions, other, readDesign } from '@cartazes/publication/design';
import type { PublishedFilm } from './archive.ts';
import type { GalleryFacetValues } from './gallery-data.ts';

const decades = [
  { param: 'decada-filme', label: 'Década do Filme', key: 'year' },
  { param: 'decada-peca', label: 'Década da peça', key: 'poster_year' },
] as const;
const designParam = (key: string) => key === 'technique' ? 'tecnica' : key;

export function galleryFacetValues(film: Pick<PublishedFilm, 'year' | 'poster_year' | 'design'>): GalleryFacetValues {
  const values: GalleryFacetValues = {};
  for (const { param, key } of decades) {
    const year = film[key];
    if (year !== null) values[param] = String(Math.floor(year / 10) * 10);
  }
  for (const { field, value } of designEntries(readDesign(film.design))) {
    if (value.slug !== other.slug) values[designParam(field.key)] = value.slug;
  }
  return values;
}

export function galleryFacets(films: Pick<PublishedFilm, 'year' | 'poster_year' | 'design'>[]) {
  const available = new Map<string, Set<string>>();
  for (const film of films) {
    for (const [param, slug] of Object.entries(galleryFacetValues(film))) {
      if (!available.has(param)) available.set(param, new Set());
      available.get(param)!.add(slug);
    }
  }

  return [
    ...decades.map(({ param, label }) => ({
      param, label, radios: false,
      options: [...(available.get(param) ?? [])].sort((a, b) => Number(a) - Number(b))
        .map(slug => ({ slug, label: `Década de ${slug}` })),
    })),
    ...designFields.map(field => {
      const param = designParam(field.key);
      return {
        param, label: field.label, radios: !field.values,
        options: designOptions(field).filter(({ slug }) => available.get(param)?.has(slug)),
      };
    }),
  ].filter(facet => facet.options.length);
}
