import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const { SITE_URL, OUT, PLAYWRIGHT_CORE, CHROME } = process.env;
if (!SITE_URL || !OUT) throw new Error('Defina SITE_URL e OUT.');
const origin = new URL(SITE_URL).origin;
await mkdir(OUT, { recursive: true });
const { chromium, devices } = await import(PLAYWRIGHT_CORE ? pathToFileURL(join(PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');
const browser = await chromium.launch({ executablePath: CHROME, channel: CHROME ? undefined : 'chrome' });
const device = devices['Pixel 5'];
const screenshot = (page, name, fullPage = false) => page.screenshot({ path: join(OUT, `${name}.png`), fullPage });
const waitForCount = (page, count) => page.waitForFunction(count => document.querySelectorAll('.gallery > li').length === count, count);

try {
  const fallback = await browser.newContext({ ...device, javaScriptEnabled: false });
  const noJS = await fallback.newPage();
  await noJS.goto(origin);
  assert.equal(await noJS.locator('.gallery > li').count(), 12);
  assert.equal(await noJS.getByRole('search').count(), 0);
  await noJS.getByRole('link', { name: 'Próxima página' }).click();
  assert.equal(new URL(noJS.url()).pathname, '/pagina/2/');
  assert.equal(await noJS.locator('.gallery > li').count(), 12);
  await screenshot(noJS, 'sem-js-pagina-2');
  await fallback.close();

  const context = await browser.newContext(device);
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const errors = [];
  const foreign = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && /content security policy/i.test(message.text())) errors.push(message.text());
  });
  page.on('request', request => {
    if (request.resourceType() === 'script' && new URL(request.url()).origin !== origin) foreign.push(request.url());
  });

  const indexResponse = await context.request.get(origin + '/gallery-index.json');
  const index = await indexResponse.json();
  assert.equal(index.length, 10_000);
  await page.route('**/gallery-index.json', route => route.fulfill({ status: 503 }), { times: 1 });
  const response = await page.goto(origin);
  assert.match(response.headers()['content-security-policy'], /script-src 'self'; connect-src 'self'/);
  await page.getByRole('status').filter({ hasText: 'A busca está indisponível' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Próxima página' }).count(), 1);
  await screenshot(page, 'erro');
  await page.getByRole('button', { name: 'Tentar novamente' }).focus();
  await page.keyboard.press('Enter');
  const search = page.getByRole('searchbox', { name: 'Filme ou direção' });
  await search.waitFor();
  assert.equal(await page.getByRole('navigation', { name: 'Paginação da galeria' }).count(), 0);
  const galleryCanonical = await page.locator('link[rel="canonical"]').getAttribute('href');
  assert.equal(new URL(galleryCanonical).pathname, '/');
  assert.ok(await search.evaluate(input => input === document.activeElement));
  await waitForCount(page, 48);
  await screenshot(page, 'recuperacao');

  // The first 48 cards are expanded by scrolling. Browser Back restores an expanded batch.
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await waitForCount(page, 96);
  assert.ok(await page.locator('.gallery img').nth(60).evaluate(img => img.loading === 'lazy'));
  const expandedCard = page.locator('.gallery a').nth(55);
  await expandedCard.scrollIntoViewIfNeeded();
  await expandedCard.click();
  await page.waitForURL('**/filmes/**');
  assert.equal(await page.locator('script[src]').count(), 0);
  await page.goBack();
  await waitForCount(page, 96);
  await page.waitForFunction(() => {
    const card = document.querySelectorAll('.gallery a')[55];
    const rect = card?.getBoundingClientRect();
    return rect && rect.top < window.innerHeight && rect.bottom > 0;
  });
  await screenshot(page, 'voltar-ao-cartaz');

  await search.fill('cansao vermehla');
  await search.press('Enter');
  await waitForCount(page, 1);
  assert.match(await page.locator('.gallery a').first().innerText(), /Canção Vermelha/);
  await screenshot(page, 'busca-titulo-teclado', true);

  await search.fill('tereza mendonsa');
  await search.press('Enter');
  await page.waitForURL('**/?q=tereza+mendonsa');
  assert.match(await page.locator('.gallery a').first().innerText(), /Canção Vermelha/);
  await search.fill('zqxwk');
  await search.press('Enter');
  await page.getByRole('status').filter({ hasText: 'Nenhum cartaz encontrado' }).waitFor();
  await page.goBack();
  assert.equal(await search.inputValue(), 'tereza mendonsa');
  await waitForCount(page, 1);
  await page.getByRole('button', { name: 'Limpar filtros' }).click();

  const color = page.getByLabel('Escolher cor', { exact: true });
  await color.fill('#c21825');
  await waitForCount(page, 2);
  assert.deepEqual(await page.locator('.gallery a').allTextContents(), ['Canção Vermelha (2026)', 'Janela Rubra (2026)']);
  const red = page.getByRole('button', { name: 'Vermelho', exact: true });
  await red.click();
  const deep = page.url();
  assert.equal(new URL(deep).searchParams.get('cor'), '#c21825');
  assert.equal(new URL(deep).searchParams.get('familia'), 'red');
  await page.reload();
  await waitForCount(page, 2);
  assert.equal(await red.getAttribute('aria-pressed'), 'true');
  assert.equal(await color.inputValue(), '#c21825');
  assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), galleryCanonical);
  assert.equal(await page.locator('meta[name="robots"]').getAttribute('content'), 'noindex');
  await screenshot(page, 'vermelho-link-compartilhado', true);

  await page.getByRole('button', { name: 'Limpar filtros' }).click();
  await waitForCount(page, 48);
  await page.goBack();
  await waitForCount(page, 2);
  assert.equal(page.url(), deep);
  await page.getByRole('button', { name: 'Limpar filtros' }).click();
  await waitForCount(page, 48);

  // Count from the application of each filter until a frame after the list has been painted.
  const timings = await page.evaluate(async () => {
    const picker = document.querySelector('input[type="color"]');
    const form = document.querySelector('form');
    const search = form.querySelector('[type="search"]');
    const clear = form.querySelector('[data-clear]');
    const afterPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    async function samples(prepare, interact, count) {
      const times = [];
      for (let sample = 0; sample < 20; sample++) {
        prepare(sample);
        await afterPaint();
        const start = performance.now();
        interact();
        if (document.querySelectorAll('.gallery > li').length !== count) throw new Error(`Esperava ${count} cartões.`);
        await afterPaint();
        times.push(performance.now() - start);
      }
      return times;
    }
    const colors = await samples(sample => {
      picker.value = sample % 2 ? '#f0ebdf' : '#373837';
    }, () => picker.dispatchEvent(new Event('change', { bubbles: true })), 48);
    const queries = await samples(sample => {
      clear.click();
      search.value = sample % 2 ? 'cansao vermehla' : 'tereza mendonsa';
    }, () => form.requestSubmit(), 1);
    clear.click();
    return { colors, queries };
  });
  function summarize(elapsed) {
    const sorted = elapsed.toSorted((a, b) => a - b);
    const round = ms => Number(ms.toFixed(1));
    return { samplesMs: elapsed.map(round), medianMs: round((sorted[9] + sorted[10]) / 2),
      p95Ms: round(sorted[18]), maxMs: round(sorted.at(-1)) };
  }
  const bytes = await indexResponse.body();
  const measurement = {
    browser: browser.version(), profile: 'Playwright Pixel 5, Chromium com CPU 4× mais lenta, rede local',
    viewport: device.viewport, deviceScaleFactor: device.deviceScaleFactor,
    entries: index.length, indexBytes: bytes.length, indexGzipBytes: gzipSync(bytes).length,
    initialCards: 48, color: summarize(timings.colors), search: summarize(timings.queries),
  };
  await writeFile(join(OUT, 'medicao.json'), JSON.stringify(measurement, null, 2) + '\n');
  await screenshot(page, 'desempenho-10000-cartazes');
  console.log(measurement);
  assert.deepEqual(errors, []);
  assert.deepEqual(foreign, []);
  assert.ok(measurement.color.p95Ms < 100 && measurement.search.p95Ms < 100, 'O p95 deve ficar abaixo de 100 ms no perfil medido.');
} finally {
  await browser.close();
}
