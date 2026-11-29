import limits from '../../../config/color.json' with { type: 'json' };

export const galleryPageSize = 12;
export const galleryBatchSize = 48;
export const galleryPathPattern = /^\/(?:pagina\/[1-9]\d*\/?)?$/;
export const galleryTitle = (page: number) => page === 1 ? 'Galeria de cartazes' : `Galeria de cartazes — Página ${page}`;
export const galleryPath = (page: number) => page === 1 ? '/' : `/pagina/${page}/`;
export const galleryPageNumber = (index: number) => Math.floor(index / galleryPageSize) + 1;
export const posterAnchor = (publicId: string) => `cartaz-${publicId}`;
export const galleryImageSizes = '(min-width: 78rem) 23rem, (min-width: 56rem) calc((100vw - 2 * clamp(1rem, 4vw, 3rem) - 3rem) / 3), (min-width: 34rem) calc((100vw - 2 * clamp(1rem, 4vw, 3rem) - 1.5rem) / 2), calc(100vw - 2 * clamp(1rem, 4vw, 3rem))';

export const familySlugs = limits.familySlugs;
export const galleryColorHex = /^#?([0-9a-f]{6})$/i;
