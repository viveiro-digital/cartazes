import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const { MAIN_URL, SITE_URL, PLAYWRIGHT_CORE, CHROME, OUT, SAMPLES = 30 } = process.env;
const samples = Number(SAMPLES);
assert.ok(samples >= 20 && Number.isInteger(samples));
const { chromium, devices } = await import(PLAYWRIGHT_CORE ? pathToFileURL(join(PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');
const browser = await chromium.launch({ executablePath: CHROME, channel: CHROME ? undefined : 'chrome' });
const revisions = { main: MAIN_URL, pr: SITE_URL };
const raw = Object.fromEntries(Object.keys(revisions).map(key => [key, { cold: [], warm: [] }]));
raw.pr.coldCombined = [];
raw.pr.warmCombined = [];

async function measure(origin, combined, color) {
  const context = await browser.newContext(devices['Pixel 5']);
  try {
    const page = await context.newPage();
    await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.goto(origin);
    await page.getByRole('search').waitFor();
    return await page.evaluate(async ({ combined, color }) => {
      const form = document.querySelector('form');
      const picker = form.elements.cor;
      const add = form.querySelector('[data-add-color]');
      const clear = form.querySelector('[data-clear]');
      const status = document.querySelector('[role=status]');
      const list = document.querySelector('.gallery');
      const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const apply = () => {
        if (!combined) {
          picker.value = color;
          add.click();
          return;
        }
        const url = new URL(location.href);
        url.search = new URLSearchParams({ cor: color.slice(1), tecnica: 'colagem', decada: '1970' });
        history.pushState(null, '', url);
        window.dispatchEvent(new PopStateEvent('popstate'));
      };
      async function time() {
        let observer;
        const ready = new Promise(resolve => {
          observer = new MutationObserver(() => {
            if (list.children.length !== 48 || /^Carregando/.test(status.textContent)) return;
            observer.disconnect();
            resolve();
          });
          observer.observe(status, { childList: true });
        });
        const start = performance.now();
        apply();
        await ready;
        await frame();
        return performance.now() - start;
      }
      await frame();
      const cold = await time();
      clear.click();
      await frame();
      const warm = await time();
      return { cold, warm };
    }, { combined, color });
  } finally {
    await context.close();
  }
}

const bytes = {};
try {
  for (const [key, origin] of Object.entries(revisions)) {
    if (!origin) continue;
    const data = Buffer.from(await (await fetch(new URL('/gallery-index.json', origin))).arrayBuffer());
    const index = JSON.parse(data);
    assert.ok(Array.isArray(index));
    assert.equal(index.length, 10_000);
    if (key === 'pr') {
      const facetData = Buffer.from(await (await fetch(new URL('/gallery-facets.json', origin))).arrayBuffer());
      const { facets, posters } = JSON.parse(facetData);
      assert.equal(facets.length, 12);
      assert.equal(Object.keys(posters).length, 10_000);
      assert.ok(Object.values(posters).every(codes => codes.length === 12 && codes.every(code => code > 0)));
      bytes.facets = { raw: facetData.length, gzip: gzipSync(facetData).length };
    }
    bytes[key] = { raw: data.length, gzip: gzipSync(data).length };
  }
  if (MAIN_URL && SITE_URL) assert.deepEqual(bytes.main, bytes.pr);
  for (let sample = 0; sample < samples; sample++) {
    const color = sample % 2 ? '#373837' : '#f0ebdf';
    const pair = sample % 2 ? ['pr', 'main'] : ['main', 'pr'];
    for (const key of pair) {
      if (!revisions[key]) continue;
      const { cold, warm } = await measure(revisions[key], false, color);
      raw[key].cold.push(cold);
      raw[key].warm.push(warm);
    }
    if (SITE_URL) {
      const { cold, warm } = await measure(SITE_URL, true, color);
      raw.pr.coldCombined.push(cold);
      raw.pr.warmCombined.push(warm);
    }
    console.log(`Amostra ${sample + 1}/${samples}`);
  }
  const report = { browser: browser.version(), profile: 'Pixel 5, CPU 4×, rede local', bytes, duration: {} };
  for (const [key, timings] of Object.entries(raw)) {
    report.duration[key] = {};
    for (const [mode, values] of Object.entries(timings)) {
      if (!values.length) continue;
      const sorted = values.toSorted((a, b) => a - b);
      report.duration[key][mode] = {
        p95: sorted[Math.ceil(sorted.length * .95) - 1],
        max: sorted.at(-1),
        samplesMs: values,
      };
    }
  }
  await writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
  console.table(bytes);
  console.table(Object.fromEntries(Object.entries(report.duration).flatMap(([key, modes]) =>
    Object.entries(modes).map(([mode, { p95, max }]) => [`${key}.${mode}`, { p95, max }])
  )));
  if (MAIN_URL && SITE_URL) console.log('Diferença do p95 frio de cor:', report.duration.pr.cold.p95 / report.duration.main.cold.p95 - 1);
} finally {
  await browser.close();
}
