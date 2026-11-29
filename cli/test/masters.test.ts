import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { externalMastersVolume, externalVolume } from '../src/external-volume.ts';
import { syntheticPlatform, syntheticMasters, syntheticUuid } from './synthetic-volume.ts';
import { removeMasterCopies } from '../src/masters.ts';

test('a exclusão local exige o HD para cópias rastreadas e remove só o inventário do Cartaz', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cartazes-erase-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const masters = join(root, 'mac');
  const externalMasters = join(root, syntheticMasters);
  const hd = dirname(externalMasters);
  const config = { repo: root, masters, externalMasters, externalVolumeUuid: syntheticUuid };
  const remove = (candidateConfig: typeof config, plan: Parameters<typeof removeMasterCopies>[1]) =>
    removeMasterCopies(candidateConfig, plan, candidate => externalMastersVolume(candidate, settings => externalVolume(settings, syntheticPlatform(root))));
  const id = '0'.repeat(26);
  const target = `${'a'.repeat(64)}.png`;
  const staged = `${id}-${'c'.repeat(64)}`;
  const kept = `${'1'.repeat(26)}-${'c'.repeat(64)}`;
  const upload = `uploads/${id}`;
  const plan = { masters: [target], uploads: [upload], incoming: [id] };
  const add = async (path: string) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, 'cópia sintética');
  };

  await assert.rejects(remove(config, { masters: [], uploads: [], incoming: [id] }), /Monte o HD externo/);
  await add(join(masters, target));
  await assert.rejects(remove(config, plan), /Monte o HD externo/);
  assert.ok(await readFile(join(masters, target)));
  await assert.rejects(remove(config, { ...plan, uploads: ['../arquivo'] }), /Inventário inválido/);
  await assert.rejects(remove(config, { ...plan, incoming: ['inválido'] }), /Inventário inválido/);

  const removed = [join(masters, target), join(externalMasters, target), join(hd, upload),
    join(masters, '.incoming', staged), join(externalMasters, '.incoming', staged)];
  const preserved = [join(masters, `${'b'.repeat(64)}.png`), join(externalMasters, `${'b'.repeat(64)}.png`),
    join(masters, '.incoming', kept), join(externalMasters, '.incoming', kept), join(hd, 'uploads', '1'.repeat(26))];
  await Promise.all([...removed, ...preserved].map(add));
  await assert.rejects(remove(config, { ...plan, masters: [target, '../arquivo'] }), /Inventário inválido/);
  assert.ok(await readFile(join(masters, target)));
  await assert.rejects(remove({ ...config, externalVolumeUuid: '00000000-0000-0000-0000-000000000099' }, plan), /HD diferente do configurado/);
  await assert.rejects(remove({ ...config, externalMasters: masters }, plan), /HD externo sob \/Volumes/);
  for (const path of removed) assert.ok(await readFile(path));
  await remove(config, plan);
  await remove(config, plan);
  for (const path of removed) await assert.rejects(readFile(path), { code: 'ENOENT' });
  for (const path of preserved) assert.ok(await readFile(path));
});
