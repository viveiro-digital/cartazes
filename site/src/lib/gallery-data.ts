import type { ColorFamily } from '@cartazes/publication';

export type Swatch = [l: number, a: number, b: number, proportion: number];
export type GalleryEntry = [id: string, title: string, year: number | null, directors: string, palette: Swatch[], families: ColorFamily[], credits?: string, altTitles?: string[]];
export type GalleryCard = [
  id: string, slug: string, title: string, year: number | null, caption: string, alt: string,
  dimensions: [width: number, height: number], variants: [hash: string, width: number, avif: 0 | 1][],
];
export interface GalleryFilters {
  query: string;
  colors: string[];
  families: ColorFamily[];
}
