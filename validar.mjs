import assert from 'node:assert/strict';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import { createRequire } from "node:module";
import { once } from 'node:events';
import { chmod, cp, copyFile, mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const repo = process.cwd();
const output = resolve(process.argv[2]);
const { chromium } = await import(pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href);
const sharp = createRequire(join(repo, "cli/package.json"))("sharp");
const { prepareImage } = await import(pathToFileURL(join(repo, 'cli/src/image.ts')).href);
const tmp = await mkdtemp(join(tmpdir(), 'cartazes-ticket-16-'));
const processes = [];
const log = [];
const token = 'cartazes-ticket-16-local-synthetic-only';
const env = { ...process.env, ASTRO_TELEMETRY_DISABLED: '1', CARTAZES_PUBLICATION_TOKEN: token, WRANGLER_SEND_METRICS: 'false' };
const original = join(tmp, 'original');
const restored = join(tmp, 'restored');
const saved = join(tmp, 'backup');
const ports = { originalEditor: 8820, restoredEditor: 8822, site: 8824 };
const site = 'http://127.0.0.1:' + ports.site;
const editor = port => 'http://127.0.0.1:' + port;
const editorCli = ['--filter', '@cartazes/editor', 'exec', 'wrangler'];
const film = '/filmes/mare-de-papel/';
const permanent = '/id/abc1234/';
const key = ({ master }) => master.sha256 + '.' + master.format;

function command(bin, args, options = {}) {
  return execFileSync(bin, args, { cwd: repo, env, encoding: 'utf8', ...options });
}

function cli(path, args, expected = 0) {
  const config = join(path, 'config.toml');
  const execution = spawnSync(process.execPath, [join(repo, 'cli/src/index.ts'), ...args], {
    env: { ...env, CARTAZES_CONFIG: config }, encoding: 'utf8',
  });
  assert.equal(execution.status, expected, execution.stderr);
  const result = execution.stdout + execution.stderr;
  log.push('$ cartazes ' + args.join(' ') + ' [saída ' + expected + ']\n' + result.replaceAll(tmp, '<temporário>').trim());
  return result;
}

function d1(state, args) {
  return command('pnpm', [...editorCli, 'd1', ...args, '--local', '--persist-to', state]);
}

async function serve(pkg, port, state, config) {
  assert.throws(() => command('lsof', ['-i', ':' + port]), { status: 1 });
  const logPath = join(tmp, 'wrangler-' + port + '.log');
  const args = ['--filter', '@cartazes/' + pkg, 'exec', 'wrangler', 'dev', '--local', '--ip', '127.0.0.1',
    '--port', String(port), '--inspector-port', String(port + 1), '--persist-to', state, ...config];
  const process = spawn('pnpm', args, { cwd: repo, env, detached: true });
  processes.push(process);
  const chunks = [];
  process.stdout.on('data', chunk => chunks.push(chunk));
  process.stderr.on('data', chunk => chunks.push(chunk));
  process.once('exit', () => writeFile(logPath, Buffer.concat(chunks)).catch(() => {}));
  for (let attempt = 0; attempt < 100 && process.exitCode === null; attempt++) {
    try { await fetch(editor(port) + '/robots.txt'); return process; } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error(Buffer.concat(chunks).toString());
}

async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  process.kill(-child.pid, 'SIGTERM');
  await exited;
}

async function api(port, route, body) {
  const response = await fetch(editor(port) + '/api/publication/' + route, {
    method: body ? 'PUT' : 'GET', headers: { Authorization: 'Bearer ' + token }, body,
  });
  assert.equal(response.status, 200, route);
  return response;
}

function siteBuild(path) {
  const dist = join(path, 'site');
  command('pnpm', ['--filter', '@cartazes/site', 'build'], {
    env: { ...env, CARTAZES_ARCHIVE_SQLITE: join(path, 'archive.sqlite'), CARTAZES_SITE_URL: site },
  });
  return cp(join(repo, "site/dist"), dist, { recursive: true }).then(() => writeFile(join(path, 'site.jsonc'), JSON.stringify({
    name: 'cartazes-site-ticket-16',
    main: join(repo, 'site/.astro/publication-worker.mjs'),
    compatibility_date: '2026-11-19',
    assets: { binding: 'ASSETS', directory: dist, run_worker_first: true, html_handling: 'force-trailing-slash' },
    r2_buckets: [{ binding: 'DERIVATIVES', bucket_name: 'cartazes-derivatives-local' }],
  })));
}

async function checkSite(browser, phase, variants) {
  const redirect = await fetch(site + permanent, { redirect: 'manual' });
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.get('location'), film);
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  await page.goto(site + permanent);
  assert.equal(page.url(), site + film);
  assert.equal(await page.locator('h1').textContent(), 'Maré de Papel');
  const references = await page.evaluate(() => {
    const image = document.querySelector('picture img');
    return [document.querySelector('link[rel=canonical]').href, document.querySelector('meta[property="og:image"]').content,
      image.getAttribute('src'), image.srcset, document.querySelector('picture source').srcset, image.currentSrc];
  });
  assert.equal(references[0], site + film);
  assert.ok(await page.locator('picture img').evaluate(image => image.complete && image.naturalWidth > 0));
  await page.screenshot({ path: join(output, phase + '-desktop.png'), fullPage: true });
  if (phase === 'restaurado') {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    for (let tab = 0; tab < 4; tab++) await page.keyboard.press("Tab");
    assert.equal(await page.locator(':focus').textContent(), 'Ampliar cartaz');
    await Promise.all([page.waitForURL(site + references[2]), page.keyboard.press("Enter")]);
    assert.equal(page.url(), site + references[2]);
    await page.goBack();
    await page.screenshot({ path: join(output, phase + '-celular.png'), fullPage: true });
  }
  await page.close();
  for (const { derivative, data } of variants) {
    const response = await fetch(site + '/' + derivative.path);
    assert.equal(response.status, 200, derivative.path);
    assert.match(response.headers.get('cache-control'), /immutable/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), data);
  }
  return references;
}

await mkdir(output, { recursive: true, mode: 0o700 });
try {
  for (const folder of [original, restored, saved]) await mkdir(folder, { mode: 0o700 });
  for (const [path, port] of [[original, ports.originalEditor], [restored, ports.restoredEditor]]) {
    await writeFile(join(path, 'config.toml'), 'repo = "."\nmasters = "masters"\nexternal_backup_marker = "external"\neditor_url = "' + editor(port) + '"\n');
  }
  const vars = join(tmp, 'editor.vars');
  await writeFile(vars, 'PUBLICATION_TOKEN=' + token + '\n', { mode: 0o600 });
  const input = color => sharp({ create: { width: 352, height: 528, channels: 3, background: color } }).png().toBuffer();
  const [oldInput, currentInput] = await Promise.all([input('#bb7529'), input('#34598f')]);
  const [previous, current] = await Promise.all([prepareImage(oldInput), prepareImage(currentInput)]);
  const oldState = join(original, ".wrangler/state");
  const newState = join(restored, 'state');
  d1(oldState, ['migrations', 'apply', 'DB']);
  const seed = join(tmp, 'seed.sql');
  const quote = value => "'" + JSON.stringify(value).replaceAll("'", "''") + "'";
  await writeFile(seed, `
    INSERT INTO films (id, public_id, slug, title, title_normalized, year, directors)
      VALUES ('film','abc1234','mare-de-papel','Maré de Papel','mare de papel',2026,'["Direção Sintética"]');
    INSERT INTO posters (id, film_id, caption, alt_text, editorial_status, is_test)
      VALUES ('poster','film','Cartaz sintético','Retângulo azul','published',1);
    INSERT INTO reproductions (id, poster_id, image_status, master, derivatives, color)
      VALUES ('reproduction','poster','ready',${quote(current.master)},${quote(current.derivatives.map(item => item.derivative))},${quote(current.color)});
    INSERT INTO films (id, public_id, title, title_normalized) VALUES ('draft','abc1235','Rascunho sintético','rascunho sintetico');
    INSERT INTO posters (id, film_id, is_test) VALUES ('draft-poster','draft',1);
  `);
  d1(oldState, ['execute', 'DB', '--file', seed]);
  const beforeEditor = await serve('editor', ports.originalEditor, oldState, ['--env-file', vars]);
  await api(ports.originalEditor, 'objects/masters/' + key(current), currentInput);
  for (const { derivative, data } of [...previous.derivatives, ...current.derivatives]) {
    await api(ports.originalEditor, 'objects/' + derivative.path, data);
  }
  const marker = join(original, 'external');
  await writeFile(marker, '');
  const old = new Date(Date.now() - 31 * 86400_000);
  await utimes(marker, old, old);
  const downloaded = cli(original, ['backup']);
  assert.match(downloaded, /1 Matrizes baixadas/);
  assert.equal((await readFile(join(original, 'data/archive.sql'), 'utf8')).includes('Rascunho sintético'), false);
  assert.match(downloaded, /cópia externa.*mais de 30 dias/);
  assert.match(cli(original, ['backup']), /0 Matrizes baixadas/);
  const local = join(original, 'masters', key(current));
  assert.deepEqual(await readFile(local), currentInput);
  const damaged = Buffer.from(currentInput);
  damaged[0] ^= 1;
  await writeFile(local, damaged);
  const report = cli(original, ['fixity'], 1);
  assert.ok(report.includes(key(current)));
  assert.match(report, /Cópia boa: R2 privado/);
  const reportDir = join(original, 'data/reports');
  const [reportName] = await readdir(reportDir);
  assert.match(reportName, /^fixity-\d{4}-\d{2}-\d{2}\.md$/);
  await copyFile(join(reportDir, reportName), join(output, reportName));
  await rm(local);
  cli(original, ['backup']);
  assert.deepEqual(await readFile(local), currentInput);
  cli(original, ['fixity']);
  await copyFile(join(original, 'data/archive.sql'), join(saved, 'archive.sql'));
  await mkdir(join(restored, 'masters'));
  await copyFile(local, join(restored, 'masters', key(current)));
  await stop(beforeEditor);
  const privateDump = join(saved, 'editor.sql');
  const editorConfig = join(original, "editor.jsonc");
  await copyFile(join(repo, "editor/wrangler.jsonc"), editorConfig);
  command("pnpm", [...editorCli, "d1", "export", "DB", "--local", "--config", editorConfig, "--output", privateDump]);
  await chmod(privateDump, 0o600);
  assert.match(await readFile(privateDump, 'utf8'), /Rascunho sintético/);
  d1(newState, ['execute', 'DB', '--file', privateDump]);
  assert.match(d1(newState, ['execute', 'DB', '--command', "SELECT title FROM films WHERE id='draft'"]), /Rascunho sintético/);
  const db = new DatabaseSync(join(restored, 'archive.sqlite'));
  try { db.exec(await readFile(join(saved, 'archive.sql'), 'utf8')); } finally { db.close(); }
  await copyFile(join(original, 'data/archive.sqlite'), join(original, 'archive.sqlite'));
  await siteBuild(original);
  await siteBuild(restored);

  const browser = await chromium.launch();
  try {
    const beforeSite = await serve('site', ports.site, oldState, ['--config', join(original, 'site.jsonc')]);
    const all = [...previous.derivatives, ...current.derivatives];
    const before = await checkSite(browser, 'original', all);
    for (const { derivative, data } of previous.derivatives) {
      const response = await fetch(site + '/' + derivative.path);
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.deepEqual(bytes, data);
      const file = join(saved, derivative.path);
      await mkdir(resolve(file, '..'), { recursive: true });
      await writeFile(file, bytes);
    }
    await stop(beforeSite);

    const afterSite = await serve('site', ports.site, newState, ['--config', join(restored, 'site.jsonc')]);
    for (const { derivative } of all) assert.equal((await fetch(site + '/' + derivative.path)).status, 404);
    const afterEditor = await serve('editor', ports.restoredEditor, newState, ['--env-file', vars]);
    await api(ports.restoredEditor, 'objects/masters/' + key(current), await readFile(join(restored, 'masters', key(current))));
    assert.match(cli(restored, ['derivatives', '--all']), new RegExp(current.derivatives.length + ' Derivados restaurados'));
    for (const { derivative } of previous.derivatives) {
      await api(ports.restoredEditor, 'objects/' + derivative.path, await readFile(join(saved, derivative.path)));
    }
    const after = await checkSite(browser, 'restaurado', all);
    assert.deepEqual(after, before);
    log.push('D1 privado restaurado: rascunho íntegro. O dump público exclui esse registro.',
      'R2 local restaurado: ' + all.length + ' caminhos antes ausentes voltaram a responder 200, incluindo ' +
        previous.derivatives.length + ' Derivados substituídos. Bytes idênticos em todos.',
      'Navegador: 301, URL canônica, srcset AVIF/JPEG, imagem carregada, compartilhamento e ampliação por teclado verificados.',
      ...all.map(({ derivative }) => derivative.path));
    await stop(afterSite);
    await stop(afterEditor);
  } finally {
    await browser.close();
  }
  await writeFile(join(output, 'resultado.txt'), log.join('\n\n') + '\n');
  console.log(log.join('\n\n'));
} finally {
  for (const child of processes.reverse()) await stop(child);
  await rm(tmp, { recursive: true, force: true });
}
