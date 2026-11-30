import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { SITE_URL, DATASET_URL, DOWNLOAD_URL, POSTER_PATH, OUT, PLAYWRIGHT_CORE, CHROME } = process.env;
assert.ok(SITE_URL && OUT);
const { chromium, devices } = await import(PLAYWRIGHT_CORE
  ? pathToFileURL(join(PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, channel: CHROME ? undefined : 'chrome' });
try {
  for (const [name, options] of [['desktop', {}], ['celular', devices['Pixel 5']]]) {
    const page = await browser.newPage({ ...options, locale: 'pt-BR', javaScriptEnabled: false });
    const response = await page.goto(new URL('/sobre/', SITE_URL).href);
    assert.equal(response.status(), 200);
    assert.equal(await page.getByRole('heading', { level: 1 }).innerText(), 'Sobre o Acervo');
    const script = page.locator('script[type="application/ld+json"]');
    if (!DATASET_URL) {
      assert.equal(await script.count(), 0);
      assert.equal(await page.getByRole('link', { name: /Acessar os arquivos do Dataset aberto/i }).count(), 0);
    } else {
      const data = JSON.parse(await script.textContent());
      assert.equal(data['@type'], 'Dataset');
      assert.equal(data.url, DATASET_URL);
      assert.equal(data.license, 'https://creativecommons.org/publicdomain/zero/1.0/');
      assert.ok(data.citation.some(value => value.includes('ANCINE')));
      assert.deepEqual(data.creator, { '@type': 'Organization', name: 'Acervo de Cartazes' });
      if (DOWNLOAD_URL) {
        assert.equal(data.distribution.contentUrl, DOWNLOAD_URL);
        assert.equal(await page.getByRole('link', { name: 'Baixar ZIP do Dataset aberto' }).getAttribute('href'), DOWNLOAD_URL);
      }
      const link = page.getByRole('link', { name: 'Acessar os arquivos do Dataset aberto' });
      assert.equal(await link.getAttribute('href'), DATASET_URL);
      for (let stop = 0; stop < 15 && !await link.evaluate(el => el === document.activeElement); stop++) {
        await page.keyboard.press('Tab');
      }
      assert.ok(await link.evaluate(el => el === document.activeElement), 'O link deve receber foco por Tab.');
    }
    await page.screenshot({ path: join(OUT, `${name}-${DATASET_URL ? 'com-release' : 'pre-lancamento'}.png`), fullPage: true });
    if (POSTER_PATH) {
      const poster = await page.goto(new URL(POSTER_PATH, SITE_URL).href);
      assert.equal(poster.status(), 200);
      const sources = page.getByRole('region', { name: 'Fontes do Cartaz' });
      assert.equal(await sources.getByText('Coleção particular').count(), 1);
      assert.equal(await sources.getByRole('link', { name: 'Arquivo Público' }).getAttribute('href'), 'https://example.test/acervo');
      assert.equal(await sources.getByRole('link').count(), 1);
      assert.doesNotMatch(await page.content(), /NOME_PRIVADO|LINK_PRIVADO|PATH_PRIVADO/);
      await sources.screenshot({ path: join(OUT, `${name}-fontes.png`) });
    }
    await page.close();
  }
} finally {
  await browser.close();
}
