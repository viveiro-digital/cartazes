import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeTitle } from '@cartazes/normalize';

test('normalizeTitle folds case and accents, replacing punctuation with word boundaries', () => {
  assert.equal(normalizeTitle('  São—Paulo: Águas de Março!  '), 'sao paulo aguas de marco');
});

test('normalizeTitle treats ampersands as the Portuguese conjunction', () => {
  assert.equal(normalizeTitle('Bufo & Spallanzani'), 'bufo e spallanzani');
  assert.equal(normalizeTitle('BUFO E SPALLANZANI'), 'bufo e spallanzani');
});
