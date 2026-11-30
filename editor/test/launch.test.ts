import { createHash } from 'node:crypto';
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
  const sharedMaster = 'a'.repeat(64) + '.jpg';
  const upload = 'uploads/00000000000000000000000003';
  const manifest = (path: string) => JSON.stringify([{ path, width: 320, height: 480, format: 'jpeg' }]);
  await run(`
    INSERT INTO films (id, public_id, slug, title, title_normalized, year, directors) VALUES
      ('a', '0000001', 'filme-a', 'Filme A', 'filme a', 2001, '["Diretora"]'),
      ('b', '0000002', 'filme-b', 'Filme B', 'filme b', 2002, '["Diretora"]'),
      ('c', '0000003', 'filme-c', 'Filme C', 'filme c', 2003, '["Diretora"]'),
      ('d', '0000012', 'filme-d', 'Filme D', 'filme d', 2004, '["Diretora"]');
    INSERT INTO posters (id, film_id, caption, alt_text, editorial_status, is_test) VALUES
      ('p1', 'a', 'Legenda', 'Descrição', 'published', 0),
      ('p2', 'b', 'Legenda', 'Descrição', 'published', 0),
      ('p4', 'd', 'Legenda', 'Descrição', 'in_review', 0),
      ('00000000000000000000000003', 'c', 'Legenda', 'Descrição', 'published', 1);
    INSERT INTO reproductions (id, poster_id, image_status, derivatives, upload_key) VALUES
      ('r1', 'p1', 'ready', '${manifest(shared)}', NULL),
      ('r2', 'p2', 'ready', '${manifest(shared)}', NULL),
      ('r4', 'p4', 'ready', '${manifest(shared)}', NULL),
      ('r3', '00000000000000000000000003', 'ready', '${manifest(exclusive)}', '${upload}');
    INSERT INTO reproduction_objects VALUES
      ('00000000000000000000000003', 'derivative', '${shared}'),
      ('00000000000000000000000003', 'master', '${sharedMaster}'),
      ('p1', 'master', '${sharedMaster}');
    INSERT INTO collections (id, public_id, slug, title, description, poster_ids, revision, is_test) VALUES
      ('c1', '0000004', 'teste', 'Teste', 'Texto', '["00000000000000000000000003"]', 'a', 1),
      ('c2', '0000005', 'real', 'Real', 'Texto', '["00000000000000000000000003","p1"]', 'a', 0),
      ('c3', '0000006', 'real-vazia', 'Real vazia', 'Texto', '["00000000000000000000000003"]', 'b', 0),
      ('c4', '0000009', 'despublicada', 'Despublicada', 'Texto', '["p1"]', 'c', 0);
    INSERT INTO agents (id, public_id, slug, name, kind) VALUES
      ('exclusive', '0000007', 'exclusivo', 'Exclusivo', 'person'),
      ('shared', '0000008', 'compartilhado', 'Compartilhado', 'person'),
      ('draft', '0000010', 'rascunho', 'Rascunho', 'person'),
      ('uncredited', '0000011', 'sem-credito', 'Sem crédito', 'person');
    INSERT INTO credits (id, poster_id, agent_id, name_as_recorded, role, attribution_source, certainty) VALUES
      ('one', '00000000000000000000000003', 'exclusive', 'Exclusivo', 'design', 'Fonte', 'recorded'),
      ('two', '00000000000000000000000003', 'shared', 'Compartilhado', 'design', 'Fonte', 'recorded'),
      ('three', 'p1', 'shared', 'Compartilhado', 'design', 'Fonte', 'recorded'),
      ('four', 'p4', 'draft', 'Rascunho', 'design', 'Fonte', 'recorded'),
      ('five', '00000000000000000000000003', 'draft', 'Rascunho', 'design', 'Fonte', 'recorded');
    UPDATE collections SET ever_published = 1, unpublished_at = '2026-11-01', unpublish_published_at = '2026-11-02' WHERE id = 'c4';
    UPDATE collections SET ever_published = 1 WHERE id = 'c3';
    UPDATE posters SET updated_at = '2026-11-01T12:00:00.000Z';
  `);
  await DERIVATIVES!.put(shared, 'shared');
  await DERIVATIVES!.put(exclusive, 'exclusive');
  await MASTERS.put(upload, 'temporary');
  await MASTERS.put('masters/' + sharedMaster, 'retained');
  assert.equal((await call('films/0000001/title', 'Filme Á')).status, 200);
  let archive = await snapshot();
  assert.equal(archive.films[0].slug, 'filme-a');
  assert.equal(archive.films[0].title, 'Filme Á');
  assert.ok(String(archive.posters.find(poster => poster.id === 'p1')?.updated_at) > '2026-11-01T12:00:00.000Z');

  assert.equal((await call('films/0000001/slug', 'novo-a')).status, 200);
  assert.equal((await call('films/0000002/slug', 'filme-a')).status, 409);
  assert.equal((await call('films/0000001/slug', 'filme-a')).status, 200);
  assert.equal((await snapshot()).films[0].slug_history, '["novo-a"]');
  assert.equal((await call('films/0000001/slug', 'novo-a')).status, 200);
  assert.equal((await call('films/0000002/merge', '0000001')).status, 200);
  archive = await snapshot();
  assert.equal(archive.films[0].slug_history, '["filme-a"]');
  assert.equal(archive.films[1].merged_into, 'a');
  assert.equal(archive.posters.some(poster => poster.id === 'p2'), false);

  const flag = 'test-flag/00000000000000000000000003';
  assert.equal((await (await call(flag)).json())[0].is_test, 1);
  await DB.prepare("DELETE FROM publication_queue WHERE poster_id = '00000000000000000000000003'").run();
  assert.equal((await call(flag, false)).status, 200);
  assert.ok(await DB.prepare("SELECT revision FROM publication_queue WHERE poster_id = '00000000000000000000000003'").first());
  assert.equal((await (await call(flag)).json())[0].is_test, 0);
  assert.equal((await call(flag, true)).status, 200);
  const origin = 'https://acervo.example';
  assert.equal((await call('launch', { origin }, false)).status, 401);
  assert.equal((await call('launch', { origin })).status, 409);
  assert.equal((await call('launch', { origin: 'https://preview.workers.dev' })).status, 400);
  const plan = await (await call('launch')).json();
  assert.deepEqual(plan.collections, [{ id: 'c1', title: 'Teste' }]);
  assert.deepEqual(plan.resetAgents, [{ id: 'draft', name: 'Rascunho' }, { id: 'uncredited', name: 'Sem crédito' }]);
  assert.deepEqual(plan.resetCollections, [{ id: 'c4', title: 'Despublicada' }]);
  assert.deepEqual(plan.agents, [{ id: 'exclusive', name: 'Exclusivo' }]);
  assert.deepEqual(plan.emptyCollections, [{ id: 'c3', title: 'Real vazia' }]);
  assert.deepEqual(plan.derivatives, [exclusive]);
  assert.deepEqual(plan.uploads, [upload]);
  assert.equal(plan.realPublished, 1);
  assert.equal(plan.posters.length, 1);
  const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  assert.equal((await snapshot()).posters.some(poster => poster.is_test === 1), true);
  await DB.prepare("UPDATE posters SET is_test = 1 WHERE id = 'p1'").run();
  const emptyPlan = await (await call('launch')).json();
  assert.equal(emptyPlan.realPublished, 0);
  assert.equal((await call('launch', { origin, inventory: hash(emptyPlan) })).status, 409);
  assert.equal((await DB.prepare('SELECT count(*) AS count FROM launch_state').first())?.count, 0);
  await DB.prepare("UPDATE posters SET is_test = 0 WHERE id = 'p1'").run();

  // A missing bucket leaves D1 intact and the origin can still be corrected.
  const preflight = { origin: 'https://corrigir.example', inventory: hash(plan) };
  assert.equal((await call('launch', preflight, true, { ...env, DERIVATIVES: undefined })).status, 500);
  assert.equal((await (await call('status')).json()).launchPending, true);
  assert.equal((await (await call('launch')).json()).posters.length, 1);

  // The /launch handler is exercised against disposable D1 and R2 only.
  assert.equal((await call('launch', { origin, inventory: hash(plan) })).status, 200);
  archive = await snapshot();
  assert.equal(archive.launch?.origin, origin);
  assert.ok(Number.isFinite(Date.parse(archive.launch!.launched_at)));
  assert.equal((await DB.prepare('SELECT count(*) AS count FROM posters WHERE is_test = 1').first())?.count, 0);
  assert.equal((await DB.prepare('SELECT count(*) AS count FROM collections WHERE is_test = 1').first())?.count, 0);
  assert.deepEqual(archive.agents.map(agent => agent.id), ['shared']);
  assert.ok(!archive.withdrawal_notices?.some(notice =>
    ['0000006', '0000007', '0000009', '0000010', '0000011'].includes(notice.public_id)));
  const inactiveAgents = await DB.prepare("SELECT id, slug FROM agents WHERE id IN ('draft', 'uncredited') ORDER BY id").all();
  assert.deepEqual(inactiveAgents.results, [{ id: 'draft', slug: null }, { id: 'uncredited', slug: null }]);
  assert.deepEqual(await DB.prepare("SELECT ever_published, unpublish_published_at FROM collections WHERE id = 'c4'").first(),
    { ever_published: 0, unpublish_published_at: null });
  assert.equal(archive.collections.length, 1);
  assert.equal(archive.collections[0].poster_ids, '["p1"]');
  assert.equal(await DERIVATIVES!.head(exclusive), null);
  assert.equal(await MASTERS.head(upload), null);
  assert.ok(await DERIVATIVES!.head(shared));
  assert.ok(await MASTERS.head('masters/' + sharedMaster));
  const cleaned = await (await call('launch')).json();
  assert.equal((await call('launch', { origin, inventory: hash(cleaned) })).status, 200);
  assert.equal((await call('launch', { origin: preflight.origin, inventory: hash(cleaned) })).status, 409);
  assert.deepEqual((await snapshot()).launch, archive.launch);

  const paths = ['/', '/filmes/novo-a/', '/id/0000001/'];
  assert.equal((await call('published-paths', ['/../outside/'])).status, 400);
  assert.equal((await call('published-paths', paths)).status, 200);
  assert.deepEqual((await snapshot()).published_paths, paths);
});
