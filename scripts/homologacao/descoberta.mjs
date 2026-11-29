// Verifica o site sintético preparado por descoberta-fixture.mjs.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { SITE_URL, OUT, PLAYWRIGHT_CORE, CHROME, REMOVED_IMAGE } = process.env;
assert.ok(SITE_URL && OUT && REMOVED_IMAGE);
const url = path => new URL(path, SITE_URL).href;
const { chromium, devices } = await import(PLAYWRIGHT_CORE
  ? pathToFileURL(join(PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, channel: CHROME ? undefined : 'chrome' });
const mobile = { ...devices['Pixel 5'], locale: 'pt-BR' };
const title = 'A Canção IV';
const film = '/filmes/filme-1/';
const designer = '/design/estudio-sintetico/';
const collection = '/colecoes/amostras-curadas/';
const retired = '/filmes/filme-3/';

try {
  const staticContext = await browser.newContext({ ...mobile, javaScriptEnabled: false });
  const page = await staticContext.newPage();
  const titles = new Set();
  const descriptions = new Set();
  const get = path => page.request.get(url(path));
  const assertPage = async (name, path) => {
    assert.equal(page.url(), url(path));
    const heading = page.locator('h1');
    assert.equal(await heading.count(), 1);
    assert.ok((await heading.innerText()).trim());
    const pageTitle = await page.title();
    assert.ok(pageTitle && !titles.has(pageTitle), pageTitle);
    titles.add(pageTitle);
    const description = await page.locator('meta[name=description]').getAttribute('content');
    assert.ok(description && !descriptions.has(description), description);
    descriptions.add(description);
    assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), url(path));
    assert.equal(await page.locator('meta[name=robots]').getAttribute('content'), 'noindex');
    for (const alt of await page.locator('img').evaluateAll(images => images.map(img => img.alt))) {
      assert.ok(alt.trim());
    }
    await page.locator('img').first().evaluate(img => img.decode());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: join(OUT, name + '.png') });
    return JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
  };

  const home = await page.goto(SITE_URL);
  assert.equal(home.headers()['x-robots-tag'], 'noindex');
  await assertPage('01-galeria-sem-js', '/');
  const next = page.locator('a[rel=next]');
  const nextPath = await next.getAttribute('href');
  await next.press('Enter');
  assert.equal(page.url(), url(nextPath));
  await page.getByRole('link', { name: /A Canção IV/ }).press('Enter');
  const artwork = await assertPage('02-filme', film);
  assert.deepEqual(artwork.about.alternateName, ['O Caminho 4', 'Cantiga antiga']);
  const image = artwork.image;
  assert.equal(image.creditText, 'Arquivo sintético');
  assert.equal(image.copyrightNotice, 'Detentora sintética');
  assert.equal(image.acquireLicensePage, url('/sobre/#correcao-ou-retirada'));
  assert.equal(image.usageInfo, 'https://rightsstatements.org/vocab/InC/1.0/');
  assert.equal(image.license, undefined);
  assert.ok((await page.request.get(image.contentUrl)).ok());

  await page.getByRole('link', { name: 'Estúdio Sintético', exact: true }).press('Enter');
  assert.equal((await assertPage('03-designer', designer)).image[0].contentUrl, image.contentUrl);
  await page.getByRole('link', { name: title, exact: true }).press('Enter');
  await page.getByRole('link', { name: 'Amostras curadas' }).press('Enter');
  const selection = await assertPage('04-colecao', collection);
  const unevaluated = selection.image[1];
  assert.equal(unevaluated.creditText, 'Arquivo sintético');
  assert.equal(unevaluated.acquireLicensePage, image.acquireLicensePage);
  for (const key of ['usageInfo', 'copyrightNotice', 'license']) assert.equal(unevaluated[key], undefined);
  await page.getByRole('link', { name: title, exact: true }).press('Enter');
  assert.equal(page.url(), url(film));

  const sitemap = await (await get('/sitemap.xml')).text();
  assert.ok(sitemap.includes('<image:loc>' + image.contentUrl + '</image:loc>'));
  assert.ok(sitemap.includes('<image:loc>' + unevaluated.contentUrl + '</image:loc>'));
  for (const excluded of [retired, REMOVED_IMAGE, '?q=', '?cor=']) assert.ok(!sitemap.includes(excluded));
  assert.match(await (await get('/robots.txt')).text(), /Disallow: \/\s*$/m);
  await page.goto(url(retired));
  assert.equal(await page.locator('img, script[type="application/ld+json"], link[rel=canonical]').count(), 0);
  assert.equal(await page.locator('meta[name=robots]').getAttribute('content'), 'noindex');
  await page.screenshot({ path: join(OUT, '05-retirada.png') });

  const searchPage = await (await browser.newContext(mobile)).newPage();
  await searchPage.route('**/gallery-index.json', route => route.fulfill({ status: 503 }), { times: 1 });
  await searchPage.goto(SITE_URL);
  const search = searchPage.getByRole('searchbox');
  const result = searchPage.locator('.gallery a');
  const find = async query => {
    await search.fill(query);
    await search.press('Enter');
  };
  await find('Caminho IV');
  await searchPage.getByRole('status').filter({ hasText: 'Não foi possível atualizar' }).waitFor();
  await searchPage.screenshot({ path: join(OUT, '06-erro-busca.png') });
  await searchPage.getByRole('button', { name: 'Tentar novamente' }).press('Enter');
  await searchPage.getByRole('status').filter({ hasText: /^1 cartaz$/ }).waitFor();
  assert.equal(await result.getAttribute('href'), film);
  for (const query of ['O Caminho IV', 'Cantiga antiga', 'A Canção 4', 'Canção 4']) {
    await find(query);
    await searchPage.waitForURL(target => target.searchParams.get('q') === query);
    assert.equal(await result.getAttribute('href'), film);
  }
  await searchPage.screenshot({ path: join(OUT, '07-busca-alternativa.png') });
  await writeFile(join(OUT, 'sitemap.xml'), sitemap);
  console.log('Passou: 4 páginas-tipo e paginação sem JS, teclado móvel, noindex, direitos, retirada e busca com recuperação.');
} finally {
  await browser.close();
}
