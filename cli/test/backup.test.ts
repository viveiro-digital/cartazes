import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'cartazes-backup-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const masters = join(root, 'masters');
  const remote = join(root, 'remote');
  const config = join(root, 'config.toml');
  mkdirSync(remote);
  writeFileSync(config, 'repo = "."\nmasters = "masters"\neditor_url = "http://localhost:8787"\nexternal_masters = "hd"\nexternal_backup_marker = "external"\n');
  const preload = join(root, 'preload.mjs');
  writeFileSync(preload, `
    import { readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
    import { join } from 'node:path';
    globalThis.fetch = async (url, options) => {
      const path = new URL(url).pathname.replace('/api/publication/', '');
      const remote = ${JSON.stringify(remote)};
      if (path === 'snapshot') return Response.json(JSON.parse(readFileSync(${JSON.stringify(join(root, 'snapshot.json'))})));
      if (path === 'legacy-masters') return Response.json({ names: readdirSync(remote), cursor: null });
      if (path === 'master-inputs') return Response.json([]);
      if (path.startsWith('objects/masters/') && options.method === 'DELETE') {
        rmSync(join(remote, path.split('/').at(-1)));
        return Response.json({ ok: true });
      }
      if (path === 'masters') return Response.json((existsSync(join(remote, '..', 'erasing')) ? [] : readdirSync(remote)).map(filename => {
        const [sha256, format] = filename.split('.');
        return JSON.stringify({sha256, format});
      }));
      if (path.startsWith('objects/masters/') && options.method === 'GET') {
        const filename = path.split('/').at(-1);
        if (!readdirSync(remote).includes(filename)) return new Response(null, { status: 404 });
        return new Response(readFileSync(join(remote, filename)));
      }
      throw new Error(path);
    };
  `);
  writeFileSync(join(root, 'snapshot.json'), JSON.stringify({
    archive: { films: [], posters: [], reproductions: [], sources: [], collections: [], agents: [], credits: [], external_ids: [] }, ready: [],
  }));
  const run = (...args: string[]) => spawnSync(process.execPath, [
    '--import', preload, fileURLToPath(new URL('../src/index.ts', import.meta.url)), ...args,
  ], {
    cwd: root, encoding: 'utf8',
    env: { ...process.env, CARTAZES_CONFIG: config, CARTAZES_PUBLICATION_TOKEN: 'synthetic-publication-token-for-tests' },
  });
  return { root, masters, remote, run };
}

test('backup baixa a Matriz ausente, exporta o Acervo e avisa sobre a cópia externa antiga', t => {
  const { root, masters, remote, run } = fixture(t);
  const bytes = Buffer.from('Matriz sintética');
  const name = createHash('sha256').update(bytes).digest('hex') + '.png';
  writeFileSync(join(remote, name), bytes);
  const external = join(root, 'external');
  writeFileSync(external, '');
  const old = new Date(Date.now() - 31 * 86400_000);
  utimesSync(external, old, old);

  const result = run('backup');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /cópia externa.*mais de 30 dias/i);
  assert.deepEqual(readFileSync(join(masters, name)), bytes);
  assert.match(readFileSync(join(root, 'data/archive.sql'), 'utf8'), /CREATE TABLE archive_metadata/);

  writeFileSync(external, '');
  const repeated = run('backup');
  assert.equal(repeated.status, 0, repeated.stderr);
  assert.match(repeated.stdout, /0 Matrizes baixadas/);
  assert.doesNotMatch(repeated.stderr, /cópia externa/i);

  rmSync(join(masters, name));
  writeFileSync(join(remote, name), 'Arquivo diferente sob a mesma chave');
  const corrupted = run('backup');
  assert.equal(corrupted.status, 1);
  assert.ok(corrupted.stderr.includes(name));
  assert.throws(() => readFileSync(join(masters, name)), { code: 'ENOENT' });
});

test('fixity confere a cópia do HD e denuncia divergência no Mac e no R2', t => {
  const { root, masters, remote, run } = fixture(t);
  const bytes = Buffer.from('Matriz sintética');
  const name = createHash('sha256').update(bytes).digest('hex') + '.png';
  mkdirSync(masters);
  mkdirSync(join(root, 'hd'));
  writeFileSync(join(root, 'hd', name), bytes);
  writeFileSync(join(remote, name), 'objeto legado alterado');
  writeFileSync(join(masters, name), 'Mac alterado');

  const result = run('fixity');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Mac alterada.*HD externo íntegra.*Cópia boa: HD externo/i);
  const reports = join(root, 'data/reports');
  const report = readdirSync(reports).find(name => /^fixity-\d{4}-\d{2}-\d{2}\.md$/.test(name))!;
  assert.match(readFileSync(join(reports, report), 'utf8'), /1 entradas conferidas no R2 privado/);

  rmSync(join(masters, name));
  assert.equal(run('backup').status, 0);
  assert.deepEqual(readFileSync(join(masters, name)), bytes);
  assert.equal(run('fixity').status, 1);
  writeFileSync(join(remote, name), bytes);
  assert.equal(run('fixity').status, 0);
  rmSync(join(root, 'hd'), { recursive: true });
  const unmounted = run('fixity');
  assert.equal(unmounted.status, 1);
  assert.equal(unmounted.stderr.trim(), 'HD indisponível. Conferência do HD não realizada.');
});

test('cleanup-masters simula e remove somente Matrizes legadas verificadas no Mac, no HD e no R2', t => {
  const { root, masters, remote, run } = fixture(t);
  mkdirSync(masters);
  const hd = join(root, 'hd');
  for (const variant of ['íntegra', 'Mac ausente', 'Mac alterado', 'R2 alterado', 'HD alterado', 'HD ausente']) {
    const bytes = Buffer.from(variant);
    const name = createHash('sha256').update(bytes).digest('hex') + '.png';
    if (variant !== 'Mac ausente') writeFileSync(join(masters, name), variant === 'Mac alterado' ? 'divergente' : bytes);
    writeFileSync(join(remote, name), variant === 'R2 alterado' ? 'divergente' : bytes);
  }
  for (const args of [['cleanup-masters'], ['cleanup-masters', '--dry-run']]) {
    assert.match(run(...args).stderr, /6 Matrizes preservadas no R2: HD desmontado \(6\)/);
    assert.equal(readdirSync(remote).length, 6);
  }
  mkdirSync(hd);
  for (const variant of ['íntegra', 'R2 alterado', 'HD alterado']) {
    const name = createHash('sha256').update(variant).digest('hex') + '.png';
    writeFileSync(join(hd, name), variant === 'HD alterado' ? 'divergente' : variant);
  }
  const dryRun = run('cleanup-masters', '--dry-run');
  assert.match(dryRun.stdout, /Removeria:/);
  assert.match(dryRun.stderr, /5 Matrizes preservadas/);
  assert.equal(readdirSync(remote).length, 6);
  const result = run('cleanup-masters');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Entrada processada:/);
  assert.match(result.stderr, /HD: Matriz ausente \(1\)/);
  assert.match(result.stderr, /HD: Matriz alterada \(1\)/);
  assert.equal(readdirSync(remote).length, 5);
  assert.doesNotMatch(run('cleanup-masters').stdout, /Entrada processada:/);
});

test('backup não recupera Matriz fora do inventário durante a exclusão', t => {
  const { root, masters, remote, run } = fixture(t);
  const bytes = Buffer.from('Matriz em exclusão');
  const name = createHash('sha256').update(bytes).digest('hex') + '.png';
  writeFileSync(join(remote, name), bytes);
  writeFileSync(join(root, 'erasing'), '');
  const result = run('backup');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readdirSync(masters), []);
  assert.deepEqual(readdirSync(remote), [name]);
});
