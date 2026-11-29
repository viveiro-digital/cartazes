import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { SITE_URL, RENAMED_URL, OUT, PLAYWRIGHT_CORE, CHROME } = process.env;
if (!SITE_URL || !RENAMED_URL || !OUT) throw new Error('Defina SITE_URL, RENAMED_URL e OUT.');
await mkdir(OUT, { recursive: true });
const { chromium, devices } = await import(PLAYWRIGHT_CORE ? pathToFileURL(join(PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');
const browser = await chromium.launch({ executablePath: CHROME, channel: CHROME ? undefined : 'chrome' });
const origin = new URL(SITE_URL).origin;
const fixtureLink = '/?cor=c21825&tecnica=colagem&decada-filme=1970';

async function openMobile() {
  const context = await browser.newContext(devices['Pixel 5']);
  const page = await context.newPage();
  await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 });
  return { context, page };
}

const status = (page, text) => page.getByRole('status').filter({ hasText: text }).waitFor();
const capture = (page, name) => page.screenshot({ path: join(OUT, name + '.png'), fullPage: true });
const round = value => Number(value.toFixed(1));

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
  await page.keyboard.press('Enter');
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
  await shared.goto(url.href);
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
  await page.getByRole('radio', { name: 'Presente', exact: true }).check();
  await page.getByLabel('Letreiramento', { exact: true }).selectOption('mao');
  const search = page.getByRole('searchbox');
  await search.fill('cansao vermehla');
  await search.press('Enter');
  await status(page, /^1 cartaz$/);
  assert.deepEqual(await titles(), ['Canção Vermelha (1976)']);
  assert.equal(new URL(page.url()).searchParams.get('has_tagline'), 'present');
  await capture(page, 'busca-e-recortes');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByRole('button', { name: 'Limpar filtros' }).click();
  await status(page, /^10\.000 cartazes$/);
  assert.equal(new URL(page.url()).search, '');
  assert.equal(await technique.inputValue(), '');
  await page.goBack();
  await status(page, /^1 cartaz$/);
  assert.equal(await search.inputValue(), 'cansao vermehla');
  await page.goto(origin + fixtureLink + '&layout=retirado-do-vocabulario&photo_treatment=other');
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

  const cold = [];
  for (let sample = 0; sample < 5; sample++) {
    const { context, page } = await openMobile();
    try {
      await page.goto(origin);
      await page.getByRole('search').waitFor();
      cold.push(await page.evaluate(async link => {
        const params = new URL(link, location.origin).searchParams;
        const status = document.querySelector('[role=status]');
        const form = document.querySelector('form');
        const painted = new Promise(resolve => {
          const watch = new MutationObserver(() => {
            if (status.textContent !== '1 cartaz') return;
            watch.disconnect();
            requestAnimationFrame(() => requestAnimationFrame(resolve));
          });
          watch.observe(status, { childList: true });
        });
        history.pushState(null, '', link);
        const start = performance.now();
        dispatchEvent(new PopStateEvent('popstate'));
        await painted;
        if (form.elements.tecnica.value !== params.get('tecnica')) throw new Error('Técnica não restaurada.');
        return performance.now() - start;
      }, fixtureLink));
    } finally {
      await context.close();
    }
  }

  const bench = await openMobile();
  const index = await (await bench.context.request.get(origin + '/gallery-index.json')).json();
  const cards = await (await bench.context.request.get(origin + '/gallery-cards.json')).json();
  assert.equal(index.length, 10_000);
  assert.equal(cards.length, 10_000);
  assert.equal(new Set(cards.flatMap(card => card[7].map(([hash]) => hash))).size, 60_000);
  await bench.page.goto(origin + fixtureLink);
  await status(bench.page, /^1 cartaz$/);
  const timings = await bench.page.evaluate(async () => {
    const form = document.querySelector('form');
    const picker = form.elements.cor;
    const add = form.querySelector('[data-add-color]');
    const clear = form.querySelector('[data-clear]');
    const list = document.querySelector('.gallery');
    const afterPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const change = (name, value) => {
      form.elements[name].value = value;
      form.elements[name].dispatchEvent(new Event('change', { bubbles: true }));
    };
    const samples = { color: [], combined: [], query: [] };
    for (let sample = 0; sample < 20; sample++) {
      for (const mode of Object.keys(samples)) {
        clear.click();
        if (mode === 'combined') {
          change('tecnica', 'colagem');
          change('decada-filme', '1970');
        }
        picker.value = sample % 2 ? '#f0ebdf' : '#373837';
        form.elements.q.value = sample % 2 ? 'cansao vermehla' : 'tereza mendonsa';
        await afterPaint();
        const start = performance.now();
        if (mode === 'query') form.requestSubmit();
        else add.click();
        await afterPaint();
        if (list.children.length !== (mode === 'query' ? 1 : 48)) {
          throw new Error(`Contagem inesperada em ${mode}: ${list.children.length}`);
        }
        samples[mode].push(performance.now() - start);
      }
    }
    return samples;
  });
  await bench.context.close();
  const results = Object.fromEntries(Object.entries({ cold, ...timings }).map(([name, list]) => {
    const sorted = list.toSorted((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return [name, {
      medianMs: round(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2),
      p95Ms: round(sorted[Math.ceil(sorted.length * .95) - 1]),
      samplesMs: list.map(round),
    }];
  }));
  await writeFile(join(OUT, 'medicao.json'), JSON.stringify({
    browser: browser.version(), profile: 'Playwright Pixel 5 (393 × 727 CSS px, DPR 2,75), CPU 4×, rede local',
    ...results,
  }, null, 2) + '\n');
  console.table(Object.fromEntries(Object.entries(results).map(([name, { medianMs, p95Ms }]) => [name, { medianMs, p95Ms }])));
  assert.ok(results.combined.p95Ms < 100, 'Os filtros carregados devem responder em menos de 100 ms no p95.');
  console.log('Combinação, teclado, celular, erro/recuperação, URL, Voltar, rótulo e paginação sem JS passaram.');
} finally {
  await browser.close();
}
