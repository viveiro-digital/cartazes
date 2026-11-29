import type { GalleryEntry, GalleryFacetIndex, GalleryFilters, Swatch } from './gallery-data.ts';
import { differenceEuclidean } from 'culori/fn';
import type { Oklab } from 'culori';
import { oklab } from './gallery-color.ts';
import { maxGalleryColors } from './gallery.ts';
import MiniSearch from 'minisearch';
import { normalizeTitle } from '@cartazes/normalize';
import limits from '../../../config/color.json' with { type: 'json' };

type OKLab = [l: number, a: number, b: number];
const distance = differenceEuclidean('oklab');
export const minimumSwatch = limits.minimumProportion;

export function toOKLab(hex: string): OKLab | undefined {
  const color = oklab(hex);
  if (color) return [color.l, color.a, color.b];
}

export function colorScore(palette: Swatch[], [l, a, b]: OKLab, cutoff = limits.galleryDistance) {
  return scorePalette(palette, { mode: 'oklab', l, a, b }, cutoff);
}

function scorePalette(palette: Swatch[], target: Oklab, cutoff: number) {
  let score = 0;
  for (let index = 0; index < palette.length; index++) {
    const swatch = palette[index];
    const proportion = swatch[3];
    if (proportion < minimumSwatch) continue;
    const l = swatch[0], a = swatch[1], b = swatch[2];
    // A swatch outside the cutoff on any axis cannot pass the Euclidean distance test.
    if (Math.abs(l - target.l) >= cutoff || Math.abs(a - target.a) >= cutoff || Math.abs(b - target.b) >= cutoff) continue;
    const delta = distance(target, { mode: 'oklab', l, a, b });
    if (delta < cutoff) score += proportion * (1 - delta / cutoff);
  }
  return score;
}

// Common sequel numerals I–XXXIX. A final token avoids interpreting words such as “mix”.
const romanValues: Record<string, number> = { i: 1, v: 5, x: 10 };
function equivalentTitle(text: string) {
  return text.replace(/^(?:o|a|os|as|um|uma|uns|umas) (?=\S)/, '')
    .replace(/(?:^| )((?:x{1,3}(?:ix|iv|v?i{0,3})|ix|iv|v?i{1,3}|v))$/, (ending, roman: string) => {
      const values = [...roman].map(letter => romanValues[letter]);
      const number = values.reduce((sum, value, index) => sum + (value < values[index + 1] ? -value : value), 0);
      return ending.startsWith(' ') ? ` ${number}` : String(number);
    });
}

export function createGallerySearch(entries: GalleryEntry[]) {
  let search: MiniSearch | undefined;
  function searchText(text: string) {
    if (!search) {
      search = new MiniSearch({
        fields: ['title', 'aliases', 'directors', 'credits'],
        searchOptions: { fuzzy: term => term.length >= 4 ? .2 : false, prefix: (term, index, terms) => term.length >= 3 && index === terms.length - 1, combineWith: 'AND', boost: { title: 2 } },
      });
      search.addAll(entries.map(([, title, , directors, , , credits, altTitles], id) => {
        const titles = [title, ...(altTitles ?? [])];
        const aliases = new Set(titles.flatMap(value => [value, equivalentTitle(value)]));
        aliases.delete(title);
        return { id, title, directors, credits, aliases: [...aliases].join(' ') };
      }));
    }
    const hits = search.search(text).map(({ id }) => id as number);
    const equivalent = equivalentTitle(text);
    return equivalent === text ? hits : [...new Set([
      ...hits, ...search.search(equivalent, { fields: ['title', 'aliases'] }).map(({ id }) => id as number),
    ])];
  }
  const allIds = entries.map((_, id) => id);
  const scoresByColor = new Map<string, Float64Array>();
  return ({ query, colors, families, facets }: GalleryFilters, facetIndex?: GalleryFacetIndex) => {
    const text = normalizeTitle(query);
    const candidates = text ? searchText(text) : allIds;
    const dictionary = facetIndex?.facets ?? [];
    const facetPairs = Object.entries(facets ?? {}).map(([param, slug]) => {
      const column = dictionary.findIndex(([key]) => key === param);
      return [column, (dictionary[column]?.[1].indexOf(slug) ?? -1) + 1];
    });
    const facetMatches = facetPairs.length
      ? candidates.filter(id => {
        const codes = facetIndex?.posters[entries[id][0]];
        return codes && facetPairs.every(([column, code]) => code > 0 && codes[column] === code);
      })
      : candidates;
    const familyMatches = families.length
      ? facetMatches.filter(id => families.every(family => entries[id][5].includes(family)))
      : facetMatches;

    // Keep the recent colors across Clear and Back, within a fixed memory budget.
    const targets = colors.flatMap(hex => {
      const target = oklab(hex);
      if (!target) return [];
      const scores = scoresByColor.get(hex) ?? new Float64Array(entries.length).fill(-1);
      scoresByColor.delete(hex);
      scoresByColor.set(hex, scores);
      if (scoresByColor.size > 2 * maxGalleryColors) {
        const oldest = scoresByColor.keys().next();
        if (!oldest.done) scoresByColor.delete(oldest.value);
      }
      return [{ target, scores }];
    });
    if (!targets.length) return familyMatches.map(id => entries[id]);

    const totals = new Float64Array(entries.length);
    let matching = familyMatches;
    for (const { target, scores } of targets) {
      const next: number[] = [];
      for (let i = 0; i < matching.length; i++) {
        const id = matching[i];
        let score = scores[id];
        if (score < 0) {
          score = scorePalette(entries[id][4], target, limits.galleryDistance);
          scores[id] = score;
        }
        if (score > 0) {
          totals[id] += score;
          next.push(id);
        }
      }
      matching = next;
    }
    return matching.sort((a, b) => totals[b] - totals[a]).map(id => entries[id]);
  };
}
