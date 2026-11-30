// Galeria publicada no ambiente do lote: várias cores (24) e Recortes (12), sem depender de nomes fixos.
// Uso: SITE_URL=… OUT=… ARCHIVE_SQLITE=<export publicado> [PLAYWRIGHT_CORE=…] [CHROME=…] node galeria-hospedada.mjs
// As expectativas vêm de propriedades: a combinação por E devolve a interseção das buscas de um filtro só.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const { SITE_URL, OUT, ARCHIVE_SQLITE, PLAYWRIGHT_CORE, CHROME } = process.env;
assert.ok(SITE_URL && OUT && ARCHIVE_SQLITE, 'Defina SITE_URL, OUT e ARCHIVE_SQLITE.');
await mkdir(OUT, { recursive: true });
const { chromium, devices } = await import(PLAYWRIGHT_CORE ? pathToFileURL(join(PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');
const browser = await chromium.launch({ executablePath: CHROME, channel: CHROME ? undefined : 'chrome' });
const device = devices['Pixel 5'];
const at = path => new URL(path, SITE_URL).href;
const results = [];
const ok = (name, detail = '') => { results.push({ name, ok: true, detail }); console.log(`ok   ${name}${detail ? ' · ' + detail : ''}`); };
const p95 = samples => Number(samples.toSorted((a, b) => a - b)[Math.ceil(.95 * samples.length) - 1].toFixed(1));

// Escolhe um Cartaz publicado com três cores acima de 5% e uma Família, de preferência com Metadados de design,
// para a combinação não ficar vazia e incluir um Recorte de design.
const db = new DatabaseSync(ARCHIVE_SQLITE, { readOnly: true });
// A galeria lista o Cartaz principal pelo Link permanente do Filme.
const candidates = db.prepare(`SELECT f.public_id, r.color FROM posters p JOIN films f ON f.id = p.film_id
  JOIN reproductions r ON r.poster_id = p.id WHERE p.is_primary = 1 AND r.is_displayed = 1 AND r.color IS NOT NULL
  ORDER BY (coalesce(p.design, '{}') NOT IN ('{}', 'null')) DESC, f.public_id`).all()
  .map(row => ({ id: row.public_id, color: JSON.parse(row.color) }))
  .filter(({ color }) => color.palette?.filter(item => item.proportion >= .05).length >= 3 && color.color_families?.length);
db.close();
assert.ok(candidates.length, 'Nenhum Cartaz publicado com três cores e Família.');
const target = candidates[0];
const [first, second, third] = target.color.palette.filter(item => item.proportion >= .05).map(item => item.hex.slice(1).toLowerCase());
const family = target.color.color_families[0];

try {
  const context = await browser.newContext({ ...device, locale: 'pt-BR' });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const json = [];
  page.on('request', request => { if (new URL(request.url()).pathname.endsWith('.json')) json.push(new URL(request.url()).pathname); });
  // Conta cada render do status: uma interação só termina depois de um render novo e estável.
  await context.addInitScript(() => {
    window.__renders = 0;
    document.addEventListener('DOMContentLoaded', () => {
      const status = document.querySelector('[role=status]');
      if (status) new MutationObserver(() => { window.__renders++; }).observe(status, { childList: true, characterData: true, subtree: true });
    });
  });
  const act = async action => {
    const before = await page.evaluate(() => window.__renders);
    await action();
    await page.waitForFunction(before => window.__renders > before &&
      /^(Nenhum cartaz encontrado\.|1 cartaz|[\d.]+ cartazes)$/.test(document.querySelector('[role=status]')?.textContent ?? ''), before);
  };
  const shot = name => page.screenshot({ path: join(OUT, `${name}.png`) });
  const status = page.getByRole('status');
  const settled = () => page.waitForFunction(() => {
    const text = document.querySelector('[role=status]')?.textContent ?? '';
    return /^(Nenhum cartaz encontrado\.|1 cartaz|[\d.]+ cartazes)$/.test(text);
  });
  const ids = async () => {
    await settled();
    const text = await status.textContent();
    const count = text.startsWith('Nenhum') ? 0 : Number(text.replace(/\D/g, ''));
    const shown = await page.locator('.gallery > li a').evaluateAll(links => links.map(link => link.id.replace(/^cartaz-/, '')));
    assert.equal(shown.length, Math.min(count, 48), `Contagem e lista diferentes: ${text}`);
    return shown.sort();
  };
  const visit = async query => { await page.goto(at('/?' + query)); return ids(); };
  const intersection = (...sets) => sets.reduce((a, b) => a.filter(id => b.includes(id)));

  // 12: nenhum JSON antes da interação; o arquivo de Recortes só depois de abrir os Recortes.
  await page.goto(SITE_URL);
  await page.waitForLoadState('networkidle');
  assert.deepEqual(json, [], `JSON antes da interação: ${json.join(', ')}`);
  ok('nenhum JSON antes da interação', 'GET / sem gallery-*.json');
  const facets = page.locator('[data-facets]');
  assert.ok(await facets.count(), 'A galeria publicada não mostra Recortes.');
  await page.getByRole('searchbox').fill('x');
  await page.getByRole('button', { name: 'Buscar', exact: true }).press('Enter');
  await settled();
  assert.ok(!json.includes('/gallery-facets.json'), 'O arquivo de Recortes carregou antes de abrir os Recortes.');
  await page.goto(SITE_URL);
  json.length = 0;
  await facets.locator('summary').click();
  await page.waitForResponse(response => new URL(response.url()).pathname === '/gallery-facets.json');
  ok('arquivo de Recortes sob demanda', `carregado ao abrir “Recortes”; JSON antes: nenhum`);
  const facetIndex = await (await context.request.get(at('/gallery-facets.json'))).json();
  const portuguese = /^[a-z]+(-[a-z]+)*$/;
  for (const [param] of facetIndex.facets) {
    assert.match(param, portuguese);
    assert.ok(!/(decade|technique|lettering|layout|title|photo|focal|gaze)/.test(param), `Parâmetro em inglês: ${param}`);
  }
  ok('parâmetros dos Recortes em português', facetIndex.facets.map(([param]) => param).join(', '));

  // 24: cada cor sozinha, depois a combinação por E pela interface.
  const one = await visit(`cor=${first}`);
  const two = await visit(`cor=${second}`);
  const three = await visit(`cor=${third}`);
  const byFamily = await visit(`familia=${family}`);
  assert.ok(one.includes(target.id) && two.includes(target.id) && three.includes(target.id) && byFamily.includes(target.id),
    `${target.id} ausente: #${first} ${one.length}, #${second} ${two.length}, #${third} ${three.length}, ${family} ${byFamily.length}`);
  await page.goto(SITE_URL);
  const picker = page.getByLabel('Escolher cor');
  await act(() => picker.fill('#' + first));
  assert.deepEqual(await ids(), one);
  await act(() => picker.fill('#' + second));
  const afterTwo = await ids();
  assert.deepEqual(afterTwo, intersection(one, two));
  assert.equal(page.url(), at(`/?cor=${first},${second}`));
  await act(() => page.locator(`[data-family="${family}"]`).press('Enter'));
  const combined = await ids();
  assert.deepEqual(combined, intersection(one, two, byFamily));
  const shared = page.url();
  assert.equal(new URL(shared).searchParams.get('cor'), `${first},${second}`);
  assert.ok(new URL(shared).searchParams.get('familia'));
  assert.equal(await page.getByRole('list', { name: 'Cores selecionadas' }).getByRole('listitem').count(), 3);
  assert.equal(await page.getByRole('button', { name: 'Adicionar cor' }).getAttribute('aria-disabled'), 'true');
  await shot('galeria-tres-filtros');
  ok('até 3 cores e Família por E', `${one.length} ∩ ${two.length} ∩ ${byFamily.length} → ${combined.length} Cartazes`);

  const fresh = await context.newPage();
  await fresh.goto(shared);
  await fresh.waitForFunction(() => /cartaz/.test(document.querySelector('[role=status]')?.textContent ?? ''));
  const reopened = (await fresh.locator('.gallery > li a').evaluateAll(links => links.map(link => link.id.replace(/^cartaz-/, '')))).sort();
  assert.deepEqual(reopened, combined);
  assert.equal(await fresh.getByRole('list', { name: 'Cores selecionadas' }).getByRole('listitem').count(), 3);
  await fresh.close();
  ok('link compartilhável', new URL(shared).search);

  const remove = page.getByRole('list', { name: 'Cores selecionadas' }).getByRole('button').first();
  assert.match(await remove.getAttribute('aria-label') ?? await remove.textContent(), /Remover/);
  await act(() => remove.press('Enter'));
  const removed = await ids();
  assert.notEqual(page.url(), shared);
  await act(() => page.goBack());
  assert.deepEqual(await ids(), combined);
  assert.equal(page.url(), shared);
  await act(() => page.goBack());
  assert.deepEqual(await ids(), afterTwo);
  ok('remover e Voltar', `remover deu ${removed.length}; Voltar restaurou ${combined.length} e depois ${afterTwo.length}`);

  // 12: cor, Recorte e busca combinados. Usa a década do Cartaz-alvo e o Recorte de design mais raro dele.
  const codes = facetIndex.posters[target.id] ?? [];
  const chosen = facetIndex.facets.map(([param, slugs], index) => [param, slugs[codes[index] - 1]])
    .filter(([, slug]) => slug);
  const decade = chosen.find(([param]) => param === 'decada');
  const design = chosen.find(([param]) => !param.startsWith('decada'));
  assert.ok(decade, 'O Cartaz-alvo não tem década do Filme.');
  const byDecade = await visit(`decada=${decade[1]}`);
  const byDesign = design ? await visit(`${design[0]}=${design[1]}`) : null;
  const title = (await (await context.request.get(at('/gallery-index.json'))).json()).find(entry => entry[0] === target.id)[1];
  const word = title.split(' ').find(part => part.length >= 4) ?? title;
  const byQuery = await visit(`q=${encodeURIComponent(word)}`);
  await page.goto(at(`/?cor=${first}`));
  await settled();
  await facets.locator('summary').click();
  for (const [param, slug] of [decade, ...(design ? [design] : [])]) {
    const control = page.locator(`[data-facets] [name="${param}"]`);
    if (await control.first().evaluate(node => node.tagName) === 'SELECT') await act(() => control.selectOption(slug));
    else await act(() => page.locator(`[data-facets] [name="${param}"][value="${slug}"]`).check());
  }
  await page.getByRole('searchbox').fill(word);
  await act(() => page.getByRole('button', { name: 'Buscar', exact: true }).press('Enter'));
  assert.ok(new URL(page.url()).searchParams.has('q'));
  const all = await ids();
  const expected = intersection(one, byDecade, ...(byDesign ? [byDesign] : []), byQuery);
  assert.deepEqual(all, expected, `${page.url()} · cor ${one.length}, década ${byDecade.length}, ${design?.join('=')} ${byDesign?.length}, “${word}” ${byQuery.length}`);
  assert.ok(all.includes(target.id));
  const params = new URL(page.url()).searchParams;
  assert.equal(params.get('decada'), decade[1]);
  if (design) assert.equal(params.get(design[0]), design[1]);
  await shot('galeria-recortes-cor-busca');
  ok('Recortes com cor e busca', `${page.url().replace(SITE_URL.replace(/\/$/, ''), '')} → ${all.length}`);

  // p95 hospedado no Pixel 5 com CPU 4×: frio (contexto novo, sem cache) e quente (terceira cor na página carregada).
  const link = at(`/?cor=${first},${second},${third}`);
  const cold = [];
  for (let sample = 0; sample < 10; sample++) {
    const coldContext = await browser.newContext(device);
    const coldPage = await coldContext.newPage();
    await (await coldContext.newCDPSession(coldPage)).send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await coldPage.goto(link, { waitUntil: 'commit' });
    await coldPage.waitForFunction(() => /^(1 cartaz|[\d.]+ cartazes)$/.test(document.querySelector('[role=status]')?.textContent ?? ''));
    cold.push(await coldPage.evaluate(() => performance.now()));
    await coldContext.close();
  }
  await page.goto(link);
  await settled();
  const warm = await page.evaluate(async hex => {
    const picker = document.querySelector('input[type=color]');
    const status = document.querySelector('[role=status]');
    const tags = document.querySelector('[data-selected-colors]');
    const afterPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const samples = [];
    for (let i = 0; i < 30; i++) {
      tags.lastElementChild.querySelector('button').click();
      await new Promise(resolve => new MutationObserver((_, watch) => { watch.disconnect(); resolve(); }).observe(status, { childList: true }));
      await afterPaint();
      const changed = new Promise(resolve => new MutationObserver((_, watch) => { watch.disconnect(); resolve(); }).observe(status, { childList: true }));
      const start = performance.now();
      picker.value = hex;
      picker.dispatchEvent(new Event('change', { bubbles: true }));
      await changed;
      await afterPaint();
      if (tags.children.length !== 3) throw new Error('Esperava três cores.');
      samples.push(performance.now() - start);
    }
    return samples;
  }, '#' + third);
  const timing = { browser: browser.version(), profile: 'Playwright Pixel 5, Chromium, CPU 4× mais lenta, rede real até o Worker',
    link: new URL(link).search, coldNavigationMs: { p95: p95(cold), samples: cold }, warmThirdColorMs: { p95: p95(warm), samples: warm } };
  await writeFile(join(OUT, 'galeria-desempenho.json'), JSON.stringify(timing, null, 2) + '\n');
  ok('p95 hospedado (Pixel 5, CPU 4×)', `frio ${timing.coldNavigationMs.p95} ms (navegação completa) · quente ${timing.warmThirdColorMs.p95} ms (3ª cor)`);
  assert.ok(timing.warmThirdColorMs.p95 < 100, 'O p95 quente deve ficar abaixo de 100 ms.');
  assert.deepEqual(errors, []);
} catch (error) {
  console.log(`FAIL ${error.message}`);
  process.exitCode = 1;
} finally {
  await writeFile(join(OUT, 'galeria-hospedada.json'), JSON.stringify(results, null, 2) + '\n');
  await browser.close();
}
