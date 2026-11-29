import assert from 'node:assert/strict';
import { test } from 'node:test';
import { colorScore, createGallerySearch, toOKLab } from '../src/lib/gallery-search.ts';
import type { GalleryEntry, GalleryFacetIndex, GalleryFilters, Swatch } from '../src/lib/gallery-data.ts';

const red = toOKLab('#c21825')!;
const blue = toOKLab('#276ba6')!;

test('busca tolera erros no título e na direção, e combina texto, cor e Família', () => {
  const entries: GalleryEntry[] = [
    ['0000001', 'cancao vermelha', 2026, 'tereza mendonca', [[...red, .8]], ['red']],
    ['0000002', 'ilha', 2026, 'tereza mendonca', [[...red, .049], [...blue, .9]], ['blue']],
    ['0000003', 'pixote', 2026, 'julia teste', [[...red, .25]], ['red']],
  ];
  const search = createGallerySearch(entries);
  const filter = (filters: Partial<GalleryFilters>) => search({ query: '', colors: [], families: [], ...filters }).map(entry => entry[1]);
  assert.deepEqual(filter({ query: 'cansao vermehla' }), ['cancao vermelha']);
  assert.deepEqual(filter({ query: 'tereza mendonsa' }).sort(), ['cancao vermelha', 'ilha']);
  assert.deepEqual(filter({ colors: ['#c21825'] }), ['cancao vermelha', 'pixote']);
  assert.deepEqual(filter({ query: 'tereza', colors: ['#c21825'], families: ['red'] }), ['cancao vermelha']);
  assert.deepEqual(filter({ query: 'pixo' }), ['pixote']);
  assert.deepEqual(filter({ families: ['blue'] }), ['ilha']);
});

test('o seletor soma quantidade × proximidade abaixo do corte e exige pelo menos 5%', () => {
  const nearby: typeof red = [red[0] + .04, red[1], red[2]];
  assert.ok(Math.abs(colorScore([[...red, .05], [...nearby, .5], [...blue, .4]], red, .08) - .3) < 1e-10);
  assert.equal(colorScore([[...red, .049], [...blue, .951]], red), 0);
  assert.equal(colorScore([[red[0] + .081, red[1], red[2], .8]], red, .08), 0);
  // O corte padrão vem de config/color.json (0,10, aprovado pela Luma).
  assert.ok(colorScore([[red[0] + .09, red[1], red[2], .8]], red) > 0);
  assert.equal(colorScore([[red[0] + .101, red[1], red[2], .8]], red), 0);
  assert.equal(colorScore([[red[0] + .08, red[1] + .08, red[2], .8]], red), 0);
});

test('exige cada cor e cada Família e ordena pela soma das pontuações OKLab', () => {
  const black = toOKLab('#1f1f1f')!;
  const entries: GalleryEntry[] = [
    ['0000001', 'vermelho dominante', null, '', [[...red, .6], [...black, .05]], ['red', 'black']],
    ['0000002', 'duas cores fortes', null, '', [[...red, .45], [...black, .5]], ['red', 'black']],
    ['0000003', 'preto em detalhe', null, '', [[...red, .8], [...black, .049]], ['red', 'black']],
    ['0000004', 'família omitida', null, '', [[...red, .4], [...black, .6]], ['red']],
    ['0000005', 'preto fora do corte', null, '', [[...red, .6], [black[0] + .101, black[1], black[2], .4]], ['red']],
  ];
  const search = createGallerySearch(entries);
  const both: GalleryFilters = { query: '', colors: ['#c21825', '#1f1f1f'], families: ['red', 'black'] };
  const ids = (filters: GalleryFilters) => search(filters).map(entry => entry[0]);
  assert.deepEqual(ids(both), ['0000002', '0000001']);
  assert.deepEqual(ids({ ...both, colors: [] }), ['0000001', '0000002', '0000003']);
  assert.deepEqual(ids({ ...both, families: [] }), ['0000004', '0000002', '0000001']);
  assert.deepEqual(ids({ ...both, colors: [...both.colors, '#276ba6'] }), []);
  // Candidates skipped while filtering by Family still have to be scored when that filter is removed.
  assert.deepEqual(ids({ ...both, colors: [] }), ['0000001', '0000002', '0000003']);
  assert.deepEqual(ids({ ...both, families: [] }), ['0000004', '0000002', '0000001']);
});

test('busca títulos alternativos e encontra numerais romanos ou arábicos com e sem artigo', () => {
  const entries: GalleryEntry[] = [
    ['0000001', 'a mare iv', 2026, '', [], [], '', ['o caminho 4', 'mar antiga']],
    ['0000002', 'uma rua 2', 2026, '', [], [], ''],
    ['0000003', 'o mix', 2026, '', [], [], ''],
  ];
  const search = createGallerySearch(entries);
  const ids = (query: string) => search({ query, colors: [], families: [] }).map(entry => entry[0]);
  for (const query of ['Maré IV', 'Maré 4', 'A Maré 4', 'Caminho IV', 'O Caminho IV', 'Mar Antiga']) {
    assert.deepEqual(ids(query), ['0000001'], query);
  }
  assert.deepEqual(ids('Rua II'), ['0000002']);
  assert.deepEqual(ids('Mix'), ['0000003']);
  assert.deepEqual(ids('1009'), []);
});

test('intersecta cor, busca, técnica e década mantendo a ordenação da galeria', () => {
  const red: Swatch = [...toOKLab('#e63b2e')!, .8];
  const blue: Swatch = [...toOKLab('#164299')!, .8];
  const entries: GalleryEntry[] = [
    ['1', 'filme certo', 1976, '', [red], ['red']],
    ['2', 'filme azul', 1976, '', [blue], ['blue']],
    ['3', 'filme antigo', 1966, '', [red], ['red']],
    ['4', 'filme pintado', 1976, '', [red], ['red']],
    ['5', 'outro titulo', 1976, '', [red], ['red']],
    ['6', 'filme sem recortes', null, '', [red], ['red']],
  ];
  const find = createGallerySearch(entries);
  const index: GalleryFacetIndex = {
    facets: [['tecnica', ['colagem', 'pintura']], ['decada', ['1960', '1970']]],
    posters: { '1': [1, 2], '2': [1, 2], '3': [1, 1], '4': [2, 2], '5': [1, 2] },
  };
  const filters: GalleryFilters = {
    query: '', colors: ['#e63b2e'], families: [], facets: { tecnica: 'colagem', 'decada': '1970' },
  };
  assert.deepEqual(find(filters, index).map(([id]) => id), ['1', '5']);
  assert.deepEqual(find({ ...filters, facets: { tecnica: 'retirado' } }, index), []);
  assert.deepEqual(find({ ...filters, query: 'film' }, index).map(([id]) => id), ['1']);
  assert.deepEqual(find({ ...filters, colors: [], families: ['blue'] }, index).map(([id]) => id), ['2']);
});
