import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

test('lookup upload exige origem de teste e valida o registro antes de conectar', t => {
  const directory = mkdtempSync(join(tmpdir(), 'cartazes-lookup-upload-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'lookup.json.gz');
  const cli = fileURLToPath(new URL('../src/index.ts', import.meta.url));
  const origin = 'http://127.0.0.1:1';
  const cpb = 'B123';
  writeFileSync(path, gzipSync(JSON.stringify([{
    key: 'ancine:' + cpb, ids: { ancine: cpb }, title: 'Título', title_normalized: 'titulo',
    title_source: 'ancine', year: null, directors: [], countries: ['BR'], work_type: 'fiction',
    runtime_min: null, poster_suggestions: [],
  }])));
  const upload = (testOrigin: string) => spawnSync(process.execPath, [cli, 'lookup', 'upload', origin, path], {
    encoding: 'utf8',
    env: { ...process.env, CARTAZES_LOOKUP_TEST_ORIGIN: testOrigin,
      CARTAZES_LOOKUP_UPLOAD_TOKEN: 'synthetic-lookup-test-token-value' },
  });
  assert.match(upload('').stderr, /CARTAZES_LOOKUP_TEST_ORIGIN/);
  const rejected = upload(origin);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /ids\.ancine/);
});
