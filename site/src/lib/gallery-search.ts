import type { GalleryEntry, GalleryFilters, Swatch } from './gallery-data.ts';
import { differenceEuclidean, modeOklab, modeRgb, useMode } from 'culori/fn';
import MiniSearch from 'minisearch';
import { normalizeTitle } from '@cartazes/normalize';
import type { ColorFamily } from '@cartazes/publication';
import limits from '../../../config/color.json' with { type: 'json' };

type OKLab = [l: number, a: number, b: number];
useMode(modeRgb);
const oklab = useMode(modeOklab);
const distance = differenceEuclidean('oklab');
export const minimumSwatch = limits.minimumProportion;

export function toOKLab(hex: string): OKLab | undefined {
  const color = oklab(hex);
  if (color) return [color.l, color.a, color.b];
}

export function colorScore(palette: Swatch[], [l, a, b]: OKLab, cutoff = limits.galleryDistance) {
  const target = { mode: 'oklab', l, a, b } as const;
  let score = 0;
  for (const [l, a, b, proportion] of palette) {
    if (proportion < minimumSwatch) continue;
    const delta = distance(target, { mode: 'oklab', l, a, b });
    if (delta < cutoff) score += proportion * (1 - delta / cutoff);
  }
  return score;
}

export function createGallerySearch(entries: GalleryEntry[]) {
  const search = new MiniSearch({
    fields: ['title', 'directors', 'credits'],
    searchOptions: { fuzzy: term => term.length >= 4 ? .2 : false, prefix: (term, index, terms) => term.length >= 3 && index === terms.length - 1, combineWith: 'AND', boost: { title: 2 } },
  });
  search.addAll(entries.map(([, title, , directors, , , credits], id) => ({
    id, title, directors, credits,
  })));

  return ({ query, color, family }: GalleryFilters) => {
    const text = normalizeTitle(query);
    const candidates = text ? search.search(text).map(({ id }) => entries[id]) : entries;
    const familyMatches = family ? candidates.filter(entry => entry[5].some(value => value === family)) : candidates;
    const target = toOKLab(color);
    if (!target) return familyMatches;
    return familyMatches.map(entry => ({ entry, score: colorScore(entry[4], target) }))
      .filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).map(({ entry }) => entry);
  };
}
