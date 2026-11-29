import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { backup } from '../src/backup.ts';
import { externalVolume } from '../src/external-volume.ts';
import { sha256 } from '../src/image.ts';
import { syntheticMasters, syntheticPlatform, syntheticUuid } from './synthetic-volume.ts';

async function fixture(t: TestContext, imageStatus = 'ready') {
  const repo = await mkdtemp(join(tmpdir(), 'cartazes-copy-'));
  t.after(() => rm(repo, { force: true, recursive: true }));
  const masters = join(repo, 'mac');
  const externalMasters = join(repo, syntheticMasters);
  await mkdir(masters);
  await mkdir(externalMasters, { recursive: true });
  const externalBackupMarker = join(externalMasters, '..', 'ultima-copia');
  const config = {
    repo, masters, externalMasters, externalBackupMarker, externalVolumeUuid: syntheticUuid,
    local: true, origin: 'http://localhost', token: '', gitBranch: '', gitRemote: '',
    siteUrl: undefined, siteWranglerConfig: undefined, editorWranglerConfig: undefined,
  };
  const bytes = Buffer.from('Matriz sintética');
  const metadata = JSON.stringify({ sha256: sha256(bytes), format: 'png' });
  const name = sha256(bytes) + '.png';
  const matrix = join(externalMasters, name);
  const excluded = sha256(Buffer.from('Exclusão pendente')) + '.png';
  await writeFile(join(masters, excluded), 'Exclusão pendente');
  const id = '0'.repeat(26);
  const sql = `
    CREATE TABLE posters(id, erase_master, master_erase_committed_at);
    CREATE TABLE reproductions(id, poster_id, master, image_status, upload_key, upload_cleared_at);
    INSERT INTO posters VALUES (1, 0, NULL), (2, 1, NULL);
    INSERT INTO reproductions VALUES ('${id}', 1, '${metadata}', '${imageStatus}', 'uploads/${id}', NULL),
      ('${'1'.repeat(26)}', 2, '{"sha256":"${excluded.slice(0, 64)}","format":"png"}', 'ready', NULL, NULL);
  `;
  const archive = { films: [], posters: [], reproductions: [], sources: [], collections: [], agents: [], credits: [], external_ids: [] };
  const get = async (path: string) => {
    if (path === 'masters') return Response.json([metadata]);
    if (path === 'master-inputs') return Response.json([{ id, master: metadata }]);
    if (path === `objects/masters/${name}`) return new Response(new Uint8Array(bytes));
    if (path === `images/${id}/input`) return new Response(null, { status: 404 });
    throw new Error(path);
  };
  const run = (write?: NonNullable<Parameters<typeof backup>[3]>['write']) => backup(config, archive, get, {
    probe: candidate => externalVolume(candidate, syntheticPlatform(repo)),
    dumpEditor: async (_config, output) => writeFile(output, sql),
    write,
  });
  return { repo, matrix, bytes, externalBackupMarker, externalMasters, excluded, run };
}

test('backup copia e recupera Matrizes, preserva o inode e aceita upload já limpo do R2', async t => {
  const { repo, matrix, bytes, externalBackupMarker, externalMasters, excluded, run } = await fixture(t);
  await run();
  assert.deepEqual(await readFile(matrix), bytes);
  assert.deepEqual(await readFile(join(repo, 'mac', sha256(bytes) + '.png')), bytes);
  await assert.rejects(stat(join(externalMasters, excluded)), { code: 'ENOENT' });
  assert.match(await readFile(externalBackupMarker, 'utf8'), /^\d{4}-/);
  const initial = await stat(matrix);
  await run();
  assert.equal((await stat(matrix)).ino, initial.ino);
});

test('backup conserva a Matriz divergente e o marcador', async t => {
  const { matrix, externalBackupMarker, run } = await fixture(t);
  await writeFile(matrix, 'divergente');
  await writeFile(externalBackupMarker, 'marcador anterior');
  await assert.rejects(run(), /Matrizes divergentes/);
  assert.equal(await readFile(matrix, 'utf8'), 'divergente');
  assert.equal(await readFile(externalBackupMarker, 'utf8'), 'marcador anterior');
});

test('backup com HD cheio conserva o marcador e não deixa Matriz parcial', async t => {
  const { matrix, externalBackupMarker, run } = await fixture(t);
  await writeFile(externalBackupMarker, 'marcador anterior');
  const { writeAtomic } = await import('../src/export.ts');
  await assert.rejects(run(async (path, bytes, options) => {
    if (path === matrix) throw Object.assign(new Error('HD sintético cheio (ENOSPC)'), { code: 'ENOSPC' });
    await writeAtomic(path, bytes, options);
  }), { code: 'ENOSPC' });
  await assert.rejects(stat(matrix), { code: 'ENOENT' });
  assert.equal(await readFile(externalBackupMarker, 'utf8'), 'marcador anterior');
});

test('backup mantém o marcador e orienta recuperação de um upload realmente pendente', async t => {
  const { externalBackupMarker, run } = await fixture(t, 'pending');
  await writeFile(externalBackupMarker, 'marcador anterior');
  await assert.rejects(run(), /Upload pendente ausente no R2.*reenvie pelo Editor/);
  assert.equal(await readFile(externalBackupMarker, 'utf8'), 'marcador anterior');
});
