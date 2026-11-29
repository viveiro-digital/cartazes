import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, devices } from 'playwright';
import axe from 'axe-core';

const origin = 'http://localhost:8841';
const out = process.argv[2];
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const film = number => `/filmes/filme-sintetico-${String(number).padStart(2, '0')}-2026/`;
const result = {};
try {
  for (const [profile, options] of Object.entries({
    desktop: { viewport: { width: 1280, height: 880 } },
    celular: devices['iPhone 13'],
  })) {
    const page = await browser.newPage({ ...options, javaScriptEnabled: false });
    const shot = name => page.screenshot({ path: join(out, `${profile}-${name}.png`), scale: 'css' });
    const canonical = async path => assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), origin + path);
    const pageLinks = page.locator('main li > a');
    const home = await page.goto(origin);
    assert.equal(home.headers()['x-robots-tag'], 'noindex');
    assert.equal(home.headers()['x-frame-options'], 'DENY');
    assert.match(home.headers()['content-security-policy'], /default-src 'none'/);
    await canonical('/');
    assert.equal(await page.locator('script').count(), 0);
    assert.equal(await pageLinks.count(), 12);
    await shot('galeria');

    const headingBefore = await page.locator('h1').evaluate(h => h.offsetTop);
    await page.keyboard.press('Tab');
    assert.equal(await page.locator(':focus').innerText(), 'Pular para o conteúdo');
    assert.equal(await page.locator('h1').evaluate(h => h.offsetTop), headingBefore);
    await shot('atalho');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator(':focus').getAttribute('id'), 'conteudo');
    for (const card of await pageLinks.all()) {
      await page.keyboard.press('Tab');
      assert.equal(await page.locator(':focus').getAttribute('id'), await card.getAttribute('id'));
      assert.equal(await card.evaluate(a => getComputedStyle(a).outlineStyle), 'solid');
    }
    const last = pageLinks.last();
    await last.scrollIntoViewIfNeeded();
    const scroll = await page.evaluate(() => scrollY);
    assert(scroll > 100);
    await page.keyboard.press('Enter');
    await page.waitForURL(origin + film(12));
    await page.goBack();
    await page.waitForFunction(y => Math.abs(scrollY - y) <= 2, scroll);

    await page.getByRole('link', { name: 'Próxima página' }).click();
    await page.waitForURL(origin + '/pagina/2/');
    await canonical('/pagina/2/');
    assert.equal(await page.locator('a[rel=prev]').getAttribute('href'), '/');
    assert.equal(await page.locator('script').count(), 0);
    assert.equal(await pageLinks.count(), 2);
    await shot('pagina-2');
    const card = page.getByRole('link', { name: 'Filme sintético 13 (2026)', exact: true });
    const id = await card.getAttribute('id');
    const tree = await card.locator('..').ariaSnapshot();
    assert.equal((tree.match(/link "Filme sintético 13 \(2026\)"/g) ?? []).length, 1);
    assert.equal((tree.match(/Composição geométrica de teste 13/g) ?? []).length, 1);
    assert.equal((tree.match(/img "Círculo laranja/g) ?? []).length, 1);
    await card.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL(origin + film(13));
    await canonical(film(13));
    assert.equal(await page.locator('script').count(), 1);
    assert.equal(await page.locator('script').getAttribute('type'), 'application/ld+json');
    assert.equal(await page.locator('script').getAttribute('src'), null);
    assert.match(await page.getByRole('region', { name: 'Metadados de design' }).innerText(), /Letreiramento desenhado à mão/);
    const image = page.locator('main picture img');
    await image.evaluate(img => img.decode());
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), options.viewport.width);
    assert.doesNotMatch(await page.locator('meta[name=viewport]').getAttribute('content'), /maximum-scale|user-scalable/);
    const zoom = await page.getByRole('link', { name: 'Ampliar cartaz' }).getAttribute('href');
    assert.match((await page.request.get(origin + zoom)).headers()['content-type'], /^image\/jpeg/);
    const meta = name => page.locator(`meta[property="og:${name}"]`).getAttribute('content');
    assert.equal(await meta('url'), origin + film(13));
    await shot('filme');
    let escalaPinça;
    if (profile === 'celular') {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.synthesizePinchGesture', { x: 185, y: 400, scaleFactor: 1.7, gestureSourceType: 'touch' });
      await page.waitForFunction(() => visualViewport.scale > 1);
      escalaPinça = await page.evaluate(() => visualViewport.scale);
      await shot('pinca');
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
      await cdp.detach();
    }
    const preview = await page.request.get(await meta('image'));
    assert(preview.ok());
    assert.match(preview.headers()['content-type'], /^image\/jpeg/);
    assert.match(await meta('image:alt'), /Círculo laranja/);
    assert.equal(await page.locator('meta[property="og:image:width"]').getAttribute('content'), '1200');
    assert.equal(await page.locator('meta[property="og:image:height"]').getAttribute('content'), '630');
    if (profile === 'desktop') await writeFile(join(out, 'share-filme-13.jpg'), await preview.body());
    await page.getByRole('link', { name: 'Voltar à galeria' }).focus();
    await page.keyboard.press('Enter');
    await page.waitForURL(origin + '/pagina/2/#' + id);
    assert.equal(await page.locator(':target').getAttribute('id'), id);
    assert.equal(await page.locator(':focus').getAttribute('id'), id);
    await shot('retorno');
    const missing = await page.goto(origin + film(15));
    assert.equal(missing.status(), 404);
    assert.equal(await page.locator('main a[href="/"]').count(), 1);
    await shot('404');
    await page.locator('main a[href="/"]').click();
    await page.waitForURL(origin + '/');
    const sitemap = await (await page.request.get(origin + '/sitemap.xml')).text();
    assert.equal((sitemap.match(/<loc>/g) ?? []).length, 16);
    assert(!sitemap.includes(film(15)));
    assert(sitemap.includes(film(13)));
    if (profile === 'desktop') await writeFile(join(out, 'sitemap.xml'), sitemap);
    await page.close();

    const audit = await browser.newPage(options);
    const audits = {};
    for (const path of ['/', '/pagina/2/', film(13), film(15)]) {
      await audit.goto(origin + path);
      await audit.evaluate(axe.source);
      const { violations, passes } = await audit.evaluate(async () => axe.run({ runOnly: {
        type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
      } }));
      assert.deepEqual(violations.map(v => v.id), [], path);
      audits[path] = { violations: violations.length, passes: passes.length };
    }
    result[profile] = { tree, audits, scrollRestaurado: scroll, focoNoRetorno: id, escalaPinça };
    await audit.close();
  }
  await writeFile(join(out, 'ensaio.json'), JSON.stringify(result, null, 2) + '\n');
} finally {
  await browser.close();
}
