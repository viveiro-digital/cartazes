import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { SITE_URL, OUT, PLAYWRIGHT_CORE, CHROME } = process.env;
if (!SITE_URL || !OUT) throw new Error('Defina SITE_URL e OUT.');
await mkdir(OUT, { recursive: true });
const { chromium, devices } = await import(PLAYWRIGHT_CORE ? pathToFileURL(join(PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');
const browser = await chromium.launch({ executablePath: CHROME, channel: CHROME ? undefined : 'chrome' });
const filters = '?q=can%C3%A7%C3%A3o&familia=vermelho';

try {
  for (const path of ['/', '/pagina/2/']) {
    const name = path === '/' ? 'inicio' : 'pagina-2';
    const context = await browser.newContext(devices['Pixel 5']);
    const page = await context.newPage();
    const screenshot = stage => page.screenshot({ path: join(OUT, `${name}-${stage}.png`) });
    const json = [];
    page.on('request', request => {
      if (new URL(request.url()).pathname.endsWith('.json')) json.push(request.url());
    });
    let releaseScript;
    const scriptReady = new Promise(resolve => { releaseScript = resolve; });
    await page.route('**/_astro/*.js', async route => {
      await scriptReady;
      await route.continue();
    });
    const response = await page.goto(new URL(path, SITE_URL).href, { waitUntil: 'commit' });
    const csp = response.headers()['content-security-policy'];
    assert.match(csp, /style-src 'self'/);
    assert.match(csp, /script-src 'self'/);
    assert.doesNotMatch(csp, /unsafe-inline/);
    const form = page.locator('form[role=search]');
    const gallery = page.locator('.gallery');
    const galleryTop = () => gallery.evaluate(list => list.getBoundingClientRect().top);
    await gallery.getByRole('img').first().waitFor();
    await form.waitFor();
    assert.equal(await form.getAttribute('inert'), '');
    assert.equal(await form.locator('input[type=search]').evaluate(input => {
      input.focus();
      return input === document.activeElement;
    }), false);
    const before = await galleryTop();
    await screenshot('script-pendente');
    releaseScript();
    await page.getByRole('searchbox').waitFor();
    await page.waitForLoadState('networkidle');
    assert.equal(await galleryTop(), before);
    assert.deepEqual(json, []);
    await screenshot('script-pronto');

    const query = page.getByRole('searchbox');
    await page.route('**/gallery-index.json', route => route.fulfill({ status: 503 }), { times: 1 });
    await query.fill('Canção');
    await query.press('Enter');
    const retry = page.getByRole('button', { name: 'Tentar novamente' });
    await retry.waitFor();
    await screenshot('erro');
    await retry.press('Enter');
    await gallery.getByRole('link', { name: 'Canção Vermelha (2026)' }).waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'q');
    assert.equal(await retry.isVisible(), false);
    assert.ok(json.some(url => url.endsWith('/gallery-index.json')));
    await screenshot('recuperacao');

    await page.goto(new URL(path + filters, SITE_URL).href);
    await page.getByRole('status').filter({ hasText: /^1 cartaz$/ }).waitFor();
    assert.equal(await query.inputValue(), 'canção');
    assert.equal(await page.getByRole('button', { name: 'Vermelho', exact: true }).getAttribute('aria-pressed'), 'true');
    await screenshot('filtros-na-url');
    await context.close();

    const failedModule = await browser.newContext(devices['Pixel 5']);
    const failedPage = await failedModule.newPage();
    await failedPage.route('**/_astro/*.js', route => path === '/'
      ? route.abort()
      : route.fulfill({ contentType: 'text/javascript', body: 'throw new Error("Falha na montagem");' }));
    await failedPage.goto(new URL(path + filters, SITE_URL).href);
    const failedForm = failedPage.locator('form[role=search]');
    await failedForm.waitFor({ state: 'hidden', timeout: 5_000 });
    assert.equal(await failedForm.getAttribute('inert'), null);
    const fallbackNext = failedPage.getByRole('link', { name: 'Próxima página' });
    await failedPage.screenshot({ path: join(OUT, `${name}-modulo-indisponivel.png`) });
    await fallbackNext.press('Enter');
    assert.equal(new URL(failedPage.url()).pathname, path === '/' ? '/pagina/2/' : '/pagina/3/');
    await failedModule.close();

    const fallback = await browser.newContext({ ...devices['Pixel 5'], javaScriptEnabled: false });
    const staticPage = await fallback.newPage();
    const staticJson = [];
    staticPage.on('request', request => {
      if (new URL(request.url()).pathname.endsWith('.json')) staticJson.push(request.url());
    });
    for (const suffix of ['', filters]) {
      await staticPage.goto(new URL(path + suffix, SITE_URL).href);
      assert.equal(await staticPage.locator('form[role=search]').evaluate(form => getComputedStyle(form).display), 'none');
      assert.equal(await staticPage.getByRole('button').count(), 0);
      assert.equal(await staticPage.locator('.gallery').getByRole('link').count(), 12);
      const next = staticPage.getByRole('link', { name: 'Próxima página' });
      await staticPage.screenshot({ path: join(OUT, `${name}-sem-js${suffix ? '-com-filtros' : ''}.png`) });
      await next.click();
      assert.equal(new URL(staticPage.url()).pathname, path === '/' ? '/pagina/2/' : '/pagina/3/');
    }
    assert.deepEqual(staticJson, []);
    await fallback.close();
    console.log(`${path} layout estável, CSP, busca por teclado, recuperação e navegação sem JS ou com falha no módulo`);
  }

  const offline = await browser.newPage(devices['Pixel 5']);
  await offline.route(/\.js$/, route => route.abort());
  await offline.goto(SITE_URL);
  await offline.locator('form[role=search]').waitFor({ state: 'hidden', timeout: 7_000 });
  await offline.getByRole('link', { name: 'Próxima página' }).press('Enter');
  assert.equal(new URL(offline.url()).pathname, '/pagina/2/');
  await offline.close();
  console.log('Paginação disponível com ambos os scripts bloqueados');
} finally {
  await browser.close();
}
