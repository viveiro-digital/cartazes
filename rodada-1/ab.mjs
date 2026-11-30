import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
const { chromium, devices } = await import(process.env.PLAYWRIGHT_CORE ? pathToFileURL(join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');

const browser = await chromium.launch({ channel: 'chrome' });
const origins = [process.env.BASE ?? 'http://127.0.0.1:8825', process.env.CANDIDATE ?? 'http://127.0.0.1:8826'];
const rounds = Number(process.env.ROUNDS ?? 20);
const results = [];
async function sample(origin) {
  const context = await browser.newContext(devices['Pixel 5']);
  try {
    const page = await context.newPage();
    await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.addInitScript(() => {
      const json = Response.prototype.json;
      Response.prototype.json = async function () {
        const data = await json.call(this);
        if (/\/gallery-(index|cards)\.json$/.test(this.url)) {
          performance.mark('gallery-data-ready', { detail: { count: data.length } });
        }
        return data;
      };
      const observer = new MutationObserver(() => {
        const status = document.querySelector('[role=status]');
        if (!/^(9\.[89]\d\d|10\.000) cartazes$/.test(status?.textContent ?? '')) return;
        observer.disconnect();
        requestAnimationFrame(() => requestAnimationFrame(() => performance.mark('gallery-painted')));
      });
      observer.observe(document, { subtree: true, childList: true });
    });
    await page.goto(new URL('/?cor=f0ebdf,817970,d1ad95', origin).href, { waitUntil: 'commit' });
    await page.waitForFunction(() => performance.getEntriesByName('gallery-painted').length);
    return await page.evaluate(() => {
      const painted = performance.getEntriesByName('gallery-painted')[0].startTime;
      const data = performance.getEntriesByName('gallery-data-ready');
      const navigation = performance.getEntriesByType('navigation')[0];
      if (data.length !== 2 || data.some(mark => mark.detail.count !== 10_000)) throw new Error('Fixture inesperada');
      if (document.querySelectorAll('[data-selected-colors] li').length !== 3) throw new Error('Esperava três cores');
      const requests = performance.getEntriesByType('resource');
      return {
        navigationMs: painted,
        afterDataMs: painted - data.at(-1).startTime,
        htmlResponseEndMs: navigation.responseEnd,
        dataReadyMs: data.at(-1).startTime,
        jsonRequestStartMs: Math.min(...requests.filter(entry => /\/gallery-(index|cards)\.json$/.test(entry.name)).map(entry => entry.startTime)),
      };
    });
  } finally {
    await context.close();
  }
}

function stats(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const median = (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) / 2;
  return { median, p95: sorted[Math.ceil(.95 * sorted.length) - 1] };
}

try {
  for (const origin of origins) await sample(origin);
  for (let round = 1; round <= rounds; round++) {
    for (const [index, origin] of origins.entries()) {
      results.push({ round, variant: index === 0 ? 'A' : 'B', ...await sample(origin) });
    }
  }
  const summary = Object.fromEntries(['A', 'B'].map(variant => {
    const rows = results.filter(row => row.variant === variant);
    assert.equal(rows.length, rounds);
    const metrics = ['navigationMs', 'afterDataMs', 'htmlResponseEndMs', 'dataReadyMs', 'jsonRequestStartMs'];
    return [variant, Object.fromEntries(metrics.map(metric => [metric, stats(rows.map(row => row[metric]))]))];
  }));
  console.log(JSON.stringify({ chrome: browser.version(), rounds, summary, results }, null, 2));
} finally {
  await browser.close();
}
