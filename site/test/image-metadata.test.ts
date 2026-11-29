import assert from 'node:assert/strict';
import { test } from 'node:test';
import { creditedImages, imageMetadata } from '../src/lib/image-metadata.ts';

const site = new URL('https://cartazes.example');
const fixture = {
  rights_statement: 'CNE',
  rights_statement_uri: 'http://rightsstatements.org/vocab/CNE/1.0/',
  rights_holder: 'Detentor sintético',
  reproduction_credit: 'Arquivo sintético',
  alt_text: 'Fundo azul',
  poster: { path: 'p/cartaz/960.jpg' },
};

test('JSON-LD usa declaração e detentor do export sem criar licença', () => {
  const unknown = imageMetadata(fixture, site);
  assert.equal(unknown.contentUrl, 'https://cartazes.example/p/cartaz/960.jpg');
  assert.equal(unknown.creditText, 'Arquivo sintético');
  assert.equal('acquireLicensePage' in unknown, false);
  assert.equal(unknown.license, undefined);
  assert.equal(unknown.copyrightNotice, undefined);
  const evaluated = imageMetadata({ ...fixture, rights_statement: 'InC', rights_statement_uri: 'http://rightsstatements.org/vocab/InC/1.0/' }, site);
  assert.equal(evaluated.copyrightNotice, 'Detentor sintético');
  assert.equal(evaluated.license, undefined);
  assert.equal('acquireLicensePage' in evaluated, false);
  assert.deepEqual(creditedImages([{ ...fixture, reproduction_credit: null }], site), []);
});

test('emite apenas a URI explícita de uma licença CC ou instrumento de domínio público', () => {
  for (const uri of ['https://creativecommons.org/licenses/by-sa/4.0/', 'https://creativecommons.org/publicdomain/zero/1.0/']) {
    const record = { ...fixture, rights_statement_uri: uri, reproduction_credit: null };
    assert.equal(imageMetadata(record, site).license, undefined);
    const images = creditedImages([{ ...record, rights_statement: 'InC', rights_holder: null }], site);
    assert.equal(images[0].license, uri);
    assert.equal('acquireLicensePage' in images[0], false);
  }

  for (const uri of ['https://creativecommons.org.evil.test/licenses/by/4.0/', 'https://creativecommons.org/licenses/']) {
    assert.equal(imageMetadata({ ...fixture, rights_statement: 'InC', rights_statement_uri: uri }, site).license, undefined);
  }
});
