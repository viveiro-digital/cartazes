import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('test-flag simula por padrão e só envia alterações com --apply', t => {
  const dir = mkdtempSync(join(tmpdir(), 'cartazes-test-flag-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const id = '00000000000000000000000003';
  const config = join(dir, 'cartazes.toml');
  const log = join(dir, 'writes');
  const preload = join(dir, 'editor.mjs');
  writeFileSync(config, `repo = ${JSON.stringify(dir)}\neditor_url = "http://localhost"\n`);
  writeFileSync(log, '');
  writeFileSync(preload, `
    import { appendFileSync } from 'node:fs';
    globalThis.fetch = async (url, { method, body }) => {
      if (new URL(url).pathname !== '/api/publication/test-flag/${id}') throw new Error('Rota inesperada');
      if (method === 'POST') appendFileSync(${JSON.stringify(log)}, body + '\\n');
      return Response.json(method === 'GET' ? [{ id: '${id}', public_id: '0000003', title: 'Filme', caption: null, is_test: 0 }] : {});
    };
  `);
  const run = (...args: string[]) => {
    const result = spawnSync(process.execPath, [
      '--import', preload, fileURLToPath(new URL('../src/index.ts', import.meta.url)), 'test-flag', ...args,
    ], { encoding: 'utf8', env: { ...process.env, CARTAZES_CONFIG: config,
      CARTAZES_PUBLICATION_TOKEN: 'synthetic-publication-token-for-tests' } });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  assert.match(run('--set', id), /Simulação · De teste/);
  assert.match(run('--unset', id), /Simulação · Real/);
  assert.equal(readFileSync(log, 'utf8'), '');
  assert.match(run('--set', id, '--apply'), /Classificação gravada · De teste/);
  assert.match(run('--unset', id, '--apply'), /Classificação gravada · Real/);
  assert.equal(readFileSync(log, 'utf8'), 'true\nfalse\n');
});
