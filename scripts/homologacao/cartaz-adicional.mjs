// Use o editor local com D1 e R2 vazios e configuração sintética de Publicação, ou o ambiente hospedado
// do roteiro (sem PERSIST_TO): então a CLI publica no Worker do lote e o site não é reiniciado.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { EDITOR_URL, SITE_URL, OUT, PERSIST_TO, PLAYWRIGHT_CORE, CHROME, HOMOLOG_PASSWORD_FILE, CARTAZES_CONFIG, HOMOLOG_EMAIL } = process.env;
assert.ok(EDITOR_URL && SITE_URL && OUT && HOMOLOG_PASSWORD_FILE && CARTAZES_CONFIG);
const hosted = !PERSIST_TO;
if (!hosted) for (const url of [EDITOR_URL, SITE_URL]) assert.equal(new URL(url).hostname, '127.0.0.1');
const cwd = fileURLToPath(new URL('../../', import.meta.url));
const { default: sharp } = await import('../../cli/node_modules/sharp/dist/index.mjs');
const { chromium, devices } = await import(PLAYWRIGHT_CORE ? pathToFileURL(join(PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, channel: CHROME ? undefined : 'chrome' });
const context = await browser.newContext({ ...devices['Pixel 5'], locale: 'pt-BR' });
const page = await context.newPage();

const film = 'Farol de Papel';
const principal = 'Cartaz principal em preto e cinza';
const revised = 'Cartaz principal com legenda revisada';
const additional = 'Cartaz adicional geométrico';
const source = 'https://example.test/acervo-farol';
const shot = async name => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: join(OUT, name + '.png') });
};
const input = name => page.locator(`#poster-form [name=${name}]`);
const fields = async values => {
  for (const [name, value] of Object.entries(values)) await input(name).fill(value);
};
async function file(background) {
  const buffer = await sharp({
    create: { width: 384, height: 576, channels: 3, background },
  }).composite([{ input: Buffer.from('<svg width="384" height="576"><circle cx="192" cy="224" r="105" fill="#fff"/><path d="M52 490H332" stroke="#fff" stroke-width="8"/></svg>') }])
    .jpeg().toBuffer();
  await input('image_file').setInputFiles({ name: 'sintetico.jpg', mimeType: 'image/jpeg', buffer });
}
async function save(name, expected = 303) {
  const action = new URL(await page.locator('#poster-form').getAttribute('action'), page.url()).pathname;
  const [response] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === action,
      { timeout: 60_000 }),
    page.getByRole('button', { name, exact: true }).press('Enter'),
  ]);
  if (response.status() !== expected) {
    await page.waitForLoadState();
    const errors = await page.locator('[id$="-error"], .error, [role=alert]').allInnerTexts().catch(() => []);
    assert.fail(`POST ${action}: HTTP ${response.status()}, esperado ${expected}. ${errors.join(' | ')}`);
  }
  if (expected === 303) await page.waitForURL(/\?salvo=1$/);
}
let site;
async function stopSite() {
  if (!site || site.exitCode !== null) return;
  const exit = new Promise(resolve => site.once('exit', resolve));
  process.kill(-site.pid, 'SIGTERM');
  await exit;
}
async function publish() {
  await stopSite();
  execFileSync(process.execPath, ['cli/src/index.ts'], { cwd, stdio: 'inherit' });
  if (hosted) return;
  site = spawn('pnpm', ['--filter', '@cartazes/site', 'exec', 'wrangler', 'dev', '--local', '--ip', '127.0.0.1',
    '--port', new URL(SITE_URL).port, '--inspector-port', '8839', '--persist-to', PERSIST_TO],
  { cwd, stdio: 'inherit', detached: true });
  for (let attempt = 0; attempt < 60; attempt++) {
    if ((await fetch(SITE_URL).catch(() => undefined))?.ok) return;
    await setTimeout(500);
  }
  assert.fail('O preview local do site não respondeu.');
}
const digest = response => response.body().then(bytes => Buffer.from(bytes));

try {
  await page.goto(EDITOR_URL);
  await page.getByLabel('E-mail').fill(HOMOLOG_EMAIL ?? 'homologacao@example.test');
  await page.getByLabel('Senha').fill((await readFile(HOMOLOG_PASSWORD_FILE, 'utf8')).trim());
  await page.waitForFunction(() => Boolean(document.querySelector('[name=cf-turnstile-response]')?.value), null, { timeout: 30_000 });
  await page.getByRole('button', { name: 'Entrar', exact: true }).press('Enter');
  await page.getByRole('heading', { name: 'Cadastrar cartaz' }).waitFor();
  if (await page.locator('#lookup-manual').isVisible()) await page.locator('#lookup-manual').press('Enter');
  await fields({ title: film, year: '2024', directors: 'Direção Sintética', image_source_name: 'Digitalização sintética',
    source_name: 'Arquivo sintético', source_url: source, caption: principal, alt_text: 'Círculo branco em fundo cinza.' });
  await file('#333333');
  await save('Marcar para publicar');
  await publish();

  const filmUrl = new URL('/filmes/farol-de-papel-2024/', SITE_URL).href;
  const filmPage = await context.newPage();
  await filmPage.goto(filmUrl);
  const filmTitle = await filmPage.title();
  await filmPage.getByText(principal, { exact: false }).waitFor();
  const mainPermanent = await filmPage.getByRole('link', { name: /^\/id\// }).getAttribute('href');
  const previousZoom = await filmPage.getByRole('link', { name: 'Ampliar cartaz' }).getAttribute('href');
  const previousResponse = await page.request.get(new URL(previousZoom, SITE_URL).href);
  assert.equal(previousResponse.status(), 200);
  const previousBytes = await digest(previousResponse);

  await page.getByRole('link', { name: `Abrir ficha de ${film}` }).press('Enter');
  const filmEditor = page.url();
  await page.getByRole('link', { name: 'Editar Cartaz', exact: true }).press('Enter');
  const editor = page.url();
  assert.equal(await input('caption').inputValue(), principal);
  assert.equal(await input('source_url').inputValue(), source);
  await fields({ caption: ' ', alt_text: 'Círculo central e linha inferior.', source_url: source + '-revisto' });
  await save('Salvar alterações', 422);
  await page.locator('#caption-error').scrollIntoViewIfNeeded();
  assert.equal(await input('caption').evaluate(element => document.activeElement === element), true);
  assert.equal(await input('source_url').inputValue(), source + '-revisto');
  await shot('01-edicao-erro');

  await fields({ caption: revised, image_source_name: 'Nova digitalização sintética' });
  await file('#575757');
  await save('Salvar alterações');
  const pending = page.getByText('Nova imagem aguardando processamento', { exact: true });
  await pending.scrollIntoViewIfNeeded();
  await shot('02-edicao-na-fila');
  assert.equal(new URL(page.url()).pathname, new URL(editor).pathname);

  await page.goto(filmEditor);
  await page.getByRole('link', { name: 'Cadastrar outro Cartaz' }).press('Enter');
  await page.getByText('Este Filme já tem um Cartaz principal.', { exact: false }).waitFor();
  await shot('03-cartaz-adicional');
  await fields({ caption: additional, alt_text: 'Círculo branco em fundo escuro.', source_name: 'Arquivo sintético',
    source_url: source, image_source_name: 'Digitalização sintética' });
  await file('#151515');
  await save('Marcar para publicar', 409);
  const warning = page.getByText('Uma URL de Fonte já está cadastrada.', { exact: true });
  await warning.scrollIntoViewIfNeeded();
  const link = page.getByRole('link', { name: /Farol de Papel.*legenda revisada.*nova aba/ });
  assert.equal(await link.getAttribute('href'), new URL(editor).pathname);
  assert.equal(await warning.evaluate(element => document.activeElement === element), true);
  assert.equal(await input('caption').inputValue(), additional);
  await shot('04-fonte-repetida');
  await page.keyboard.press('Tab');
  assert.equal(await link.evaluate(element => document.activeElement === element), true);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  assert.equal(await page.getByRole('checkbox', { name: 'Usar a mesma URL de Fonte' }).isChecked(), true);
  await file('#151515');
  await save('Marcar para publicar');
  await publish();

  await page.goto(filmUrl);
  await page.getByText(revised, { exact: false }).waitFor();
  assert.equal(await page.getByRole('link', { name: /^\/id\// }).getAttribute('href'), mainPermanent);
  const nextZoom = await page.getByRole('link', { name: 'Ampliar cartaz' }).getAttribute('href');
  assert.notEqual(nextZoom, previousZoom);
  assert.equal((await page.request.get(new URL(nextZoom, SITE_URL).href)).status(), 200);
  const retained = await page.request.get(new URL(previousZoom, SITE_URL).href);
  assert.equal(retained.status(), 200);
  assert.deepEqual(await digest(retained), previousBytes);
  await shot('05-filme-e-cartaz-principal');
  await page.getByRole('link', { name: additional, exact: true }).press('Enter');
  await page.getByRole('heading', { name: new RegExp('^Cartaz adicional de ' + film) }).waitFor();
  assert.match(new URL(page.url()).pathname, /^\/filmes\/farol-de-papel-2024\/[0-9a-hjkmnp-tv-z]{7}\/$/);
  await page.locator('figure img').evaluate(image => image.decode());
  const canonical = await page.locator('link[rel=canonical]').getAttribute('href');
  assert.equal(canonical, page.url());
  const additionalTitle = await page.title();
  assert.notEqual(additionalTitle, filmTitle);
  assert.match(additionalTitle, /Cartaz adicional/);
  const description = await page.locator('meta[name=description]').getAttribute('content');
  assert.notEqual(description, await filmPage.locator('meta[name=description]').getAttribute('content'));
  // O Cartaz adicional foi cadastrado sem Crédito e mesmo assim tem página própria.
  await page.getByText('autoria não identificada', { exact: true }).waitFor();
  const additionalPermanent = await page.getByRole('link', { name: /^\/id\// }).getAttribute('href');
  assert.notEqual(additionalPermanent, mainPermanent);
  for (const [permanent, expected] of [[mainPermanent, filmUrl], [additionalPermanent, canonical]]) {
    const redirect = await page.request.get(new URL(permanent, SITE_URL).href, { maxRedirects: 0 });
    assert.equal(redirect.status(), 301);
    assert.equal(redirect.headers().location, new URL(expected).pathname);
  }
  const sitemap = await (await page.request.get(new URL('/sitemap.xml', SITE_URL).href)).text();
  assert.ok(sitemap.includes(`<loc>${filmUrl}</loc>`) && sitemap.includes(`<loc>${canonical}</loc>`));
  await shot('06-cartaz-adicional-publicado');

  await page.goto(SITE_URL);
  if (!hosted) assert.equal(await page.locator('.gallery > li').count(), 1);
  assert.equal(await page.getByRole('link', { name: film, exact: false }).getAttribute('href'), new URL(filmUrl).pathname);
  console.log('Passou: edição e recuperação por teclado no celular, troca de imagem com Derivado anterior acessível, aviso de Fonte repetida, dois Cartazes, galeria, sitemap, os dois 301 e o título próprio do Cartaz adicional sem Crédito.');
} catch (error) {
  await page.screenshot({ path: join(OUT, 'falha.png'), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await stopSite();
  await browser.close();
}
