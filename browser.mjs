import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const repo = process.cwd();
const root = resolve(process.env.TICKET23_ROOT ?? '.scratch/ticket23-rodada1');
const state = join(root, 'state');
const shots = join(root, 'capturas');
const mac = join(root, 'masters');
const hd = join(root, 'hd');
const copies = join(hd, 'masters');
const marker = join(hd, 'ultima-copia');
const require = createRequire(join(repo, 'cli/package.json'));
const sharp = require('sharp');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright-core');
const editor = 'http://127.0.0.1:8820';
const site = 'http://127.0.0.1:8821';
const token = 'synthetic-publication-token-for-ticket23';
const title = 'O Sinal de Papel';
const film = '/filmes/o-sinal-de-papel-2001/';
const config = join(root, 'cli.toml');
const faults = join(root, 'faults.mjs');
await mkdir(shots, { recursive: true });
await mkdir(copies, { recursive: true });
await writeFile(config, `repo = ${JSON.stringify(repo)}\nmasters = "masters"\nexternal_masters = "hd/masters"\nexternal_backup_marker = "hd/ultima-copia"\neditor_url = "${editor}"\nsite_url = "${site}"\n`);
await writeFile(faults, `
  import fs from 'node:fs/promises';
  import { syncBuiltinESMExports } from 'node:module';
  const write = fs.writeFile;
  fs.writeFile = async (path, bytes, options) => {
    if (process.env.TICKET23_FAULT === 'disk' && /masters\\/[a-f0-9]{64}\\.png\\..+\\.tmp$/.test(path)) {
      await write(path, bytes.subarray(0, 12), options);
      throw Object.assign(new Error('ENOSPC sintético após escrita parcial'), { code: 'ENOSPC' });
    }
    return write(path, bytes, options);
  };
  syncBuiltinESMExports();
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (process.env.TICKET23_FAULT === 'network' && options?.method === 'DELETE') {
      throw new Error('Rede interrompida antes do DELETE');
    }
    return fetchOriginal(url, options);
  };
`);
function cli(args, expected = 0, fault = '') {
  const result = spawnSync(process.execPath, ['--import', faults, 'cli/src/index.ts', ...args], {
    encoding: 'utf8', env: { ...process.env, CARTAZES_CONFIG: config, CARTAZES_PUBLICATION_TOKEN: token, TICKET23_FAULT: fault },
  });
  const output = result.stdout + result.stderr;
  assert.equal(result.status, expected, output);
  console.log('cartazes', args.join(' '), fault, output.trim());
  return output;
}
const api = (path, options = {}) => fetch(editor + '/api/publication/' + path, {
  ...options, headers: { Authorization: 'Bearer ' + token, ...options.headers },
});
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BINARY ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});
let siteProcess;
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const capture = name => page.screenshot({ path: join(shots, name + '.png'), fullPage: true });
  await page.goto(editor + '/entrar');
  await page.locator('input[name=email]').fill('giu@example.test');
  await page.locator('input[name=password]').fill('Cartaz Local 2026! teste');
  await page.waitForFunction(() => document.querySelector('[name=cf-turnstile-response]')?.value);
  await page.getByRole('button', { name: 'Entrar' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Cadastrar cartaz' }).waitFor();

  async function register(name, background) {
    await page.goto(editor);
    await page.getByRole('button', { name: 'Não encontrei' }).click();
    for (const [field, value] of Object.entries({ title: name, year: '2001', directors: 'Direção Sintética',
      image_source_name: 'Oficina de teste', source_name: 'Fonte sintética', caption: 'Cartaz sintético', alt_text: 'Retângulo sintético' })) {
      await page.locator(`[name=${field}]`).fill(value);
    }
    const buffer = await sharp({ create: { width: 512, height: 768, channels: 3, background } }).png().toBuffer();
    await page.locator('input[type=file]').setInputFiles({ name: 'sintetico.png', mimeType: 'image/png', buffer });
    await page.getByRole('button', { name: 'Marcar para publicar' }).click();
    const rights = await page.getByRole('link', { name: `Direitos e retirada de ${name}` }).getAttribute('href');
    const { pending } = await (await api('status')).json();
    return { rights, buffer, input: `images/${pending.find(item => item.title === name).id}/input` };
  }

  const { rights, buffer, input } = await register(title, '#7894ac');
  const name = sha(buffer) + '.png';
  const legacy = 'objects/masters/' + name;
  const pending = async () => {
    const response = await api(input);
    assert.equal(response.status, 200);
    assert.equal(sha(Buffer.from(await response.arrayBuffer())), sha(buffer));
  };
  await pending();
  assert.match(cli(['fixity']), /1 entradas conferidas no R2 privado.*0 divergências/);
  assert.match(cli(['publish'], 1, 'disk'), /ENOSPC/);
  await pending();
  assert.deepEqual(await readdir(mac), ['.incoming']);
  await page.reload();
  await capture('01-entrada-preservada-apos-disco-cheio');

  await rename(hd, hd + '-desmontado');
  assert.match(cli(['publish']), /1 Matriz preservada no R2: HD desmontado/);
  await pending();
  assert.equal((await (await api('status')).json()).readyChanges, 0);
  await page.reload();
  await capture('05-publicado-com-segunda-copia-no-r2');
  await rename(hd + '-desmontado', hd);
  assert.match(cli(['publish']), /HD: Matriz ausente/);
  await writeFile(join(copies, name), 'cópia divergente');
  assert.match(cli(['cleanup-masters', '--dry-run']), /HD: Matriz alterada/);
  await pending();
  await copyFile(join(mac, name), join(copies, name));
  assert.match(cli(['publish'], 1, 'network'), /Rede interrompida/);
  await pending();
  assert.equal(sha(await readFile(join(mac, name))), sha(buffer));
  assert.equal((await (await api('status')).json()).masterInputsPending, true);
  cli(['publish']);
  assert.equal((await api(input)).status, 404);
  assert.equal((await api(legacy)).status, 404);
  assert.equal((await (await api('status')).json()).masterInputsPending, undefined);

  assert.equal((await api(legacy, { method: 'PUT', body: buffer })).status, 200);
  assert.match(cli(['cleanup-masters', '--dry-run']), /Removeria/);
  assert.equal((await api(legacy)).status, 200);
  assert.match(cli(['cleanup-masters']), /Entrada processada/);
  assert.equal((await api(legacy)).status, 404);

  await copyFile(join(mac, name), join(copies, name));
  await writeFile(marker, '');
  const old = new Date(Date.now() - 31 * 86400_000);
  await utimes(marker, old, old);
  assert.match(cli(['backup']), /mais de 30 dias/);
  await rm(join(mac, name));
  assert.match(cli(['fixity'], 1), /Cópia boa: HD externo/);
  cli(['backup']);
  assert.equal(sha(await readFile(join(mac, name))), sha(buffer));
  assert.match(cli(['fixity']), /0 entradas conferidas no R2 privado.*0 divergências/);

  const snapshot = (await (await api('snapshot')).json()).archive;
  const variants = JSON.parse(snapshot.reproductions[0].derivatives);
  siteProcess = spawn('pnpm', ['--filter', '@cartazes/site', 'exec', 'wrangler', 'dev', '--local', '--ip', '127.0.0.1',
    '--port', '8821', '--inspector-port', '8823', '--persist-to', state], { detached: true, stdio: 'ignore' });
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    ready = Boolean((await fetch(site + film).catch(() => null))?.ok);
    if (ready) break;
    await delay(200);
  }
  assert.ok(ready);
  const desktop = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await desktop.goto(site + film);
  await desktop.getByRole('img', { name: 'Retângulo sintético' }).waitFor();
  await desktop.screenshot({ path: join(shots, '02-filme-publicado.png'), fullPage: true });
  const remote = await Promise.all(variants.map(async ({ path, sha256 }) => {
    const response = await fetch(site + '/' + path);
    assert.equal(response.status, 200);
    assert.equal(sha(Buffer.from(await response.arrayBuffer())), sha256);
    return response.headers.get('etag');
  }));
  for (const { path } of variants) {
    execFileSync('pnpm', ['--filter', '@cartazes/editor', 'exec', 'wrangler', 'r2', 'object', 'delete',
      'cartazes-derivatives-local/' + path, '--local', '--persist-to', state]);
  }
  assert.equal((await fetch(site + '/' + variants[0].path)).status, 404);
  assert.match(cli(['derivatives', '--all']), new RegExp(variants.length + ' Derivados restaurados'));
  for (const [index, { path, sha256 }] of variants.entries()) {
    const response = await fetch(site + '/' + path);
    assert.equal(response.status, 200);
    assert.equal(sha(Buffer.from(await response.arrayBuffer())), sha256);
    assert.equal(response.headers.get('etag'), remote[index]);
  }
  console.log('URLs, SHA-256 e ETags preservados após restauração a partir do HD.');

  const pendingUpload = await register('Entrada Sem Publicação', '#cda781');
  const uploadKey = 'cartazes-masters-local/uploads/' + pendingUpload.input.split('/')[1];
  const getUpload = () => spawnSync('pnpm', ['--filter', '@cartazes/editor', 'exec', 'wrangler', 'r2', 'object', 'get',
    uploadKey, '--local', '--persist-to', state, '--file', join(root, 'pending.png')], { encoding: 'utf8' });
  for (const path of [rights, pendingUpload.rights]) {
    await page.goto(editor + path);
    await page.getByLabel('Apagar também a Matriz', { exact: false }).check();
    await page.getByLabel('Confirmo a exclusão permanente da Matriz').check();
    await page.getByRole('button', { name: 'Retirar Cartaz' }).focus();
    await page.keyboard.press('Enter');
    await page.getByText('Retirada registrada em', { exact: false }).waitFor();
  }
  await page.goto(editor + rights);
  await rename(hd, hd + '-desmontado');
  assert.match(cli(['publish']), /Monte o HD externo/);
  assert.equal(getUpload().status, 0);
  assert.deepEqual(await readFile(join(root, 'pending.png')), pendingUpload.buffer);
  assert.equal((await (await api('status')).json()).masterErasuresPending, true);
  assert.equal(sha(await readFile(join(mac, name))), sha(buffer));
  await page.reload();
  await page.getByText('Exclusão da Matriz pendente.', { exact: false }).waitFor();
  await capture('03-hd-desmontado');
  await rename(hd + '-desmontado', hd);
  cli(['publish']);
  await page.reload();
  await page.getByText('Exclusão da Matriz concluída em', { exact: false }).waitFor();
  await capture('04-exclusao-concluida');
  for (const directory of [mac, copies]) await assert.rejects(readFile(join(directory, name)), { code: 'ENOENT' });
  assert.equal((await api(legacy)).status, 404);
  assert.equal((await api(input)).status, 404);
  assert.notEqual(getUpload().status, 0);
  assert.equal((await (await api('status')).json()).masterErasuresPending, undefined);
  console.log('OK: disco cheio, rede, R2 local, backup, fixity, URLs restauradas e Retirada com HD desmontado.');
} finally {
  if (siteProcess?.pid) process.kill(-siteProcess.pid, 'SIGTERM');
  await browser.close();
}

