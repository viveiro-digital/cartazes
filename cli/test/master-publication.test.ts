import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import sharp from 'sharp';
import worker, { type Env } from '../../editor/src/index.ts';
import { syntheticMasters, syntheticUuid } from './synthetic-volume.ts';
import { sha256 } from '../src/image.ts';

test('Publicação com R2 local preserva uploads e links até conferir Mac e HD', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cartazes-publication-r2-'));
  const editor = new URL('../../editor/', import.meta.url);
  const { getPlatformProxy, unstable_splitSqlQuery } = createRequire(new URL('package.json', editor))('wrangler') as {
    getPlatformProxy(options: { configPath: string; persist: false; envFiles: string[]; remoteBindings: false }):
      Promise<{ env: Env; dispose(): Promise<void> }>;
    unstable_splitSqlQuery(sql: string): string[];
  };
  const configPath = join(root, 'wrangler.jsonc');
  await copyFile(new URL('wrangler.jsonc', editor), configPath);
  const platform = await getPlatformProxy({ configPath, persist: false, envFiles: [], remoteBindings: false });
  t.after(async () => {
    await platform.dispose();
    await rm(root, { recursive: true, force: true });
  });
  const token = 'synthetic-publication-token-for-r2-tests';
  const env = { ...platform.env, PUBLICATION_TOKEN: token };
  const migrations = new URL('migrations/', editor);
  for (const migration of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
    const sql = await readFile(new URL(migration, migrations), 'utf8');
    await env.DB.batch(unstable_splitSqlQuery(sql).map(statement => env.DB.prepare(statement)));
  }

  const image = (background: string) => sharp({ create: { width: 48, height: 64, channels: 3, background } }).png().toBuffer();
  const [upload, link] = await Promise.all([image('#34598f'), image('#ab5248')]);
  const uploadId = '0'.repeat(25) + '1';
  const linkId = '0'.repeat(25) + '2';
  const uploadKey = 'uploads/' + uploadId;
  const url = 'https://1.1.1.1/synthetic.png';
  for (const [id, key, inputUrl] of [[uploadId, uploadKey, null], [linkId, null, url]] as const) {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO films (id, public_id, title, title_normalized, year, directors)
        VALUES (?, ?, ?, ?, 2001, '["Direção sintética"]')`).bind(id, 'film00' + id.at(-1), 'Filme ' + id.at(-1), 'filme ' + id.at(-1)),
      env.DB.prepare(`INSERT INTO posters (id, film_id, editorial_status, is_test, caption, alt_text)
        VALUES (?, ?, 'published', 1, 'Legenda', 'Descrição')`).bind(id, id),
      env.DB.prepare(`INSERT INTO reproductions (id, poster_id, image_status, upload_key, input_url)
        VALUES (?, ?, 'pending', ?, ?)`).bind(id, id, key, inputUrl),
    ]);
  }
  await env.MASTERS.put(uploadKey, new Uint8Array(upload));
  const uploadName = sha256(upload) + '.png';
  const linkName = sha256(link) + '.png';
  const linkKey = 'masters/' + linkName;

  let failDelete = 0;
  const deletes: string[] = [];
  const server = createServer(async (req, res) => {
    try {
      if (req.method === 'DELETE') {
        deletes.push(req.url!);
        if (failDelete && req.url!.endsWith('/input')) {
          res.writeHead(failDelete).end();
          return;
        }
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const response = await worker.fetch(new Request(`http://127.0.0.1:${port}${req.url}`, {
        method: req.method, headers: {
          Authorization: req.headers.authorization ?? '',
          'Content-Type': req.headers['content-type'] ?? '',
          'X-Verified-Master-SHA256': String(req.headers['x-verified-master-sha256'] ?? ''),
          'If-Match': req.headers['if-match'] ?? '',
        },
        body: ['PUT', 'POST'].includes(req.method!) ? Buffer.concat(chunks) : undefined,
      }), env);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      res.writeHead(500).end(String(error));
    }
  }).listen(0, '127.0.0.1');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const { port } = address;

  const config = join(root, 'cli.toml');
  await writeFile(config, `repo = "."\nmasters = "masters"\nexternal_masters = "${syntheticMasters}"\nexternal_volume_uuid = "${syntheticUuid}"\neditor_url = "http://127.0.0.1:${port}"\n`);
  const bin = join(root, 'bin');
  await mkdir(bin);
  // O build Astro tem seu próprio teste de integração. Aqui a publicação só precisa confirmar os exports.
  await writeFile(join(bin, 'pnpm'), '#!/bin/sh\ntest -f "$CARTAZES_ARCHIVE_SQLITE"\n', { mode: 0o700 });
  const preload = join(root, 'faults.mjs');
  await writeFile(preload, `
    import { installSyntheticVolume } from ${JSON.stringify(new URL('./synthetic-volume.ts', import.meta.url).href)};
    installSyntheticVolume(${JSON.stringify(root)});
    import fs from 'node:fs/promises';
    import https from 'node:https';
    import { EventEmitter } from 'node:events';
    import { Readable } from 'node:stream';
    import { syncBuiltinESMExports } from 'node:module';
    const write = fs.writeFile;
    fs.writeFile = async (path, bytes, options) => {
      if (process.env.FAIL_DISK === '1' && /[a-f0-9]{64}\\.png\\..+\\.tmp$/.test(path)) {
        await write(path, bytes.subarray(0, 12), options);
        throw new Error('ENOSPC sintético');
      }
      return write(path, bytes, options);
    };
    https.get = (url, options, callback) => {
      if (url.href !== ${JSON.stringify(url)}) throw new Error('Origem sintética inesperada');
      const response = Readable.from([Buffer.from('${link.toString('base64')}', 'base64')]);
      response.statusCode = 200;
      response.headers = {};
      queueMicrotask(() => callback(response));
      return new EventEmitter();
    };
    syncBuiltinESMExports();
  `);
  const exec = promisify(execFile);
  const run = (args: string[], failDisk = false) => exec(process.execPath, [
    '--import', preload, fileURLToPath(new URL('../src/index.ts', import.meta.url)), ...args,
  ], { cwd: root, env: {
    ...process.env, PATH: bin + ':' + process.env.PATH, CARTAZES_CONFIG: config,
    CARTAZES_PUBLICATION_TOKEN: token, FAIL_DISK: failDisk ? '1' : '0',
  } });

  await assert.rejects(run(['publish'], true), /ENOSPC sintético/);
  assert.deepEqual(deletes, []);
  assert.deepEqual(await readdir(join(root, 'masters')), ['.incoming']);
  assert.ok(await env.MASTERS.head(uploadKey));
  assert.match((await run(['publish'])).stderr, /2 Matrizes preservadas no R2: HD desmontado ou pasta de Matrizes indisponível \(2\)/);
  assert.deepEqual(deletes, []);
  assert.deepEqual(Buffer.from(await (await env.MASTERS.get(linkKey))!.arrayBuffer()), link);

  assert.deepEqual(await readFile(join(root, 'masters', uploadName)), upload);
  assert.match((await run(['cleanup-masters', '--dry-run'])).stderr, /HD desmontado ou pasta de Matrizes indisponível \(2\)/);
  await mkdir(join(root, syntheticMasters), { recursive: true });
  await writeFile(join(root, syntheticMasters, uploadName), 'divergente');
  const incomplete = await run(['publish']);
  assert.match(incomplete.stderr, /HD: Matriz alterada \(1\)/);
  assert.match(incomplete.stderr, /HD: Matriz ausente \(1\)/);
  assert.deepEqual(deletes, []);
  await writeFile(join(root, syntheticMasters, uploadName), upload);
  await writeFile(join(root, syntheticMasters, linkName), link);

  const originalConfig = await readFile(config, 'utf8');
  await writeFile(config, originalConfig.replace(syntheticUuid, '00000000-0000-0000-0000-000000000099'));
  assert.match((await run(['publish'])).stderr, /HD diferente do configurado/);
  assert.deepEqual(deletes, []);
  await writeFile(config, originalConfig);

  failDelete = 503;
  await assert.rejects(run(['publish']), /HTTP 503/);
  assert.ok(await env.MASTERS.head(uploadKey));
  assert.ok(await env.MASTERS.head(linkKey));

  failDelete = 409;
  const conflict = await run(['publish']);
  assert.match(conflict.stderr, /HTTP 409/);
  assert.ok(await env.MASTERS.head(uploadKey));
  assert.equal(await env.MASTERS.head(linkKey), null);

  failDelete = 0;
  await run(['publish']);
  assert.equal(await env.MASTERS.head(uploadKey), null);
  assert.match((await run(['publish'])).stdout, /Nenhuma alteração/);
});
