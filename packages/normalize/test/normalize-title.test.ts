import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeTitle } from '@cartazes/normalize';

test('normalizeTitle folds case and accents, replacing punctuation with word boundaries', () => {
  assert.equal(normalizeTitle('  São—Paulo: Águas de Março!  '), 'sao paulo aguas de marco');
});
