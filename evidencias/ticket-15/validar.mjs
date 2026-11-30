import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { archiveDump, exportArchive } from '../../cli/src/export.ts';

const out = dirname(fileURLToPath(import.meta.url));
const repo = resolve(out, '../..');
const sharp = createRequire(join(repo, 'cli/package.json'))('sharp');
const { chromium } = await import(pathToFileURL(join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href);
const state = mkdtempSync(join(tmpdir(), 'cartazes-15-'));
const editor = 'http://127.0.0.1:8830';
const site = 'http://127.0.0.1:8831';
const definitive = 'https://acervo.example';
const token = 'synthetic-publication-token-ticket-15';
const config = join(state, 'cartazes.toml');
const archive = join(repo, 'data', 'archive.sqlite');
const prefix = (name) => ['--filter', '@cartazes/' + name, 'exec', 'wrangler'];
const env = { ...process.env, ASTRO_TELEMETRY_DISABLED: '1', WRANGLER_SEND_METRICS: 'false',
  CARTAZES_CONFIG: config, CARTAZES_PUBLICATION_TOKEN: token, CARTAZES_REHEARSE_REDIRECTS: '1' };
const pnpm = (args, extra = {}) => execFileSync('pnpm', args, { cwd: repo, env: { ...env, ...extra }, encoding: 'utf8' });
const wrangler = (name, ...args) => pnpm([...prefix(name), ...args, '--local', '--persist-to', state]);
const cli = (...args) => execFileSync(process.execPath, [join(repo, 'cli/src/index.ts'), ...args],
  { cwd: repo, env, encoding: 'utf8' });
const api = async (path, payload) => {
  const response = await fetch(editor + '/api/publication/' + path, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  assert.ok(response.ok, path + ' ' + response.status);
  return response.json();
};
const processes = new Set();
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  process.kill(-child.pid, 'SIGTERM');
  await exited;
}
async function serve(name, port, ...extra) {
  const child = spawn('pnpm', [...prefix(name), 'dev', '--port', String(port), '--local', '--persist-to', state, ...extra],
    { cwd: repo, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  processes.add(child);
  let log = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log += chunk; });
  const expected = 'http://127.0.0.1:' + port;
  for (let attempt = 0; attempt < 120; attempt++) {
    if (child.exitCode !== null) break;
    const alive = await fetch(expected + '/robots.txt').catch(() => null);
    if (alive?.ok) { await alive.body?.cancel(); return child; }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error(log);
}
const redirect = async (from, to) => {
  const response = await fetch(site + from, { redirect: 'manual' });
  assert.equal(response.status, 301, from);
  assert.equal(new URL(response.headers.get('Location'), site).pathname + new URL(response.headers.get('Location'), site).search, to);
};
const paths = [
  '/filmes/filme-de-papel/',
  '/filmes/filme-duplicado/',
  '/filmes/filme-de-teste/',
];
const derivatives = paths.map((_, index) => 'p/abcdef12345' + index + '/320.jpg');
const ids = paths.map((_, index) => String(index + 1).padStart(26, '0'));
const filmNames = ['Filme de Papel', 'Filme Duplicado', 'Filme de Teste'];
const fixture = paths.map((path, i) => `
  INSERT INTO films (id, public_id, slug, title, title_normalized, year, directors)
    VALUES ('f${i}', '000000${i + 1}', '${path.split('/')[2]}', '${filmNames[i]}', '${filmNames[i].toLowerCase()}', 2000, '["Diretora Sintética"]');
  INSERT INTO posters (id, film_id, caption, alt_text, editorial_status, is_test)
    VALUES ('${ids[i]}', 'f${i}', 'Cartaz sintético.', 'Faixas diagonais sintéticas em cinza.', 'published', ${i === 2 ? 1 : 0});
  INSERT INTO reproductions (id, poster_id, image_status, derivatives)
    VALUES ('r${i}', '${ids[i]}', 'ready', '${JSON.stringify([{ path: derivatives[i], width: 320, height: 480, format: 'jpeg' }])}');
`).join('\n') + `
  INSERT INTO collections (id, public_id, slug, title, description, poster_ids, revision, is_test)
    VALUES ('${'4'.padStart(26, '0')}', '0000004', 'colecao-de-teste', 'Coleção de Teste', 'Texto', '["${ids[2]}"]', '11111111111111111111111111111111', 1);
`;
const build = (input = archive) => pnpm(['--filter', '@cartazes/site', 'build'], {
  CARTAZES_ARCHIVE_SQLITE: input, CARTAZES_SITE_URL: definitive,
});
const generated = ['archive.sqlite', 'archive.sql', 'archive.csv', 'archive.sqlite.lock'].map(name => join(repo, 'data', name));
let browser;
let ownsExport = false;
try {
  for (const port of [8830, 8831]) {
    assert.throws(() => execFileSync('lsof', ['-i', ':' + port], { stdio: 'ignore' }),
      { status: 1 }, 'A porta ' + port + ' precisa estar livre');
  }
  for (const file of generated) assert.throws(() => readFileSync(file), { code: 'ENOENT' }, 'Use uma worktree com data/ livre');
  ownsExport = true;
  writeFileSync(config, `repo = ${JSON.stringify(repo)}\nmasters = "${state}/masters"\neditor_url = "${editor}"\nsite_url = "${site}"\n`);
  const seed = join(state, 'seed.sql');
  writeFileSync(seed, fixture);
  const pixel = join(state, 'sintetico.jpg');
  const pattern = Buffer.alloc(320 * 480);
  for (let y = 0; y < 480; y++) {
    for (let x = 0; x < 320; x++) pattern[y * 320 + x] = Math.floor((x + y) / 70) % 2 ? 235 : 70;
  }
  await sharp(pattern, { raw: { width: 320, height: 480, channels: 1 } }).jpeg().toFile(pixel);
  wrangler('editor', 'd1', 'migrations', 'apply', 'DB');
  wrangler('editor', 'd1', 'execute', 'DB', '--file', seed);
  for (const path of derivatives) wrangler('editor', 'r2', 'object', 'put', 'cartazes-derivatives-local/' + path, '--file', pixel, '--content-type', 'image/jpeg');
  await serve('editor', 8830, '--var', 'PUBLICATION_TOKEN:' + token);

  const simulation = cli('launch');
  assert.match(simulation, /Cartazes de teste \(1\)[\s\S]*Filme de Teste[\s\S]*Derivados \(1\)/);
  assert.match(cli('test-flag', '--list'), /Filme de Teste.*De teste/);
  assert.match(cli('test-flag', '--unset', ids[2]), /Simulação · Real/);
  assert.equal((await api('launch')).posters.length, 1);
  cli('test-flag', '--unset', ids[2], '--apply');
  assert.equal((await api('launch')).posters.length, 0);
  cli('test-flag', '--set', ids[2], '--apply');
  console.log('Simulação da CLI confirmou o inventário sem alterar os Cartazes de teste.');
  cli('publish');
  let worker = await serve('site', 8831);
  await redirect('/filmes/filme-de-papel?origem=teste', paths[0] + '?origem=teste');
  assert.equal((await fetch(site + '/')).headers.get('X-Robots-Tag'), 'noindex');
  assert.match(await (await fetch(site + '/robots.txt')).text(), /Disallow: \/\n/);
  browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
  const desktop = await browser.newPage({ viewport: { width: 1100, height: 780 }, locale: 'pt-BR' });
  await desktop.goto(site + '/');
  const card = desktop.getByRole('link', { name: /Filme de Papel/ }).first();
  await card.focus();
  await desktop.keyboard.press('Enter');
  await desktop.waitForURL(site + paths[0]);
  await desktop.getByRole('heading', { name: /Filme de Papel/ }).waitFor();
  await desktop.screenshot({ path: join(out, '01-url-original.png') });
  await stop(worker);

  cli('film', 'title', '0000001', 'Filme de Papél');
  cli('publish');
  worker = await serve('site', 8831);
  await desktop.goto(site + paths[0]);
  await desktop.getByRole('heading', { name: /Filme de Papél/ }).waitFor();
  await desktop.screenshot({ path: join(out, '02-titulo-corrigido.png') });
  await stop(worker);

  cli('film', 'slug', '0000001', 'papel-2000');
  assert.throws(() => cli('film', 'slug', '0000002', 'filme-de-papel'), /HTTP 409/);
  cli('film', 'merge', '0000002', '0000001');
  cli('publish');
  worker = await serve('site', 8831);
  const current = '/filmes/papel-2000/';
  for (const old of [paths[0], paths[0].slice(0, -1), paths[1], '/id/0000001/', '/id/0000002/']) await redirect(old, current);
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'pt-BR' });
  assert.equal((await mobile.goto(site + '/filmes/ausente/')).status(), 404);
  await mobile.screenshot({ path: join(out, '03-endereco-ausente.png') });
  await mobile.goto(site + '/id/0000002/');
  assert.equal(mobile.url(), site + current);
  await mobile.getByRole('heading', { name: /Filme de Papél/ }).waitFor();
  await mobile.screenshot({ path: join(out, '04-link-permanente-apos-fusao.png') });
  console.log('Teclado, celular, página 404 e recuperação verificados. Slug, fusão, barra final e Links permanentes retornaram 301.');
  await stop(worker);

  // A API é chamada apenas no Worker local, com D1/R2 descartáveis e domínio reservado.
  const inventory = cli('launch').match(/Inventário SHA-256: ([a-f0-9]{64})/)[1];
  await api('launch', { origin: definitive, inventory });
  const cleaned = (await api('snapshot')).archive;
  assert.equal(cleaned.posters.some(poster => poster.is_test), false);
  assert.equal(cleaned.collections.length, 0);
  assert.ok(cleaned.launch.launched_at);
  await exportArchive(repo, cleaned, archiveDump(cleaned));
  build();
  worker = await serve('site', 8831);
  assert.equal((await fetch(site + paths[2])).status, 404);
  assert.equal((await fetch(site + '/colecoes/colecao-de-teste/')).status, 404);
  assert.equal((await fetch(site + '/' + derivatives[2])).status, 404);
  assert.equal((await fetch(site + '/' + derivatives[0])).status, 200);
  assert.match(await (await fetch(site + '/robots.txt')).text(), /Allow: \/\nSitemap: https:\/\/acervo.example\/sitemap.xml/);
  const live = await mobile.goto(site + current);
  assert.equal(live.headers()['x-robots-tag'], undefined);
  assert.equal(await mobile.locator('meta[name=robots]').count(), 0);
  assert.equal(await mobile.locator('link[rel=canonical]').getAttribute('href'), definitive + current);
  const sitemap = await (await fetch(site + '/sitemap.xml')).text();
  const lastmod = cleaned.posters[0].updated_at;
  assert.ok(sitemap.includes(`<loc>${definitive}/</loc><lastmod>${lastmod}</lastmod>`));
  assert.ok(sitemap.includes(`<loc>${definitive}${current}</loc><lastmod>${lastmod}</lastmod>`));
  await mobile.screenshot({ path: join(out, '05-build-sintetico-indexavel.png') });
  await stop(worker);

  const published = JSON.parse(readFileSync(join(repo, 'site/.astro/published-paths.json'), 'utf8'));
  await api('published-paths', published);
  const guarded = await api('snapshot');
  assert.ok(guarded.archive.published_paths.includes(current));
  await api('complete', { ready: guarded.ready, publishedPaths: published, deployed: true,
    digest: createHash('sha256').update(archiveDump(guarded.archive)).digest('hex') });
  writeFileSync(config, readFileSync(config, 'utf8').replace(`site_url = "${site}"`, `site_url = "${definitive}"`));
  cli('film', 'slug', '0000001', 'papel-final');
  cli('publish');
  worker = await serve('site', 8831);
  await redirect(current, '/filmes/papel-final/');
  await redirect('/id/0000001/', '/filmes/papel-final/');
  assert.ok((await api('snapshot')).archive.published_paths.includes('/filmes/papel-final/'));
  await stop(worker);
  using db = new DatabaseSync(archive);
  db.exec('DELETE FROM posters');
  assert.throws(() => build(), /URLs publicadas desapareceram/);
  console.log('Build sintético confirmou a limpeza e lastmod. A remoção artificial de URLs registradas fez o build falhar, como esperado.');
} finally {
  await browser?.close();
  await Promise.all([...processes].map(stop));
  if (ownsExport) for (const file of generated) rmSync(file, { force: true });
  rmSync(state, { recursive: true, force: true });
}
