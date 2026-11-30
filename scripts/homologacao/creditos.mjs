// Ensaio local. O editor deve estar rodando com o Turnstile em modo de teste e D1/R2 isolados.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { EDITOR_URL, SITE_URL, OUT, PERSIST_TO, PLAYWRIGHT_CORE, CHROME, HOMOLOG_PASSWORD_FILE } = process.env;
assert.ok(EDITOR_URL && SITE_URL && OUT && PERSIST_TO && HOMOLOG_PASSWORD_FILE);
for (const url of [EDITOR_URL, SITE_URL]) assert.equal(new URL(url).hostname, '127.0.0.1');
const cwd = fileURLToPath(new URL('../../', import.meta.url));
const { chromium, devices } = await import(PLAYWRIGHT_CORE ? pathToFileURL(join(PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');
const { default: sharp } = await import('../../cli/node_modules/sharp/dist/index.mjs');
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, channel: CHROME ? undefined : 'chrome' });
const context = await browser.newContext({ ...devices['Pixel 5'], locale: 'pt-BR' });
const page = await context.newPage();
const shot = name => page.screenshot({ path: join(OUT, name + '.png'), fullPage: true });
const first = 'Horizonte de Papel';
const second = 'Margem Inventada';
const studio = 'Estúdio Órbita';
const revisedStudio = 'Estúdio Órbita Revista';
let site;

async function register(title, background) {
  await page.goto(EDITOR_URL);
  if (await page.locator('#lookup-manual').isVisible()) await page.locator('#lookup-manual').click();
  for (const [name, value] of Object.entries({
    title, year: '2024', directors: 'Líria de Teste', image_source_name: 'Arquivo sintético',
    source_name: 'Acervo sintético', caption: 'Cartaz sintético para a validação.', alt_text: 'Retângulo de cor uniforme.',
  })) await page.locator(`[name=${name}]`).fill(value);
  const buffer = await sharp({ create: { width: 384, height: 576, channels: 3, background } }).jpeg().toBuffer();
  await page.locator('[name=image_file]').setInputFiles({ name: 'sintetico.jpg', mimeType: 'image/jpeg', buffer });
  await page.getByRole('button', { name: 'Marcar para publicar' }).click();
  await page.waitForURL(/\?salvo=1$/);
  await page.getByRole('link', { name: `Créditos de ${title}`, exact: true }).click();
}

async function fields(name, role, where) {
  await page.getByLabel('Nome como registrado na fonte').fill(name);
  await page.getByLabel('Papel').selectOption(role);
  await page.getByLabel('Grau de certeza').selectOption('recorded');
  await page.getByLabel('Onde a atribuição aparece').fill(where);
}

async function save() {
  await page.getByRole('button', { name: 'Salvar Crédito' }).press('Enter');
  await page.waitForURL(/\/creditos\/.*\?salvo=1$/);
  await page.getByRole('status').getByText('Créditos atualizados.').waitFor();
}

try {
  await page.goto(EDITOR_URL);
  await page.getByLabel('E-mail').fill(process.env.HOMOLOG_EMAIL ?? 'homologacao@example.test');
  await page.getByLabel('Senha').fill((await readFile(HOMOLOG_PASSWORD_FILE, 'utf8')).trim());
  await page.waitForFunction(() => Boolean(document.querySelector('[name=cf-turnstile-response]')?.value), null, { timeout: 30_000 });
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByRole('heading', { name: 'Cadastrar cartaz' }).waitFor();

  await register(first, '#263540');
  await fields('A', 'design', 'Ficha sintética');
  await save();
  await fields('Órbita', 'printer', 'Rodapé da peça');
  await page.getByLabel('Tipo de novo Agente').selectOption('studio');
  await page.getByLabel('Variantes de grafia de novo Agente').fill('Órbita Gráfica');
  const failed = page.waitForResponse(response => response.request().method() === 'POST' && response.status() === 422);
  await page.getByRole('button', { name: 'Salvar Crédito' }).press('Enter');
  await failed;
  const name = page.getByLabel('Nome de exibição de novo Agente');
  await page.getByText('Informe o nome de exibição para salvar as variantes.').waitFor();
  assert.equal(await name.evaluate(input => input === document.activeElement), true);
  assert.equal(await page.getByLabel('Nome como registrado na fonte').inputValue(), 'Órbita');
  await shot('01-editor-erro');
  await name.fill(studio);
  await save();
  await shot('02-editor-recuperado');

  await register(second, '#f0e1b0');
  await fields('Órbita', 'printer', 'Rodapé da peça');
  await page.getByLabel('Agente cadastrado').selectOption({ label: studio + ' (estúdio)' });
  await save();

  await page.getByRole('link', { name: 'Editar Crédito de Órbita (Gráfica)' }).click();
  const creditEdit = page.url();
  const otherTab = await context.newPage();
  await otherTab.goto(creditEdit);
  await otherTab.getByLabel('Onde a atribuição aparece').fill('Rodapé conferido');
  await otherTab.getByRole('button', { name: 'Salvar Crédito' }).press('Enter');
  await otherTab.waitForURL(/salvo=1$/);
  await page.getByLabel('Onde a atribuição aparece').fill('Nota da primeira aba');
  const creditConflict = page.waitForResponse(response => response.request().method() === 'POST' && response.status() === 409);
  await page.getByRole('button', { name: 'Salvar Crédito' }).press('Enter');
  await creditConflict;
  await page.getByRole('region', { name: 'Seu envio anterior' }).getByText('Nota da primeira aba').waitFor();
  assert.equal(await page.getByLabel('Onde a atribuição aparece').inputValue(), 'Rodapé conferido');
  await shot('07-conflito-credito');
  await page.getByRole('link', { name: 'Editar o Agente vinculado' }).click();
  await page.getByLabel('Nome de exibição').fill(revisedStudio);
  await page.getByRole('button', { name: 'Salvar Agente' }).press('Enter');
  await page.getByRole('status').getByText('Agente atualizado.').waitFor();
  await shot('08-agente-editado');

  await page.goto(EDITOR_URL);
  await page.getByRole('link', { name: `Editar design de ${second}`, exact: true }).click();
  await otherTab.goto(page.url());
  await otherTab.locator('[name=technique]').selectOption('gravura');
  await otherTab.getByRole('button', { name: 'Salvar metadados' }).press('Enter');
  await otherTab.waitForURL(/salvo=1$/);
  await page.locator('[name=technique]').selectOption('other');
  await page.locator('[name=technique_note]').fill('Nota de design da primeira aba');
  const designConflict = page.waitForResponse(response => response.request().method() === 'POST' && response.status() === 409);
  await page.getByRole('button', { name: 'Salvar metadados' }).press('Enter');
  await designConflict;
  await page.getByRole('region', { name: 'Seu envio anterior' }).getByText('Nota de design da primeira aba').waitFor();
  assert.equal(await page.locator('[name=technique]').inputValue(), 'gravura');
  await shot('09-conflito-design');
  await otherTab.close();

  console.log('Editor móvel: cadastro, Crédito A, estúdio, erro, foco, recuperação e vínculo existente passaram.');

  execFileSync(process.execPath, ['cli/src/index.ts'], { cwd, stdio: 'inherit' });
  site = spawn('pnpm', ['--filter', '@cartazes/site', 'exec', 'wrangler', 'dev', '--ip', '127.0.0.1',
    '--port', new URL(SITE_URL).port, '--persist-to', PERSIST_TO], { cwd, stdio: 'inherit' });
  let response;
  for (let attempt = 0; attempt < 60; attempt++) {
    response = await fetch(SITE_URL).catch(() => undefined);
    if (response?.ok) break;
    await setTimeout(500);
  }
  assert.ok(response?.ok);
  await page.goto(SITE_URL);
  const search = page.getByRole('searchbox');
  await search.fill('orbita grafica');
  await search.press('Enter');
  await page.waitForFunction(() => new URL(location.href).searchParams.get('q') === 'orbita grafica');
  await page.getByRole('link', { name: first, exact: false }).waitFor();
  await page.getByRole('link', { name: second, exact: false }).waitFor();
  assert.equal(await page.locator('.gallery > li').count(), 2);
  await shot('03-busca-variante');

  await page.getByRole('link', { name: first, exact: false }).press('Enter');
  const credits = page.getByRole('region', { name: 'Créditos do Cartaz' });
  await credits.getByText('A', { exact: true }).waitFor();
  assert.equal(await credits.getByRole('link', { name: 'A', exact: true }).count(), 0);
  await credits.getByText('Gráfica', { exact: true }).waitFor();
  await page.getByText('Líria de Teste', { exact: true }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Líria de Teste' }).count(), 0);
  assert.equal(await page.locator('figure img').evaluate(img => img.complete && img.naturalWidth > 0), true);
  await shot('04-filme-creditos');

  await credits.getByRole('link', { name: revisedStudio }).press('Enter');
  await page.getByRole('heading', { name: revisedStudio }).waitFor();
  const profileUrl = page.url();
  assert.equal(new URL(profileUrl).pathname, '/design/estudio-orbita-revista/');
  const canonical = await page.locator('link[rel=canonical]').getAttribute('href');
  assert.equal(canonical, profileUrl);
  const profile = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
  assert.equal(profile.mainEntity['@type'], 'Organization');
  assert.deepEqual(profile.mainEntity.alternateName, ['Órbita Gráfica']);
  const redirect = await page.request.get(profile.identifier, { maxRedirects: 0 });
  assert.equal(redirect.status(), 301);
  assert.equal(redirect.headers().location, new URL(profileUrl).pathname);
  const sitemap = await page.request.get(new URL('/sitemap.xml', SITE_URL).href);
  assert.ok((await sitemap.text()).includes(`<loc>${canonical}</loc>`));
  await page.getByRole('link', { name: first, exact: true }).waitFor();
  assert.equal(await page.locator('figure').count(), 2);
  await shot('05-pagina-agente');
  await page.getByRole('link', { name: second, exact: true }).press('Enter');
  await page.getByText('autoria não identificada', { exact: true }).waitFor();
  await shot('06-autoria-nao-identificada');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log('Site móvel: variante sem acento, grafia A, gráfica, autoria desconhecida, direção em texto, dois Filmes, sitemap, JSON-LD e link permanente passaram.');
} finally {
  site?.kill();
  await browser.close();
}
