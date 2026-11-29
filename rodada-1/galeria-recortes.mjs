import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { SITE_URL, RENAMED_URL, OUT, PLAYWRIGHT_CORE, CHROME } = process.env;
if (!SITE_URL || !RENAMED_URL || !OUT) throw new Error('Defina SITE_URL, RENAMED_URL e OUT.');
await mkdir(OUT, { recursive: true });
const { chromium, devices } = await import(PLAYWRIGHT_CORE ? pathToFileURL(join(PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');
const browser = await chromium.launch({ executablePath: CHROME, channel: CHROME ? undefined : 'chrome' });
const origin = new URL(SITE_URL).origin;
const fixtureLink = '/?cor=c21825&tecnica=colagem&decada=1970';

async function openMobile() {
  const context = await browser.newContext(devices['Pixel 5']);
  const page = await context.newPage();
  await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 });
  return { context, page };
}

const status = (page, text) => page.getByRole('status').filter({ hasText: text }).waitFor();
const capture = (page, name) => page.screenshot({ path: join(OUT, name + '.png'), fullPage: true });

try {
  const { context, page } = await openMobile();
  const requests = [];
  const errors = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (request.resourceType() === 'script') assert.equal(url.origin, origin);
    requests.push(url.pathname);
  });
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/gallery-index.json', route => route.fulfill({ status: 503 }), { times: 1 });
  await page.goto(origin);
  await page.getByRole('search').waitFor();
  assert.ok(!requests.some(path => path.startsWith('/gallery-')));
  const recortes = page.locator('[data-facets] summary');
  const technique = page.getByLabel('Técnica', { exact: true });
  const filmDecade = page.getByLabel('Década do Filme');
  const posterDecade = page.getByLabel('Década da peça', { exact: true });
  await recortes.focus();
  const facetDownload = page.waitForResponse(response => new URL(response.url()).pathname === '/gallery-facets.json');
  await page.keyboard.press('Enter');
  assert.ok((await facetDownload).ok());
  assert.equal(requests.filter(path => path === '/gallery-facets.json').length, 1);
  assert.equal(await technique.isVisible(), true);
  assert.deepEqual(await technique.locator('option').evaluateAll(options => options.map(option => option.value)), ['', 'still', 'colagem']);
  assert.equal(await page.getByLabel('Composição', { exact: true }).count(), 0);
  assert.equal(await page.getByLabel('Tratamento fotográfico', { exact: true }).count(), 0);
  await technique.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await technique.inputValue(), 'colagem');
  await status(page, 'Não foi possível atualizar');
  await capture(page, 'erro');
  const retry = page.getByRole('button', { name: 'Tentar novamente' });
  await retry.focus();
  await page.keyboard.press('Enter');
  await status(page, /^6\.66\d cartazes$/);
  assert.equal(await technique.inputValue(), 'colagem');
  await capture(page, 'recuperacao');
  await filmDecade.selectOption('1970');
  await page.getByLabel('Escolher cor', { exact: true }).fill('#c21825');
  await status(page, /^1 cartaz$/);
  const titles = () => page.locator('.gallery a').allTextContents();
  assert.deepEqual(await titles(), ['Canção Vermelha (1976)']);
  const url = new URL(page.url());
  for (const [param, slug] of new URL(fixtureLink, origin).searchParams) assert.equal(url.searchParams.get(param), slug);
  await capture(page, 'combinacao-celular');

  const shared = await context.newPage();
  await shared.route('**/gallery-facets.json', route => route.fulfill({ status: 503 }), { times: 1 });
  await shared.goto(url.href);
  await status(shared, 'Não foi possível atualizar');
  await shared.getByRole('button', { name: 'Tentar novamente' }).press('Enter');
  await status(shared, /^1 cartaz$/);
  assert.equal(await shared.getByLabel('Técnica', { exact: true }).inputValue(), 'colagem');
  assert.equal(new URL(await shared.locator('link[rel=canonical]').getAttribute('href')).pathname, '/');
  await shared.close();

  await posterDecade.selectOption('1990');
  await status(page, 'Nenhum cartaz encontrado');
  await page.goBack();
  await status(page, /^1 cartaz$/);
  assert.equal(await posterDecade.inputValue(), '');
  await posterDecade.selectOption('1980');
  await status(page, /^1 cartaz$/);
  await page.getByRole('group', { name: 'Frase de chamada' }).getByRole('radio', { name: 'Presente', exact: true }).check();
  await page.getByLabel('Letreiramento', { exact: true }).selectOption('mao');
  const search = page.getByRole('searchbox');
  await search.fill('cansao vermehla');
  await search.press('Enter');
  await status(page, /^1 cartaz$/);
  assert.deepEqual(await titles(), ['Canção Vermelha (1976)']);
  assert.equal(new URL(page.url()).searchParams.get('slogan'), 'sim');
  assert.equal(new URL(page.url()).searchParams.get('letreiro'), 'mao');
  assert.doesNotMatch(new URL(page.url()).search, /title_lettering|has_tagline|present/);
  await capture(page, 'busca-e-recortes');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByRole('button', { name: 'Limpar filtros' }).click();
  await status(page, /^10\.000 cartazes$/);
  assert.equal(new URL(page.url()).search, '');
  assert.equal(await technique.inputValue(), '');
  await page.goBack();
  await status(page, /^1 cartaz$/);
  assert.equal(await search.inputValue(), 'cansao vermehla');
  await page.goto(origin + fixtureLink + '&composicao=retirado-do-vocabulario&tratamento-foto=other');
  await status(page, /^1 cartaz$/);
  assert.deepEqual(await titles(), ['Canção Vermelha (1976)']);
  assert.deepEqual(errors, []);
  await context.close();

  const renamed = await openMobile();
  await renamed.page.goto(new URL(fixtureLink, RENAMED_URL).href);
  await status(renamed.page, /^1 cartaz$/);
  const renamedTechnique = renamed.page.getByLabel('Técnica', { exact: true });
  assert.equal(await renamedTechnique.inputValue(), 'colagem');
  assert.equal(await renamedTechnique.locator('option:checked').textContent(), 'Colagem (rótulo de teste)');
  assert.deepEqual(await renamed.page.locator('.gallery a').allTextContents(), ['Canção Vermelha (1976)']);
  await capture(renamed.page, 'rotulo-alterado');
  await renamed.context.close();

  const fallback = await browser.newContext({ ...devices['Pixel 5'], javaScriptEnabled: false });
  const noJS = await fallback.newPage();
  await noJS.goto(origin + fixtureLink);
  assert.equal(await noJS.getByRole('search').count(), 0);
  await noJS.getByRole('link', { name: 'Próxima página' }).click();
  assert.equal(await noJS.locator('.gallery > li').count(), 12);
  await capture(noJS, 'paginacao-sem-js');
  await fallback.close();

  console.log('Combinação, teclado, celular, erro/recuperação, URL, Voltar, rótulo e paginação sem JS passaram.');
} finally {
  await browser.close();
}
