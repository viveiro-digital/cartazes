import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { SITE_URL, OUT, PLAYWRIGHT_CORE, CHROME } = process.env;
if (!SITE_URL || !OUT) throw new Error('Defina SITE_URL e OUT.');
await mkdir(OUT, { recursive: true });
const { chromium, devices } = await import(PLAYWRIGHT_CORE ? pathToFileURL(join(PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');
const browser = await chromium.launch({ executablePath: CHROME, channel: CHROME ? undefined : 'chrome' });
const device = devices['Pixel 5'];

try {
  const context = await browser.newContext(device);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const screenshot = name => page.screenshot({ path: join(OUT, `${name}.png`) });
  const button = name => page.getByRole('button', { name, exact: true });
  const tags = page.getByRole('list', { name: 'Cores selecionadas' });
  const picker = page.getByLabel('Escolher cor');
  const status = text => page.getByRole('status').filter({ hasText: text }).waitFor();
  const titles = () => page.locator('.gallery a').allTextContents();
  const URLAt = path => new URL(path, SITE_URL).href;
  const add = hex => picker.fill(hex);
  const redTag = 'Remover cor vermelho, #e63b2e';
  const blackTag = 'Remover cor cinza, #1f1f1f';
  const solo = ['Canção Vermelha (2026)'];
  const red = ['Janela Rubra (2026)', ...solo];
  const index = await (await context.request.get(URLAt('/gallery-index.json'))).json();
  assert.equal(index.length, 10_000);

  await page.route('**/gallery-index.json', route => route.fulfill({ status: 503 }), { times: 1 });
  await page.goto(SITE_URL);
  await add('#e63b2e');
  await status('Não foi possível atualizar');
  await screenshot('01-erro');
  await button('Tentar novamente').press('Enter');
  await status(/^2 cartazes$/);
  assert.deepEqual(await titles(), red);
  assert.equal(page.url(), URLAt('/?cor=e63b2e'));
  const swatch = button(redTag).locator('.color-swatch');
  assert.equal(await swatch.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(230, 59, 46)');
  assert.equal(await swatch.getAttribute('aria-hidden'), 'true');
  await button('Adicionar cor').press('Enter');
  await page.locator('[data-color-feedback]').filter({ hasText: 'Essa cor já está selecionada.' }).waitFor();
  await screenshot('02-recuperacao');

  await add('#1f1f1f');
  await status(/^1 cartaz$/);
  assert.equal(page.url(), URLAt('/?cor=e63b2e,1f1f1f'));
  assert.deepEqual(await titles(), solo);
  await page.reload();
  await status(/^1 cartaz$/);
  assert.deepEqual(await titles(), solo);

  await button('Vermelho').tap();
  await page.waitForURL(URLAt('/?cor=e63b2e,1f1f1f&familia=vermelho'));
  assert.equal(await tags.getByRole('listitem').count(), 3);
  assert.equal(await button('Adicionar cor').getAttribute('aria-disabled'), 'true');
  await button('Preto').press('Space');
  await picker.fill('#276ba6');
  await page.locator('[data-color-feedback]').filter({ hasText: 'Remova uma cor para adicionar outra.' }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('cor'), 'e63b2e,1f1f1f');
  assert.equal(new URL(page.url()).searchParams.get('familia'), 'vermelho');
  const accessibility = await tags.ariaSnapshot();
  for (const label of [redTag, blackTag, 'Remover Vermelho']) assert.ok(accessibility.includes(label));
  await writeFile(join(OUT, 'arvore-acessivel.txt'), accessibility + '\n');
  await screenshot('03-tres-etiquetas');

  const query = page.getByRole('searchbox');
  await query.fill('Rascunho de busca');
  await button(blackTag).focus();
  await page.keyboard.press('Enter');
  await status(/^2 cartazes$/);
  assert.equal(page.url(), URLAt('/?cor=e63b2e&familia=vermelho'));
  assert.equal(await query.inputValue(), 'Rascunho de busca');
  assert.deepEqual(await titles(), red);
  assert.ok(await button('Remover Vermelho').evaluate(node => document.activeElement === node));
  await page.goBack();
  await status(/^1 cartaz$/);
  assert.deepEqual(await titles(), solo);
  assert.equal(await tags.getByRole('listitem').count(), 3);
  await screenshot('04-voltar');

  await page.goto(URLAt('/?familia=vermelho'));
  await status(/^2 cartazes$/);
  assert.deepEqual((await titles()).sort(), red.toSorted());
  await button('Preto').tap();
  await status(/^1 cartaz$/);
  assert.deepEqual(await titles(), solo);
  assert.equal(page.url(), URLAt('/?familia=vermelho,preto'));
  await page.reload();
  await status(/^1 cartaz$/);
  assert.deepEqual(await titles(), solo);
  await screenshot('05-familias');

  await page.goto(URLAt('/?cor=e63b2e,1f1f1f&familia=azul'));
  await status('Nenhum cartaz encontrado');
  await button('Remover Azul').press('Enter');
  await status(/^1 cartaz$/);
  assert.deepEqual(await titles(), solo);
  await page.goto(URLAt('/?cor=e63b2e,1f1f1f,f0ebdf'));
  await status(/^1 cartaz$/);
  assert.deepEqual(await titles(), solo);
  await button('Limpar filtros').tap();
  await status(/10.000 cartazes/);

  // The timed third selection scans all 10,000 records and matches nearly all of them.
  await add('#f0ebdf');
  await add('#817970');
  const samplesMs = await page.evaluate(async () => {
    const picker = document.querySelector('input[type="color"]');
    const add = document.querySelector('[data-add-color]');
    const afterPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const samples = [];
    for (let i = 0; i < 30; i++) {
      picker.value = '#d1ad95';
      await afterPaint();
      const start = performance.now();
      add.click();
      await afterPaint();
      const elapsed = performance.now() - start;
      if (document.querySelectorAll('[data-selected-colors] li').length !== 3 ||
        document.querySelectorAll('.gallery > li').length < 48 ||
        !/^(9\.[89]\d\d|10\.000) cartazes$/.test(document.querySelector('[role=status]').textContent)) {
        throw new Error('O terceiro filtro não apresentou o lote e a contagem esperados.');
      }
      samples.push(elapsed);
      document.querySelector('[data-selected-colors] li:last-child button').click();
      await afterPaint();
    }
    return samples;
  });
  const p95Ms = samplesMs.toSorted((a, b) => a - b)[Math.ceil(.95 * samplesMs.length) - 1];
  await writeFile(join(OUT, 'medicao.json'), JSON.stringify({
    browser: browser.version(), profile: 'Playwright Pixel 5, Chromium, CPU 4× mais lenta, índice carregado, rede local',
    viewport: device.viewport, entries: index.length, p95Ms, samplesMs,
  }, null, 2) + '\n');
  await add('#d1ad95');
  await screenshot('06-carga-com-tres-cores');
  assert.deepEqual(errors, []);
  assert.ok(p95Ms < 100, `O p95 foi de ${p95Ms.toFixed(1)} ms e deve ficar abaixo de 100 ms.`);
  console.log(`p95: ${p95Ms.toFixed(1)} ms em ${samplesMs.length} interações com 10.000 Cartazes.`);
} finally {
  await browser.close();
}
