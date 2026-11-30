import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { SITE_URL, DATASET_URL, OUT, PLAYWRIGHT_CORE, CHROME } = process.env;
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
      assert.equal(await page.getByRole('link', { name: /Arquivos do Dataset aberto/i }).count(), 0);
    } else {
      const data = JSON.parse(await script.textContent());
      assert.equal(data['@type'], 'Dataset');
      assert.equal(data.url, DATASET_URL);
      assert.equal(data.license, 'https://creativecommons.org/publicdomain/zero/1.0/');
      assert.ok(data.citation.some(value => value.includes('ANCINE')));
      const link = page.getByRole('link', { name: 'Acessar os arquivos do Dataset aberto' });
      assert.equal(await link.getAttribute('href'), DATASET_URL);
      for (let stop = 0; stop < 15 && !await link.evaluate(el => el === document.activeElement); stop++) {
        await page.keyboard.press('Tab');
      }
      assert.ok(await link.evaluate(el => el === document.activeElement), 'O link deve receber foco por Tab.');
    }
    await page.screenshot({ path: join(OUT, `${name}-${DATASET_URL ? 'com-release' : 'pre-lancamento'}.png`), fullPage: true });
    await page.close();
  }
} finally {
  await browser.close();
}
