import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publicSource } from '../src/index.ts';

test('a Fonte pública oculta coleção particular, compartilhamento e credenciais', () => {
  assert.deepEqual(publicSource({ kind: 'personal_collection', name: 'Nome', url: 'https://example.org/a', identifier: '01' }),
    { name: 'Coleção particular', url: null, identifier: null });
  for (const url of [
    'https://drive.google.com/file/d/a', 'https://docs.google.com/document/d/a',
    'https://www.dropbox.com/s/a', 'https://1drv.ms/a', 'https://onedrive.live.com/a',
    'https://tenant.sharepoint.com/a', 'https://wetransfer.com/downloads/a', 'https://we.tl/a',
    'https://example.org/a?%74oken=a', 'https://example.org/a?Key=a', 'https://example.org/a?sig=a',
    'https://example.org/a?X-Amz-Signature=a', 'https://user:pass@example.org/a', 'https://example.org/token/a',
  ]) assert.equal(publicSource({ url }).url, null, url);
  assert.equal(publicSource({ url: 'https://example.org/ficha?utm_source=a#parte' }).url, 'https://example.org/ficha');
});
