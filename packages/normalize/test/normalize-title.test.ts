import assert from 'node:assert/strict';
import { test } from 'node:test';
import { displayName, normalizeTitle } from '@cartazes/normalize';

test('normalizeTitle folds case and accents, replacing punctuation with word boundaries', () => {
  assert.equal(normalizeTitle('  São—Paulo: Águas de Março!  '), 'sao paulo aguas de marco');
});

test('normalizeTitle treats ampersands as the Portuguese conjunction', () => {
  assert.equal(normalizeTitle('Bufo & Spallanzani'), 'bufo e spallanzani');
  assert.equal(normalizeTitle('BUFO E SPALLANZANI'), 'bufo e spallanzani');
});

test('displayName tira os nomes da caixa alta e mantém partículas em minúsculas', () => {
  assert.equal(displayName('JOAQUIM PEDRO DE ANDRADE'), 'Joaquim Pedro de Andrade');
  assert.equal(displayName('EDUARDO GOMES DOS SANTOS E NELSON HON'), 'Eduardo Gomes dos Santos e Nelson Hon');
  assert.equal(displayName('HENRIQUE DE SOUZA FILHO (HENFIL)'), 'Henrique de Souza Filho (Henfil)');
  assert.equal(displayName("JOÃO D'ÁVILA-LIMA"), "João D'Ávila-Lima");
  assert.equal(displayName('DE OLIVEIRA'), 'De Oliveira');
  assert.equal(displayName('Ana da Silva'), 'Ana da Silva');
});
