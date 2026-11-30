import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import type { Snapshot } from '@cartazes/publication';
import worker, { type Env } from '../src/index.ts';
import { localEditor } from './local-r2.ts';

test('API de Publicação corrige títulos, reserva slugs antigos e limpa os testes de forma retomável', async t => {
  const platform = await localEditor();
  t.after(() => platform.dispose());
  const env = { ...platform.env, PUBLICATION_TOKEN: 'synthetic-publication-token-for-tests' };
  const { DB, DERIVATIVES, MASTERS } = env;
  const { unstable_splitSqlQuery } = createRequire(import.meta.url)('wrangler') as {
    unstable_splitSqlQuery(sql: string): string[];
  };
  const migrations = new URL('../migrations/', import.meta.url);
  const run = (sql: string) => DB.batch(unstable_splitSqlQuery(sql).map(statement => DB.prepare(statement)));
  for (const migration of (await readdir(migrations)).sort()) await run(await readFile(new URL(migration, migrations), 'utf8'));

  const call = (path: string, body?: unknown, authorized = true, bindings: Env = env) => worker.fetch(
    new Request('http://localhost/api/publication/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: authorized ? { Authorization: 'Bearer ' + env.PUBLICATION_TOKEN } : {},
      body: body === undefined ? undefined : JSON.stringify(body),
    }), bindings,
  );
  const snapshot = async () => (await (await call('snapshot')).json() as Snapshot).archive;
  const shared = 'p/abcdef123456/320.jpg';
  const exclusive = 'p/abcdef123457/320.jpg';
  const upload = 'uploads/00000000000000000000000003';
  const manifest = (path: string) => JSON.stringify([{ path, width: 320, height: 480, format: 'jpeg' }]);
  await run(`
    INSERT INTO films (id, public_id, slug, title, title_normalized, year, directors) VALUES
      ('a', '0000001', 'filme-a', 'Filme A', 'filme a', 2001, '["Diretora"]'),
      ('b', '0000002', 'filme-b', 'Filme B', 'filme b', 2002, '["Diretora"]'),
      ('c', '0000003', 'filme-c', 'Filme C', 'filme c', 2003, '["Diretora"]');
    INSERT INTO posters (id, film_id, caption, alt_text, editorial_status, is_test) VALUES
      ('p1', 'a', 'Legenda', 'Descrição', 'published', 0),
      ('p2', 'b', 'Legenda', 'Descrição', 'published', 0),
      ('p3', 'c', 'Legenda', 'Descrição', 'published', 1);
    INSERT INTO reproductions (id, poster_id, image_status, derivatives, upload_key) VALUES
      ('r1', 'p1', 'ready', '${manifest(shared)}', NULL),
      ('r2', 'p2', 'ready', '${manifest(shared)}', NULL),
      ('r3', 'p3', 'ready', '${manifest(exclusive)}', '${upload}');
    INSERT INTO reproduction_objects VALUES ('p3', 'derivative', '${shared}');
    INSERT INTO collections (id, public_id, slug, title, description, poster_ids, revision, is_test) VALUES
      ('c1', '0000004', 'teste', 'Teste', 'Texto', '["p3"]', 'a', 1),
      ('c2', '0000005', 'real', 'Real', 'Texto', '["p3","p1"]', 'a', 0);
    UPDATE posters SET updated_at = '2026-11-01T12:00:00.000Z';
  `);
  await DERIVATIVES!.put(shared, 'shared');
  await DERIVATIVES!.put(exclusive, 'exclusive');
  await MASTERS.put(upload, 'temporary');
  assert.equal((await call('films/0000001/title', 'Filme Á')).status, 200);
  let archive = await snapshot();
  assert.equal(archive.films[0].slug, 'filme-a');
  assert.equal(archive.films[0].title, 'Filme Á');
  assert.ok(String(archive.posters[0].updated_at) > '2026-11-01T12:00:00.000Z');

  assert.equal((await call('films/0000001/slug', 'novo-a')).status, 200);
  assert.equal((await call('films/0000002/slug', 'filme-a')).status, 409);
  assert.equal((await call('films/0000002/merge', '0000001')).status, 200);
  archive = await snapshot();
  assert.equal(archive.films[0].slug_history, '["filme-a"]');
  assert.equal(archive.films[1].merged_into, 'a');
  assert.equal(archive.posters.some(poster => poster.id === 'p2'), false);

  const origin = 'https://acervo.example';
  assert.equal((await call('launch', { origin, confirmation: origin }, false)).status, 401);
  assert.equal((await call('launch', { origin, confirmation: '' })).status, 400);
  assert.equal((await call('launch', { origin: 'https://preview.workers.dev', confirmation: 'https://preview.workers.dev' })).status, 400);
  const plan = await (await call('launch')).json();
  assert.deepEqual(plan, { posters: 1, collections: ['c1'], derivatives: [exclusive], uploads: [upload], masters: [] });
  assert.equal((await snapshot()).posters.some(poster => poster.is_test === 1), true);

  // A missing bucket leaves D1 intact and the launch pending for retry.
  assert.equal((await call('launch', { origin, confirmation: origin }, true, { ...env, DERIVATIVES: undefined })).status, 500);
  assert.equal((await (await call('status')).json()).launchPending, true);
  assert.equal((await (await call('launch')).json()).posters, 1);

  // The /launch handler is exercised against disposable D1 and R2 only.
  assert.equal((await call('launch', { origin, confirmation: origin })).status, 200);
  archive = await snapshot();
  assert.equal(archive.launch?.origin, origin);
  assert.ok(Number.isFinite(Date.parse(archive.launch!.launched_at)));
  assert.equal((await DB.prepare('SELECT count(*) AS count FROM posters WHERE is_test = 1').first())?.count, 0);
  assert.equal((await DB.prepare('SELECT count(*) AS count FROM collections WHERE is_test = 1').first())?.count, 0);
  assert.equal(archive.collections[0].poster_ids, '["p1"]');
  assert.equal(await DERIVATIVES!.head(exclusive), null);
  assert.equal(await MASTERS.head(upload), null);
  assert.ok(await DERIVATIVES!.head(shared));
  assert.equal((await call('launch', { origin, confirmation: origin })).status, 200);
  assert.deepEqual((await snapshot()).launch, archive.launch);

  const paths = ['/', '/filmes/novo-a/', '/id/0000001/'];
  assert.equal((await call('published-paths', ['/../outside/'])).status, 400);
  assert.equal((await call('published-paths', paths)).status, 200);
  assert.deepEqual((await snapshot()).published_paths, paths);
});
