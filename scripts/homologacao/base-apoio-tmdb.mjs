// Wikidata e TMDB na Base de apoio hospedada (17 e #38). Rode depois de enviar uma Base montada com
// `lookup build --wikidata live --tmdb-cache …`. Não grava capturas: as miniaturas são do TMDB, e a
// evidência fica só com contagens e estados em OUT/base-apoio-tmdb.json.
// Uso: EDITOR_URL=… HOMOLOG_EMAIL=… HOMOLOG_PASSWORD_FILE=… LOOKUP_GZ=… OUT=… CARTAZES_CONFIG=…
//      SITE_URL=… [PLAYWRIGHT_CORE=…] [CHROME=…] node base-apoio-tmdb.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { EDITOR_URL, SITE_URL, HOMOLOG_EMAIL, HOMOLOG_PASSWORD_FILE, LOOKUP_GZ, OUT, PLAYWRIGHT_CORE, CHROME, CARTAZES_CONFIG } = process.env;
assert.ok(EDITOR_URL && SITE_URL && HOMOLOG_EMAIL && HOMOLOG_PASSWORD_FILE && LOOKUP_GZ && OUT && CARTAZES_CONFIG);
const cwd = fileURLToPath(new URL('../../', import.meta.url));
await mkdir(OUT, { recursive: true });
const records = JSON.parse(gunzipSync(await readFile(LOOKUP_GZ)));
const mixed = records.find(row => row.title_source === 'wikidata' && row.ids.ancine && row.ids.wikidata);
const onlyWikidata = records.find(row => row.ids.wikidata && !row.ids.ancine && row.year);
const withSuggestions = records.filter(row => row.poster_suggestions.length);
assert.ok(mixed && onlyWikidata && withSuggestions.length, 'A Base não tem Wikidata e TMDB.');
const results = [];
const ok = (name, detail = '') => { results.push({ name, ok: true, detail }); console.log(`ok   ${name}${detail ? ' · ' + detail : ''}`); };

const { chromium, devices } = await import(PLAYWRIGHT_CORE ? pathToFileURL(join(PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');
const browser = await chromium.launch({ executablePath: CHROME, channel: CHROME ? undefined : 'chrome' });
try {
  const context = await browser.newContext({ ...devices['Pixel 5'], locale: 'pt-BR' });
  const page = await context.newPage();
  await page.goto(EDITOR_URL);
  await page.getByLabel('E-mail').fill(HOMOLOG_EMAIL);
  await page.getByLabel('Senha').fill((await readFile(HOMOLOG_PASSWORD_FILE, 'utf8')).trim());
  await page.waitForFunction(() => Boolean(document.querySelector('[name=cf-turnstile-response]')?.value), null, { timeout: 30_000 });
  await page.getByRole('button', { name: 'Entrar', exact: true }).press('Enter');
  await page.getByRole('heading', { name: 'Cadastrar cartaz' }).waitFor();
  const search = async query => {
    await page.locator('#lookup-query').fill(query);
    await page.locator('#lookup-query').press('Enter');
    await page.waitForFunction(() => /resultado|Nenhum|indisponível|venceu/.test(document.querySelector('#lookup-status')?.textContent ?? ''), null, { timeout: 30_000 });
    return page.locator('#lookup-results > li').evaluateAll(items => items.map(item => ({
      title: item.querySelector(':scope > a, :scope > button')?.textContent, detail: item.querySelector('.meta')?.textContent,
      suggestions: item.querySelectorAll('button[aria-label^="Usar sugestão"]').length,
    })));
  };

  const spelled = (await search(mixed.title)).find(row => row.title === mixed.title || row.title === mixed.title + ' — já no acervo');
  assert.ok(spelled, `Grafia do Wikidata ausente: ${mixed.title}`);
  assert.match(spelled.detail, /ANCINE \+ Wikidata/);
  ok('grafia do Wikidata', `“${mixed.title}” (${mixed.year}) · ${spelled.detail.split(' · ').at(-1)}`);

  const only = (await search(onlyWikidata.title)).find(row => row.title === onlyWikidata.title && row.detail.startsWith(String(onlyWikidata.year)));
  assert.ok(only, `Filme só do Wikidata ausente: ${onlyWikidata.title}`);
  assert.match(only.detail, /· Wikidata$/);
  ok('Filme só do Wikidata na busca', `“${onlyWikidata.title}” (${onlyWikidata.year}) · ${only.detail.split(' · ').at(-1)}`);

  // Cadastra o Filme só do Wikidata com imagem sintética, para a Publicação levar o QID ao sameAs do JSON-LD.
  const form = name => page.locator(`#poster-form [name=${name}]`);
  const wikidataItem = page.locator('#lookup-results > li').filter({ has: page.locator(':scope > button', { hasText: onlyWikidata.title }) })
    .filter({ hasText: String(onlyWikidata.year) }).first();
  await wikidataItem.locator(':scope > button').press('Enter');
  assert.equal(await form('title').inputValue(), onlyWikidata.title);
  const { default: sharp } = await import('../../cli/node_modules/sharp/dist/index.mjs');
  await form('image_file').setInputFiles({ name: 'wikidata-sintetico.jpg', mimeType: 'image/jpeg',
    buffer: await sharp({ create: { width: 400, height: 600, channels: 3, background: '#2d6a4f' } }).jpeg().toBuffer() });
  await form('image_source_name').fill('Digitalização sintética');
  await form('source_name').fill('Arquivo sintético');
  await form('caption').fill('Cartaz sintético de Filme só do Wikidata');
  await form('alt_text').fill('Retângulo verde sintético.');
  const wikidataAction = new URL(await page.locator('#poster-form').getAttribute('action'), page.url()).pathname;
  const [wikidataSaved] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === wikidataAction, { timeout: 60_000 }),
    page.getByRole('button', { name: 'Marcar para publicar', exact: true }).click(),
  ]);
  assert.equal(wikidataSaved.status(), 303);
  await page.goto(EDITOR_URL);
  ok('cadastro do Filme só do Wikidata', `QID ${onlyWikidata.ids.wikidata} com imagem sintética`);

  // Primeiro Filme com sugestões que ainda não está no acervo.
  let target;
  let found;
  for (const row of withSuggestions) {
    found = (await search(row.title)).find(item => item.title === row.title && item.suggestions);
    if (found) { target = row; break; }
  }
  assert.ok(target, 'Nenhum Filme com sugestões do TMDB fora do acervo.');
  assert.equal(found.suggestions, target.poster_suggestions.length);
  assert.equal(await page.locator('#tmdb-credit').isVisible(), true);
  const credit = await page.locator('#tmdb-credit').innerText();
  assert.match(credit, /TMDB/);
  assert.match(await page.locator('#lookup-status').textContent(), /Sugestões do TMDB\. Procure a mesma peça na fonte original primeiro\./);
  const item = page.locator('#lookup-results > li').filter({ has: page.locator(':scope > button', { hasText: new RegExp(`^${target.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).first();
  await item.locator('img').first().evaluate(image => image.complete ? null : new Promise(resolve => { image.onload = image.onerror = resolve; }));
  const loaded = await item.locator('img').evaluateAll(images => images.filter(image => image.naturalWidth > 0).length);
  ok('sugestões do TMDB com o token real', `${found.suggestions} sugestões, ${loaded} miniaturas carregadas; atribuição visível`);

  await item.getByRole('button', { name: /^Usar sugestão 1 do TMDB/ }).press('Enter');
  const status = await page.locator('#lookup-status').textContent();
  assert.match(status, /Fonte preenchida com o TMDB como alternativa\./);
  assert.equal(await form('source_name').inputValue(), 'TMDB (The Movie Database)');
  assert.equal(await form('source_url').inputValue(), `https://www.themoviedb.org/movie/${target.ids.tmdb}/images/posters`);
  assert.match(await form('image_url').inputValue(), /^https:\/\/image\.tmdb\.org\//);
  assert.equal(await page.locator('#poster-test').isChecked(), true);
  ok('Fonte preenchida como fallback (#38)', 'Fonte “TMDB (The Movie Database)”, URL da página de pôsteres, Cartaz de teste marcado');

  await form('caption').fill('Cartaz sintético a partir de sugestão do TMDB');
  await form('alt_text').fill('Descrição sintética da peça.');
  const saved = page.waitForResponse(response => response.request().method() === 'POST' && response.status() === 303);
  await page.getByRole('button', { name: 'Marcar para publicar', exact: true }).press('Enter');
  await saved;

  let log = '';
  try {
    log = execFileSync(process.execPath, ['cli/src/index.ts'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    log = `${error.stdout ?? ''}${error.stderr ?? ''}`;
  }
  assert.match(log, /A origem registrada requer revisão antes da publicação/);
  const status2 = execFileSync(process.execPath, ['cli/src/index.ts', 'status'], { cwd, encoding: 'utf8' });
  const index = await (await fetch(new URL('/gallery-index.json', SITE_URL))).json();
  assert.ok(!index.some(entry => entry[1] === target.title.toLowerCase() || entry[1].startsWith(target.title.toLowerCase().slice(0, 12))),
    'O Filme da Reprodução tmdb apareceu na galeria.');
  ok('Publicação bloqueada para Reprodução tmdb (ADR-0004)', `CLI recusou a imagem; ${status2.trim().split('\n').at(-1)}`);
  const slug = execFileSync('sqlite3', [join(cwd, 'data/archive.sqlite'),
    `SELECT f.slug FROM films f JOIN external_ids e ON e.film_id = f.id WHERE e.source = 'wikidata' AND e.external_id = '${onlyWikidata.ids.wikidata}'`], { encoding: 'utf8' }).trim();
  assert.ok(slug, 'Filme do Wikidata fora do export');
  const html = await (await fetch(new URL(`/filmes/${slug}/`, SITE_URL))).text();
  assert.ok(html.includes(`https://www.wikidata.org/entity/${onlyWikidata.ids.wikidata}`) || html.includes(`https://www.wikidata.org/wiki/${onlyWikidata.ids.wikidata}`), 'sem sameAs do Wikidata');
  ok('Filme só do Wikidata publicado com sameAs', `/filmes/${slug}/`);
} catch (error) {
  console.log(`FAIL ${error.message}`);
  process.exitCode = 1;
} finally {
  await writeFile(join(OUT, 'base-apoio-tmdb.json'), JSON.stringify(results, null, 2) + '\n');
  await browser.close();
}
