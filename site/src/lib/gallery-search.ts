import type { GalleryEntry, GalleryFilters, Swatch } from './gallery-data.ts';
import { differenceEuclidean, modeOklab, modeRgb, useMode } from 'culori/fn';
import MiniSearch from 'minisearch';
import { normalizeTitle } from '@cartazes/normalize';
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

  const allIds = entries.map((_, id) => id);
  const scoresByColor = new Map<string, number[]>();
  return ({ query, colors, families }: GalleryFilters) => {
    const text = normalizeTitle(query);
    const candidates = text ? search.search(text).map(({ id }) => id as number) : allIds;
    const familyMatches = families.length
      ? candidates.filter(id => families.every(family => entries[id][5].includes(family)))
      : candidates;

    // Keep scores for the active colors so adding a color only scores the new one.
    for (const hex of scoresByColor.keys()) {
      if (!colors.includes(hex)) scoresByColor.delete(hex);
    }
    const targets = colors.flatMap(hex => {
      const target = toOKLab(hex);
      if (!target) return [];
      const scores = scoresByColor.get(hex) ?? [];
      scoresByColor.set(hex, scores);
      return [{ target, scores }];
    });
    if (!targets.length) return familyMatches.map(id => entries[id]);

    const matches: { entry: GalleryEntry; score: number }[] = [];
    for (const id of familyMatches) {
      const entry = entries[id];
      let score = 0;
      for (const { target, scores } of targets) {
        const match = scores[id] ?? (scores[id] = colorScore(entry[4], target));
        if (!match) {
          score = 0;
          break;
        }
        score += match;
      }
      if (score > 0) matches.push({ entry, score });
    }
    return matches.sort((a, b) => b.score - a.score).map(({ entry }) => entry);
  };
}
