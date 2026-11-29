import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { SITE_URL, OUT, PLAYWRIGHT_CORE, CHROME, BASELINE } = process.env;
if (!SITE_URL || !OUT) throw new Error('Defina SITE_URL e OUT.');
await mkdir(OUT, { recursive: true });
const { chromium, devices } = await import(PLAYWRIGHT_CORE ? pathToFileURL(join(PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');
const browser = await chromium.launch({ executablePath: CHROME, channel: CHROME ? undefined : 'chrome' });

try {
  const context = await browser.newContext(devices['Pixel 5']);
  const page = await context.newPage();
  await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.addInitScript(() => {
    const json = Response.prototype.json;
    Response.prototype.json = async function () {
      const data = await json.call(this);
      if (new URL(this.url, location.href).pathname.match(/^\/gallery-(index|cards)\.json$/)) {
        performance.mark('gallery-data-ready');
      }
      return data;
    };
    const observer = new MutationObserver(() => {
      const status = document.querySelector('[role=status]');
      if (!status || !/^(9\.[89]\d\d|10\.000) cartazes$/.test(status.textContent)) return;
      observer.disconnect();
      requestAnimationFrame(() => requestAnimationFrame(() => performance.mark('gallery-painted')));
    });
    observer.observe(document, { subtree: true, childList: true });
  });
  const link = new URL('/?cor=f0ebdf,817970,d1ad95', SITE_URL).href;
  const navigation = [];
  const navigationAfterData = [];
  for (let sample = 0; sample < 20; sample++) {
    await page.goto(link, { waitUntil: 'commit' });
    await page.waitForFunction(() => performance.getEntriesByName('gallery-painted').length);
    const elapsed = await page.evaluate(() => {
      if (document.querySelectorAll('[data-selected-colors] li').length !== 3) throw new Error('Esperava três cores.');
      const painted = performance.getEntriesByName('gallery-painted')[0].startTime;
      const parsed = performance.getEntriesByName('gallery-data-ready').at(-1).startTime;
      return [painted, painted - parsed];
    });
    navigation.push(elapsed[0]);
    navigationAfterData.push(elapsed[1]);
  }
  const interactions = await page.evaluate(async baseline => {
    const picker = document.querySelector('input[type=color]');
    const add = document.querySelector('[data-add-color]');
    const clear = document.querySelector('[data-clear]');
    const status = document.querySelector('[role=status]');
    const tags = document.querySelector('[data-selected-colors]');
    const afterPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const measure = async (action, count) => {
      let watch;
      const changed = new Promise(resolve => {
        watch = new MutationObserver(() => { watch.disconnect(); resolve(); });
        watch.observe(status, { childList: true });
      });
      const start = performance.now();
      action();
      await changed;
      await afterPaint();
      if (tags.children.length !== count || !/^(9\.[89]\d\d|10\.000) cartazes$/.test(status.textContent)) {
        throw new Error(`Resultado inesperado com ${count} cores: ${status.textContent}`);
      }
      return performance.now() - start;
    };
    const choose = hex => {
      picker.value = hex;
      if (baseline) add.click();
      else picker.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const back = [];
    const first = [];
    const third = [];
    for (let i = 0; i < 30; i++) {
      await measure(() => clear.click(), 0);
      back.push(await measure(() => history.back(), 3));
      await measure(() => clear.click(), 0);
      // Use a different nearby hex every time so the first color is always a cache miss.
      first.push(await measure(() => choose(`#f0eb${(206 + i).toString(16)}`), 1));
      await measure(() => choose('#817970'), 2);
      third.push(await measure(() => choose('#d1ad95'), 3));
    }
    return { back, first, third };
  }, Boolean(BASELINE));
  const measurements = Object.fromEntries(Object.entries({ navigation, navigationAfterData, ...interactions })
    .map(([name, samplesMs]) => [name, {
      p95Ms: Number(samplesMs.toSorted((a, b) => a - b)[Math.ceil(.95 * samplesMs.length) - 1].toFixed(1)),
      samplesMs,
    }]));
  await writeFile(join(OUT, 'desempenho.json'), JSON.stringify({
    browser: browser.version(), profile: 'Playwright Pixel 5, Chromium, CPU 4× mais lenta, rede local',
    ...measurements,
  }, null, 2) + '\n');
  console.table(Object.fromEntries(Object.entries(measurements).map(([name, { p95Ms }]) => [name, { p95Ms }])));
  if (!BASELINE) for (const name of ['navigationAfterData', 'back', 'first', 'third']) {
    assert.ok(measurements[name].p95Ms < 100, `${name}: p95 deve ficar abaixo de 100 ms.`);
  }
} finally {
  await browser.close();
}
