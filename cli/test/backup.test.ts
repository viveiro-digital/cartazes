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
  writeFileSync(config, 'repo = "."\nmasters = "masters"\neditor_url = "http://localhost:8787"\nexternal_backup_marker = "external"\n');
  const preload = join(root, 'preload.mjs');
  writeFileSync(preload, `
    import { readFileSync, readdirSync } from 'node:fs';
    import { join } from 'node:path';
    globalThis.fetch = async (url, options) => {
      const path = new URL(url).pathname.replace('/api/publication/', '');
      const remote = ${JSON.stringify(remote)};
      if (path === 'snapshot') return Response.json(JSON.parse(readFileSync(${JSON.stringify(join(root, 'snapshot.json'))})));
      if (path === 'masters') return Response.json(readdirSync(remote).map(filename => {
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
    archive: { films: [], posters: [], reproductions: [], sources: [], collections: [], external_ids: [] }, ready: [],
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

test('fixity aponta a Matriz alterada e a cópia boa, mesmo sem confiar no metadado do R2', t => {
  const { root, masters, remote, run } = fixture(t);
  const bytes = Buffer.from('Matriz sintética');
  const name = createHash('sha256').update(bytes).digest('hex') + '.png';
  mkdirSync(masters);
  writeFileSync(join(masters, name), bytes);
  writeFileSync(join(remote, name), bytes);
  const corrupted = Buffer.from(bytes);
  corrupted[0] ^= 1;
  writeFileSync(join(masters, name), corrupted);

  const result = run('fixity');
  assert.equal(result.status, 1);
  assert.match(result.stderr, new RegExp(name.replace('.', '\\.')));
  assert.match(result.stderr, /cópia boa: R2 privado/i);
  const reports = join(root, 'data/reports');
  const report = readdirSync(reports).find(name => /^fixity-\d{4}-\d{2}-\d{2}\.md$/.test(name));
  assert.ok(report);
  const text = readFileSync(join(reports, report), 'utf8');
  assert.ok(text.includes(name));
  assert.match(text, /alterada.*íntegra.*R2 privado/i);
  assert.deepEqual(readFileSync(join(masters, name)), corrupted);

  writeFileSync(join(masters, name), bytes);
  assert.equal(run('fixity').status, 0);
  writeFileSync(join(remote, name), corrupted);
  const remoteDamaged = run('fixity');
  assert.equal(remoteDamaged.status, 1);
  assert.match(remoteDamaged.stderr, /cópia boa: Mac/i);
});

test('fixity verifica todas as Matrizes locais e amostra dez no R2 quando estão íntegras', t => {
  const { masters, remote, run } = fixture(t);
  mkdirSync(masters);
  for (let index = 0; index < 12; index++) {
    const bytes = Buffer.from(`Matriz sintética ${index}`);
    const name = createHash('sha256').update(bytes).digest('hex') + '.png';
    writeFileSync(join(masters, name), bytes);
    writeFileSync(join(remote, name), bytes);
  }
  const result = run('fixity');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /12 Matrizes · 10 verificações no R2 privado · 0 divergências/);
});
