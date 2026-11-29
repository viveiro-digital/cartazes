import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { syntheticMasters, syntheticUuid } from './synthetic-volume.ts';
import { fileURLToPath } from 'node:url';

function fixture(t: TestContext, external = syntheticMasters, diskUuid = syntheticUuid) {
  const root = mkdtempSync(join(tmpdir(), 'cartazes-backup-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const masters = join(root, 'masters');
  const remote = join(root, 'remote');
  const config = join(root, 'config.toml');
  mkdirSync(remote);
  writeFileSync(config, `repo = "."\nmasters = "masters"\neditor_url = "http://localhost:8787"\nexternal_masters = "${external === 'desmontado' ? `/Volumes/${basename(root)}/backup/masters` : external}"\nexternal_volume_uuid = "${syntheticUuid}"\nexternal_backup_marker = "external"\n`);
  const preload = join(root, 'preload.mjs');
  writeFileSync(preload, `
    import { installSyntheticVolume } from ${JSON.stringify(new URL('./synthetic-volume.ts', import.meta.url).href)};
    ${external === 'desmontado' || external === 'hd' ? '' : `installSyntheticVolume(${JSON.stringify(root)}, ${JSON.stringify(diskUuid)});`}
    import { readFileSync, readdirSync, rmSync } from 'node:fs';
    import { basename, join } from 'node:path';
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

test('backup com o HD desmontado só exporta o Acervo', t => {
  const { root, masters, remote, run } = fixture(t, 'desmontado');
  const bytes = Buffer.from('Matriz sintética');
  const name = createHash('sha256').update(bytes).digest('hex') + '.png';
  writeFileSync(join(remote, name), bytes);

  const result = run('backup');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /cópia externa pendente/i);
  assert.throws(() => readdirSync(masters), { code: 'ENOENT' });
  assert.match(readFileSync(join(root, 'data/archive.sql'), 'utf8'), /CREATE TABLE archive_metadata/);
});

test('backup recusa destino em pasta local', t => {
  const { root, run } = fixture(t, 'hd');
  mkdirSync(join(root, 'hd'));
  const result = run('backup');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /HD externo sob \/Volumes/);
  assert.deepEqual(readdirSync(join(root, 'hd')), []);
});

test('fixity confere a cópia do HD e denuncia divergência no Mac e no R2', t => {
  const { root, masters, remote, run } = fixture(t);
  const bytes = Buffer.from('Matriz sintética');
  const name = createHash('sha256').update(bytes).digest('hex') + '.png';
  mkdirSync(masters);
  mkdirSync(join(root, syntheticMasters), { recursive: true });
  writeFileSync(join(root, syntheticMasters, name), bytes);
  writeFileSync(join(remote, name), 'objeto legado alterado');
  writeFileSync(join(masters, name), 'Mac alterado');

  const result = run('fixity');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Mac alterada.*HD externo íntegra.*Cópia boa: HD externo/i);
  const reports = join(root, 'data/reports');
  const report = readdirSync(reports).find(name => /^fixity-\d{4}-\d{2}-\d{2}\.md$/.test(name))!;
  assert.match(readFileSync(join(reports, report), 'utf8'), /1 entradas conferidas no R2 privado/);

  writeFileSync(join(masters, name), bytes);
  assert.equal(run('fixity').status, 1);
  writeFileSync(join(remote, name), bytes);
  assert.equal(run('fixity').status, 0);
  rmSync(join(root, syntheticMasters), { recursive: true });
  const unmounted = run('fixity');
  assert.equal(unmounted.status, 1);
  assert.match(unmounted.stderr, /HD indisponível. Conferência do HD não realizada./);
});

test('cleanup-masters simula e remove somente Matrizes legadas verificadas no Mac, no HD e no R2', t => {
  const { root, masters, remote, run } = fixture(t);
  mkdirSync(masters);
  const hd = join(root, syntheticMasters);
  for (const variant of ['íntegra', 'Mac ausente', 'Mac alterado', 'R2 alterado', 'HD alterado', 'HD ausente']) {
    const bytes = Buffer.from(variant);
    const name = createHash('sha256').update(bytes).digest('hex') + '.png';
    if (variant !== 'Mac ausente') writeFileSync(join(masters, name), variant === 'Mac alterado' ? 'divergente' : bytes);
    writeFileSync(join(remote, name), variant === 'R2 alterado' ? 'divergente' : bytes);
  }
  for (const args of [['cleanup-masters'], ['cleanup-masters', '--dry-run']]) {
    assert.match(run(...args).stderr, /6 Matrizes preservadas no R2: HD desmontado ou pasta de Matrizes indisponível \(6\)/);
    assert.equal(readdirSync(remote).length, 6);
  }
  mkdirSync(hd, { recursive: true });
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

test('cleanup-masters preserva o R2 com volume de outro UUID ou pasta local', t => {
  for (const [path, pattern] of [[syntheticMasters, /HD diferente do configurado/], ['hd', /HD externo sob \/Volumes/]] as const) {
    const { root, masters, remote, run } = fixture(t, path, '00000000-0000-0000-0000-000000000099');
    const bytes = Buffer.from('Mesmo SHA-256 nas duas pastas');
    const name = createHash('sha256').update(bytes).digest('hex') + '.png';
    mkdirSync(masters);
    mkdirSync(join(root, path), { recursive: true });
    for (const directory of [masters, remote, join(root, path)]) writeFileSync(join(directory, name), bytes);
    const result = run('cleanup-masters');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, pattern);
    assert.deepEqual(readdirSync(remote), [name]);
  }
});
