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

const expectedCount = Number(process.env.EXPECTED_FILMS ?? 10_000);
const bytesFor = buffer => ({ raw: buffer.length, gzip: gzipSync(buffer).length });

async function coldSearch() {
  const context = await browser.newContext(device);
  try {
    const page = await context.newPage();
    const session = await context.newCDPSession(page);
    await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const requests = [];
    page.on("request", request => requests.push(new URL(request.url()).pathname));
    await page.goto(origin);
    await page.getByRole("searchbox").waitFor();
    assert.equal(await page.locator(".gallery > li").count(), 12);
    const shellPaths = [...new Set(requests.filter(path => path === "/" || /\.(?:js|css)$/.test(path)))];
    assert.ok(!requests.some(path => path.startsWith("/gallery-") || path.includes("gallery-search")));
    const result = await page.evaluate(async () => {
      const form = document.querySelector("form");
      const list = document.querySelector(".gallery");
      const afterPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const ready = performance.now();
      const longTasks = [];
      const tasks = new PerformanceObserver(list => longTasks.push(...list.getEntries().map(({ duration }) => duration)));
      tasks.observe({ type: "longtask" });
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("A primeira busca não retornou Pixote.")), 10_000);
        const watch = new MutationObserver(() => {
          if (list.children.length === 1 && list.textContent.includes("Pixote")) {
            clearTimeout(timeout);
            watch.disconnect();
            resolve();
          }
        });
        watch.observe(list, { childList: true });
        form.querySelector("input[type=search]").value = "pixo";
        form.requestSubmit();
      });
      await afterPaint();
      tasks.disconnect();
      const round = ms => Number(ms.toFixed(1));
      return {
        controlsReadyMs: round(ready), firstResultMs: round(performance.now() - ready),
        longTasksMs: longTasks.map(round),
        requests: performance.getEntriesByType("resource").filter(entry => new URL(entry.name).pathname.startsWith("/gallery-"))
          .map(entry => ({ path: new URL(entry.name).pathname, durationMs: round(entry.duration), encodedBodyBytes: entry.encodedBodySize })),
      };
    });
    const shell = await Promise.all(shellPaths.map(async path => ({ path, ...bytesFor(await (await context.request.get(origin + path)).body()) })));
    return { ...result, shell };
  } finally {
    await context.close();
  }
}

try {
  const cold = [];
  for (let sample = 0; sample < 5; sample++) cold.push(await coldSearch());
  assert.ok(cold.every(({ shell }) => shell.reduce((size, file) => size + file.gzip, 0) < 100_000));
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

  const pagination = await browser.newContext(device);
  const pageTwo = await pagination.newPage();
  const onScroll = [];
  pageTwo.on("request", request => onScroll.push(new URL(request.url()).pathname));
  await pageTwo.goto(origin + "/pagina/2/");
  await pageTwo.getByRole("search").waitFor();
  assert.equal(await pageTwo.locator(".gallery > li").count(), 12);
  await pageTwo.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await waitForCount(pageTwo, 48);
  assert.equal((await pageTwo.getByRole("status").textContent()).trim(), `${expectedCount.toLocaleString("pt-BR")} cartazes`);
  assert.ok(onScroll.includes("/gallery-cards.json") && !onScroll.includes("/gallery-index.json"));
  await pagination.close();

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
  assert.equal(index.length, expectedCount);
  const cardsResponse = await context.request.get(origin + "/gallery-cards.json");
  const cards = await cardsResponse.json();
  assert.equal(cards.length, expectedCount);
  assert.equal(new Set(cards.flatMap(card => card[7].map(([hash]) => hash))).size, 6 * expectedCount);
  await page.route('**/gallery-index.json', route => route.fulfill({ status: 503 }), { times: 1 });
  const response = await page.goto(origin);
  assert.match(response.headers()['content-security-policy'], /script-src 'self'; connect-src 'self'/);
  const search = page.getByRole("searchbox", { name: "Filme, direção ou Crédito" });
  await search.fill("pixo");
  await search.press("Enter");
  await page.getByRole("status").filter({ hasText: "Não foi possível atualizar" }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Próxima página' }).count(), 1);
  await screenshot(page, 'erro');
  await page.getByRole('button', { name: 'Tentar novamente' }).focus();
  await page.keyboard.press('Enter');
  await waitForCount(page, 1);
  assert.match(await page.locator('.gallery a').first().innerText(), /Pixote/);
  assert.equal(await page.getByRole('navigation', { name: 'Paginação da galeria' }).count(), 0);
  const galleryCanonical = await page.locator('link[rel="canonical"]').getAttribute('href');
  assert.equal(new URL(galleryCanonical).pathname, '/');
  assert.ok(await search.evaluate(input => input === document.activeElement));
  await screenshot(page, 'recuperacao');
  await page.getByRole('button', { name: 'Limpar filtros' }).click();
  await waitForCount(page, 48);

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
  const addColor = page.getByRole('button', { name: 'Adicionar cor' });
  await color.fill("#000000");
  await addColor.click();
  await waitForCount(page, 1);
  assert.match(await page.locator(".gallery a").first().innerText(), /Pixote/);
  await page.getByRole('button', { name: 'Remover #000000' }).click();
  await color.fill("#c21825");
  await addColor.click();
  await waitForCount(page, 2);
  assert.deepEqual(await page.locator('.gallery a').allTextContents(), ['Canção Vermelha (2026)', 'Janela Rubra (2026)']);
  const red = page.getByRole('button', { name: 'Vermelho', exact: true });
  await red.click();
  const deep = page.url();
  assert.equal(new URL(deep).searchParams.get('cor'), 'c21825');
  assert.equal(new URL(deep).searchParams.get('familia'), 'vermelho');
  const legacy = await context.request.get(origin + "/?cor=%23c21825&familia=red", { maxRedirects: 0 });
  assert.equal(legacy.status(), 308);
  assert.equal(legacy.headers().location, deep);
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
    const addColor = form.querySelector('[data-add-color]');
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
        await afterPaint();
        if (document.querySelectorAll('.gallery > li').length !== count) throw new Error(`Esperava ${count} cartões.`);
        times.push(performance.now() - start);
      }
      return times;
    }
    const colors = await samples(sample => {
      clear.click();
      picker.value = sample % 2 ? '#f0ebdf' : '#373837';
    }, () => addColor.click(), 48);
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
  const measurement = {
    browser: browser.version(), profile: 'Playwright Pixel 5, Chromium com CPU 4× mais lenta, rede local',
    viewport: device.viewport, deviceScaleFactor: device.deviceScaleFactor,
    entries: index.length, index: bytesFor(await indexResponse.body()), cards: bytesFor(await cardsResponse.body()),
    cold, initialCards: 12, batchSize: 48, color: summarize(timings.colors), search: summarize(timings.queries),
  };
  await writeFile(join(OUT, 'medicao.json'), JSON.stringify(measurement, null, 2) + '\n');
  await screenshot(page, `desempenho-${expectedCount}-cartazes`);
  console.log(measurement);
  assert.deepEqual(errors, []);
  assert.deepEqual(foreign, []);
  assert.ok(measurement.color.p95Ms < 100 && measurement.search.p95Ms < 100, 'O p95 deve ficar abaixo de 100 ms no perfil medido.');
} finally {
  await browser.close();
}
