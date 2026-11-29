import assert from 'node:assert/strict';
import test from 'node:test';
import { testCollectionIds } from './index.ts';

test('Lançamento seleciona Coleções de teste publicadas e despublicadas', () => {
  const inventory = [
    { id: 'a', is_test: 1, unpublished_at: null },
    { id: 'b', is_test: 0, unpublished_at: '2026-11-29T12:00:00Z' },
    { id: 'c', is_test: 1, unpublished_at: '2026-11-29T12:00:00Z' },
    { id: 'd', is_test: 0, unpublished_at: null },
  ];
  assert.deepEqual(testCollectionIds(inventory), ['a', 'c']);
  assert.deepEqual(testCollectionIds([]), []);
});
