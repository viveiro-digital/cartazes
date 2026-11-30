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
