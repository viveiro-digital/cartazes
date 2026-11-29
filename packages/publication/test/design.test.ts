import assert from 'node:assert/strict';
import { test } from 'node:test';
import config from '../../../config/vocabularies.json' with { type: 'json' };
import { designEntries, designFields, designOptions, designReview, publicDesign, readDesign } from '../src/design.ts';

// Stored designs reference these slugs. Labels and order may change; a slug may not.
const lockedSlugs: Record<string, string[]> = {
  title_lettering: ['mao', 'logotipo', 'catalogo'],
  title_type_class: ['serifada', 'sem-serifa', 'slab', 'script', 'display', 'stencil', 'gotica', 'geometrica'],
  title_treatment: ['chapado', 'contorno', 'sombra-3d', 'distorcido', 'colagem', 'integrado'],
  title_case: ['alta', 'baixa', 'mista'],
  title_position: ['topo', 'centro', 'base', 'lateral', 'diagonal'],
  title_scale: ['protagonista', 'equilibrado', 'discreto'],
  technique: ['still', 'ensaio', 'ilustracao', 'pintura', 'colagem', 'gravura', 'abstrato', 'tipografia', 'misto'],
  photo_treatment: ['pb', 'duotone', 'natural', 'reticula'],
  focal_element: ['rosto', 'figura', 'elenco', 'cena', 'paisagem', 'objeto', 'abstrato', 'texto'],
  layout: ['centralizado', 'assimetrico', 'grade', 'moldura'],
  gaze: ['para-quem-ve', 'para-fora', 'sem-rosto'],
  has_tagline: ['present', 'absent'],
  has_billing_block: ['present', 'absent'],
  has_festival_laurels: ['present', 'absent'],
  has_distributor_logo: ['present', 'absent'],
  has_rating_stamp: ['present', 'absent'],
};

test('design vocabulary keeps fixed slugs and offers "não avaliado" and "outro" in every field', () => {
  assert.equal(config.states.unevaluated.slug, '');
  assert.equal(config.states.other.slug, 'other');
  for (const field of designFields) {
    const slugs = designOptions(field).map(option => option.slug);
    assert.deepEqual(slugs.slice(1, -1).toSorted(), [...lockedSlugs[field.key]].toSorted(), field.key);
    assert.equal(slugs[0], '', field.key);
    assert.equal(slugs.at(-1), 'other', field.key);
    assert.equal(new Set(slugs).size, slugs.length, field.key);
  }
  assert.deepEqual(designFields.map(field => field.key).toSorted(), Object.keys(lockedSlugs).toSorted());
});

test('public design omits notes, "outro", removed values or fields and empty fields and shows current labels', () => {
  const stored = JSON.stringify({
    technique: 'other', title_type_class: 'serifada', has_tagline: 'absent', layout: 'removido', title_color: 'vermelho',
    title_case: '', manual_notes: { technique: 'Nota privada' },
  });
  const published = publicDesign(stored);
  assert.deepEqual(JSON.parse(published), { title_type_class: 'serifada', has_tagline: 'absent' });
  assert.equal(publicDesign('{}'), '{}');
  assert.deepEqual(designEntries(readDesign(published)).map(({ field, value }) => [field.label, value.label]),
    [['Classe tipográfica', 'Serifada'], ['Frase de chamada', 'Ausente']]);
  assert.deepEqual(designReview(readDesign(stored)), [
    { field: 'Técnica', note: 'Nota privada' },
    { field: 'Composição', note: 'Valor fora do vocabulário: removido' },
    { field: 'title_color', note: 'Campo fora do vocabulário: "vermelho"' },
  ]);
});

test('a stored value removed from the vocabulary stays selectable until replaced', () => {
  const layout = designFields.find(field => field.key === 'layout')!;
  assert.deepEqual(designOptions(layout, 'removido').at(-1), { slug: 'removido', label: 'Valor fora do vocabulário: removido' });
  assert.equal(designOptions(layout, 'grade').length, designOptions(layout).length);
});
