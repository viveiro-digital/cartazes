import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readGalleryFilters } from '../src/lib/gallery.ts';

test('lê seleções mistas com parâmetros repetidos e descarta duplicatas e valores inválidos', () => {
  assert.deepEqual(readGalleryFilters(new URLSearchParams(
    'q=+Filme+&cor=invalida,%23E63B2E&cor=e63b2e,1F1F1F&familia=invalida,black&familia=branco',
  )), { query: 'Filme', colors: ['#e63b2e', '#1f1f1f'], families: ['black'] });
  assert.deepEqual(readGalleryFilters(new URLSearchParams(
    'familia=vermelho,red&familia=preto&familia=blue,branco',
  )), { query: '', colors: [], families: ['red', 'black', 'blue'] });
  assert.deepEqual(readGalleryFilters(new URLSearchParams('cor=000000,ffffff,123456,abcdef&familia=blue')),
    { query: '', colors: ['#000000', '#ffffff', '#123456'], families: [] });
});

test('reconhece slugs dos Recortes disponíveis e ignora valores fora da galeria', () => {
  const options = new Map([
    ['tecnica', new Set(['colagem'])],
    ['decada-filme', new Set(['1970'])],
    ['decada-peca', new Set(['1980'])],
  ]);
  const params = new URLSearchParams('q=filme&cor=000000&tecnica=colagem&decada-filme=1970&decada-peca=2000&layout=retirado');
  assert.deepEqual(readGalleryFilters(params, options), {
    query: 'filme', colors: ['#000000'], families: [], facets: { tecnica: 'colagem', 'decada-filme': '1970' },
  });
});
