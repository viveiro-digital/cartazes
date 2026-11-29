import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { editorialColumns, tables, type Archive } from '@cartazes/publication';
import sharp from 'sharp';
import worker from '../../editor/src/index.ts';
import type { Env } from '../../editor/src/index.ts';
import { siteWorker } from '../../site/worker.ts';
import { archiveDump } from '../src/export.ts';
import { prepareImage } from '../src/image.ts';

test('recupera o site e os Derivados com as mesmas URLs e bytes a partir do dump e da Matriz', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cartazes-restore-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const editor = new URL('../../editor/', import.meta.url);
  const { getPlatformProxy, unstable_splitSqlQuery } = createRequire(new URL('package.json', editor))('wrangler') as {
    getPlatformProxy(options: { configPath: string; persist: false; envFiles: string[]; remoteBindings: false }):
      Promise<{ env: Env; dispose(): Promise<void> }>;
    unstable_splitSqlQuery(sql: string): string[];
  };
  const configPath = join(root, 'wrangler.jsonc');
  await copyFile(new URL('wrangler.jsonc', editor), configPath);
  const platform = await getPlatformProxy({ configPath, persist: false, envFiles: [], remoteBindings: false });
  t.after(() => platform.dispose());
  const token = 'synthetic-restore-token-for-tests';
  const env = { ...platform.env, PUBLICATION_TOKEN: token };
  const input = await sharp({ create: { width: 48, height: 64, channels: 3, background: '#34598f' } }).png().toBuffer();
  const defaults = await prepareImage(input);
  const original = await prepareImage(input, defaults.derivatives.map(({ derivative }) => ({
    ...derivative, recipe: { ...derivative.recipe!, quality: 72 },
  })));
  assert.notDeepEqual(original.derivatives.map(({ derivative }) => derivative.path),
    defaults.derivatives.map(({ derivative }) => derivative.path));
  const { master, derivatives } = original;
  const archive: Archive = {
    films: [{ id: 'film', public_id: 'abc1234', slug: 'mare-de-papel', slug_history: '[]',
      title: 'Maré de Papel', title_normalized: 'mare de papel', alt_titles: '[]', year: 2026, year_kind: 'release', directors: JSON.stringify(['Giu Teste']), countries: '[]' }],
    posters: [{ id: 'poster', film_id: 'film', is_primary: 1, designation: 'release', caption: 'Cartaz sintético',
      alt_text: 'Retângulo azul', rights_statement: 'copyright_not_evaluated', design: '{}',
      editorial_status: 'published', is_test: 1, created_at: '2026-11-29' }],
    reproductions: [{ id: 'reproduction', poster_id: 'poster', is_displayed: 1, image_status: 'ready',
      master: JSON.stringify(master), derivatives: JSON.stringify(derivatives.map(item => item.derivative)), color: '{}' }],
    sources: [],
    collections: [],
    agents: [{ id: 'agent', public_id: 'abc1235', slug: 'estudio-teste', name: 'Estúdio Teste',
      kind: 'studio', name_variants: '["Teste"]', external_ids: '[]' }],
    credits: [{ id: 'credit', poster_id: 'poster', agent_id: 'agent', name_as_recorded: 'Teste',
      role: 'design', certainty: 'recorded', attribution_source: 'Ficha sintética' }],
    external_ids: [],
  };

  const dump = join(root, 'archive.sql');
  const masters = join(root, 'masters');
  await mkdir(masters);
  await writeFile(join(masters, `${master.sha256}.${master.format}`), input);
  await writeFile(dump, archiveDump(archive));
  const sqlite = join(root, 'archive.sqlite');
  const db = new DatabaseSync(sqlite);
  const restoredRows = {} as Archive;
  try {
    db.exec(await readFile(dump, 'utf8'));
    for (const table of tables) restoredRows[table] = db.prepare(`SELECT * FROM ${table} ORDER BY id`).all() as Archive[typeof table];
  } finally {
    db.close();
  }
  const migrations = new URL('migrations/', editor);
  for (const migration of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
    const sql = await readFile(new URL(migration, migrations), 'utf8');
    await env.DB.batch(unstable_splitSqlQuery(sql).map(statement => env.DB.prepare(statement)));
  }
  assert.equal((await env.DB.prepare('SELECT count(*) AS total FROM reproductions').first())?.total, 0);
  assert.equal((await env.DERIVATIVES!.list()).objects.length, 0);
  await env.DB.batch(tables.flatMap(table => {
    const fields = editorialColumns(table);
    const query = `INSERT INTO ${table} (${fields.join(', ')}) VALUES (${fields.map(() => '?').join(', ')})`;
    return restoredRows[table].map(row => env.DB.prepare(query).bind(...fields.map(field => row[field])));
  }));

  const server = createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const response = await worker.fetch(new Request(`http://localhost:${port}${req.url}`, {
        method: req.method, headers: { Authorization: req.headers.authorization ?? '' },
        body: req.method === 'PUT' ? Buffer.concat(chunks) : undefined,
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
  const config = join(root, 'config.toml');
  await writeFile(config, `repo = "."\nmasters = "masters"\neditor_url = "http://127.0.0.1:${port}"\n`);
  const run = spawn(process.execPath, [
    fileURLToPath(new URL('../src/index.ts', import.meta.url)), 'derivatives', '--all',
  ], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, CARTAZES_CONFIG: config, CARTAZES_PUBLICATION_TOKEN: token },
  });
  let stderr = '';
  run.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  run.stdout.resume();
  const [exit] = await once(run, 'close');
  assert.equal(exit, 0, stderr);
  const out = join(root, 'site');
  execFileSync('pnpm', ['--filter', '@cartazes/site', 'build', '--outDir', out], {
    cwd: fileURLToPath(new URL('../../', import.meta.url)),
    env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1', CARTAZES_SITE_URL: 'https://site.example.test',
      CARTAZES_ARCHIVE_SQLITE: sqlite },
  });
  const page = await readFile(join(out, 'filmes/mare-de-papel/index.html'), 'utf8');
  assert.ok(page.includes('/id/abc1234/'));
  assert.equal(page.match(/<link rel="canonical" href="([^"]+)"/)?.[1],
    'https://site.example.test/filmes/mare-de-papel/');
  for (const { derivative } of derivatives) assert.ok(page.includes(`/${derivative.path}`), derivative.path);
  const restoredSite = siteWorker({ abc1234: '/filmes/mare-de-papel/' });
  const siteEnv = { DERIVATIVES: env.DERIVATIVES, ASSETS: { fetch: async () => new Response(null, { status: 404 }) } };
  const permanent = await restoredSite.fetch(new Request('https://site.example.test/id/abc1234/'), siteEnv);
  assert.equal(permanent.status, 301);
  assert.equal(permanent.headers.get('Location'), '/filmes/mare-de-papel/');
  assert.equal((await env.DERIVATIVES!.list()).objects.length, derivatives.length);
  for (const { derivative, data } of derivatives) {
    const response = await restoredSite.fetch(new Request(`https://site.example.test/${derivative.path}`), siteEnv);
    assert.equal(response.status, 200, derivative.path);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), data, derivative.path);
  }
});
