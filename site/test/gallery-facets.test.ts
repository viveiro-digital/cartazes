import assert from 'node:assert/strict';
import { test } from 'node:test';
import { designFields } from '@cartazes/publication/design';
import { decades, galleryFacets, galleryFacetValues } from '../src/lib/gallery-facets.ts';

test('os parâmetros públicos dos Recortes são únicos e estáveis', () => {
  const fields = [...decades, ...designFields];
  assert.deepEqual(Object.fromEntries(fields.map(({ key, param }) => [key, param])), {
    year: 'decada',
    poster_year: 'decada-peca',
    title_lettering: 'letreiro',
    title_type_class: 'classe-tipografica',
    title_treatment: 'tratamento-titulo',
    title_case: 'caixa-titulo',
    title_position: 'posicao-titulo',
    title_scale: 'escala-titulo',
    technique: 'tecnica',
    photo_treatment: 'tratamento-foto',
    focal_element: 'elemento-focal',
    layout: 'composicao',
    gaze: 'olhar',
    has_tagline: 'slogan',
    has_billing_block: 'bloco-creditos',
    has_festival_laurels: 'louros',
    has_distributor_logo: 'logo-distribuidora',
    has_rating_stamp: 'censura',
  });
  const params = fields.map(({ param }) => param);
  assert.equal(new Set([...params, 'cor', 'familia', 'q']).size, params.length + 3);
  for (const param of params) assert.match(param, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
});

test('trocar o rótulo preserva o parâmetro e o slug da URL', () => {
  const film = { year: null, poster_year: null, design: '{"technique":"colagem","has_tagline":"present"}' };
  const colagem = designFields.find(field => field.key === 'technique')!.values!.find(value => value.slug === 'colagem')!;
  const original = colagem.label;
  try {
    colagem.label = 'Novo rótulo';
    assert.deepEqual(galleryFacetValues(film), { tecnica: 'colagem', slogan: 'sim' });
    assert.deepEqual(galleryFacets([film])[0], {
      param: 'tecnica', label: 'Técnica', radios: false, options: [{ slug: 'colagem', label: 'Novo rótulo' }],
    });
  } finally {
    colagem.label = original;
  }
});
