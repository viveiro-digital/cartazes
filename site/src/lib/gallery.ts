import type { ColorFamily } from '@cartazes/publication';
import type { GalleryFilters } from './gallery-data.ts';
import limits from '../../../config/color.json' with { type: 'json' };

export const galleryPageSize = 12;
export const galleryBatchSize = 48;
export const isGalleryPagination = (path: string) => /^\/pagina\/[1-9]\d*\/?$/.test(path);
export const galleryPathPattern = /^\/(?:pagina\/[1-9]\d*\/?)?$/;
export const galleryTitle = (page: number) => page === 1 ? 'Galeria de cartazes' : `Galeria de cartazes — Página ${page}`;
export const galleryPath = (page: number) => page === 1 ? '/' : `/pagina/${page}/`;
export const galleryPageNumber = (index: number) => Math.floor(index / galleryPageSize) + 1;
export const posterAnchor = (publicId: string) => `cartaz-${publicId}`;
export const galleryImageSizes = '(min-width: 78rem) 23rem, (min-width: 56rem) calc((100vw - 2 * clamp(1rem, 4vw, 3rem) - 3rem) / 3), (min-width: 34rem) calc((100vw - 2 * clamp(1rem, 4vw, 3rem) - 1.5rem) / 2), calc(100vw - 2 * clamp(1rem, 4vw, 3rem))';

export const familySlugs = limits.familySlugs;
const galleryColorHex = /^#?([0-9a-f]{6})$/i;

export const maxGalleryColors = 3;
const familyBySlug = new Map(Object.entries(familySlugs).map(([family, slug]) => [slug, family as ColorFamily]));

export function readGalleryFilters(params: URLSearchParams, facetOptions?: ReadonlyMap<string, ReadonlySet<string>>): GalleryFilters {
  const colors = new Set<string>();
  const families = new Set<ColorFamily>();
  for (const value of params.getAll('cor').flatMap(value => value.split(','))) {
    const hex = galleryColorHex.exec(value)?.[1];
    if (hex) colors.add(`#${hex.toLowerCase()}`);
    if (colors.size === maxGalleryColors) break;
  }
  for (const value of params.getAll('familia').flatMap(value => value.split(','))) {
    if (colors.size + families.size === maxGalleryColors) break;
    const family = familyBySlug.get(value) ?? (Object.hasOwn(familySlugs, value) ? value as ColorFamily : undefined);
    if (family) families.add(family);
  }
  const facets = Object.fromEntries([...(facetOptions ?? [])].flatMap(([param, options]) => {
    const slug = params.get(param);
    return slug && options.has(slug) ? [[param, slug]] : [];
  }));
  return {
    query: (params.get('q') ?? '').trim().slice(0, 200), colors: [...colors], families: [...families],
    ...(Object.keys(facets).length ? { facets } : {}),
  };
}

export function writeGalleryColors(params: URLSearchParams, { colors, families }: GalleryFilters) {
  if (colors.length) params.set('cor', colors.map(hex => hex.slice(1)).join(','));
  else params.delete('cor');
  if (families.length) params.set('familia', families.map(family => familySlugs[family]).join(','));
  else params.delete('familia');
}

export function galleryQuery(params: URLSearchParams) {
  return params.toString().replace(/(^|&)((?:cor|familia)=[^&]*)/g,
    (_, start: string, colorParam: string) => start + colorParam.replaceAll('%2C', ','));
}
