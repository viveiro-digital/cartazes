import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { posterTestScript } from '../src/poster-test-client.ts';
import { lookupScript } from '../src/lookup-client.ts';
import { directUploadScript } from '../src/upload-client.ts';

// Absorve qualquer acesso ao DOM para rodar os scripts no topo da página.
function anything(): unknown {
  const target = function () {};
  return new Proxy(target, {
    get: (_, key) => key === Symbol.toPrimitive ? () => '' : key === 'value' ? '' : anything(),
    set: () => true,
    apply: () => anything(),
    construct: () => anything() as object,
  });
}

test('the upload and lookup scripts share one page without redeclaring globals', () => {
  // O editor hospedado carrega envio.js e busca.js como scripts clássicos na mesma página.
  const page = createContext({ document: anything() });
  runInContext(posterTestScript, page);
  runInContext(directUploadScript, page);
  assert.doesNotThrow(() => runInContext(lookupScript, page));
});

test('uma Reprodução do TMDB sugere Cartaz de teste sem desfazer a escolha manual', () => {
  const inputs = { image_url: { value: '' }, image_source_name: { value: '' }, image_source_url: { value: '' } };
  let changeImage: (event: { target: { name: string } }) => void = () => {};
  let changeFlag = () => {};
  const flag = { checked: false, addEventListener: (_event: string, listener: () => void) => { changeFlag = listener; } };
  const form = { elements: inputs, addEventListener: (_event: string, listener: typeof changeImage) => { changeImage = listener; } };
  runInContext(posterTestScript, createContext({ URL, document: { getElementById: (id: string) => id === 'poster-form' ? form : flag } }));
  assert.equal(flag.checked, false);
  inputs.image_url.value = 'https://image.tmdb.org/t/p/original/sintetico.jpg';
  changeImage({ target: { name: 'image_url' } });
  assert.equal(flag.checked, true);
  flag.checked = false;
  changeFlag();
  changeImage({ target: { name: 'image_url' } });
  assert.equal(flag.checked, false);
});
