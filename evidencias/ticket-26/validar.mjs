// macOS, Node da .node-version e dependências instaladas. Execute da raiz do checkout.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout } from 'node:timers/promises';

const repo = process.cwd();
const root = mkdtempSync(join(tmpdir(), 'cartazes-26-'));
const port = 8820;
const inspector = 8821;
const token = 'ticket-26-token-local-totalmente-sintetico';
const origin = `http://127.0.0.1:${port}`;
const config = join(root, 'backup.toml');
const editorConfig = join(root, 'wrangler.jsonc');
const state = join(root, 'state');
const isolatedRepo = join(root, 'repo');
const mac = join(root, 'masters');
const image = join(root, 'sintetico.dmg');
const volumeName = `HD-Acervo-Sintetico-${process.pid}`;
const volume = join('/Volumes', volumeName);
const hd = join(volume, 'backup/masters');
const marker = join(volume, 'ultima-copia-confirmada');
const env = { ...process.env, CARTAZES_CONFIG: config, CARTAZES_PUBLICATION_TOKEN: token, CI: 'true' };

function command(file, args, options = {}) {
  const result = spawnSync(file, args, { env, encoding: 'utf8', ...options });
  if (result.error) throw result.error;
  return result;
}

function ok(file, args, options) {
  const result = command(file, args, options);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return result.stdout;
}

function wrangler(...args) {
  return ok('pnpm', ['--dir', 'editor', 'exec', 'wrangler', ...args]);
}

function cli(label, status, expected, action = 'backup') {
  const result = command(process.execPath, ['cli/src/index.ts', action]);
  const output = result.stdout + result.stderr;
  console.log(`\n## ${label}\n$ cartazes ${action}\n${output.trim().replaceAll(root, '<estado>').replaceAll(volume, '/Volumes/HD-Acervo-Sintetico')}\nSaída: ${result.status}`);
  assert.equal(result.status, status, output);
  assert.match(output, expected);
}

function configure(uuid, destination = hd) {
  writeFileSync(config, `repo = "${isolatedRepo}"\nmasters = "${mac}"\neditor_url = "${origin}"\nexternal_masters = "${destination}"\nexternal_volume_uuid = "${uuid}"\nexternal_backup_marker = "${marker}"\neditor_wrangler_config = "${editorConfig}"\n`);
}

const id = value => String(value).padStart(26, '0');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const files = new Map();
const uploaded = Buffer.from('Upload pendente sintético');
const uploadKey = `uploads/${id(5)}`;
const readyUploadKey = `uploads/${id(2)}`;
let server;
try {
  for (const reserved of [port, inspector]) {
    assert.equal(command('lsof', ['-i', `:${reserved}`]).status, 1, `Porta ${reserved} indisponível.`);
  }
  mkdirSync(mac);
  mkdirSync(state);
  mkdirSync(join(root, '.wrangler'));
  symlinkSync(state, join(root, '.wrangler/state'));
  writeFileSync(editorConfig, readFileSync('editor/wrangler.jsonc', 'utf8')
    .replace('"main": "src/index.ts"', `"main": "${resolve('editor/src/index.ts')}"`));
  const local = ['--local', '--persist-to', state];
  wrangler('d1', 'migrations', 'apply', 'DB', ...local);

  const sql = [];
  for (const [i, title] of [[1, 'Matriz no Mac'], [2, 'Matriz no R2'], [3, 'Exclusão pendente'], [4, 'Exclusão concluída'], [5, 'Upload pendente']]) {
    const bytes = i === 1 ? randomBytes(2 * 1024 * 1024) : Buffer.from(title);
    const name = `${sha(bytes)}.png`;
    files.set(i, { name, bytes });
    if (i !== 2 && i !== 5) writeFileSync(join(mac, name), bytes);
    sql.push(`INSERT INTO films (id, public_id, title, title_normalized) VALUES ('${id(i)}','${id(i)}','${title}','${title}');`,
      `INSERT INTO posters (id, film_id, is_test, erase_master, master_erase_committed_at, master_erased_at) VALUES ('${id(i)}','${id(i)}',1,${i === 3 ? 1 : 0},${i === 4 ? "'2026-11-29'" : 'NULL'},${i === 4 ? "'2026-11-29'" : 'NULL'});`,
      `INSERT INTO reproductions (id, poster_id, image_status, master, upload_key) VALUES ('${id(i)}','${id(i)}','${i === 5 ? 'pending' : 'ready'}',${i === 5 ? 'NULL' : `'{"sha256":"${sha(bytes)}","format":"png"}'`},${i === 5 ? `'${uploadKey}'` : i === 2 ? `'${readyUploadKey}'` : 'NULL'});`);
  }
  const seed = join(root, 'seed.sql');
  writeFileSync(seed, sql.join('\n'));
  wrangler('d1', 'execute', 'DB', ...local, '--file', seed);
  const r2 = join(root, 'r2.bin');
  writeFileSync(r2, files.get(2).bytes);
  wrangler('r2', 'object', 'put', `cartazes-masters-local/${readyUploadKey}`, ...local, '--file', r2);
  writeFileSync(r2, uploaded);
  wrangler('r2', 'object', 'put', `cartazes-masters-local/${uploadKey}`, ...local, '--file', r2);

  server = spawn('pnpm', ['--dir', 'editor', 'exec', 'wrangler', 'dev', '--local', '--persist-to', state,
    '--port', String(port), '--inspector-port', String(inspector), '--var', `PUBLICATION_TOKEN:${token}`, '--show-interactive-dev-session=false'], {
    env, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { serverLog += String(chunk); });
  let ready = false;
  for (let i = 0; i < 80 && !ready && server.exitCode === null; i++) {
    ready = await fetch(`${origin}/api/publication/masters`, { headers: { Authorization: `Bearer ${token}` } })
      .then(response => response.ok).catch(() => false);
    if (!ready) await setTimeout(250);
  }
  assert.ok(ready, serverLog);
  // O diretório repo da CLI é isolado; o Wrangler é resolvido nas dependências do editor.
  mkdirSync(isolatedRepo);
  symlinkSync(join(repo, 'editor'), join(isolatedRepo, 'editor'));

  ok('hdiutil', ['create', '-size', '80m', '-fs', 'APFS', '-volname', volumeName, image]);
  configure('DESMONTADO');
  cli('HD desmontado', 0, /Cópia externa pendente/);
  assert.ok(existsSync(join(root, 'repo/data/archive.sqlite')));
  assert.ok(!existsSync(join(mac, files.get(2).name)));

  ok('hdiutil', ['attach', image, '-nobrowse']);
  const info = ok('diskutil', ['info', '-plist', volume]);
  const uuid = ok('plutil', ['-extract', 'VolumeUUID', 'raw', '-o', '-', '-'], { input: info }).trim();
  configure('00000000-0000-0000-0000-000000000000');
  cli('Volume errado no caminho configurado', 1, /HD diferente do configurado/);
  assert.ok(!existsSync(join(volume, 'backup')));
  cli('Limpeza do R2 com volume errado', 0, /Matriz preservada no R2.*HD diferente do configurado/, 'cleanup-masters');
  configure(uuid, join(root, 'destino-local'));
  cli('Destino no Mac', 1, /HD externo sob \/Volumes/);
  assert.ok(!existsSync(join(root, 'destino-local')));
  cli('Limpeza do R2 com destino no Mac', 0, /Matriz preservada no R2.*HD externo sob \/Volumes/, 'cleanup-masters');

  configure(uuid);
  cli('Backup integral', 0, /2 Matrizes copiadas · 0 já presentes · 0 com divergência · marcador: \d{4}-/);
  assert.deepEqual(readFileSync(join(mac, files.get(2).name)), files.get(2).bytes);
  for (const i of [1, 2]) assert.deepEqual(readFileSync(join(hd, files.get(i).name)), files.get(i).bytes);
  for (const i of [3, 4]) assert.ok(!existsSync(join(hd, files.get(i).name)));
  assert.deepEqual(readFileSync(join(volume, 'backup', uploadKey)), uploaded);
  assert.deepEqual(readFileSync(join(volume, 'backup', readyUploadKey)), files.get(2).bytes);
  for (const file of ['archive.sql', 'archive.csv', 'archive.sqlite']) {
    assert.deepEqual(readFileSync(join(volume, 'backup', file)), readFileSync(join(root, 'repo/data', file)));
  }
  const restored = new DatabaseSync(':memory:');
  restored.exec(readFileSync(join(volume, 'backup/editor.sql'), 'utf8'));
  assert.equal(restored.prepare('select count(*) AS total from films').get().total, 5);
  restored.close();

  const unchanged = ['archive.sql', 'archive.csv', uploadKey, `masters/${files.get(1).name}`]
    .map(path => [join(volume, 'backup', path), statSync(join(volume, 'backup', path)).ino]);
  cli('Repetição incremental', 0, /0 Matrizes copiadas · 2 já presentes · 0 com divergência/);
  for (const [path, ino] of unchanged) assert.equal(statSync(path).ino, ino);

  wrangler('d1', 'execute', 'DB', ...local, '--command', "UPDATE films SET title = 'Rascunho revisado' WHERE id = '" + id(5) + "'");
  cli('Atualização incremental do dump do Editor', 0, /0 Matrizes copiadas · 2 já presentes/);
  assert.match(readFileSync(join(volume, 'backup/editor.sql'), 'utf8'), /Rascunho revisado/);
  for (const [path, ino] of unchanged) assert.equal(statSync(path).ino, ino);

  const matrix = join(hd, files.get(1).name);
  const backupMarker = readFileSync(marker, 'utf8');
  const markerTime = statSync(marker).mtimeMs;
  const assertMarkerPreserved = () => {
    assert.equal(readFileSync(marker, 'utf8'), backupMarker);
    assert.equal(statSync(marker).mtimeMs, markerTime);
  };
  writeFileSync(matrix, 'conteúdo divergente');
  cli('Matriz divergente', 1, /1 com divergência/);
  assert.equal(readFileSync(matrix, 'utf8'), 'conteúdo divergente');
  assertMarkerPreserved();

  rmSync(matrix);
  const filler = join(volume, 'preenchimento-sintetico');
  const full = command('dd', ['if=/dev/zero', `of=${filler}`, 'bs=1m', 'count=100']);
  assert.match(full.stderr, /No space left on device/);
  cli('HD cheio', 1, /ENOSPC/);
  assert.ok(!existsSync(matrix));
  assertMarkerPreserved();
  rmSync(filler);

  const upload = join(volume, 'backup', uploadKey);
  renameSync(upload, `${upload}.anterior`);
  symlinkSync(join(root, 'arquivo-fora-do-HD'), upload);
  cli('Redirecionamento de arquivo para fora do HD', 1, /Arquivo inválido no HD/);
  assertMarkerPreserved();
  assert.ok(!existsSync(join(root, 'arquivo-fora-do-HD')));
  rmSync(upload);
  renameSync(`${upload}.anterior`, upload);

  cli('Retomada após corrigir os erros', 0, /0 Matrizes copiadas · 2 já presentes/);
  assert.notEqual(readFileSync(marker, 'utf8'), backupMarker);
  assert.deepEqual(readFileSync(matrix), files.get(1).bytes);
  // As Matrizes em exclusão são deliberadamente visíveis ao fixity até a limpeza do Mac.
  for (const i of [3, 4]) rmSync(join(mac, files.get(i).name));
  cli('Fixity após backup', 0, /0 divergências ou falhas/, 'fixity');

  wrangler('r2', 'object', 'delete', `cartazes-masters-local/${readyUploadKey}`, ...local);
  cli('Upload removido do R2 com confirmação pendente no D1', 0, /Upload já limpo no R2.*Matriz conferida no Mac e no HD/);
  wrangler('r2', 'object', 'delete', `cartazes-masters-local/${uploadKey}`, ...local);
  const lastMarker = readFileSync(marker, 'utf8');
  cli('Upload pendente ausente sem Matriz pronta', 1, /Upload pendente ausente no R2.*reenvie pelo Editor/);
  assert.equal(readFileSync(marker, 'utf8'), lastMarker);
} finally {
  if (server && server.exitCode === null) process.kill(-server.pid, 'SIGTERM');
  if (existsSync(volume)) ok('hdiutil', ['detach', volume]);
  rmSync(root, { recursive: true, force: true });
}
