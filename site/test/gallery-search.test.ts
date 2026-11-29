import assert from 'node:assert/strict';
import { test } from 'node:test';
import { colorScore, createGallerySearch, toOKLab } from '../src/lib/gallery-search.ts';
import type { GalleryEntry, GalleryFilters } from '../src/lib/gallery-search.ts';

const red = toOKLab('#c21825')!;
const blue = toOKLab('#276ba6')!;

test('busca tolera erros no título e na direção, e combina texto, cor e Família', () => {
  const entries: GalleryEntry[] = [
    ['0000001', 'cancao', 'Canção Vermelha', 2026, 'Tereza Mendonça', '', '', [320, 480], [], [[...red, .8]], ['red']],
    ['0000002', 'ilha', 'Ilha', 2026, 'Tereza Mendonça', '', '', [320, 480], [], [[...red, .049], [...blue, .9]], ['blue']],
    ['0000003', 'ponte', 'Ponte', 2026, 'Júlia Teste', '', '', [320, 480], [], [[...red, .25]], ['red']],
  ];
  const search = createGallerySearch(entries);
  const filter = (filters: Partial<GalleryFilters>) => search({ query: '', color: '', family: '', ...filters }).map(entry => entry[1]);
  assert.deepEqual(filter({ query: 'cansao vermehla' }), ['cancao']);
  assert.deepEqual(filter({ query: 'tereza mendonsa' }).sort(), ['cancao', 'ilha']);
  assert.deepEqual(filter({ color: '#c21825' }), ['cancao', 'ponte']);
  assert.deepEqual(filter({ query: 'tereza', color: '#c21825', family: 'red' }), ['cancao']);
  assert.deepEqual(filter({ family: 'blue' }), ['ilha']);
});

test('o seletor soma quantidade × proximidade abaixo do corte e exige pelo menos 5%', () => {
  const nearby: typeof red = [red[0] + .04, red[1], red[2]];
  assert.ok(Math.abs(colorScore([[...red, .05], [...nearby, .5], [...blue, .4]], red) - .3) < 1e-10);
  assert.equal(colorScore([[...red, .049], [...blue, .951]], red), 0);
  assert.equal(colorScore([[red[0] + .081, red[1], red[2], .8]], red), 0);
});
