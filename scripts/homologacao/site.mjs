// Roteiro do site publicado e das verificações HTTP do ambiente.
// Variáveis: SITE_URL, EDITOR_URL, OUT, ARCHIVE_SQLITE (export da Publicação),
// FILM_SLUG (Filme com upload, design e Paleta), DESIGN_LABEL (valor de design esperado),
// EXPECTED_FILMS, MASTERS_S3_ENDPOINT (endpoint S3 da conta, opcional),
// MASTERS_BUCKET (opcional), PLAYWRIGHT_CORE e CHROME.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const env = name => {
  const value = process.env[name];
  if (!value) throw new Error(`Defina ${name}.`);
  return value;
};
const site = new URL(env('SITE_URL')).origin;
const editor = new URL(env('EDITOR_URL')).origin;
const out = env('OUT');
const slug = env('FILM_SLUG');
const expectedFilms = Number(env('EXPECTED_FILMS'));
const playwright = process.env.PLAYWRIGHT_CORE ? pathToFileURL(join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core';
const { chromium } = await import(playwright);

const db = new DatabaseSync(env('ARCHIVE_SQLITE'), { readOnly: true });
const films = db.prepare(`SELECT f.public_id, f.slug FROM films f ORDER BY f.slug`).all();
const masters = db.prepare(`SELECT master FROM reproductions WHERE master IS NOT NULL`).all()
  .map(row => JSON.parse(row.master)).filter(Boolean);

const results = [];
let page;
async function step(name, run) {
  try {
    const detail = await run();
    results.push({ step: name, ok: true, detail });
    console.log(`ok   ${name}${detail ? ` · ${detail}` : ''}`);
  } catch (error) {
    results.push({ step: name, ok: false, error: error.message.split('\n')[0] });
    console.log(`FAIL ${name} · ${error.message.split('\n')[0]}`);
  }
}
const get = (url, init = {}) => fetch(url, { redirect: 'manual', ...init });
const siteHeaders = {
  'x-robots-tag': 'noindex', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin', 'strict-transport-security': 'max-age=31536000',
};
function assertSecurity(response, label) {
  for (const [name, value] of Object.entries(siteHeaders)) assert.equal(response.headers.get(name), value, `${label}: ${name}`);
  assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'none'/, `${label}: CSP`);
  assert.match(response.headers.get('permissions-policy') ?? '', /camera=\(\)/, `${label}: Permissions-Policy`);
}

const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
try {
  const desktop = await browser.newContext({ viewport: { width: 1360, height: 1000 }, locale: 'pt-BR' });
  page = await desktop.newPage();

  await step('galeria paginada', async () => {
    const fallback = await browser.newContext({ viewport: { width: 1360, height: 1000 }, locale: 'pt-BR', javaScriptEnabled: false });
    try {
      const gallery = await fallback.newPage();
      const first = await gallery.goto(site + '/');
      assert.equal(first.status(), 200);
      const pages = Math.ceil(expectedFilms / 12);
      let seen = 0;
      for (let number = 1; number <= pages; number++) {
        if (number > 1) {
          await gallery.getByRole('link', { name: 'Próxima página' }).click();
          await gallery.waitForURL(`${site}/pagina/${number}/`);
        }
        const items = await gallery.locator('.gallery > li').count();
        assert.equal(items, Math.min(12, expectedFilms - seen), `itens na página ${number}`);
        seen += items;
        assert.equal(await gallery.getByRole('search').count(), 0, 'filtros ocultos sem JS');
        await gallery.screenshot({ path: join(out, `10-galeria-${number}.png`), fullPage: true });
      }
      assert.equal(seen, expectedFilms);
      return `${seen} Cartazes em ${pages} páginas`;
    } finally {
      await fallback.close();
    }
  });

  await step('página do Filme: AVIF/JPEG, Paleta, design', async () => {
    const response = await page.goto(`${site}/filmes/${slug}/`);
    assert.equal(response.status(), 200);
    assert.equal(await page.locator('script:not([type="application/ld+json"])').count(), 0, 'página sem script');
    const avif = await page.locator('picture source[type="image/avif"]').getAttribute('srcset');
    const jpeg = await page.locator('picture img').getAttribute('srcset');
    assert.ok(avif?.includes('.avif') && jpeg?.includes('.jpg'), 'srcset AVIF e JPEG');
    assert.ok(await page.locator('picture img').evaluate(img => img.complete && img.naturalWidth > 0), 'imagem carregada');
    const loaded = await page.locator('picture img').evaluate(img => img.currentSrc);
    assert.match(loaded, /\.avif$/, 'Chrome escolhe o AVIF');
    const palette = await page.locator('.palette li').allInnerTexts();
    assert.ok(palette.length > 0 && palette.every(item => /^#[0-9a-f]{6} · /i.test(item)), 'Paleta com hexadecimal e proporção');
    const designText = await page.locator('[aria-labelledby="poster-design"]').innerText();
    assert.match(designText, new RegExp(env('DESIGN_LABEL')));
    assert.doesNotMatch(designText, /Outro|nota/i, 'outro + nota fica fora da página');
    await page.screenshot({ path: join(out, '11-filme.png'), fullPage: true });
    const back = await page.getByRole('link', { name: 'Voltar à galeria' }).getAttribute('href');
    assert.match(back, /#cartaz-/);
    return `${palette.length} cores; carregou ${loaded.split('/').slice(-2).join('/')}`;
  });

  await step('Derivados: tipos, Cache-Control, sem EXIF', async () => {
    const urls = await page.locator('picture source, picture img').evaluateAll(nodes => nodes.flatMap(node =>
      (node.getAttribute('srcset') ?? '').split(',').map(part => part.trim().split(' ')[0]).filter(Boolean)));
    for (const path of new Set(urls)) {
      const response = await get(site + path);
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get('content-type'), path.endsWith('.avif') ? 'image/avif' : 'image/jpeg', path);
      // ADR-0005: revalidação a cada uso para que a Retirada passe a responder 404.
      assert.equal(response.headers.get('cache-control'), 'public, no-cache', path);
      assert.equal(response.headers.get('x-robots-tag'), 'noindex', path);
      assert.ok(response.headers.get('etag'), `${path}: ETag`);
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(bytes.includes(Buffer.from('Exif\0\0')), false, `${path}: sem EXIF`);
      assert.equal(bytes.includes(Buffer.from('GPS')), false, `${path}: sem GPS`);
    }
    return `${new Set(urls).size} variantes`;
  });

  await step('Open Graph e JSON-LD', async () => {
    const og = Object.fromEntries(await page.locator('meta[property^="og:"]').evaluateAll(nodes =>
      nodes.map(node => [node.getAttribute('property'), node.getAttribute('content')])));
    assert.equal(og['og:url'], `${site}/filmes/${slug}/`);
    assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), og['og:url']);
    assert.match(og['og:image'], new RegExp(`^${site}/p/[0-9a-f]{64}/share\\.jpg$`));
    const share = await get(og['og:image']);
    assert.equal(share.status, 200);
    assert.equal(share.headers.get('content-type'), 'image/jpeg');
    const data = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
    assert.equal(data['@type'], 'VisualArtwork');
    assert.equal(data.about['@type'], 'Movie');
    return `og:image ${og['og:image:width']}×${og['og:image:height']}`;
  });

  await step('sitemap', async () => {
    const response = await get(site + '/sitemap.xml');
    assert.equal(response.status, 200);
    const xml = await response.text();
    for (const film of films) assert.ok(xml.includes(`${site}/filmes/${film.slug}/`), film.slug);
    assert.equal(xml.includes('/id/'), false);
    return `${(xml.match(/<loc>/g) ?? []).length} URLs`;
  });

  await step('301 de /id/ e de HTTP', async () => {
    for (const film of films) {
      const response = await get(`${site}/id/${film.public_id}/`);
      assert.equal(response.status, 301, film.public_id);
      assert.equal(new URL(response.headers.get('location'), site).pathname, `/filmes/${film.slug}/`);
      assert.equal(response.headers.get('x-robots-tag'), 'noindex');
    }
    const plain = await get(site.replace('https:', 'http:') + '/');
    assert.equal(plain.status, 301);
    assert.equal(plain.headers.get('location'), site + '/');
    return `${films.length} links permanentes`;
  });

  await step('noindex e robots', async () => {
    const robots = await get(site + '/robots.txt');
    assert.match(await robots.text(), /Disallow: \/\s*$/m);
    assert.equal(robots.headers.get('x-robots-tag'), 'noindex');
    const missing = await get(site + '/nao-existe/');
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('x-robots-tag'), 'noindex');
    await page.goto(site + '/');
    assert.equal(await page.locator('meta[name=robots]').getAttribute('content'), 'noindex');
  });

  await step('cabeçalhos de segurança do site', async () => {
    const paths = ['/', `/filmes/${slug}/`, '/sitemap.xml', '/robots.txt', '/nao-existe/'];
    for (const path of paths) assertSecurity(await get(site + path), path);
    return `${paths.length} rotas`;
  });

  await step('cabeçalhos de segurança do editor', async () => {
    const response = await get(editor + '/');
    assert.match(response.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'none'/);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('referrer-policy'), 'same-origin');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-robots-tag'), 'noindex');
    // Informativo: o workers.dev está na lista de pré-carga HSTS dos navegadores.
    return `HSTS ${response.headers.get('strict-transport-security') ? 'presente' : 'ausente no Worker'}`;
  });

  await step('Matriz inacessível publicamente', async () => {
    assert.ok(masters.length > 0, 'há Matrizes registradas');
    const checked = [];
    for (const master of masters.slice(0, 3)) {
      const key = `masters/${master.sha256}.${master.format}`;
      const viaSite = await get(`${site}/${key}`);
      assert.equal(viaSite.status, 404, `site /${key}`);
      const viaEditor = await get(`${editor}/api/publication/objects/${key}`);
      assert.equal(viaEditor.status, 401, 'API do editor sem token');
      if (process.env.MASTERS_S3_ENDPOINT && process.env.MASTERS_BUCKET) {
        const anonymous = await get(`${process.env.MASTERS_S3_ENDPOINT}/${process.env.MASTERS_BUCKET}/${key}`);
        assert.ok([400, 401, 403].includes(anonymous.status), `S3 anônimo ${anonymous.status}`);
      }
      checked.push(key.slice(0, 16));
    }
    return `${checked.length} Matrizes: site 404, API 401${process.env.MASTERS_S3_ENDPOINT ? ', S3 anônimo recusado' : ''}`;
  });

  await step('celular', async () => {
    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const phone = await mobile.newPage();
    await phone.goto(`${site}/filmes/${slug}/`);
    const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `sem rolagem horizontal (${overflow}px)`);
    await phone.screenshot({ path: join(out, '12-filme-celular.png'), fullPage: true });
    await phone.goto(site + '/');
    await phone.screenshot({ path: join(out, '13-galeria-celular.png') });
    await mobile.close();
  });
} finally {
  await writeFile(join(out, 'site.json'), JSON.stringify(results, null, 2));
  await browser.close();
}
if (results.some(result => !result.ok)) process.exitCode = 1;
