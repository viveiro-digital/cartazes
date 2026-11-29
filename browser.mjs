import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, copyFile, rename, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';

const repo = process.cwd();
const root = resolve(process.env.TICKET14_ROOT ?? '.scratch/ticket14');
const shots = join(root, 'screenshots');
const require = createRequire(join(repo, 'cli/package.json'));
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? '/tmp/cartazes14-browser/node_modules/playwright-core');
const sharp = require('sharp');
const editor = 'http://127.0.0.1:8820';
const site = 'http://127.0.0.1:8821';
const title = 'O Sinal de Papel';
const slug = '/filmes/o-sinal-de-papel-2001/';
const contact = JSON.parse(await readFile('config/site.json')).contactEmail;
const token = 'synthetic-publication-token-for-ticket14';
const oldPath = 'p/' + 'e'.repeat(64) + '/320.jpg';
const note = 'SENTINELA PRIVADA DA RETIRADA';
const hd = join(root, 'hd');
const state = join(root, 'state');
const cfg = join(root, 'config.toml');
await mkdir(shots, { recursive: true });
await mkdir(join(hd, 'masters'), { recursive: true });
await writeFile(cfg, `repo = ${JSON.stringify(repo)}\nmasters = "masters"\nexternal_masters = "hd/masters"\neditor_url = "${editor}"\nsite_url = "${site}"\n`);
const capture = (page, name) => page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
const api = (path, options) => fetch(`${editor}/api/publication/${path}`, {
  ...options, headers: { Authorization: `Bearer ${token}`, ...options?.headers },
});
const publish = (pendingErase = false) => {
  const run = spawn(process.execPath, ['cli/src/index.ts', 'publish'], {
    env: { ...process.env, CARTAZES_CONFIG: cfg, CARTAZES_PUBLICATION_TOKEN: token },
  });
  return new Promise((resolve, reject) => {
    let output = '';
    run.stdout.on('data', data => output += data);
    run.stderr.on('data', data => output += data);
    run.on('error', reject);
    run.on('close', code => {
      try {
        assert.equal(code, 0, output);
        if (pendingErase) {
          assert.match(output, /Exclusão da Matriz pendente.*Monte o HD externo/);
          assert.match(output, /Publicação concluída/);
        }
        console.log(output.trim());
        resolve();
      } catch (error) { reject(error); }
    });
  });
};
let siteProcess;
const startSite = () => {
  siteProcess = spawn('pnpm', ['--filter', '@cartazes/site', 'exec', 'wrangler', 'dev', '--local', '--ip', '127.0.0.1', '--port', '8821',
    '--inspector-port', '8823', '--persist-to', state], { detached: true, stdio: 'ignore' });
};
const stopSite = async () => {
  if (!siteProcess?.pid) return;
  const closed = new Promise(resolve => siteProcess.once('close', resolve));
  process.kill(-siteProcess.pid, 'SIGTERM');
  await closed;
  siteProcess = undefined;
};
const restartSite = async (path, predicate) => {
  await stopSite();
  startSite();
  await waitSite(path, predicate);
};
const waitSite = async (path, predicate) => {
  for (let attempt = 0; attempt < 50; attempt++) {
    const response = await fetch(site + path).catch(() => null);
    if (response?.ok && predicate(await response.text())) return;
    await delay(200);
  }
  throw new Error(`Site não atualizou ${path}.`);
};
const browser = await chromium.launch({ executablePath: process.env.CHROME_BINARY ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
try {
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await mobile.goto(editor + '/entrar');
  await mobile.locator('input[name=email]').fill('giu@example.test');
  await mobile.locator('input[name=password]').fill('Cartaz Local 2026! teste');
  await mobile.waitForFunction(() => document.querySelector('[name=cf-turnstile-response]')?.value, { timeout: 15_000 });
  await mobile.getByRole('button', { name: 'Entrar' }).click();
  await mobile.getByRole('heading', { name: 'Cadastrar cartaz' }).waitFor();
  const register = async (name, background) => {
    await mobile.goto(editor);
    await mobile.getByRole('button', { name: 'Não encontrei' }).click();
    for (const [field, value] of Object.entries({ title: name, year: '2001', directors: 'Direção Sintética',
      image_source_name: 'Oficina de teste', source_name: 'Fonte sintética', caption: 'Cartaz sintético', alt_text: 'Retângulo sintético' })) {
      await mobile.locator(`[name=${field}]`).fill(value);
    }
    const buffer = await sharp({ create: { width: 512, height: 768, channels: 3, background } }).png().toBuffer();
    await mobile.locator('input[type=file]').setInputFiles({ name: 'sintetico.png', mimeType: 'image/png', buffer });
    await mobile.getByRole('button', { name: 'Marcar para publicar' }).click();
    return await mobile.getByRole('link', { name: `Direitos e retirada de ${name}` }).getAttribute('href');
  };
  const rightsPath = await register(title, '#7894ac');
  await register('Cópia Compartilhada', '#7894ac');
  await register('Matriz Exclusiva', '#a8b0b8');
  await mobile.goto(editor + rightsPath);
  const statement = mobile.getByLabel('Declaração de direitos');
  assert.equal(await statement.inputValue(), 'CNE');
  assert.equal(await statement.locator('option').count(), 12);
  await statement.selectOption('UND');
  await mobile.getByLabel('Detentor dos direitos').fill('Detentora sintética');
  await mobile.getByLabel('Crédito da Reprodução').fill('Digitalização sintética');
  await mobile.locator('form[aria-labelledby=rights] input[name=token]').evaluate(input => input.value = 'expirado');
  await mobile.getByRole('button', { name: 'Salvar direitos' }).focus();
  const rejected = mobile.waitForResponse(response => response.request().method() === 'POST');
  await mobile.keyboard.press('Enter');
  assert.equal((await rejected).status(), 403);
  assert.match(await mobile.getByRole('alert').innerText(), /expirou/);
  assert.equal(await mobile.getByLabel('Crédito da Reprodução').inputValue(), 'Digitalização sintética');
  await capture(mobile, '01-editor-recuperacao');
  await mobile.getByRole('button', { name: 'Salvar direitos' }).focus();
  await mobile.keyboard.press('Enter');
  await mobile.getByRole('status').waitFor();
  await publish();
  const snapshot = (await (await api('snapshot')).json()).archive;
  const film = snapshot.films.find(row => row.title === title);
  const other = snapshot.films.find(row => row.title === 'Matriz Exclusiva');
  const sharedFilm = snapshot.films.find(row => row.title === 'Cópia Compartilhada');
  const posterOf = film => snapshot.posters.find(row => row.film_id === film.id);
  const reproductionOf = film => snapshot.reproductions.find(row => row.poster_id === posterOf(film).id);
  const shared = JSON.parse(reproductionOf(sharedFilm).derivatives).map(item => item.path);
  const exclusive = JSON.parse(reproductionOf(other).derivatives).map(item => item.path);
  const sharedMaster = JSON.parse(reproductionOf(film).master);
  const exclusiveMaster = JSON.parse(reproductionOf(other).master);
  const sharedFilename = `${sharedMaster.sha256}.${sharedMaster.format}`;
  const exclusiveFilename = `${exclusiveMaster.sha256}.${exclusiveMaster.format}`;
  assert.equal((await api(`objects/masters/${sharedFilename}`)).status, 200);
  await copyFile(join(root, 'masters', exclusiveFilename), join(hd, 'masters', exclusiveFilename));
  // Simula um manifesto substituído. O Derivado histórico continua servido antes da Retirada.
  const sqlite = `INSERT INTO reproduction_objects VALUES ('${posterOf(film).id}', 'derivative', '${oldPath}')`;
  execFileSync('pnpm', ['--filter', '@cartazes/editor', 'exec', 'wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', state, '--command', sqlite]);
  const oldBytes = await sharp({ create: { width: 320, height: 480, channels: 3, background: '#defabc' } }).jpeg().toBuffer();
  // A API exige o hash real para chaves novas. Implanta o objeto histórico por meio do Wrangler local.
  await writeFile(join(root, 'old.jpg'), oldBytes);
  execFileSync('pnpm', ['--filter', '@cartazes/editor', 'exec', 'wrangler', 'r2', 'object', 'put', `cartazes-derivatives-local/${oldPath}`,
    '--local', '--persist-to', state, '--file', join(root, 'old.jpg'), '--content-type', 'image/jpeg']);
  startSite();
  await waitSite(slug, body => body.includes('Digitalização sintética'));
  const desktop = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const initial = await desktop.goto(site + slug);
  const tagged = initial.headers().etag;
  if (tagged) {
    assert.match(initial.headers()['cache-control'], /no-cache/);
    const revalidated = await fetch(site + slug, { headers: { 'If-None-Match': tagged } });
    assert.equal(revalidated.status, 304);
  }
  console.log('HTML inicial ETag:', tagged ?? 'indisponível no emulador');

  const link = desktop.getByRole('link', { name: 'Pedir correção ou retirada' });
  const image = desktop.getByRole('img', { name: 'Retângulo sintético' });
  assert.ok((await link.boundingBox()).y < (await image.boundingBox()).y);
  assert.equal(await desktop.getByText('Detentora sintética').count(), 1);
  assert.equal(await desktop.getByRole('link', { name: 'Direitos autorais indeterminados' }).getAttribute('href'), 'https://rightsstatements.org/vocab/UND/1.0/');
  await capture(desktop, '02-direitos-desktop');
  const publicMobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await publicMobile.goto(site + slug);
  assert.ok((await publicMobile.getByRole('link', { name: 'Pedir correção ou retirada' }).boundingBox()).y < 844);
  await capture(publicMobile, '03-direitos-mobile');
  await publicMobile.getByRole('link', { name: 'Pedir correção ou retirada' }).click();
  assert.equal(await publicMobile.getByRole('link', { name: contact }).getAttribute('href'), `mailto:${contact}`);
  assert.equal((await fetch(site + '/' + oldPath)).status, 200);
  const sharedBefore = await fetch(site + '/' + shared[0]);
  assert.equal(sharedBefore.status, 200);
  assert.match(sharedBefore.headers.get('cache-control'), /no-cache/);
  await mobile.goto(editor + rightsPath);
  await mobile.getByLabel('Motivo da retirada', { exact: false }).fill(note);
  await mobile.getByLabel('Apagar também a Matriz', { exact: false }).check();
  await mobile.getByRole('button', { name: 'Retirar Cartaz' }).click();
  await mobile.getByRole('alert').getByText(/Marque a confirmação/).waitFor();
  await capture(mobile, '05-confirmacao-obrigatoria');
  assert.equal(await mobile.getByLabel('Motivo da retirada', { exact: false }).inputValue(), note);
  await mobile.getByLabel('Confirmo a exclusão permanente da Matriz').check();
  await mobile.getByRole('button', { name: 'Retirar Cartaz' }).click();
  await mobile.getByText('Retirada registrada em', { exact: false }).waitFor();
  await mobile.getByRole('button', { name: 'Cancelar exclusão da Matriz' }).click();
  await mobile.getByRole('status').waitFor();
  assert.equal(await mobile.getByRole('button', { name: 'Cancelar exclusão da Matriz' }).count(), 0);
  await capture(mobile, '06-exclusao-cancelada');
  const forceEarlierRequest = `UPDATE posters SET withdrawn_at = '2020-01-01' WHERE id = '${posterOf(film).id}'`;
  execFileSync('pnpm', ['--filter', '@cartazes/editor', 'exec', 'wrangler', 'd1', 'execute', 'DB', '--local',
    '--persist-to', state, '--command', forceEarlierRequest]);
  await publish();
  await restartSite(slug, body => body.includes('Cartaz retirado'));
  const response = await desktop.goto(site + '/id/' + film.public_id + '/');
  assert.equal(response.status(), 200);
  assert.equal(new URL(desktop.url()).pathname, slug);
  assert.equal(await desktop.locator('img, meta[property="og:image"], script[type="application/ld+json"]').count(), 0);
  assert.equal(await desktop.locator('meta[name=robots]').getAttribute('content'), 'noindex');
  assert.equal(await desktop.locator('time').getAttribute('datetime'), new Date().toISOString().slice(0, 10));
  if (tagged) {
    const changed = await fetch(site + slug, { headers: { 'If-None-Match': tagged } });
    assert.equal(changed.status, 200);
    assert.notEqual(changed.headers.get('etag'), tagged);
  }
  assert.ok(!(await desktop.content()).includes(note));
  await capture(desktop, '04-aviso-sem-imagem');
  for (const path of ['/sitemap.xml', '/']) assert.ok(!(await (await fetch(site + path)).text()).includes(slug));
  const gone = await fetch(site + '/' + oldPath);
  assert.equal(gone.status, 404);
  assert.equal(gone.headers.get('cache-control'), 'no-store');
  for (const path of shared) assert.equal((await fetch(site + '/' + path, { method: 'HEAD' })).status, 200);
  assert.equal((await api(`objects/masters/${sharedFilename}`)).status, 200);
  assert.ok(await stat(join(root, 'masters', sharedFilename)));
  await mobile.goto(editor + '/direitos/' + posterOf(other).id);
  await mobile.getByLabel('Motivo da retirada', { exact: false }).fill(note);
  await mobile.getByLabel('Apagar também a Matriz', { exact: false }).check();
  await mobile.getByLabel('Confirmo a exclusão permanente da Matriz').check();
  await capture(mobile, '07-pedido-exclusao-mobile');
  await mobile.getByRole('button', { name: 'Retirar Cartaz' }).click();
  await mobile.getByText('Retirada registrada em', { exact: false }).waitFor();
  await rename(hd, hd + '-desmontado');
  await publish(true);
  await mobile.reload();
  await mobile.getByText('Exclusão da Matriz pendente.', { exact: false }).waitFor();
  await capture(mobile, '08-limpeza-pendente');
  const pending = await (await api('status')).json();
  assert.equal(pending.masterErasuresPending, true);
  assert.equal(pending.readyChanges, 0);
  await mobile.goto(editor + '/direitos/' + posterOf(sharedFilm).id);
  await mobile.getByLabel('Detentor dos direitos').fill('Alteração com HD desmontado');
  await mobile.getByRole('button', { name: 'Salvar direitos' }).click();
  await mobile.getByRole('status').waitFor();
  await publish(true);
  await restartSite('/filmes/copia-compartilhada-2001/', body => body.includes('Alteração com HD desmontado'));
  const next = await (await api('status')).json();
  assert.equal(next.readyChanges, 0);
  assert.equal(next.masterErasuresPending, true);
  for (const path of exclusive) assert.equal((await fetch(site + '/' + path)).status, 404);
  assert.equal((await api(`objects/masters/${exclusiveFilename}`)).status, 200);
  await rename(hd + '-desmontado', hd);
  await publish();
  assert.ok(!(await (await api('status')).json()).masterErasuresPending);
  await mobile.goto(editor + '/direitos/' + posterOf(other).id);
  await mobile.getByText('Exclusão da Matriz concluída em', { exact: false }).waitFor();
  await capture(mobile, '09-limpeza-concluida');
  for (const path of exclusive) assert.equal((await fetch(site + '/' + path)).status, 404);
  assert.equal((await api(`objects/masters/${exclusiveFilename}`)).status, 404);
  for (const directory of [join(root, 'masters'), join(hd, 'masters')]) {
    await assert.rejects(stat(join(directory, exclusiveFilename)), { code: 'ENOENT' });
  }
  for (const path of ['data/archive.sql', 'data/archive.csv', 'data/archive.sqlite']) {
    assert.ok(!(await readFile(path)).includes(note), path);
  }
  assert.ok(!(await readFile('data/archive.csv', 'utf8')).includes(film.public_id));
  const db = new DatabaseSync('data/archive.sqlite', { readOnly: true });
  try {
    assert.deepEqual(db.prepare('SELECT slug FROM withdrawal_notices ORDER BY slug').all().map(row => row.slug), ['matriz-exclusiva-2001', 'o-sinal-de-papel-2001']);
    assert.equal(db.prepare('SELECT count(*) AS n FROM posters').get().n, 1);
    const rights = db.prepare('SELECT rights_statement, rights_statement_uri FROM posters').get();
    assert.equal(rights.rights_statement, 'CNE');
    assert.equal(rights.rights_statement_uri, 'http://rightsstatements.org/vocab/CNE/1.0/');
  } finally { db.close(); }
  console.log('OK: direitos, teclado, celular, contato, retirada, cache, compartilhamento, export e Matriz no HD, Mac e R2.');
} finally {
  await stopSite();
  await browser.close();
}
