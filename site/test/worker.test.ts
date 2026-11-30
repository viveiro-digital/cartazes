import assert from 'node:assert/strict';
import { test } from 'node:test';
import { siteWorker } from '../worker.ts';

test('apenas o HTML da galeria permite scripts e conexões da própria origem', async () => {
  const worker = siteWorker({}, ['/', '/pagina/2/']);
  const env = { ASSETS: { fetch: async () => new Response('asset') } };
  for (const path of ['/', '/pagina/2/', '/?cor=ff0000']) {
    const response = await worker.fetch(new Request(`https://site.test${path}`), env);
    assert.match(response.headers.get('Content-Security-Policy')!, /script-src 'self'; connect-src 'self'/);
  }
  const old = await worker.fetch(new Request('https://site.test/?cor=%23E63B2E&familia=red&q=filme'), env);
  assert.equal(old.status, 308);
  assert.equal(old.headers.get('Location'), 'https://site.test/?cor=e63b2e&familia=vermelho&q=filme');
  for (const path of ['/gallery-cards.json', '/gallery-index.json', '/gallery-facets.json', '/filmes/cartaz/', '/colecoes/teste/']) {
    const response = await worker.fetch(new Request(`https://site.test${path}`), env);
    assert.doesNotMatch(response.headers.get('Content-Security-Policy')!, /script-src|connect-src/);
    if (path.endsWith('.json')) assert.equal(response.headers.get('Cache-Control'), 'public, no-cache');
  }
});

test('HTML revalida com o ETag dos assets e mantém no-store sem validador', async () => {
  const worker = siteWorker({});
  const request = new Request('https://site.test/filmes/cartaz/');
  const asset = async (etag: string | null) => worker.fetch(request, { ASSETS: { fetch: async () =>
    new Response('<h1>Cartaz</h1>', { headers: { 'Content-Type': 'text/html', ...(etag ? { ETag: etag } : {}) } }),
  } });
  const tagged = await asset('"cartaz"');
  assert.equal(tagged.headers.get('etag'), '"cartaz"');
  assert.equal(tagged.headers.get('cache-control'), 'public, no-cache');
  assert.equal((await asset(null)).headers.get('cache-control'), 'no-store');
});

test('permanent URLs and plain HTTP return a noindex 301 and assets and misses inherit the security headers', async () => {
  const worker = siteWorker({ abc1234: '/filmes/filme-2026/' });
  const env = { ASSETS: { fetch: async () => new Response('Não encontrado', { status: 404 }) } };
  const hit = await worker.fetch(new Request('https://site.test/id/abc1234/'), env);
  assert.equal(hit.status, 301);
  assert.equal(hit.headers.get('Location'), '/filmes/filme-2026/');
  assert.equal(hit.headers.get('X-Robots-Tag'), 'noindex');
  const miss = await worker.fetch(new Request('https://site.test/id/ausente/'), env);
  assert.equal(miss.status, 404);
  assert.equal(miss.headers.get('X-Robots-Tag'), 'noindex');
  assert.equal(miss.headers.get('X-Frame-Options'), 'DENY');
  assert.match(miss.headers.get('Content-Security-Policy')!, /form-action 'none'/);
  assert.match(miss.headers.get('Strict-Transport-Security')!, /max-age=31536000/);
  const local = await worker.fetch(new Request('http://localhost/'), env);
  assert.equal(local.status, 404);
  assert.equal(local.headers.get('Strict-Transport-Security'), null);
  const plain = await worker.fetch(new Request('http://site.test/filmes/filme-2026/?a=1'), env);
  assert.equal(plain.status, 301);
  assert.equal(plain.headers.get('Location'), 'https://site.test/filmes/filme-2026/?a=1');
  assert.equal(plain.headers.get('X-Robots-Tag'), 'noindex');
  assert.equal(plain.headers.get('Strict-Transport-Security'), null);
});

test('URLs preservam cores e Famílias e normalizam grafias legadas até o limite conjunto de três', async () => {
  const worker = siteWorker({});
  const env = { ASSETS: { fetch: async () => new Response('asset') } };
  for (const path of ['/?cor=e63b2e,1f1f1f', '/?familia=vermelho,preto', '/?cor=e63b2e', '/?familia=vermelho']) {
    assert.equal((await worker.fetch(new Request(`https://site.test${path}`), env)).status, 200);
  }
  const response = await worker.fetch(
    new Request('https://site.test/?cor=%23E63B2E,e63b2e,invalida&cor=1F1F1F&familia=invalida&familia=black,white&q=um%2Cdois'), env,
  );
  assert.equal(response.status, 308);
  assert.equal(response.headers.get('Location'), 'https://site.test/?cor=e63b2e,1f1f1f&familia=preto&q=um%2Cdois');
});

test('o Worker resolve host, Link permanente, histórico e barra em um salto', async () => {
  const origin = 'https://acervo.example';
  const film = '/filmes/filme/';
  const worker = siteWorker({ abc1234: film }, [film, '/'], origin, { '/filmes/antigo/': film });
  const env = { ASSETS: { fetch: async () => new Response('asset') } };
  for (const path of ['/filmes/antigo', '/filmes/filme', '/id/abc1234']) {
    const response = await worker.fetch(new Request('http://preview.example' + path), env);
    assert.equal(response.status, 301);
    assert.equal(response.headers.get('Location'), origin + film);
  }
  const oldPage = await worker.fetch(new Request(origin + '/pagina/2/?q=filme'), env);
  assert.equal(oldPage.status, 301);
  assert.equal(oldPage.headers.get('Location'), '/?q=filme');
  assert.equal((await worker.fetch(new Request(origin + film), env)).headers.get('X-Robots-Tag'), null);
});
