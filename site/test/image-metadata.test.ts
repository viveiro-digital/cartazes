import assert from 'node:assert/strict';
import { test } from 'node:test';
import { creditedImages, imageMetadata } from '../src/lib/image-metadata.ts';

const site = new URL('https://cartazes.example');
const fixture = {
  rights_statement: 'CNE',
  rights_holder: 'Detentor sintético',
  reproduction_credit: 'Arquivo sintético',
  alt_text: 'Fundo azul',
  poster: { path: 'p/cartaz/960.jpg' },
};

test('JSON-LD usa declaração e detentor do export sem criar licença', () => {
  const unknown = imageMetadata(fixture, site);
  assert.equal(unknown.contentUrl, 'https://cartazes.example/p/cartaz/960.jpg');
  assert.equal(unknown.creditText, 'Arquivo sintético');
  assert.equal(unknown.acquireLicensePage, 'https://cartazes.example/sobre/#correcao-ou-retirada');
  assert.equal(unknown.usageInfo, undefined);
  assert.equal(unknown.copyrightNotice, undefined);
  const evaluated = imageMetadata({ ...fixture, rights_statement: 'InC' }, site);
  assert.equal(evaluated.usageInfo, 'https://rightsstatements.org/vocab/InC/1.0/');
  assert.equal(evaluated.copyrightNotice, 'Detentor sintético');
  assert.equal('license' in evaluated, false);
  assert.deepEqual(creditedImages([{ ...fixture, reproduction_credit: null }], site), []);
});
