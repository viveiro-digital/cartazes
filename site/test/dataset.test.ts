import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeDataset } from '../src/lib/dataset.ts';

test('o Dataset pode ficar desabilitado e exige uma URL HTTPS quando habilitado', () => {
  assert.equal(describeDataset({ enabled: false, releaseUrl: '' }), undefined);
  for (const releaseUrl of ['', 'http://example.org/release', 'https://user:pass@example.org/release']) {
    assert.throws(() => describeDataset({ enabled: true, releaseUrl }), /dataset.releaseUrl.*config\/site.json/);
  }
  const releaseUrl = 'https://example.org/release';
  const downloadUrl = 'https://example.org/dataset.zip';
  const data = describeDataset({ enabled: true, releaseUrl, downloadUrl });
  assert.equal(data?.url, releaseUrl);
  assert.deepEqual(data?.creator, { '@type': 'Organization', name: 'Acervo de Cartazes' });
  assert.deepEqual(data?.distribution, {
    '@type': 'DataDownload', contentUrl: downloadUrl, encodingFormat: 'application/zip',
  });
});
