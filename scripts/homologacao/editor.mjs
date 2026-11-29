// Roteiro do editor hospedado: login, busca na Base de apoio, cadastros e design.
// Variáveis: EDITOR_URL, HOMOLOG_EMAIL, HOMOLOG_PASSWORD_FILE, FIXTURES, OUT,
// LINK_IMAGE_URL (HTTPS público de uma imagem sintética), FILLERS (padrão 12),
// PLAYWRIGHT_CORE (caminho do pacote playwright-core) e CHROME (executável).
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const env = name => {
  const value = process.env[name];
  if (!value) throw new Error(`Defina ${name}.`);
  return value;
};
const editor = new URL(env('EDITOR_URL')).origin;
const out = env('OUT');
const fixtures = env('FIXTURES');
const fillers = Number(process.env.FILLERS ?? 12);
const playwright = process.env.PLAYWRIGHT_CORE ? pathToFileURL(join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core';
const { chromium } = await import(playwright);

const results = [];
async function step(name, run) {
  const started = Date.now();
  try {
    const detail = await run();
    results.push({ step: name, ok: true, ms: Date.now() - started, detail });
    console.log(`ok   ${name}${detail ? ` · ${detail}` : ''}`);
  } catch (error) {
    results.push({ step: name, ok: false, ms: Date.now() - started, error: error.message.split('\n')[0] });
    console.log(`FAIL ${name} · ${error.message.split('\n')[0]}`);
    await page.screenshot({ path: join(out, `falha-${name.replace(/\W+/g, '-')}.png`), fullPage: true }).catch(() => {});
  }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
const context = await browser.newContext({ viewport: { width: 1360, height: 1000 }, locale: 'pt-BR' });
const page = await context.newPage();
const shot = name => page.screenshot({ path: join(out, name), fullPage: true });

async function search(query) {
  await page.locator('#lookup-query').fill(query);
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  await page.waitForFunction(() => /resultado|Nenhum|indisponível/.test(document.querySelector('#lookup-status')?.textContent ?? ''), {}, { timeout: 30_000 });
  return page.locator('#lookup-results li').evaluateAll(items => items.map(item => ({
    title: item.querySelector('a, button')?.textContent ?? '',
    detail: item.querySelector('.meta')?.textContent ?? '',
    href: item.querySelector('a')?.getAttribute('href') ?? null,
  })));
}

async function fillPublic(caption, alt, source = 'Fixture sintética da homologação') {
  await page.locator('[name=source_name]').fill(source);
  await page.locator('[name=caption]').fill(caption);
  await page.locator('[name=alt_text]').fill(alt);
}

async function submitFile(file) {
  await page.locator('[name=image_file]').setInputFiles(file);
  await page.locator('[name=image_source_name]').fill('Arquivo sintético');
  const put = page.waitForResponse(r => r.request().method() === 'PUT' && new URL(r.url()).hostname.endsWith('.r2.cloudflarestorage.com'), { timeout: 60_000 });
  await page.getByRole('button', { name: /Marcar para publicar|Salvar rascunho/ }).click();
  const response = await put;
  assert.equal(response.status(), 200, 'PUT direto no R2');
  assert.equal(response.headers()['access-control-allow-origin'], editor, 'CORS da origem do editor');
  await page.waitForURL(/\?salvo=/, { timeout: 60_000 });
  return 'PUT R2 200 com CORS da origem do editor';
}

try {
  await step('login com Turnstile de teste', async () => {
    const response = await page.goto(editor + '/');
    assert.equal(response.headers()['x-robots-tag'], 'noindex');
    await page.getByLabel('E-mail').fill(env('HOMOLOG_EMAIL'));
    await page.getByLabel('Senha').fill((await readFile(env('HOMOLOG_PASSWORD_FILE'), 'utf8')).trim());
    await page.waitForFunction(() => Boolean(document.querySelector('[name=cf-turnstile-response]')?.value), {}, { timeout: 30_000 });
    const login = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/entrar');
    await page.getByRole('button', { name: 'Entrar' }).click();
    assert.equal((await login).status(), 303);
    await page.waitForURL(editor + '/');
    await shot('01-editor-vazio.png');
    return 'POST /entrar 303';
  });

  await step('busca macunaima', async () => {
    const rows = await search('macunaima');
    const index = rows.findIndex(row => row.title === 'Macunaíma' && /1969/.test(row.detail));
    const documentary = rows.findIndex(row => row.title.startsWith('Macunaíma') && /2020/.test(row.detail));
    assert.ok(index >= 0 && index < 3, `Macunaíma (1969) entre os 3 primeiros: ${JSON.stringify(rows.slice(0, 3))}`);
    assert.match(rows[index].detail, /108 min/);
    assert.ok(documentary === -1 || documentary > index, 'acima do documentário de 2020');
    await shot('02-busca-macunaima.png');
    return `posição ${index + 1}; ${rows[index].detail}`;
  });

  await step('busca pixote e erro de digitação', async () => {
    const exact = await search('pixote');
    const index = exact.findIndex(row => row.title === 'Pixote, a Lei do Mais Fraco');
    assert.ok(index >= 0 && index < 3, `Pixote (1980) entre os 3 primeiros: ${JSON.stringify(exact.slice(0, 3))}`);
    const typo = await search('pixotte a lei do mais fraco');
    assert.ok(typo.some(row => row.title === 'Pixote, a Lei do Mais Fraco'), 'erro de digitação ainda acha o filme');
    await shot('03-busca-pixote-erro.png');
    return `"pixote" posição ${index + 1}; "pixotte a lei do mais fraco" achou`;
  });

  await step('CIDADE; CAMPO igual a cidade campo', async () => {
    const upper = await search('CIDADE; CAMPO');
    const lower = await search('cidade campo');
    assert.ok(upper.length > 0);
    assert.deepEqual(upper.map(row => row.title + row.detail), lower.map(row => row.title + row.detail));
    assert.ok(upper.some(row => row.title === 'Cidade, Campo'));
    await shot('04-busca-cidade-campo.png');
    return `${upper.length} resultados idênticos`;
  });

  await step('cadastro com upload, EXIF/GPS e design outro + nota', async () => {
    await page.goto(editor + '/');
    const rows = await search('macunaima');
    await page.locator('#lookup-results li button', { hasText: /^Macunaíma$/ }).first().click();
    assert.equal(await page.locator('[name=title]').inputValue(), 'Macunaíma');
    assert.equal(await page.locator('[name=year]').inputValue(), '1969');
    assert.equal(await page.locator('[name=directors]').inputValue(), 'Joaquim Pedro de Andrade');
    await fillPublic('Cartaz sintético de Macunaíma para a homologação hospedada.', 'Círculo laranja sobre fundo azul e faixa clara.');
    await page.locator('details.design summary').click();
    await page.locator('select[name=title_lettering]').selectOption('mao');
    await page.locator('select[name=title_type_class]').selectOption('other');
    await page.locator('[name=title_type_class_note]').fill('Nota sintética: letra condensada fora do vocabulário.');
    const result = await submitFile(join(fixtures, 'upload-exif-gps.jpg'));
    await shot('05-cadastro-upload.png');
    return `${rows.length} resultados; ${result}`;
  });

  await step('cadastro com link', async () => {
    await page.goto(editor + '/');
    await search('pixotte a lei do mais fraco');
    await page.locator('#lookup-results li button', { hasText: 'Pixote, a Lei do Mais Fraco' }).first().click();
    await fillPublic('Cartaz sintético de Pixote cadastrado por link.', 'Triângulo amarelo sobre fundo verde-escuro.');
    await page.locator('[name=image_url]').fill(env('LINK_IMAGE_URL'));
    let put = false;
    page.on('request', request => { if (request.method() === 'PUT') put = true; });
    await page.getByRole('button', { name: /Marcar para publicar/ }).click();
    await page.waitForURL(/\?salvo=1/);
    assert.equal(put, false, 'o cadastro por link não emite PUT');
    await shot('06-cadastro-link.png');
    return 'sem PUT; salvo na fila';
  });

  await step('filme já no acervo abre a ficha com CPB', async () => {
    await page.goto(editor + '/');
    const rows = await search('macunaima');
    const existing = rows.find(row => row.title === 'Macunaíma — já no acervo');
    assert.ok(existing?.href, 'resultado marcado como já no acervo');
    await page.goto(editor + existing.href);
    assert.equal(await page.locator('h1').innerText(), 'Macunaíma');
    assert.equal(await page.locator('code').innerText(), 'B0300003200000');
    await shot('07-ficha-existente.png');
    return 'CPB B0300003200000 na ficha do editor';
  });

  await step(`cadastro de ${fillers} Cartazes de preenchimento`, async () => {
    for (let index = 1; index <= fillers; index++) {
      const number = String(index).padStart(2, '0');
      await page.goto(editor + '/');
      await page.locator('#lookup-manual').click();
      await page.locator('[name=title]').fill(`Filme Sintético ${number}`);
      await page.locator('[name=year]').fill(String(2000 + index));
      await page.locator('[name=directors]').fill('Direção Sintética');
      await fillPublic(`Cartaz sintético ${number} para paginar a galeria.`, `Retângulo colorido número ${number} sobre fundo claro.`);
      await submitFile(join(fixtures, `preenchimento-${number}.jpg`));
    }
    await shot('08-fila.png');
    return `${fillers} enviados`;
  });

  await step('notas de design listam o outro + nota', async () => {
    await page.goto(editor + '/notas-de-design');
    assert.match(await page.locator('main').innerText(), /letra condensada fora do vocabulário/);
    await shot('09-notas-de-design.png');
  });
} finally {
  await writeFile(join(out, 'editor.json'), JSON.stringify(results, null, 2));
  await browser.close();
}
if (results.some(result => !result.ok)) process.exitCode = 1;
