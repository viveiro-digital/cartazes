// Prepara no editor o material de teste que o `cartazes launch` deve remover: um Agente exclusivo de um
// Cartaz de teste e uma Coleção de teste publicada. Os Cartazes já devem estar marcados com test-flag.
// Uso: EDITOR_URL=… HOMOLOG_EMAIL=… HOMOLOG_PASSWORD_FILE=… OUT=… node lancamento.mjs "<Filme de teste 1>" "<Filme de teste 2>"
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { EDITOR_URL, HOMOLOG_EMAIL, HOMOLOG_PASSWORD_FILE, OUT, PLAYWRIGHT_CORE, CHROME } = process.env;
const films = process.argv.slice(2);
assert.ok(EDITOR_URL && HOMOLOG_EMAIL && HOMOLOG_PASSWORD_FILE && OUT && films.length === 2);
const testAgent = 'Agente Sintético de Teste';
const testCollection = 'Coleção Sintética de Teste';
const editor = new URL(EDITOR_URL).origin;
const { chromium } = await import(PLAYWRIGHT_CORE ? pathToFileURL(join(PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');
const browser = await chromium.launch({ executablePath: CHROME, channel: CHROME ? undefined : 'chrome' });
try {
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 1000 }, locale: 'pt-BR' })).newPage();
  await page.goto(editor + '/');
  await page.getByLabel('E-mail').fill(HOMOLOG_EMAIL);
  await page.getByLabel('Senha').fill((await readFile(HOMOLOG_PASSWORD_FILE, 'utf8')).trim());
  await page.waitForFunction(() => Boolean(document.querySelector('[name=cf-turnstile-response]')?.value), {}, { timeout: 30_000 });
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.waitForURL(editor + '/');

  await page.getByRole('link', { name: `Créditos de ${films[0]}`, exact: true }).first().click();
  await page.getByLabel('Nome como registrado na fonte').fill(testAgent);
  await page.getByLabel('Papel').selectOption('design');
  await page.getByLabel('Grau de certeza').selectOption('recorded');
  await page.getByLabel('Onde a atribuição aparece').fill('Rodapé sintético');
  await page.getByLabel('Tipo de novo Agente').selectOption('studio');
  await page.getByLabel('Nome de exibição de novo Agente').fill(testAgent);
  await page.getByRole('button', { name: 'Salvar Crédito' }).press('Enter');
  await page.waitForURL(/\/creditos\/.*\?salvo=1$/);
  console.log(`ok   Agente exclusivo de Cartaz de teste · ${testAgent}`);

  await page.goto(editor + '/colecoes/nova');
  await page.getByLabel('Título da Coleção (obrigatório)').fill(testCollection);
  await page.getByLabel('Texto curto (obrigatório)').fill('Coleção sintética que o lançamento deve remover.');
  await page.getByLabel('Coleção de teste').check();
  for (const film of films) {
    const option = await page.getByLabel('Escolher Cartaz publicado').locator('option', { hasText: film }).first().textContent();
    await page.getByLabel('Escolher Cartaz publicado').selectOption({ label: option });
    await page.getByRole('button', { name: 'Adicionar' }).click();
    await page.locator('.collection-posters strong', { hasText: film }).waitFor();
  }
  await page.getByRole('button', { name: 'Marcar Coleção para publicar' }).last().click();
  await page.waitForURL(/\/colecoes\/[0-9A-HJKMNP-TV-Z]{26}\?salvo=1$/);
  await page.screenshot({ path: join(OUT, '70-colecao-de-teste.png'), fullPage: true });
  console.log(`ok   Coleção de teste marcada para publicar · ${testCollection}`);
} catch (error) {
  console.log(`FAIL preparar lançamento · ${error.message.split('\n')[0]}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
