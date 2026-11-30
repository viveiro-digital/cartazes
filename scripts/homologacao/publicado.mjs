// Site publicado depois da curadoria (curadoria.mjs) e de uma nova Publicação.
// Uso: node scripts/homologacao/publicado.mjs colecao|retirada|despublicada|republicada
//   colecao  · Coleção (ordem, assinatura, /id/, nenhum nome de pessoa), direitos visíveis, Créditos e
//              página do Agente, galeria (busca, cor, corte 0,10, JSON só no primeiro uso), Paleta e receita A.
//   retirada · aviso HTTP 200 com noindex, Derivados 404 e o Cartaz fora da galeria, da busca,
//              das Coleções, do sitemap e do export.
// Variáveis: SITE_URL, OUT, ARCHIVE_SQLITE (export atual), EXPORT_DIR (pasta data/ do checkout),
// PLAYWRIGHT_CORE e CHROME. Em retirada: ARCHIVE_ANTES (cópia do export anterior à Retirada)
// e RETIRAR_TITULO (padrão “Filme Sintético 02”).
//   despublicada · a Coleção sai da listagem, do sitemap, das fichas e do export; página e /id/ dão o aviso
//              HTTP 200 com noindex e a data da Publicação; a Coleção nunca publicada não deixa rastro.
//   republicada · a Coleção volta inteira e o aviso some.
// Em despublicada e republicada: ARCHIVE_ANTES (export com a Coleção ainda publicada), DIAS_PUBLICACAO
// (datas UTC aceitas para o aviso, separadas por vírgula) e, opcional, NUNCA_PUBLICADA_ID (public_id no D1).
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { curadoria } from './curadoria-dados.mjs';
import { colorScore, createGallerySearch, toOKLab } from '../../site/src/lib/gallery-search.ts';
import { responsiveWidths, shareDimensions, zoomWidth } from '../../packages/publication/src/index.ts';
import colorConfig from '../../config/color.json' with { type: 'json' };
import siteConfig from '../../config/site.json' with { type: 'json' };
import vocabularies from '../../config/vocabularies.json' with { type: 'json' };

const env = name => {
  const value = process.env[name];
  if (!value) throw new Error(`Defina ${name}.`);
  return value;
};
const mode = process.argv[2];
const modes = ['colecao', 'retirada', 'despublicada', 'republicada'];
if (!modes.includes(mode)) throw new Error(`Uso: publicado.mjs ${modes.join('|')}`);
const site = new URL(env('SITE_URL')).origin;
const out = env('OUT');
const exportDir = env('EXPORT_DIR');
const playwright = process.env.PLAYWRIGHT_CORE ? pathToFileURL(join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core';
const { chromium, devices } = await import(playwright);
const db = new DatabaseSync(env('ARCHIVE_SQLITE'), { readOnly: true });
const withdrawTitle = process.env.RETIRAR_TITULO ?? 'Filme Sintético 02';

const results = [];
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
  }
}
const get = (path, init = {}) => fetch(new URL(path, site), { redirect: 'manual', ...init });
const film = title => db.prepare(`SELECT f.*, p.id AS poster_id, r.derivatives, r.color FROM films f
  JOIN posters p ON p.film_id = f.id AND p.is_primary = 1
  JOIN reproductions r ON r.poster_id = p.id AND r.is_displayed = 1 WHERE f.title = ?`).get(title);
async function permanent(publicId, path) {
  const response = await get(`/id/${publicId}/`);
  assert.equal(response.status, 301, `/id/${publicId}/`);
  assert.equal(new URL(response.headers.get('location'), site).pathname, path);
  assert.equal(response.headers.get('x-robots-tag'), 'noindex');
}
async function jsonLd(page) {
  return JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
}

const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
const desktop = await browser.newContext({ viewport: { width: 1360, height: 1000 }, locale: 'pt-BR' });
const page = await desktop.newPage();
const shot = (name, target = page) => target.screenshot({ path: join(out, name), fullPage: true });

try {
  if (mode === 'colecao') {
    const collection = db.prepare('SELECT * FROM collections WHERE title = ?').get(curadoria.collection.title);
    const collectionPath = `/colecoes/${collection?.slug}/`;
    const titles = curadoria.order.map(label => label.replace(/ \(\d{4}\)$/, ''));

    await step('Coleção: ordem, assinatura e nenhum nome de pessoa', async () => {
      assert.ok(collection, 'Coleção no export');
      const response = await page.goto(site + collectionPath);
      assert.equal(response.status(), 200);
      assert.equal(await page.locator('h1').innerText(), curadoria.collection.title);
      assert.deepEqual(await page.locator('.collection figcaption > a').allInnerTexts(), titles);
      await page.getByText(siteConfig.collectionSignature, { exact: true }).waitFor();
      const data = await jsonLd(page);
      assert.equal(data['@type'], 'CollectionPage');
      for (const key of ['author', 'creator', 'editor', 'contributor', 'publisher', 'accountablePerson']) {
        assert.equal(data[key], undefined, `JSON-LD sem ${key}`);
      }
      assert.doesNotMatch(JSON.stringify(data), /"Person"/);
      // Nomes de pessoas conhecidos pelo Acervo: direção, Agentes e grafias registradas.
      const people = new Set([
        ...db.prepare('SELECT directors FROM films').all().flatMap(row => JSON.parse(row.directors ?? '[]')),
        ...db.prepare('SELECT name, name_variants FROM agents').all().flatMap(row => [row.name, ...JSON.parse(row.name_variants ?? '[]')]),
        ...db.prepare('SELECT name_as_recorded FROM credits').all().map(row => row.name_as_recorded),
      ].filter(name => name && name.length > 3));
      const text = await page.locator('body').innerText();
      const found = [...people].filter(name => text.includes(name));
      assert.deepEqual(found, [], 'nenhum nome de pessoa na Coleção');
      assert.doesNotMatch(text, /@/, 'nenhum e-mail na Coleção');
      assert.equal(await page.locator('meta[name=robots]').getAttribute('content'), 'noindex');
      await shot('30-colecao.png');
      const mobile = await browser.newContext({ ...devices['Pixel 5'], locale: 'pt-BR' });
      const phone = await mobile.newPage();
      await phone.goto(site + collectionPath);
      assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'sem rolagem horizontal');
      await shot('31-colecao-celular.png', phone);
      await mobile.close();
      return `${titles.length} Cartazes; ${people.size} nomes conferidos`;
    });

    await step('Coleção: /id/ 301, sitemap e vínculo na ficha', async () => {
      await permanent(collection.public_id, collectionPath);
      const sitemap = await (await get('/sitemap.xml')).text();
      assert.ok(sitemap.includes(`<loc>${site}${collectionPath}</loc>`), 'Coleção no sitemap');
      const listing = await get('/colecoes/');
      assert.equal(listing.status, 200);
      assert.ok((await listing.text()).includes(`href="${collectionPath}"`), 'Coleção na listagem /colecoes/');
      await page.goto(`${site}/filmes/${film('Macunaíma').slug}/`);
      const link = page.getByRole('region', { name: 'Coleções' }).getByRole('link', { name: curadoria.collection.title });
      assert.equal(await link.getAttribute('href'), collectionPath);
      return `/id/${collection.public_id}/ → ${collectionPath}`;
    });

    await step('direitos visíveis antes da imagem', async () => {
      const macunaima = film('Macunaíma');
      await page.goto(`${site}/filmes/${macunaima.slug}/`);
      const rights = page.locator('.rights');
      const text = await rights.innerText();
      assert.ok(text.includes(vocabularies.rights_statements.labels[curadoria.rights.statement]), 'rótulo da declaração');
      assert.ok(text.includes(curadoria.rights.holder) && text.includes(curadoria.rights.credit));
      assert.equal(await rights.getByRole('link', { name: 'Pedir correção ou retirada' }).getAttribute('href'), '/sobre/#correcao-ou-retirada');
      assert.match(await rights.locator('dd a').getAttribute('href'), new RegExp(`^https://rightsstatements\\.org/.*${curadoria.rights.statement}/`));
      assert.ok(await page.evaluate(() => Boolean(document.querySelector('.rights')
        .compareDocumentPosition(document.querySelector('figure')) & Node.DOCUMENT_POSITION_FOLLOWING)), 'direitos antes da imagem');
      const about = await (await get('/sobre/')).text();
      assert.ok(about.includes(siteConfig.contactEmail), 'contato em /sobre/');
      const csv = await readFile(join(exportDir, 'archive.csv'), 'utf8');
      assert.ok(csv.split('\n').some(line => line.includes('Macunaíma') && line.includes(curadoria.rights.statement)), 'código no CSV');
      await shot('32-filme-direitos-creditos.png');
      return curadoria.rights.statement;
    });

    await step('Créditos e página do Agente', async () => {
      const agent = db.prepare('SELECT * FROM agents WHERE name = ?').get(curadoria.agent);
      assert.ok(agent, 'Agente no export');
      const agentPath = `/design/${agent.slug}/`;
      await page.goto(`${site}/filmes/${film('Macunaíma').slug}/`);
      const credits = page.getByRole('region', { name: 'Créditos do Cartaz' });
      await credits.getByText(curadoria.recorded, { exact: true }).waitFor();
      assert.equal(await credits.getByRole('link', { name: curadoria.agent }).getAttribute('href'), agentPath);
      assert.equal(await credits.getByText('autoria não identificada').count(), 0);
      const response = await page.goto(site + agentPath);
      assert.equal(response.status(), 200);
      assert.equal(await page.locator('h1').innerText(), curadoria.agent);
      assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), site + agentPath);
      const data = await jsonLd(page);
      assert.equal(data.mainEntity['@type'], 'Organization');
      assert.deepEqual(data.mainEntity.alternateName, [curadoria.agentVariant]);
      assert.deepEqual(await page.locator('figcaption a').allInnerTexts(), ['Macunaíma']);
      await shot('33-pagina-agente.png');
      await permanent(agent.public_id, agentPath);
      const sitemap = await (await get('/sitemap.xml')).text();
      assert.equal((sitemap.match(/\/design\//g) ?? []).length, 1, 'só o Agente com autoria no sitemap');
      return `${agentPath}; /id/${agent.public_id}/ 301`;
    });

    await step('autoria desconhecida sem página', async () => {
      for (const title of ['Pixote, a Lei do Mais Fraco', 'Filme Sintético 01']) {
        await page.goto(`${site}/filmes/${film(title).slug}/`);
        const credits = page.getByRole('region', { name: 'Créditos do Cartaz' });
        await credits.getByText('autoria não identificada', { exact: true }).waitFor();
        assert.equal(await page.locator('a[href^="/design/"]').count(), 0, `${title}: sem link de Agente`);
      }
      await page.goto(`${site}/filmes/${film('Pixote, a Lei do Mais Fraco').slug}/`);
      await page.getByRole('region', { name: 'Créditos do Cartaz' }).getByText(curadoria.printer, { exact: true }).waitFor();
      await shot('34-autoria-nao-identificada.png');
      const printerAgents = db.prepare(`SELECT count(*) AS total FROM credits WHERE role = 'printer' AND agent_id IS NOT NULL`).get().total;
      return `gráfica em papel próprio; ${printerAgents} Agentes de gráfica`;
    });

    await step('Paleta e Derivados da receita A', async () => {
      // Receita A (cli/MEASUREMENTS.md): larguras limitadas pela Matriz, zoom até 2400 px, AVIF 50 e JPEG 85.
      const quality = { avif: 50, jpeg: 85 };
      const rows = db.prepare(`SELECT f.title, r.master, r.derivatives, r.color FROM reproductions r
        JOIN posters p ON p.id = r.poster_id JOIN films f ON f.id = p.film_id WHERE r.image_status = 'ready'`).all();
      let variants = 0;
      for (const row of rows) {
        const { width } = JSON.parse(row.master);
        const derivatives = JSON.parse(row.derivatives);
        for (const format of ['avif', 'jpeg']) {
          const widths = derivatives.filter(item => !item.kind && item.format === format).map(item => item.width).toSorted((a, b) => a - b);
          assert.deepEqual(widths, responsiveWidths(width), `${row.title}: larguras ${format}`);
        }
        const zoom = derivatives.filter(item => item.kind === 'zoom').map(item => item.width);
        assert.deepEqual(zoom, zoomWidth(width) ? [zoomWidth(width)] : [], `${row.title}: zoom`);
        const share = derivatives.filter(item => item.kind === 'share');
        assert.deepEqual(share.map(item => [item.width, item.height, item.format]), [[shareDimensions.width, shareDimensions.height, 'jpeg']], `${row.title}: share`);
        for (const item of derivatives) {
          assert.equal(item.recipe?.quality, quality[item.format], `${row.title}: qualidade ${item.path}`);
          variants++;
        }
        const { palette } = JSON.parse(row.color);
        assert.ok(palette.length > 0 && palette.length <= 6, `${row.title}: ${palette.length} cores`);
        const total = palette.reduce((sum, item) => sum + item.proportion, 0);
        assert.ok(Math.abs(total - 1) < 0.01, `${row.title}: proporções somam ${total}`);
      }
      let hidden = 0;
      for (const row of rows) {
        const stored = JSON.parse(row.color).palette;
        await page.goto(`${site}/filmes/${film(row.title).slug}/`);
        const items = await page.locator('.palette li').allInnerTexts();
        assert.equal(items.length, stored.filter(item => item.proportion > 0).length, `${row.title}: amostras exibidas`);
        for (const item of items) assert.match(item.trim(), /^#[0-9a-f]{6} · (menos de 0,1%|mais de 99,9%|\d{1,3}(,\d)?%)$/i);
        assert.ok(!items.some(item => / · 0%$/.test(item.trim())), `${row.title}: nenhuma amostra de 0%`);
        hidden += stored.filter(item => item.proportion > 0 && item.proportion < 0.001).length;
      }
      return `${rows.length} Reproduções, ${variants} Derivados; ${hidden} amostras como “menos de 0,1%”`;
    });

    await step('galeria: nenhum JSON antes da interação e índice no primeiro uso', async () => {
      const mobile = await browser.newContext({ ...devices['Pixel 5'], locale: 'pt-BR' });
      const phone = await mobile.newPage();
      const json = [];
      phone.on('request', request => {
        const path = new URL(request.url()).pathname;
        if (path.endsWith('.json')) json.push(path);
      });
      await phone.goto(site + '/');
      await phone.getByRole('search').waitFor();
      await phone.waitForTimeout(3000);
      assert.deepEqual(json, [], 'nenhum JSON antes da interação');
      const search = phone.getByRole('searchbox');
      const indexLoaded = phone.waitForRequest(request => new URL(request.url()).pathname === '/gallery-index.json');
      await search.fill('macuna');
      await search.press('Enter');
      await indexLoaded;
      await phone.waitForFunction(() => [...document.querySelectorAll('.gallery a')].some(link => link.textContent.includes('Macunaíma')));
      await shot('35-galeria-prefixo.png', phone);
      const queries = { macuna: 'Macunaíma (1969)', macunaina: 'Macunaíma (1969)', pixotte: 'Pixote, a Lei do Mais Fraco (1980)',
        'sintetico homologacao': 'Macunaíma (1969)' };
      for (const [query, expected] of Object.entries(queries)) {
        await search.fill(query);
        await search.press('Enter');
        await phone.waitForURL(url => new URL(url).searchParams.get('q') === query);
        await phone.waitForFunction(text => [...document.querySelectorAll('.gallery a')].map(link => link.textContent.trim()).includes(text), expected);
      }
      await shot('36-galeria-busca-credito.png', phone);
      assert.equal(json.filter(path => path === '/gallery-index.json').length, 1, 'índice baixado uma vez');
      await mobile.close();
      return `JSON depois da interação: ${[...new Set(json)].join(', ')}`;
    });

    await step('galeria: cor e família em português, corte 0,10', async () => {
      assert.equal(colorConfig.galleryDistance, 0.1);
      const index = await (await get('/gallery-index.json')).json();
      const macunaima = film('Macunaíma');
      const { palette, color_families: families } = JSON.parse(macunaima.color);
      const dominant = palette.toSorted((a, b) => b.proportion - a.proportion)[0].hex.toLowerCase();
      const entry = index.find(item => item[0] === macunaima.public_id);
      // Uma cor entre 0,08 e 0,10 do Cartaz: só aparece com o corte 0,10.
      const base = toOKLab(dominant);
      let probe;
      for (let step = 1; step < 64 && !probe; step++) {
        for (const delta of [[step, step, step], [-step, -step, -step], [step, 0, 0], [0, step, 0], [0, 0, step]]) {
          const hex = '#' + dominant.slice(1).match(/../g).map((channel, i) =>
            Math.min(255, Math.max(0, parseInt(channel, 16) + delta[i])).toString(16).padStart(2, '0')).join('');
          const target = toOKLab(hex);
          const distance = Math.hypot(...target.map((value, i) => value - base[i]));
          if (distance > 0.085 && distance < 0.095 && colorScore(entry[4], target, 0.08) === 0 && colorScore(entry[4], target) > 0) {
            probe = hex;
            break;
          }
        }
      }
      assert.ok(probe, 'cor de teste entre 0,08 e 0,10');
      const titles = new Map(db.prepare('SELECT public_id, title, year FROM films').all()
        .map(row => [row.public_id, row.year ? `${row.title} (${row.year})` : row.title]));
      const expected = createGallerySearch(index)({ query: '', colors: [probe], families: [] }).map(item => titles.get(item[0]));
      assert.ok(expected.includes('Macunaíma (1969)'));
      const mobile = await browser.newContext({ ...devices['Pixel 5'], locale: 'pt-BR' });
      const phone = await mobile.newPage();
      await phone.goto(site + '/');
      const picker = phone.getByLabel('Escolher cor', { exact: true });
      await picker.fill(probe);
      await phone.waitForURL(url => new URL(url).searchParams.get('cor') === probe.slice(1));
      await phone.waitForFunction(count => document.querySelectorAll('.gallery > li').length === count, expected.length);
      const shown = (await phone.locator('.gallery .film-title').allInnerTexts()).map(text => text.trim());
      assert.deepEqual(shown, expected);
      await shot('37-galeria-cor-corte.png', phone);
      const family = families[0];
      const slug = colorConfig.familySlugs[family];
      const label = await phone.locator(`[data-family="${family}"]`).innerText();
      await phone.getByRole('button', { name: label, exact: true }).click();
      await phone.waitForURL(url => new URL(url).searchParams.get('familia') === slug);
      const deep = phone.url();
      assert.match(deep, new RegExp(`\\?cor=${probe.slice(1)}&familia=${slug}$`));
      await phone.reload();
      assert.equal(await phone.getByRole('button', { name: label, exact: true }).getAttribute('aria-pressed'), 'true');
      assert.equal(await picker.inputValue(), probe);
      await phone.waitForFunction(() => [...document.querySelectorAll('.gallery .film-title')].some(node => node.textContent.includes('Macunaíma')));
      assert.equal(await phone.locator('link[rel=canonical]').getAttribute('href'), site + '/');
      await shot('38-galeria-familia.png', phone);
      const legacy = await get(`/?cor=%23${probe.slice(1)}&familia=${family}`);
      assert.equal(legacy.status, 308);
      assert.equal(new URL(legacy.headers.get('location'), site).href, deep);
      await mobile.close();
      return `${probe} a ${expected.length} Cartaz(es); ?cor=${probe.slice(1)}&familia=${slug}; 308 do formato antigo`;
    });
  } else if (mode === 'despublicada' || mode === 'republicada') {
    const before = new DatabaseSync(env('ARCHIVE_ANTES'), { readOnly: true });
    const collection = before.prepare('SELECT * FROM collections WHERE title = ?').get(curadoria.collection.title);
    assert.ok(collection, 'Coleção publicada no export anterior');
    const collectionPath = `/colecoes/${collection.slug}/`;
    const posterTitles = ['Macunaíma', 'Pixote, a Lei do Mais Fraco'];
    const exported = () => db.prepare('SELECT count(*) AS total FROM collections WHERE public_id = ?').get(collection.public_id).total;
    const notice = () => db.prepare('SELECT * FROM withdrawal_notices WHERE public_id = ?').get(collection.public_id);
    async function listed() {
      const listing = await (await get('/colecoes/')).text();
      const sitemap = await (await get('/sitemap.xml')).text();
      const films = [];
      for (const title of posterTitles) {
        await page.goto(`${site}/filmes/${film(title).slug}/`);
        films.push(await page.locator(`a[href="${collectionPath}"]`).count());
      }
      return { listing: listing.includes(`href="${collectionPath}"`), sitemap: sitemap.includes(`<loc>${site}${collectionPath}</loc>`), films };
    }

    if (mode === 'despublicada') {
      const days = env('DIAS_PUBLICACAO').split(',');
      await step('Coleção despublicada fora da listagem, do sitemap, das fichas e do export', async () => {
        assert.deepEqual(await listed(), { listing: false, sitemap: false, films: posterTitles.map(() => 0) });
        assert.equal(exported(), 0, 'tabela collections do export');
        return 'listagem, sitemap, 2 fichas e export';
      });

      await step('aviso da Coleção com HTTP 200, noindex e data da Publicação', async () => {
        const stored = notice();
        assert.equal(stored?.kind, 'collection');
        assert.equal(stored.slug, collection.slug);
        assert.ok(days.includes(stored.at.slice(0, 10)), `data ${stored.at} fora de ${days}`);
        const response = await page.goto(site + collectionPath);
        assert.equal(response.status(), 200);
        assert.equal(response.headers()['x-robots-tag'], 'noindex');
        assert.equal(await page.locator('meta[name=robots]').getAttribute('content'), 'noindex');
        assert.equal(await page.locator('h1').innerText(), 'Coleção despublicada');
        await page.getByText(/^Esta Coleção foi despublicada em /).waitFor();
        assert.equal(await page.locator('time').getAttribute('datetime'), stored.at.slice(0, 10));
        assert.equal(await page.locator('img').count(), 0);
        await permanent(collection.public_id, collectionPath);
        await shot('52-colecao-aviso.png');
        return `${stored.at.slice(0, 10)}; /id/${collection.public_id}/ 301`;
      });
    } else {
      await step('Coleção republicada', async () => {
        assert.deepEqual(await listed(), { listing: true, sitemap: true, films: posterTitles.map(() => 1) });
        assert.equal(exported(), 1, 'tabela collections do export');
        assert.equal(notice(), undefined, 'aviso removido do export');
        const response = await page.goto(site + collectionPath);
        assert.equal(response.status(), 200);
        assert.equal(await page.locator('h1').innerText(), curadoria.collection.title);
        assert.deepEqual(await page.locator('.collection figcaption > a').allInnerTexts(),
          curadoria.order.map(label => label.replace(/ \(\d{4}\)$/, '')).filter(title => title !== withdrawTitle));
        await page.getByText(siteConfig.collectionSignature, { exact: true }).waitFor();
        await permanent(collection.public_id, collectionPath);
        await shot('54-colecao-republicada.png');
        return 'listagem, sitemap, fichas, export, página e /id/';
      });
    }

    await step('Coleção nunca publicada sem rastro', async () => {
      const { title } = curadoria.neverPublished;
      const slug = title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z0-9]+/g).join('-');
      assert.equal(db.prepare('SELECT count(*) AS total FROM collections WHERE title = ? OR slug = ?').get(title, slug).total, 0);
      assert.equal(db.prepare('SELECT count(*) AS total FROM withdrawal_notices WHERE slug = ?').get(slug).total, 0);
      for (const file of ['archive.csv', 'archive.sql']) {
        assert.ok(!(await readFile(join(exportDir, file), 'utf8')).includes(title), file);
      }
      assert.equal((await get(`/colecoes/${slug}/`)).status, 404, 'página');
      assert.ok(!(await (await get('/colecoes/')).text()).includes(title), 'listagem');
      assert.ok(!(await (await get('/sitemap.xml')).text()).includes(slug), 'sitemap');
      const id = process.env.NUNCA_PUBLICADA_ID;
      if (id) assert.equal((await get(`/id/${id}/`)).status, 404, `/id/${id}/`);
      return `export, /colecoes/${slug}/ 404, listagem, sitemap${id ? ', /id/ 404' : ''}`;
    });
  } else {
    const before = new DatabaseSync(env('ARCHIVE_ANTES'), { readOnly: true });
    const withdrawn = before.prepare(`SELECT f.public_id, f.slug, r.derivatives FROM films f
      JOIN posters p ON p.film_id = f.id JOIN reproductions r ON r.poster_id = p.id WHERE f.title = ?`).get(withdrawTitle);
    assert.ok(withdrawn, `${withdrawTitle} no export anterior`);
    const filmPath = `/filmes/${withdrawn.slug}/`;
    const others = new Set(before.prepare(`SELECT r.derivatives FROM reproductions r JOIN posters p ON p.id = r.poster_id
      JOIN films f ON f.id = p.film_id WHERE f.title <> ?`).all(withdrawTitle)
      .flatMap(row => JSON.parse(row.derivatives).map(item => item.path)));
    const exclusive = JSON.parse(withdrawn.derivatives).map(item => item.path).filter(path => !others.has(path));

    await step('aviso de retirada com HTTP 200 e noindex', async () => {
      const response = await page.goto(site + filmPath);
      assert.equal(response.status(), 200);
      assert.equal(response.headers()['x-robots-tag'], 'noindex');
      assert.equal(await page.locator('h1').innerText(), 'Cartaz retirado');
      await page.getByText(/^Este cartaz foi retirado do acervo em /).waitFor();
      assert.equal(await page.locator('meta[name=robots]').getAttribute('content'), 'noindex');
      assert.equal(await page.locator('img').count(), 0);
      await permanent(withdrawn.public_id, filmPath);
      await shot('40-aviso-retirada.png');
      return `${filmPath} e /id/${withdrawn.public_id}/ 301`;
    });

    await step('Derivados exclusivos 404', async () => {
      assert.ok(exclusive.length > 0);
      for (const path of exclusive) assert.equal((await get('/' + path)).status, 404, path);
      return `${exclusive.length} Derivados`;
    });

    await step('fora da galeria, da busca, das Coleções e do sitemap', async () => {
      for (const path of ['/', '/pagina/2/']) {
        const html = await (await get(path)).text();
        assert.ok(!html.includes(filmPath) && !html.includes(withdrawTitle), `galeria ${path}`);
      }
      for (const path of ['/gallery-index.json', '/gallery-cards.json']) {
        const ids = (await (await get(path)).json()).map(entry => entry[0]);
        assert.ok(ids.length > 0 && !ids.includes(withdrawn.public_id), path);
      }
      const mobile = await browser.newContext({ ...devices['Pixel 5'], locale: 'pt-BR' });
      const phone = await mobile.newPage();
      await phone.goto(site + '/');
      const search = phone.getByRole('searchbox');
      await search.fill('filme sintetico 02');
      await search.press('Enter');
      await phone.getByRole('status').filter({ hasText: 'Nenhum cartaz encontrado' }).waitFor();
      await shot('41-busca-sem-retirado.png', phone);
      await mobile.close();
      const collection = db.prepare('SELECT slug FROM collections WHERE title = ?').get(curadoria.collection.title);
      await page.goto(`${site}/colecoes/${collection.slug}/`);
      assert.deepEqual(await page.locator('.collection figcaption > a').allInnerTexts(),
        curadoria.order.map(label => label.replace(/ \(\d{4}\)$/, '')).filter(title => title !== withdrawTitle));
      await shot('42-colecao-sem-retirado.png');
      const sitemap = await (await get('/sitemap.xml')).text();
      assert.ok(!sitemap.includes(filmPath), 'sitemap');
      return 'galeria estática, JSON, busca, Coleção e sitemap';
    });

    await step('fora do export', async () => {
      // Desde o 15, o export conserva só o endereço do Filme retirado (id, public_id, slug) para servir o aviso.
      const address = db.prepare('SELECT * FROM films WHERE public_id = ?').get(withdrawn.public_id);
      if (address) {
        const filled = Object.entries(address).filter(([key, value]) => value !== null && !['id', 'public_id', 'slug', 'slug_history'].includes(key));
        assert.deepEqual(filled, [], 'linha de endereço sem metadados do Filme');
      }
      const notice = db.prepare('SELECT * FROM withdrawal_notices WHERE public_id = ?').get(withdrawn.public_id);
      assert.equal(notice?.kind, 'poster');
      assert.deepEqual(Object.keys(notice).toSorted(), ['at', 'kind', 'public_id', 'slug'], 'aviso só com identificador, tipo, slug e data');
      for (const file of ['archive.csv', 'archive.sql']) {
        assert.ok(!(await readFile(join(exportDir, file), 'utf8')).includes(withdrawTitle), file);
      }
      assert.ok(!(await readFile(join(exportDir, 'archive.sql'), 'utf8')).includes('Motivo sintético'), 'motivo fica no D1 privado');
      return `aviso ${notice.at.slice(0, 10)} no SQLite; ausente do CSV e do dump`;
    });
  }
} finally {
  await writeFile(join(out, `publicado-${mode}.json`), JSON.stringify(results, null, 2));
  await browser.close();
}
if (results.some(result => !result.ok)) process.exitCode = 1;
