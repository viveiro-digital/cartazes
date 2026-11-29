// Editor Wrangler local com LOOKUP_WRITE_ENV=test, credenciais sintéticas e estado vazio.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const out = dirname(fileURLToPath(import.meta.url));
const root = resolve(out, '../..');
const editor = process.env.EDITOR_URL ?? 'http://127.0.0.1:8820';
assert.equal(new URL(editor).hostname, '127.0.0.1', 'Use apenas um editor local com estado próprio.');
const { chromium } = await import(process.env.PLAYWRIGHT_CORE
  ? pathToFileURL(join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');
const cli = join(root, 'cli/src/index.ts');
const temporary = mkdtempSync(join(tmpdir(), 'cartazes17-browser-'));
const publication = 'synthetic-publication-token-ticket-17';
const now = new Date();
const shared = { year: 1985, directors: ['Ana Luz'], countries: ['BR'], work_type: 'fiction',
  runtime_min: null, title_source: 'wikidata' };
const records = [
  { ...shared, key: 'ancine:B000123456789', ids: { ancine: 'B000123456789', wikidata: 'Q9001', tmdb: '70001' },
    title: 'Luz do cais', title_normalized: 'luz do cais', poster_suggestions: ['/sintetico.jpg'],
    tmdb_fetched_at: now.toISOString() },
  { ...shared, key: 'wikidata:Q9002', ids: { wikidata: 'Q9002' },
    title: 'Maré de Vidro', title_normalized: 'mare de vidro', poster_suggestions: [] },
];
const path = join(temporary, 'lookup.json.gz');
const config = join(temporary, 'cartazes.toml');
writeFileSync(path, gzipSync(JSON.stringify(records)));
writeFileSync(config, `repo = ${JSON.stringify(temporary)}\nmasters = ${JSON.stringify(join(temporary, 'masters'))}\neditor_url = "${editor}"\n`);
const env = { ...process.env, CARTAZES_LOOKUP_TEST_ORIGIN: editor, CARTAZES_LOOKUP_UPLOAD_TOKEN: 'synthetic-lookup-upload-for-ticket-17',
  CARTAZES_CONFIG: config, CARTAZES_PUBLICATION_TOKEN: publication };
const run = (...args) => execFileSync(process.execPath, [cli, ...args], { env, encoding: 'utf8' });
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
try {
  console.log(run('lookup', 'upload', editor, path).trim());
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'pt-BR' });
  // Pixel sintético. Nenhuma miniatura ou Reprodução real entra no roteiro ou nas capturas.
  await context.route('https://image.tmdb.org/**', route => route.fulfill({
    contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==', 'base64'),
  }));
  const page = await context.newPage();
  await page.goto(editor);
  await page.getByLabel('E-mail').fill('giu@example.test');
  await page.getByLabel('Senha').fill('synthetic password');
  await page.waitForFunction(() => Boolean(document.querySelector('[name=cf-turnstile-response]')?.value), {}, { timeout: 30_000 });
  const login = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/entrar');
  await page.getByRole('button', { name: 'Entrar' }).click();
  assert.equal((await login).status(), 303, 'Login local com as chaves oficiais de teste do Turnstile');
  await page.waitForURL(editor + '/');
  const query = page.getByLabel('Buscar filme na Base de apoio');
  const status = page.locator('#lookup-status');
  const search = async value => { await query.fill(value); await query.press('Enter'); };
  const shot = name => page.screenshot({ path: join(out, name) });

  await page.route('**/base-de-apoio', route => route.fulfill({ status: 503 }), { times: 1 });
  await search('maré de vidro');
  await status.getByText(/indisponível/).waitFor();
  await shot('01-erro.png');
  await search('maré de vidro');
  const wiki = page.getByRole('button', { name: 'Maré de Vidro' });
  await wiki.waitFor();
  assert.match(await page.locator('#lookup-results').innerText(), /Wikidata/);
  await shot('02-recuperacao.png');
  await wiki.tap();
  assert.equal(await page.getByLabel('Título do filme').inputValue(), 'Maré de Vidro');

  await search('luz do cais');
  const choice = page.getByRole('button', { name: 'Usar sugestão 1 do TMDB para Luz do cais' });
  await choice.waitFor();
  await page.waitForFunction(() => document.querySelector('#lookup-results img')?.naturalWidth === 1);
  assert.match(await status.innerText(), /fonte original primeiro/);
  const attribution = page.locator('#tmdb-credit');
  assert.match(await attribution.innerText(), /This product uses the TMDB API but is not endorsed or certified by TMDB\./);
  await page.waitForFunction(() => document.querySelector('#tmdb-credit img')?.naturalWidth > 0);
  assert.equal(await attribution.getByRole('img').getAttribute('src'), '/tmdb.svg');
  assert.equal(await page.getByRole('link', { name: /Procurar em/ }).count(), 3);
  assert.match(await page.locator('#lookup-results').innerText(), /ANCINE \+ Wikidata/);
  await shot('03-sugestao.png');

  await choice.focus();
  await page.keyboard.press('Enter');
  const link = page.getByLabel('Link da imagem', { exact: true });
  assert.equal(await link.inputValue(), 'https://image.tmdb.org/t/p/original/sintetico.jpg');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'image_url');
  assert.equal(await page.getByLabel('Título do filme').inputValue(), 'Luz do cais');
  await page.getByLabel('Fonte do cartaz', { exact: true }).fill('Acervo sintético');
  await page.getByLabel('Legenda').fill('Cartaz sintético do ensaio.');
  await page.getByLabel('Descrição visual').fill('Exemplo de texto em preto e branco.');
  await page.getByRole('button', { name: 'Marcar para publicar' }).click();
  await page.waitForURL(/\?salvo=1/);
  const blocked = page.getByText('Publicação bloqueada pela origem', { exact: true });
  await blocked.waitFor();
  await blocked.scrollIntoViewIfNeeded();
  await shot('04-bloqueio.png');
  assert.match(run('publish'), /Nenhum Filme publicado/);
  const api = async endpoint => {
    const response = await fetch(editor + '/api/publication/' + endpoint, { headers: { Authorization: 'Bearer ' + publication } });
    assert.ok(response.ok);
    return response.json();
  };
  assert.equal((await api('snapshot')).archive.films.length, 0);
  const links = await api('lookup-snapshots');
  assert.deepEqual(links.map(({ source }) => source), ['ancine', 'wikidata']);
  assert.ok(links.every(({ snapshot }) => {
    const row = JSON.parse(snapshot);
    return row.title_source === 'wikidata' && !row.poster_suggestions.length && !row.tmdb_fetched_at;
  }));
  writeFileSync(path, gzipSync(JSON.stringify([{ ...records[0], ids: { ancine: records[0].ids.ancine },
    title_source: 'ancine', poster_suggestions: [], tmdb_fetched_at: undefined }, records[1]])));
  assert.match(run('lookup', 'diff', path), /wikidata:Q9001 · Registro: .*ausente/);

  const afterFiveMonths = new Date(now);
  afterFiveMonths.setUTCMonth(now.getUTCMonth() + 5);
  afterFiveMonths.setUTCDate(afterFiveMonths.getUTCDate() + 1);
  await page.clock.setFixedTime(afterFiveMonths);
  await search('luz do cais');
  await page.locator('#lookup-warning').getByText(/mais de cinco meses/).waitFor();
  await shot('05-renovacao.png');
  await page.clock.setFixedTime(new Date(+now + 186 * 86_400_000));
  await search('luz do cais');
  await status.getByText(/Base de apoio venceu/).waitFor();
  await page.getByRole('button', { name: 'Não encontrei' }).tap();
  assert.equal(await page.getByLabel('Título do filme').isVisible(), true);
  await shot('06-cadastro-manual.png');
  console.log('OK · celular, teclado, busca, erro e recuperação, fonte, bloqueio, diff e validade.');
} finally {
  await browser.close();
  rmSync(temporary, { force: true, recursive: true });
}
