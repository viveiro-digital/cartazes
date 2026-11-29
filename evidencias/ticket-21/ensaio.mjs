import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const { CARTAZES_CONFIG, OUT, PLAYWRIGHT_CORE, PERSIST_TO, HOMOLOG_PASSWORD_FILE } = process.env;
assert.ok(CARTAZES_CONFIG && OUT && PLAYWRIGHT_CORE && PERSIST_TO && HOMOLOG_PASSWORD_FILE);
const editor = 'http://127.0.0.1:8820';
const site = 'http://127.0.0.1:8821';
const title = 'Papel de Ensaio';
const collection = 'Seleção de Ensaio';
const collectionPath = '/colecoes/selecao-de-ensaio/';
const { chromium, devices } = await import(pathToFileURL(join(PLAYWRIGHT_CORE, 'index.mjs')).href);
const { default: sharp } = await import(pathToFileURL(join(process.cwd(), 'cli/node_modules/sharp/dist/index.mjs')).href);
const browser = await chromium.launch({ channel: 'chrome' });
const context = await browser.newContext({ ...devices['Pixel 5'], locale: 'pt-BR' });
const page = await context.newPage();
const publicPage = await context.newPage();
let server;
let permanent;
let film;

const shot = (tab, name) => tab.screenshot({ path: join(OUT, name + '.png'), fullPage: true });
const button = name => page.getByRole('button', { name, exact: true });
const canReach = url => publicPage.request.get(url, { maxRedirects: 0 });
const staysInViewport = tab => tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

async function publish() {
  if (server) {
    server.kill();
    await once(server, 'exit');
    server = undefined;
  }
  execFileSync(process.execPath, ['cli/src/index.ts'], { stdio: 'inherit' });
  server = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--ip', '127.0.0.1',
    '--port', '8821', '--inspector-port', '8823', '--persist-to', PERSIST_TO], { cwd: 'site', stdio: 'inherit' });
  for (let j = 0; j < 60; j++) {
    const response = await fetch(site).catch(() => undefined);
    if (response?.ok) return;
    assert.equal(server.exitCode, null);
    await setTimeout(500);
  }
  assert.fail('Site local indisponível após a Publicação');
}

function exported(hidden) {
  const db = new DatabaseSync('data/archive.sqlite', { readOnly: true });
  try {
    const row = db.prepare('SELECT * FROM collections WHERE slug = ?').get('selecao-de-ensaio');
    assert.equal(row?.title, hidden ? undefined : collection);
    if (hidden) {
      const notice = db.prepare('SELECT * FROM withdrawal_notices WHERE slug = ?').get('selecao-de-ensaio');
      assert.deepEqual(Object.keys(notice).sort(), ['at', 'kind', 'public_id', 'slug']);
      assert.equal(notice.kind, 'collection');
      assert.equal(notice.at, new Date().toISOString().slice(0, 10));
      assert.equal('/id/' + notice.public_id + '/', permanent);
      const replacement = db.prepare('SELECT slug, public_id FROM collections WHERE title = ?').get(collection);
      assert.match(replacement.slug, /^selecao-de-ensaio-[a-z0-9]{7}$/);
      assert.notEqual('/id/' + replacement.public_id + '/', permanent);
    } else {
      assert.equal('/id/' + row.public_id + '/', permanent);
      assert.ok(!Object.hasOwn(row, 'is_test'));
    }
  } finally {
    db.close();
  }
}

async function assertPublic(hidden) {
  assert.equal((await canReach(site + permanent)).status(), 301);
  const response = await publicPage.goto(site + permanent);
  assert.equal(response.status(), 200);
  assert.equal(new URL(publicPage.url()).pathname, collectionPath);
  const heading = hidden ? 'Coleção despublicada' : collection;
  await publicPage.getByRole('heading', { name: heading, exact: true }).waitFor();
  assert.ok(await staysInViewport(publicPage));
  if (hidden) {
    assert.equal(await publicPage.locator('meta[name=robots]').getAttribute('content'), 'noindex');
    assert.equal(await publicPage.locator('img, script[type="application/ld+json"]').count(), 0);
    assert.equal(await publicPage.getByText('Texto da seleção sintética.').count(), 0);
    await publicPage.getByRole('link', { name: 'Voltar à galeria' }).waitFor();
    await shot(publicPage, '03-aviso-link-permanente');
  }
  const sitemap = await (await canReach(site + '/sitemap.xml')).text();
  assert.equal(sitemap.includes('<loc>' + site + collectionPath + '</loc>'), !hidden);
  await publicPage.getByRole('link', { name: 'Coleções', exact: true }).click();
  assert.equal(await publicPage.locator('a[href="' + collectionPath + '"]').count(), hidden ? 0 : 1);
  if (hidden) await shot(publicPage, '04-listagem-sem-link-antigo');
  await publicPage.goto(site + film);
  assert.equal(await publicPage.locator('a[href="' + collectionPath + '"]').count(), hidden ? 0 : 1);
  assert.ok(await publicPage.locator('figure img').evaluate(img => img.complete && img.naturalWidth > 0));
  if (hidden) await shot(publicPage, '05-ficha-sem-link-antigo');
  exported(hidden);
}

async function createCollection(mark, name = collection) {
  await page.goto(editor + '/colecoes');
  await page.getByRole('link', { name: 'Criar Coleção' }).click();
  await page.getByLabel('Título da Coleção').fill(name);
  await page.getByLabel('Texto curto').fill('Texto da seleção sintética.');
  if (mark) await page.getByLabel('Coleção de teste').press('Space');
  await page.getByLabel('Escolher Cartaz publicado').selectOption({ label: title + ' (2024)' });
  await button('Adicionar').press('Enter');
  assert.equal(await page.getByLabel('Coleção de teste').isChecked(), mark);
  await button('Marcar Coleção para publicar').press('Enter');
  await page.getByRole('status').getByText('Coleção marcada para a próxima Publicação.').waitFor();
}

try {
  await page.goto(editor);
  await page.getByLabel('E-mail').fill('giu@example.test');
  await page.getByLabel('Senha').fill((await readFile(HOMOLOG_PASSWORD_FILE, 'utf8')).trim());
  await page.waitForFunction(() => Boolean(document.querySelector('[name=cf-turnstile-response]')?.value), null, { timeout: 30_000 });
  await button('Entrar').click();
  await page.getByRole('heading', { name: 'Cadastrar cartaz' }).waitFor();
  if (await page.locator('#lookup-manual').isVisible()) await page.locator('#lookup-manual').click();
  for (const [name, value] of Object.entries({
    title, year: '2024', directors: 'Pessoa de Teste', image_source_name: 'Arquivo sintético',
    source_name: 'Acervo sintético', caption: 'Cartaz sintético.', alt_text: 'Retângulo de cor uniforme.',
  })) await page.locator('[name=' + name + ']').fill(value);
  const buffer = await sharp({ create: { width: 384, height: 576, channels: 3, background: '#cccccc' } }).jpeg().toBuffer();
  await page.locator('[name=image_file]').setInputFiles({ name: 'sintetico.jpg', mimeType: 'image/jpeg', buffer });
  await button('Marcar para publicar').click();
  await page.waitForURL(/\?salvo=1$/);
  await publish();
  await publicPage.goto(site);
  film = await publicPage.getByRole('link', { name: title + ' (2024)' }).getAttribute('href');

  await createCollection(false, 'Seleção Inédita');
  await button('Despublicar Coleção').press('Enter');
  await page.getByRole('status').getByText('Despublicação marcada para a próxima Publicação.').waitFor();
  await createCollection(true);
  const editUrl = page.url().split('?')[0];
  await publish();
  assert.equal((await canReach(site + '/colecoes/selecao-inedita/')).status(), 404);
  const shipped = await readFile('site/.astro/publication-worker.mjs', 'utf8');
  assert.ok(!shipped.includes('/colecoes/selecao-inedita/'));
  await publicPage.goto(site + collectionPath);
  permanent = await publicPage.getByRole('link', { name: 'Link permanente' }).getAttribute('href');
  await assertPublic(false);

  const stale = await context.newPage();
  await stale.goto(editUrl);
  await page.goto(editUrl);
  await button('Despublicar Coleção').press('Enter');
  await page.getByRole('status').getByText('Despublicação marcada para a próxima Publicação.').waitFor();
  assert.ok(await staysInViewport(page));
  await shot(page, '01-despublicacao-agendada');
  await assertPublic(false);

  const conflict = stale.waitForResponse(response => response.request().method() === 'POST' && response.status() === 409);
  await stale.getByRole('button', { name: 'Despublicar Coleção' }).press('Enter');
  await conflict;
  await stale.getByText('A Coleção já foi salva.', { exact: false }).waitFor();
  assert.ok(await stale.locator('.notice.error').evaluate(element => element === document.activeElement));
  await shot(stale, '02-conflito-em-outra-aba');
  const recovered = context.waitForEvent('page');
  await stale.getByRole('link', { name: 'Abrir formulário em outra aba' }).press('Enter');
  const newTab = await recovered;
  await newTab.getByRole('button', { name: 'Republicar Coleção' }).waitFor();
  await newTab.close();
  await stale.close();

  await createCollection(false);
  await publish();
  await assertPublic(true);

  await page.goto(editUrl);
  assert.ok(await page.getByLabel('Coleção de teste').isChecked());
  await button('Republicar Coleção').press('Enter');
  await page.getByRole('status').getByText('Republicação marcada para a próxima Publicação.').waitFor();
  await publicPage.goto(site + permanent);
  await publicPage.getByRole('heading', { name: 'Coleção despublicada' }).waitFor();
  await publish();
  await assertPublic(false);
  await publicPage.goto(site + permanent);
  await shot(publicPage, '06-colecao-republicada');
  console.log('PASS: Coleção inédita ausente da projeção pública e data de aviso conferida, editor móvel e teclado, conflito e recuperação, efeito apenas na Publicação, URLs reservadas, aviso 200/noindex, listagem, ficha, sitemap e SQLite.');
} finally {
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, 'exit');
  }
  await browser.close();
}
