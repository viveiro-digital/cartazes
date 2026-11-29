import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { removeMasterCopies } from '../src/masters.ts';

test('a exclusão local exige o HD para cópias rastreadas e remove só o inventário do Cartaz', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cartazes-erase-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const masters = join(root, 'mac');
  const hd = join(root, 'hd');
  const externalMasters = join(hd, 'masters');
  const config = { masters, externalMasters };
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

  await assert.rejects(removeMasterCopies(config, { masters: [], uploads: [], incoming: [id] }), /Monte o HD externo/);
  await add(join(masters, target));
  await assert.rejects(removeMasterCopies(config, plan), /Monte o HD externo/);
  assert.ok(await readFile(join(masters, target)));
  await assert.rejects(removeMasterCopies(config, { ...plan, uploads: ['../arquivo'] }), /Inventário inválido/);
  await assert.rejects(removeMasterCopies(config, { ...plan, incoming: ['inválido'] }), /Inventário inválido/);

  const removed = [join(masters, target), join(externalMasters, target), join(hd, upload),
    join(masters, '.incoming', staged), join(externalMasters, '.incoming', staged)];
  const preserved = [join(masters, `${'b'.repeat(64)}.png`), join(externalMasters, `${'b'.repeat(64)}.png`),
    join(masters, '.incoming', kept), join(externalMasters, '.incoming', kept), join(hd, 'uploads', '1'.repeat(26))];
  await Promise.all([...removed, ...preserved].map(add));
  await assert.rejects(removeMasterCopies(config, { ...plan, masters: [target, '../arquivo'] }), /Inventário inválido/);
  assert.ok(await readFile(join(masters, target)));
  await removeMasterCopies(config, plan);
  await removeMasterCopies(config, plan);
  for (const path of removed) await assert.rejects(readFile(path), { code: 'ENOENT' });
  for (const path of preserved) assert.ok(await readFile(path));
});
