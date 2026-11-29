// Curadoria no editor hospedado, depois da primeira Publicação do roteiro.
// Uso: node scripts/homologacao/curadoria.mjs colecao|retirada|despublicar|republicar
//   colecao  · Créditos com Agente (Macunaíma), gráfica sem Agente (Pixote), direitos de Macunaíma
//              e uma Coleção com quatro Cartazes, criada, reordenada e marcada para publicar.
//   retirada · Retirada de RETIRAR_TITULO: exclusão da Matriz recusada sem confirmação,
//              solicitada com confirmação e cancelada; o Cartaz continua retirado.
//   despublicar · marca a Coleção publicada para despublicar e cria outra Coleção que é
//              despublicada antes de qualquer Publicação.
//   republicar · marca a Coleção despublicada para republicar.
// Variáveis: EDITOR_URL, HOMOLOG_EMAIL, HOMOLOG_PASSWORD_FILE, OUT, PLAYWRIGHT_CORE e CHROME.
// Opcionais: RETIRAR_TITULO (padrão “Filme Sintético 02”). Nomes e textos são sintéticos.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { curadoria } from './curadoria-dados.mjs';

const env = name => {
  const value = process.env[name];
  if (!value) throw new Error(`Defina ${name}.`);
  return value;
};
const mode = process.argv[2];
if (!['colecao', 'retirada', 'despublicar', 'republicar'].includes(mode)) {
  throw new Error('Uso: curadoria.mjs colecao|retirada|despublicar|republicar');
}
const editor = new URL(env('EDITOR_URL')).origin;
const out = env('OUT');
const playwright = process.env.PLAYWRIGHT_CORE ? pathToFileURL(join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core';
const { chromium, devices } = await import(playwright);

const withdrawTitle = process.env.RETIRAR_TITULO ?? 'Filme Sintético 02';

const results = [];
let page;
// A primeira linha das asserções do Node não traz os valores comparados.
const summary = error => error.message.split('\n').filter(line => line.trim()).slice(0, 4).join(' ').replace(/\s+/g, ' ');
async function step(name, run) {
  try {
    const detail = await run();
    results.push({ step: name, ok: true, detail });
    console.log(`ok   ${name}${detail ? ` · ${detail}` : ''}`);
  } catch (error) {
    results.push({ step: name, ok: false, error: summary(error) });
    console.log(`FAIL ${name} · ${summary(error)}`);
    await page?.screenshot({ path: join(out, `falha-curadoria-${name.replace(/\W+/g, '-')}.png`), fullPage: true }).catch(() => {});
  }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
const shot = name => page.screenshot({ path: join(out, name), fullPage: true });

async function login(context) {
  page = await context.newPage();
  await page.goto(editor + '/');
  await page.getByLabel('E-mail').fill(env('HOMOLOG_EMAIL'));
  await page.getByLabel('Senha').fill((await readFile(env('HOMOLOG_PASSWORD_FILE'), 'utf8')).trim());
  await page.waitForFunction(() => Boolean(document.querySelector('[name=cf-turnstile-response]')?.value), {}, { timeout: 30_000 });
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.waitForURL(editor + '/');
}

async function posterLink(prefix, title) {
  await page.goto(editor + '/');
  const link = page.getByRole('link', { name: `${prefix} ${title}`, exact: true }).first();
  return new URL(await link.getAttribute('href'), editor).href;
}

async function saveCredit() {
  await page.getByRole('button', { name: 'Salvar Crédito' }).press('Enter');
  await page.waitForURL(/\/creditos\/.*\?salvo=1$/);
  await page.getByRole('status').getByText('Créditos atualizados.').waitFor();
}

try {
  if (mode === 'colecao') {
    const context = await browser.newContext({ viewport: { width: 1360, height: 1000 }, locale: 'pt-BR' });
    await login(context);

    await step('Crédito de design com Agente novo', async () => {
      await page.goto(await posterLink('Créditos de', 'Macunaíma'));
      await page.getByLabel('Nome como registrado na fonte').fill(curadoria.recorded);
      await page.getByLabel('Papel').selectOption('design');
      await page.getByLabel('Grau de certeza').selectOption('signature_visible');
      await page.getByLabel('Onde a atribuição aparece').fill('Assinatura sintética no canto inferior');
      await page.getByLabel('Tipo de novo Agente').selectOption('studio');
      await page.getByLabel('Nome de exibição de novo Agente').fill(curadoria.agent);
      await page.getByLabel('Variantes de grafia de novo Agente').fill(curadoria.agentVariant);
      await saveCredit();
      await shot('20-credito-agente.png');
      return curadoria.agent;
    });

    await step('Crédito de gráfica sem Agente', async () => {
      await page.goto(await posterLink('Créditos de', 'Pixote, a Lei do Mais Fraco'));
      await page.getByLabel('Nome como registrado na fonte').fill(curadoria.printer);
      await page.getByLabel('Papel').selectOption('printer');
      await page.getByLabel('Grau de certeza').selectOption('recorded');
      await page.getByLabel('Onde a atribuição aparece').fill('Rodapé sintético');
      await saveCredit();
      return 'Pixote fica com autoria não identificada';
    });

    await step('direitos visíveis de Macunaíma', async () => {
      await page.goto(await posterLink('Direitos e retirada de', 'Macunaíma'));
      await page.getByLabel('Declaração de direitos').selectOption(curadoria.rights.statement);
      await page.getByLabel('Detentor dos direitos').fill(curadoria.rights.holder);
      await page.getByLabel('Crédito da Reprodução').fill(curadoria.rights.credit);
      await page.getByRole('button', { name: 'Salvar direitos' }).click();
      await page.waitForURL(/\/direitos\/.*\?salvo=1$/);
      assert.equal(await page.getByLabel('Detentor dos direitos').inputValue(), curadoria.rights.holder);
      await shot('21-direitos.png');
      return curadoria.rights.statement;
    });

    await step('Coleção: criar, reordenar e marcar para publicar', async () => {
      await page.goto(editor + '/colecoes');
      await page.getByRole('link', { name: 'Criar Coleção' }).click();
      await page.getByLabel('Título da Coleção (obrigatório)').fill(curadoria.collection.title);
      await page.getByLabel('Texto curto (obrigatório)').fill(curadoria.collection.description);
      for (const label of [...curadoria.order.slice(1), curadoria.order[0]]) {
        await page.getByLabel('Escolher Cartaz publicado').selectOption({ label });
        await page.getByRole('button', { name: 'Adicionar' }).click();
        await page.locator('.collection-posters strong', { hasText: label }).waitFor();
      }
      // Macunaíma entra por último e sobe até o topo pelo teclado.
      for (let move = 0; move < 3; move++) {
        const item = page.locator('.collection-posters > li', { has: page.locator('strong', { hasText: 'Macunaíma (1969)' }) });
        await item.getByRole('button', { name: 'Subir' }).press('Enter');
        await page.waitForLoadState();
      }
      assert.deepEqual(await page.locator('.collection-posters strong').allInnerTexts(), curadoria.order);
      assert.equal(await page.getByLabel('Título da Coleção (obrigatório)').inputValue(), curadoria.collection.title, 'título preservado');
      await shot('22-colecao-ordem.png');
      await page.getByRole('button', { name: 'Marcar Coleção para publicar' }).last().click();
      await page.waitForURL(/\/colecoes\/[0-9A-HJKMNP-TV-Z]{26}\?salvo=1$/);
      await page.getByRole('status').getByText('Coleção marcada para a próxima Publicação.').waitFor();
      await page.goto(editor + '/colecoes');
      await page.getByText('Aguardando Publicação').waitFor();
      await shot('23-colecoes.png');
      return curadoria.order.join(' → ');
    });
  } else if (mode === 'despublicar' || mode === 'republicar') {
    const context = await browser.newContext({ ...devices['Pixel 5'], locale: 'pt-BR' });
    await login(context);
    const open = async title => {
      await page.goto(editor + '/colecoes');
      await page.getByRole('link', { name: title, exact: true }).click();
      await page.waitForURL(/\/colecoes\/[0-9A-HJKMNP-TV-Z]{26}$/);
    };
    const toggle = async (label, feedback) => {
      await page.getByRole('button', { name: label }).press('Enter');
      await page.waitForURL(/\?(despublicada|republicada)=1$/);
      await page.getByRole('status').getByText(feedback).waitFor();
      await page.getByText('Aguardando Publicação.').waitFor();
    };
    if (mode === 'despublicar') {
      await step('despublicar Coleção publicada', async () => {
        await open(curadoria.collection.title);
        await page.getByText('Coleção publicada.').waitFor();
        await toggle('Despublicar Coleção', 'Despublicação marcada para a próxima Publicação.');
        await page.getByRole('button', { name: 'Republicar Coleção' }).waitFor();
        await shot('50-colecao-despublicar.png');
        return curadoria.collection.title;
      });

      await step('Coleção despublicada antes da primeira Publicação', async () => {
        await page.goto(editor + '/colecoes/nova');
        await page.getByLabel('Título da Coleção (obrigatório)').fill(curadoria.neverPublished.title);
        await page.getByLabel('Texto curto (obrigatório)').fill(curadoria.neverPublished.description);
        await page.getByLabel('Coleção de teste').check();
        await page.getByLabel('Escolher Cartaz publicado').selectOption({ label: curadoria.order[1] });
        await page.getByRole('button', { name: 'Adicionar' }).click();
        await page.locator('.collection-posters strong', { hasText: curadoria.order[1] }).waitFor();
        await page.getByRole('button', { name: 'Marcar Coleção para publicar' }).last().click();
        await page.waitForURL(/\?salvo=1$/);
        await toggle('Despublicar Coleção', 'Despublicação marcada para a próxima Publicação.');
        await page.goto(editor + '/colecoes');
        const item = page.locator('li', { has: page.getByRole('link', { name: curadoria.neverPublished.title, exact: true }) });
        await item.last().getByText('De teste').waitFor();
        await shot('51-colecoes-despublicadas.png');
        return curadoria.neverPublished.title;
      });
    } else {
      await step('republicar Coleção', async () => {
        await open(curadoria.collection.title);
        await page.getByText('Coleção despublicada.').waitFor();
        await toggle('Republicar Coleção', 'Republicação marcada para a próxima Publicação.');
        await page.getByRole('button', { name: 'Despublicar Coleção' }).waitFor();
        await shot('53-colecao-republicar.png');
        return curadoria.collection.title;
      });
    }
  } else {
    const context = await browser.newContext({ ...devices['Pixel 5'], locale: 'pt-BR' });
    await login(context);
    const path = await posterLink('Direitos e retirada de', withdrawTitle);

    await step('exclusão da Matriz exige confirmação', async () => {
      await page.goto(path);
      await page.getByLabel('Motivo da retirada (privado, opcional)').fill('Motivo sintético da homologação');
      await page.getByLabel(/Apagar também a Matriz/).check();
      const refused = page.waitForResponse(response => response.request().method() === 'POST' && response.status() === 422);
      await page.getByRole('button', { name: 'Retirar Cartaz' }).press('Enter');
      await refused;
      await page.getByRole('alert').getByText('Marque a confirmação para solicitar a exclusão permanente da Matriz.').waitFor();
      assert.equal(await page.getByLabel('Motivo da retirada (privado, opcional)').inputValue(), 'Motivo sintético da homologação');
      await shot('24-retirada-sem-confirmacao.png');
      return 'HTTP 422, motivo preservado';
    });

    await step('retirada com exclusão confirmada', async () => {
      await page.getByLabel(/Apagar também a Matriz/).check();
      await page.getByLabel('Confirmo a exclusão permanente da Matriz').check();
      await page.getByRole('button', { name: 'Retirar Cartaz' }).press('Enter');
      await page.waitForURL(/\?salvo=1$/);
      await page.getByText('Exclusão da Matriz solicitada para a próxima Publicação.').waitFor();
      await page.getByText(/^Retirada registrada em /).waitFor();
      await shot('25-retirada-exclusao-solicitada.png');
    });

    await step('cancelamento da exclusão da Matriz', async () => {
      await page.getByRole('button', { name: 'Cancelar exclusão da Matriz' }).press('Enter');
      await page.waitForURL(/\?salvo=1$/);
      assert.equal(await page.getByText('Exclusão da Matriz solicitada para a próxima Publicação.').count(), 0);
      assert.equal(await page.getByLabel(/Apagar também a Matriz/).isChecked(), false);
      await page.getByText(/^Retirada registrada em /).waitFor();
      await page.getByRole('button', { name: 'Atualizar retirada' }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'sem rolagem horizontal');
      await shot('26-retirada-exclusao-cancelada.png');
      return 'Cartaz segue retirado, Matriz preservada';
    });
  }
} finally {
  await writeFile(join(out, `curadoria-${mode}.json`), JSON.stringify(results, null, 2));
  await browser.close();
}
if (results.some(result => !result.ok)) process.exitCode = 1;
