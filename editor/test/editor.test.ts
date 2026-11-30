import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { Snapshot } from '@cartazes/publication';
import { archiveDump, exportArchive } from '../../cli/src/export.ts';
import { passwordHash, toHex } from '../src/auth.ts';
import worker from '../src/index.ts';
import { readLookup } from '../src/lookup.ts';
import { GET as galleryIndex } from '../../site/src/pages/gallery-index.json.ts';
import type { GalleryEntry } from '../../site/src/lib/gallery-data.ts';
import { createGallerySearch } from '../../site/src/lib/gallery-search.ts';
import { localEditor } from './local-r2.ts';
import type { Env } from '../src/index.ts';

test('Migração de Coleções preserva endereços e conteúdo existentes', async () => {
  using db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE films (public_id TEXT)');
  db.exec(await readFile(new URL('../migrations/0007_collections.sql', import.meta.url), 'utf8'));
  db.exec(`INSERT INTO collections VALUES ('original', '0000042', 'papel', 'Papel', 'Texto', '[]', 'r1', 'r1')`);
  db.exec(await readFile(new URL('../migrations/0012_collection_publication.sql', import.meta.url), 'utf8'));
  db.exec(await readFile(new URL('../migrations/0013_collection_publication_history.sql', import.meta.url), 'utf8'));
  assert.deepEqual({ ...db.prepare('SELECT * FROM collections').get() }, {
    id: 'original', public_id: '0000042', slug: 'papel', title: 'Papel', description: 'Texto',
    poster_ids: '[]', revision: 'r1', published_revision: 'r1', unpublished_at: null, is_test: 0, ever_published: 1, unpublish_published_at: null,
  });
  db.exec("UPDATE collections SET unpublished_at = '2026-11-29T12:00:00Z'");
  const insert = db.prepare(`INSERT INTO collections (id, public_id, slug, title, description, poster_ids, revision)
    VALUES ('new', ?, ?, 'Outra Coleção', 'Texto', '[]', 'r2')`);
  assert.throws(() => insert.run('0000043', 'papel'), /UNIQUE constraint failed: collections.slug/);
  assert.throws(() => insert.run('0000042', 'outro-slug'), /UNIQUE constraint failed: collections.public_id/);
});

test('editor rejects a cross-origin write before accessing bindings', async () => {
  const response = await worker.fetch(new Request('http://localhost/posters', {
    method: 'POST',
    headers: { Origin: 'https://example.test' },
  }), {} as Env);

  assert.equal(response.status, 403);
});

test('editor redirects visitors to login and blocks indexing', async () => {
  const response = await worker.fetch(new Request('http://localhost/'), {} as Env);

  assert.equal(response.status, 303);
  assert.equal(response.headers.get('Location'), '/entrar');
  assert.equal(response.headers.get('X-Robots-Tag'), 'noindex');
});

test('editor queues uploads and links with local D1 and R2 bindings', async t => {
  // Wrangler's runtime works on its own; its Miniflare declarations reference unpublished types.
  const { unstable_splitSqlQuery } = createRequire(import.meta.url)('wrangler') as {
    unstable_splitSqlQuery(sql: string): string[];
  };
  const directory = await mkdtemp(join(tmpdir(), 'cartazes-editor-test-'));
  const platform = await localEditor();
  t.after(async () => {
    await platform.dispose();
    await rm(directory, { recursive: true, force: true });
  });

  const salt = new Uint8Array(16);
  const password = 'synthetic local password';
  const env = {
    ...platform.env,
    EDITOR_EMAIL: 'giu@example.test',
    EDITOR_PASSWORD_HASH: `${toHex(salt)}.${toHex(await passwordHash(password, salt))}`,
    SESSION_SECRET: 'synthetic-session-secret-for-tests',
    TURNSTILE_SITE_KEY: 'synthetic-site-key',
    TURNSTILE_SECRET_KEY: 'synthetic-secret-key',
    PUBLICATION_TOKEN: 'synthetic-publication-token-for-tests',
  };
  for (const file of (await readdir(new URL('../migrations/', import.meta.url))).sort()) {
    const sql = await readFile(new URL(`../migrations/${file}`, import.meta.url), 'utf8');
    await env.DB.batch(unstable_splitSqlQuery(sql).map(statement => env.DB.prepare(statement)));
  }

  const originalFetch = globalThis.fetch;
  const delayed = Promise.withResolvers<Response>();
  const reserved = Promise.withResolvers<void>();
  const verification = t.mock.method(globalThis, 'fetch', (url: string | URL | Request, options?: RequestInit) => {
    if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
      const token = (options?.body as URLSearchParams).get('response');
      if (token === 'test-delayed') {
        reserved.resolve();
        return delayed.promise;
      }
      return Promise.resolve(Response.json({ success: token === 'test-accepted' }));
    }
    return originalFetch(url, options);
  });
  const origin = 'http://localhost';
  const login = (token: string, submittedPassword = password, ip = '192.0.2.1') =>
    worker.fetch(new Request(origin + '/entrar', {
      method: 'POST',
      headers: { Origin: origin, 'CF-Connecting-IP': ip },
      body: new URLSearchParams({
        email: env.EDITOR_EMAIL, password: submittedPassword, 'cf-turnstile-response': token,
      }),
    }), env);

  assert.equal((await login('test-rejected')).status, 401);
  const response = await login('test-accepted');
  assert.equal(response.status, 303);
  const cookieHeader = response.headers.get('Set-Cookie') ?? '';
  assert.match(cookieHeader, /^__Host-cartazes_session=.+; Path=\/; Max-Age=2592000; Secure; HttpOnly; SameSite=Strict$/);
  const cookie = cookieHeader.split(';')[0];
  const get = () => worker.fetch(new Request(origin, { headers: { Cookie: cookie } }), env);
  const action = async () => {
    const html = await (await get()).text();
    const path = html.match(/action="(\/cartazes\/[^"]+)"/)?.[1];
    assert.ok(path);
    return path;
  };

  const upload = new FormData();
  upload.set('title', 'Maré de Papel');
  upload.set('alt_titles', 'Maré original');
  upload.set('year', '2024');
  upload.set('directors', 'Ana Sobral\nLia Cunha');
  upload.set('image_url', '');
  upload.set('source_name', 'Coleção sintética');
  upload.set('image_source_name', 'Digitalização de teste');
  upload.set('image_source_url', 'https://example.test/digitalizacao');
  upload.set('source_url', '');
  upload.set('caption', 'Cartaz de teste.');
  upload.set('alt_text', 'Um quadrado claro.');
  const post = (path: string, body: FormData, bindings = env) => worker.fetch(new Request(origin + path, {
    method: 'POST', headers: { Origin: origin, Cookie: cookie }, body,
  }), bindings);

  const uploadAction = await action();
  upload.set('image_file', new File(['<!doctype html><title>Amostra</title>'], 'sample.jpg', { type: 'image/jpeg' }));
  const rejectedFile = await post(uploadAction, upload);
  assert.equal(rejectedFile.status, 422);
  assert.match(await rejectedFile.text(), /id="image_file-error"/);
  assert.equal((await env.MASTERS.list()).objects.length, 0);
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X3uoAAAAASUVORK5CYII=', 'base64');
  upload.set('image_file', new File([image], 'sample.png', { type: 'image/png' }));
  upload.delete('image_source_name');
  assert.match(await (await post(uploadAction, upload)).text(), /id="image_source_name-error"/);
  upload.set('image_source_name', 'Digitalização de teste');
  const rejectedBatch = {
    ...env,
    DB: {
      prepare: env.DB.prepare.bind(env.DB),
      batch: async () => { throw new Error('synthetic D1 failure'); },
    } as unknown as Env['DB'],
  };
  assert.equal((await post(uploadAction, upload, rejectedBatch)).status, 500);
  assert.equal((await env.MASTERS.list()).objects.length, 0);
  const lostBatchResponse = {
    ...env,
    DB: {
      prepare: env.DB.prepare.bind(env.DB),
      batch: async (statements: Parameters<Env['DB']['batch']>[0]) => {
        await env.DB.batch(statements);
        throw new Error('synthetic lost D1 response after commit');
      },
    } as unknown as Env['DB'],
  };
  assert.equal((await post(uploadAction, upload, lostBatchResponse)).status, 303);
  assert.equal((await env.MASTERS.list()).objects.length, 1);
  assert.equal((await post(uploadAction, upload)).status, 303);

  upload.set('image_file', '');
  upload.set('title', 'O Farol da Serra');
  upload.delete('alt_titles');
  upload.set('image_url', 'https://example.test/cartaz.png');
  const linkAction = await action();
  upload.set('image_url', 'http://example.test/cartaz.png');
  const invalidLink = await post(linkAction, upload);
  assert.equal(invalidLink.status, 422);
  const invalidLinkHtml = await invalidLink.text();
  assert.match(invalidLinkHtml, /id="image_url"[^>]+aria-invalid="true" autofocus/);
  assert.match(invalidLinkHtml, /id="image_url-error">Informe um endereço HTTPS válido\./);
  assert.match(invalidLinkHtml, /value="http:\/\/example\.test\/cartaz\.png"/);
  upload.set('image_url', 'https://example.test/cartaz.png');
  upload.set('caption', '  ');
  upload.delete('alt_text');
  const invalid = await post(linkAction, upload);
  assert.equal(invalid.status, 422);
  const invalidHtml = await invalid.text();
  assert.match(invalidHtml, /id="caption-error"/);
  assert.match(invalidHtml, /id="alt_text-error">Entrada inválida/);
  upload.set('caption', 'Cartaz de teste.');
  upload.set('alt_text', 'O farol ao fundo.');
  assert.equal((await post(linkAction, upload)).status, 303);

  const designNote = 'Mistura de técnicas <teste>';
  const designPath = (await (await get()).text()).match(/href="(\/design\/[^"]+)">Editar design de O Farol da Serra/)?.[1];
  assert.ok(designPath);
  const getDesign = async () => (await worker.fetch(new Request(origin + designPath, { headers: { Cookie: cookie } }), env)).text();
  const designHtml = await getDesign();
  const designToken = designHtml.match(/name="token" value="([^"]+)"/)?.[1];
  assert.ok(designToken);
  assert.match(designHtml, /<option value="serifada">Serifada<\/option>/);
  const design = new FormData();
  design.set('token', designToken);
  design.set('technique', 'nao-existe');
  const invalidSlug = await post(designPath, design);
  assert.equal(invalidSlug.status, 422);
  assert.match(await invalidSlug.text(), /id="technique-error">Escolha um valor da lista\./);
  const tampered = new FormData();
  tampered.set('token', designToken.slice(0, -2) + (designToken.endsWith('aa') ? 'bb' : 'aa'));
  tampered.set('technique', 'gravura');
  assert.equal((await post(designPath, tampered)).status, 403);
  design.set('technique', 'other');
  const missingNote = await post(designPath, design);
  assert.equal(missingNote.status, 422);
  assert.match(await missingNote.text(), /id="technique_note"[\s\S]*?aria-describedby="technique_note-error"[\s\S]*?aria-invalid="true" autofocus/);
  design.set('technique_note', designNote);
  design.set('title_type_class', 'serifada');
  design.set('has_tagline', 'present');
  assert.equal((await post(designPath, design)).status, 303);
  const stale = new FormData();
  stale.set('token', designToken);
  stale.set('technique', 'other');
  stale.set('technique_note', 'Nota ainda não salva da outra aba.');
  const conflict = await post(designPath, stale);
  assert.equal(conflict.status, 409);
  const designConflict = await conflict.text();
  const [designDraft, currentDesign] = designConflict.split('<h2>Versão atual</h2>');
  assert.match(designDraft, /Seu envio anterior[\s\S]*Nota ainda não salva da outra aba\./);
  assert.doesNotMatch(designDraft, /name="token"/);
  assert.match(currentDesign, /value="serifada" selected/);
  assert.doesNotMatch(currentDesign, /Nota ainda não salva/);
  const repostDesign = new FormData();
  repostDesign.set('token', currentDesign.match(/name="token" value="([^"]+)"/)![1]);
  repostDesign.set('technique', 'other');
  repostDesign.set('technique_note', designNote);
  repostDesign.set('title_type_class', 'serifada');
  repostDesign.set('has_tagline', 'present');
  assert.equal((await post(designPath, repostDesign)).status, 303);
  assert.equal((await post(designPath, stale)).status, 409);
  const review = await worker.fetch(new Request(origin + '/notas-de-design', { headers: { Cookie: cookie } }), env);
  assert.match(await review.text(), /O Farol da Serra[\s\S]*Mistura de técnicas &lt;teste&gt;/);

  const html = await (await get()).text();
  assert.match(html, /2 cartazes aguardando publicação/);
  assert.match(html, /Maré de Papel/);
  assert.match(html, /O Farol da Serra/);
  assert.doesNotMatch(html, /Editar Reprodução/);

  const queue = await env.DB.prepare(`
    SELECT f.title_normalized, p.is_test, r.is_displayed, r.upload_key, r.input_url
    FROM films f JOIN posters p ON p.film_id = f.id JOIN reproductions r ON r.poster_id = p.id
    WHERE p.editorial_status = 'published' AND r.image_status = 'pending'
    ORDER BY f.title
  `).all<{ upload_key: string | null; input_url: string | null; is_test: number; is_displayed: number }>();
  assert.equal(queue.results.length, 2);
  assert.deepEqual(queue.results.map(row => [row.is_test, row.is_displayed]), [[0, 1], [0, 1]]);
  const stored = await env.MASTERS.get(queue.results[0].upload_key!);
  assert.ok(stored);
  assert.deepEqual(Buffer.from(await stored.arrayBuffer()), image);
  assert.equal(queue.results[1].input_url, 'https://example.test/cartaz.png');
  assert.deepEqual(await env.DB.prepare('SELECT uses, COUNT(*) total FROM sources GROUP BY uses ORDER BY uses')
    .all().then(result => result.results), [
    { uses: '["identification"]', total: 2 },
    { uses: '["reproduction"]', total: 2 },
  ]);

  const api = (path: string, method = 'GET', body?: BodyInit, headers?: Record<string, string>) => worker.fetch(new Request(
    origin + '/api/publication/' + path, { method, body, headers: { Authorization: `Bearer ${env.PUBLICATION_TOKEN}`, ...(body instanceof Uint8Array ? { 'Content-Length': String(body.byteLength), 'X-Object-SHA256': createHash('sha256').update(body).digest('hex') } : {}), ...headers } },
  ), env);
  const initial = await (await api('status')).json() as { pending: { id: string; title: string }[] };
  const reproduction = initial.pending.find(item => item.title === 'Maré de Papel')!;
  const inputRoute = `images/${reproduction.id}/input`;
  assert.equal((await api(inputRoute, 'DELETE')).status, 409);
  assert.equal((await api(inputRoute)).status, 200);
  const colorAction = `/cores/${reproduction.id}`;
  assert.ok((await (await get()).text()).includes(`action="${colorAction}"`));
  const correction = new FormData();
  correction.append('color_family', 'blue');
  assert.equal((await post(colorAction, correction)).status, 303);
  const masterHash = createHash('sha256').update(image).digest('hex');
  const jpeg = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex');
  const jpegHash = createHash('sha256').update(jpeg).digest('hex');
  const derivative = { path: `p/${masterHash.slice(0, 12)}/1.jpg`, width: 1, height: 1, format: 'jpeg', bytes: jpeg.length, sha256: jpegHash };
  const report = {
    image_status: 'ready',
    master: { sha256: masterHash, format: 'png', bytes: image.length, width: 1, height: 1, icc_profile: false, bit_depth: 8 },
    derivatives: [derivative],
    color: {
      palette: [{ hex: '#ffffff', proportion: 1, oklab: [1, 0, 0] }], color_families: ['white'],
      color_count: 1, chromatic_mode: 'black_and_white', temperature: 'neutral',
      hue_order: null, lightness: 'light', contrast: 'low', saturation: 'desaturated',
    },
  };
  const mark = () => api(`images/${reproduction.id}`, 'POST', JSON.stringify(report));
  const recipe = { quality: 85, sharp: '0.35.5', libvips: '8.18.7' };
  const modern = [
    { ...derivative, recipe, path: `p/${jpegHash}/1.jpg` },
    { ...derivative, recipe: { ...recipe, quality: 50 }, format: 'avif', path: `p/${jpegHash}/1.avif` },
    { ...derivative, recipe, kind: 'share', width: 1200, height: 630, path: `p/${jpegHash}/share.jpg` },
  ];
  const markWith = (derivatives: unknown[], overrides: Record<string, unknown> = {}) =>
    api(`images/${reproduction.id}`, 'POST', JSON.stringify({ ...report, derivatives, ...overrides }));
  assert.equal((await markWith(modern)).status, 409); // Valid manifest, missing objects.
  assert.equal((await markWith(modern, { color: undefined })).status, 400);
  assert.equal((await markWith(modern.map(({ recipe: _, ...item }) => item))).status, 400);
  assert.equal((await markWith([derivative], { color: undefined })).status, 409);
  const resized = [
    ...[[320, 205], [480, 308], [640, 410], [960, 615], [1440, 922]].flatMap(([width, height]) => [
      { ...modern[0], width, height, path: `p/${jpegHash}/${width}.jpg` },
      { ...modern[1], width, height, path: `p/${jpegHash}/${width}.avif` },
    ]),
    { ...modern[0], width: 2400, height: 1537, kind: 'zoom', path: `p/${jpegHash}/2400.jpg` },
    modern[2],
  ];
  const resizedMaster = { ...report.master, width: 2432, height: 1558 };
  assert.equal((await markWith(resized, { master: resizedMaster })).status, 409);
  assert.equal((await markWith([{ ...resized[0], height: 215 }, ...resized.slice(1)], { master: resizedMaster })).status, 400);
  for (const invalid of [
    modern.slice(0, 1), [derivative, ...modern.slice(1)], [...modern, { ...modern[0], sha256: '0'.repeat(64), path: `p/${'0'.repeat(64)}/1.jpg` }],
    [{ ...modern[0], height: 2 }, ...modern.slice(1)],
    [{ ...derivative, width: 2, path: `p/${masterHash.slice(0, 12)}/2.jpg` }],
  ]) {
    assert.equal((await markWith(invalid)).status, 400);
  }
  assert.equal((await mark()).status, 409);
  assert.equal((await api(`objects/masters/${masterHash}.png`, 'PUT', new Uint8Array(image))).status, 200);
  assert.equal((await mark()).status, 409);
  assert.equal((await api(`objects/${derivative.path}`, 'PUT', new Uint8Array(image))).status, 400);
  assert.equal((await api(`objects/${derivative.path}`, 'PUT', new Uint8Array(jpeg))).status, 200);
  derivative.bytes++;
  assert.equal((await mark()).status, 409);
  derivative.bytes--;
  derivative.sha256 = '0'.repeat(64);
  assert.equal((await mark()).status, 409);
  derivative.sha256 = jpegHash;
  assert.equal((await mark()).status, 200);
  assert.equal((await (await api('status')).json() as { masterInputsPending?: boolean }).masterInputsPending, true);
  const proof = { 'X-Verified-Master-SHA256': masterHash };
  assert.equal((await api(inputRoute, 'DELETE')).status, 409);
  await env.MASTERS.put(queue.results[0].upload_key!, 'bytes divergentes');
  assert.equal((await api(inputRoute, 'DELETE', undefined, proof)).status, 409);
  await env.MASTERS.put(queue.results[0].upload_key!, new Uint8Array(image));
  assert.equal((await api(inputRoute, 'DELETE', undefined, proof)).status, 200);
  assert.equal((await api(inputRoute, 'DELETE', undefined, proof)).status, 200);
  assert.equal((await api(inputRoute)).status, 404);
  assert.equal(await env.MASTERS.get(queue.results[0].upload_key!), null);
  const masterRoute = `objects/masters/${masterHash}.png`;
  const anonymous = await worker.fetch(new Request(`${origin}/api/publication/${masterRoute}`), env);
  assert.equal(anonymous.status, 401);
  const privateMaster = await api(masterRoute);
  assert.equal(privateMaster.headers.get('Cache-Control'), 'no-store');
  assert.equal((await api(masterRoute, 'DELETE')).status, 409);
  assert.equal((await api(masterRoute, 'DELETE', undefined, { ...proof, 'If-Match': '"changed"' })).status, 409);
  assert.deepEqual(Buffer.from(await privateMaster.arrayBuffer()), image);
  assert.equal((await api(`objects/masters/${'0'.repeat(64)}.png`)).status, 404);
  assert.equal((await api(`objects/${derivative.path}`)).status, 404);
  assert.equal((await api('objects/uploads/example.png')).status, 404);
  assert.deepEqual((await (await api('masters')).json() as string[]).map(value => JSON.parse(value)), [report.master]);
  const queued = await (await get()).text();
  assert.match(queued, /Maré de Papel[\s\S]*?Aguardando publicação/);
  const changed = await (await api('status')).json() as { readyItems: { title: string }[] };
  assert.deepEqual(changed.readyItems.map(item => item.title), ['Maré de Papel']);

  await env.DB.prepare(`UPDATE sources SET provenance = 'tmdb_api', name = 'Campos copiados da API'
    WHERE poster_id = (SELECT poster_id FROM reproductions WHERE id = ?)`).bind(reproduction.id).run();
  const snapshot = await (await api('snapshot')).json() as {
    archive: { reproductions: { color: string }[]; films: { title: string }[]; sources: { name: string; provenance: string }[] }; ready: unknown[];
  };
  assert.deepEqual(JSON.parse(snapshot.archive.reproductions[0].color), {
    ...report.color, color_families: ['blue'], design_reviewed: true,
  });
  assert.equal(snapshot.archive.films[0].title, 'Maré de Papel');
  assert.deepEqual(snapshot.archive.sources.map(source => [source.name, source.provenance]), [['Digitalização de teste', 'unknown']]);
  assert.equal((await api('complete', 'POST', JSON.stringify({ digest: masterHash, ready: snapshot.ready, deployed: true }))).status, 200);
  assert.match(await (await get()).text(), /Maré de Papel[\s\S]*?Publicado/);
  const filmPath = (await (await get()).text()).match(/href="(\/filmes\/[^"]+)">Abrir ficha de Maré de Papel/)?.[1];
  assert.ok(filmPath);
  const readFilm = () => worker.fetch(new Request(origin + filmPath, { headers: { Cookie: cookie } }), env);
  const filmHtml = await (await readFilm()).text();
  assert.match(filmHtml, /<label for="alt_titles">Títulos alternativos<\/label>/);
  assert.match(filmHtml, /Maré original<\/textarea>/);
  const token = filmHtml.match(/name="token" value="([^"]+)"/)?.[1];
  assert.ok(token);
  const editTitles = (altTitles: string, revision = token) => {
    const data = new FormData();
    data.set('token', revision);
    data.set('alt_titles', altTitles);
    return post(filmPath, data);
  };
  const invalidTitles = await editTitles('A'.repeat(301));
  assert.equal(invalidTitles.status, 422);
  assert.match(await invalidTitles.text(), /aria-invalid="true" autofocus/);
  const changedTitles = await editTitles('  O Horizonte IV  \r\n\r\nMaré antiga\r\nMaré antiga');
  assert.equal(changedTitles.status, 303);
  assert.equal(changedTitles.headers.get('Location'), filmPath + '?salvo=1');
  const titleConflict = await editTitles('Alteração <da outra aba>');
  assert.equal(titleConflict.status, 409);
  const conflictHtml = await titleConflict.text();
  assert.match(conflictHtml, /Alteração &lt;da outra aba&gt;/);
  assert.match(conflictHtml, /O Horizonte IV\nMaré antiga<\/textarea>/);

  const updatedTitles = await (await api('snapshot')).json() as Snapshot;
  const updatedFilm = updatedTitles.archive.films.find(row => row.title === 'Maré de Papel');
  assert.equal(updatedFilm?.alt_titles, '["O Horizonte IV","Maré antiga"]');
  const previous = (snapshot.ready as Snapshot['ready']).find(item => item.id === updatedTitles.ready[0]?.id);
  assert.ok(previous);
  assert.notEqual(updatedTitles.ready[0].revision, previous.revision);
  const publicationExport = join(directory, 'titles-archive.sqlite');
  using titleDatabase = new DatabaseSync(publicationExport);
  titleDatabase.exec(archiveDump(updatedTitles.archive));
  const previousArchive = process.env.CARTAZES_ARCHIVE_SQLITE;
  try {
    process.env.CARTAZES_ARCHIVE_SQLITE = publicationExport;
    const search = createGallerySearch(await galleryIndex().json() as GalleryEntry[]);
    for (const query of ['Horizonte 4', 'Mare antiga']) {
      assert.deepEqual(search({ query, colors: [], families: [] }).map(entry => entry[0]), [updatedFilm?.public_id]);
    }
  } finally {
    if (previousArchive === undefined) delete process.env.CARTAZES_ARCHIVE_SQLITE;
    else process.env.CARTAZES_ARCHIVE_SQLITE = previousArchive;
  }
  assert.equal((await api('complete', 'POST', JSON.stringify({
    digest: masterHash, ready: updatedTitles.ready, deployed: true,
  }))).status, 200);
  await env.DB.prepare("UPDATE sources SET provenance = 'tmdb_api' WHERE reproduction_id = ?").bind(reproduction.id).run();
  const restricted = await (await api('snapshot')).json() as typeof snapshot;
  assert.equal(restricted.archive.films.length, 0);
  assert.equal(restricted.ready.length, 1);
  await env.DB.prepare("UPDATE sources SET provenance = 'unknown' WHERE reproduction_id = ?").bind(reproduction.id).run();
  await env.DB.prepare("UPDATE films SET metadata_origin = 'tmdb_api' WHERE title = 'Maré de Papel'").run();
  const restrictedMetadata = await (await api('snapshot')).json() as typeof snapshot;
  assert.equal(restrictedMetadata.archive.films.length, 0);

  await env.DB.prepare("UPDATE films SET metadata_origin = 'unknown' WHERE title = 'Maré de Papel'").run();
  const linkReproduction = initial.pending.find(item => item.title === 'O Farol da Serra');
  assert.ok(linkReproduction);
  assert.equal((await api(`images/${linkReproduction.id}`, 'POST', JSON.stringify(report))).status, 200);
  const designSnapshot = async () => await (await api('snapshot')).json() as Snapshot;
  const creditPath = (await (await get()).text()).match(/href="(\/creditos\/[0-9A-Z]{26})">Créditos de Maré de Papel/)?.[1];
  assert.ok(creditPath);
  const creditForm = async (path: string, overrides: Record<string, string> = {}) => {
    const response = await worker.fetch(new Request(origin + path, { headers: { Cookie: cookie } }), env);
    const token = (await response.text()).match(/name="token" value="([^"]+)"/)?.[1];
    assert.ok(token);
    const body = new FormData();
    for (const [name, value] of Object.entries({
      token, action: 'save', name_as_recorded: 'A', role: 'design', certainty: 'recorded',
      attribution_source: 'Fonte sintética', agent_id: '', agent_name: '', agent_kind: 'person', agent_variants: '',
      ...overrides,
    })) body.set(name, value);
    return body;
  };
  const formA = await creditForm(creditPath);
  assert.equal((await post(creditPath, formA)).status, 303);
  assert.equal((await post(creditPath, formA)).status, 303);
  const formStudio = await creditForm(creditPath, {
    name_as_recorded: '  Órbita  ', role: 'printer', certainty: 'signature_visible', attribution_source: 'Rodapé',
    agent_name: 'Estúdio Órbita', agent_kind: 'studio', agent_variants: 'Órbita Gráfica\nEstúdio Orbital',
  });
  formStudio.set('certainty', 'unknown');
  const invalidCredit = await post(creditPath, formStudio);
  assert.equal(invalidCredit.status, 422);
  assert.match(await invalidCredit.text(), /id="certainty-error"/);
  formStudio.set('certainty', 'signature_visible');
  assert.equal((await post(creditPath, formStudio)).status, 303);
  assert.equal(await env.DB.prepare('SELECT slug FROM agents').first('slug'), null);

  const withCredits = await designSnapshot();
  const agent = withCredits.archive.agents[0];
  assert.equal(agent.kind, 'studio');
  assert.equal(agent.slug, 'estudio-orbita');
  await assert.rejects(env.DB.prepare(`INSERT INTO films (id, public_id, title, title_normalized)
    VALUES ('colisao-agente', ?, 'Colisão', 'colisao')`).bind(agent.public_id).run(), /public_id already in use/);
  await assert.rejects(env.DB.prepare(`INSERT INTO collections (id, public_id, slug, title, description, poster_ids, revision)
    VALUES ('colisao-agente', ?, 'colisao', 'Colisão', '', '[]', 'revisao')`).bind(agent.public_id).run(), /public_id already in use/);
  await assert.rejects(env.DB.prepare(`UPDATE agents SET public_id = (
    SELECT public_id FROM films ORDER BY id LIMIT 1) WHERE id = ?`).bind(agent.id).run(), /public_id already in use/);
  assert.deepEqual(JSON.parse(String(agent.name_variants)), ['Órbita Gráfica', 'Estúdio Orbital']);
  assert.deepEqual([...withCredits.archive.credits].sort((a, b) => String(a.role).localeCompare(String(b.role)))
    .map(row => [row.name_as_recorded, row.role, row.agent_id, row.certainty]), [
    ['A', 'design', null, 'recorded'], ['  Órbita  ', 'printer', agent.id, 'signature_visible'],
  ]);
  const credit = withCredits.archive.credits.find(row => row.role === 'printer')!;
  const editPath = `${creditPath}?editar=${credit.id}`;
  const creditCorrection = await creditForm(editPath, {
    name_as_recorded: 'Órbita', role: 'printer', attribution_source: 'Rodapé da peça',
    certainty: 'signature_visible', agent_id: String(agent.id),
  });
  const oldCredit = await creditForm(editPath, {
    name_as_recorded: 'Nome desatualizado', role: 'printer', attribution_source: 'Outra fonte',
  });
  const oldRemoval = await creditForm(editPath, { action: 'delete' });
  assert.equal((await post(editPath, creditCorrection)).status, 303);
  for (const [form, draftText] of [[oldCredit, 'Nome desatualizado'], [oldRemoval, 'Remover Crédito']] as const) {
    const conflict = await post(editPath, form);
    assert.equal(conflict.status, 409);
    const [draft, current] = (await conflict.text()).split('<h2 id="credit-form">Versão atual</h2>');
    assert.ok(draft.includes(draftText));
    assert.doesNotMatch(draft, /name="token" value=/);
    assert.match(current, /value="Rodapé da peça"/);
    assert.doesNotMatch(current, /Nome desatualizado|Outra fonte/);
    assert.equal((await post(editPath, form)).status, 409);
  }
  const renderedCredit = await post(editPath, oldCredit);
  const currentCredit = (await renderedCredit.text()).split('<h2 id="credit-form">Versão atual</h2>')[1];
  const repostCredit = await creditForm(editPath, {
    name_as_recorded: 'Órbita', role: 'printer', attribution_source: 'Rodapé da peça',
    certainty: 'signature_visible', agent_id: String(agent.id),
  });
  repostCredit.set('token', currentCredit.match(/name="token" value="([^"]+)"/)![1]);
  assert.equal((await post(editPath, repostCredit)).status, 303);
  const corrected = await designSnapshot();
  assert.equal(corrected.archive.credits.find(row => row.id === credit.id)?.attribution_source, 'Rodapé da peça');
  assert.notEqual(corrected.ready.find(row => row.id === credit.poster_id)?.revision,
    withCredits.ready.find(row => row.id === credit.poster_id)?.revision);
  const agentPath = `/agentes/${agent.id}`;
  const agentForm = new FormData();
  const agentResponse = await worker.fetch(new Request(origin + agentPath, { headers: { Cookie: cookie } }), env);
  const agentHtml = await agentResponse.text();
  assert.match(agentHtml, /Estúdio Órbita/);
  agentForm.set('token', agentHtml.match(/name="token" value="([^"]+)"/)![1]);
  agentForm.set('name', 'Órbita Revista');
  agentForm.set('kind', 'person');
  agentForm.set('variants', 'Nova Grafia\nÓrbita Revista');
  assert.equal((await post(agentPath, agentForm)).status, 303);
  const editedAgent = await designSnapshot();
  assert.deepEqual(editedAgent.archive.agents[0], {
    ...agent, name: 'Órbita Revista', kind: 'person', name_variants: '["Nova Grafia"]',
  });
  assert.notEqual(editedAgent.ready.find(row => row.id === credit.poster_id)?.revision,
    corrected.ready.find(row => row.id === credit.poster_id)?.revision);
  assert.equal((await post(agentPath, agentForm)).status, 409);

  // Same friendly name, different Agents and public IDs.
  const sameName = await creditForm(creditPath, { agent_name: 'Estúdio Órbita', name_as_recorded: 'Outra Órbita' });
  assert.equal((await post(creditPath, sameName)).status, 303);
  const withCollision = await designSnapshot();
  const otherAgent = withCollision.archive.agents.find(row => row.id !== agent.id)!;
  assert.equal(otherAgent.slug, `estudio-orbita-${otherAgent.public_id}`);
  const otherCredit = withCollision.archive.credits.find(row => row.agent_id === otherAgent.id)!;
  const otherEditPath = `${creditPath}?editar=${otherCredit.id}`;
  assert.equal((await post(otherEditPath, await creditForm(otherEditPath, { action: 'delete' }))).status, 303);

  await env.DB.prepare("UPDATE sources SET provenance = 'tmdb_api' WHERE reproduction_id = ?").bind(reproduction.id).run();
  const excluded = await designSnapshot();
  assert.deepEqual(excluded.archive.credits, []);
  assert.deepEqual(excluded.archive.agents, []);
  const agentNotice = { public_id: agent.public_id, slug: agent.slug, at: '', kind: 'agent' };
  assert.deepEqual(excluded.archive.withdrawal_notices?.find(row => row.public_id === agent.public_id), agentNotice);
  await env.DB.prepare("UPDATE sources SET provenance = 'unknown' WHERE reproduction_id = ?").bind(reproduction.id).run();
  const restoredAgent = await designSnapshot();
  assert.equal(restoredAgent.archive.agents.find(row => row.id === agent.id)?.slug, agent.slug);
  assert.equal(restoredAgent.archive.withdrawal_notices?.some(row => row.public_id === agent.public_id), false);
  const removal = await creditForm(editPath, { action: 'delete' });
  assert.equal((await post(editPath, removal)).status, 303);

  const published = await designSnapshot();
  assert.deepEqual(published.archive.withdrawal_notices?.find(row => row.public_id === agent.public_id), agentNotice);
  const exported = new DatabaseSync(':memory:');
  t.after(() => exported.close());
  exported.exec(archiveDump(published.archive));
  const metadata = exported.prepare(`SELECT f.slug, p.design FROM films f JOIN posters p ON p.film_id = f.id
    ORDER BY f.slug`).all();
  assert.deepEqual(metadata.map(row => [row.slug, JSON.parse(String(row.design))]), [
    ['mare-de-papel-2024', {}],
    ['o-farol-da-serra-2024', { title_type_class: 'serifada', has_tagline: 'present' }],
  ]);

  const freshHtml = await getDesign();
  const allNotes = new URLSearchParams();
  allNotes.set('token', freshHtml.match(/name="token" value="([^"]+)"/)![1]);
  const noteFields = [...freshHtml.matchAll(/name="([a-z_]+)_note"/g)].map(match => match[1]);
  assert.equal(noteFields.length, 16);
  const unicodeNote = '漢'.repeat(350);
  for (const name of noteFields) {
    allNotes.set(name, 'other');
    allNotes.set(name + '_note', unicodeNote);
  }
  const postEncoded = (body: URLSearchParams) => worker.fetch(new Request(origin + designPath, {
    method: 'POST', headers: { Origin: origin, Cookie: cookie }, body,
  }), env);
  assert.equal((await postEncoded(allNotes)).status, 303);
  allNotes.set('extra', 'x'.repeat(64 * 1024));
  assert.equal((await postEncoded(allNotes)).status, 400);
  const savedHtml = await getDesign();
  assert.equal(savedHtml.split(unicodeNote).length - 1, 16);

  design.set('token', savedHtml.match(/name="token" value="([^"]+)"/)![1]);
  design.set('technique', 'gravura');
  design.delete('title_type_class');
  design.delete('has_tagline');
  assert.equal((await post(designPath, design)).status, 303);
  const revised = await designSnapshot();
  assert.deepEqual(revised.archive.films, published.archive.films);
  const posterId = designPath.split('/').at(-1);
  assert.equal(revised.archive.posters.find(row => row.id === posterId)?.design, '{"technique":"gravura"}');
  assert.notEqual(revised.ready.find(row => row.id === posterId)?.revision, published.ready.find(row => row.id === posterId)?.revision);
  const storedDesign = await env.DB.prepare('SELECT design FROM posters WHERE id = ?').bind(posterId).first<{ design: string }>();
  assert.equal(storedDesign?.design, '{"technique":"gravura"}');
  const revisedReview = await worker.fetch(new Request(origin + '/notas-de-design', { headers: { Cookie: cookie } }), env);
  assert.match(await revisedReview.text(), /Nenhuma nota para revisar/);

  // Triage removed a value and a whole field after this poster was described.
  await env.DB.prepare(`UPDATE posters SET design = json_set(design, '$.technique', 'xilogravura', '$.title_color', 'vermelho')
    WHERE id = ?`).bind(posterId).run();
  const retiredHtml = await getDesign();
  assert.match(retiredHtml, /<option value="xilogravura" selected>Valor fora do vocabulário: xilogravura<\/option>/);
  const storedDesign2 = async () => JSON.parse((await env.DB.prepare('SELECT design FROM posters WHERE id = ?')
    .bind(posterId).first<{ design: string }>())!.design);
  const untouched = new URLSearchParams();
  untouched.set('token', retiredHtml.match(/name="token" value="([^"]+)"/)![1]);
  untouched.set('technique', 'xilogravura');
  untouched.set('title_case', 'alta');
  assert.equal((await postEncoded(untouched)).status, 303);
  assert.deepEqual(await storedDesign2(), { technique: 'xilogravura', title_color: 'vermelho', title_case: 'alta' });
  const retiredReview = await (await worker.fetch(new Request(origin + '/notas-de-design', { headers: { Cookie: cookie } }), env)).text();
  assert.match(retiredReview, /Técnica<\/strong>\s*<p class="review-note" dir="auto">Valor fora do vocabulário: xilogravura/);
  assert.match(retiredReview, /title_color<\/strong>\s*<p class="review-note" dir="auto">Campo fora do vocabulário: &quot;vermelho&quot;/);
  assert.equal((await designSnapshot()).archive.posters.find(row => row.id === posterId)?.design, '{"title_case":"alta"}');
  const replaced = new URLSearchParams(untouched);
  replaced.set('token', (await getDesign()).match(/name="token" value="([^"]+)"/)![1]);
  replaced.set('technique', 'gravura');
  assert.equal((await postEncoded(replaced)).status, 303);
  assert.deepEqual(await storedDesign2(), { technique: 'gravura', title_color: 'vermelho', title_case: 'alta' });
  assert.doesNotMatch(await getDesign(), /value="xilogravura"/);
  const misuse = new URLSearchParams(replaced);
  misuse.set('token', (await getDesign()).match(/name="token" value="([^"]+)"/)![1]);
  misuse.set('technique', 'xilogravura');
  assert.equal((await postEncoded(misuse)).status, 422);
  const lookupEnv = { ...env, LOOKUP_WRITE_ENV: 'test', LOOKUP_UPLOAD_TOKEN: 'synthetic-lookup-token-for-testing',
    PUBLICATION_TOKEN: 'synthetic-publication-token-for-testing' };
  const lookupRecord = {
    key: 'ancine:B0300003200000', title: 'Sinal de Água', title_normalized: 'sinal de agua',
    title_source: 'ancine', year: null, directors: [], countries: ['AR', 'BR'],
    work_type: 'fiction', runtime_min: 12, ids: { ancine: 'B0300003200000' }, poster_suggestions: [],
  };
  const removed = { ...lookupRecord, key: 'ancine:B030000320000', ids: { ancine: 'B030000320000' },
    title: 'Janela Vazia', title_normalized: 'janela vazia' };
  const identical = { ...lookupRecord, key: 'ancine:B000123456788', ids: { ancine: 'B000123456788' },
    title: 'Papel Dobrado', title_normalized: 'papel dobrado' };
  const records = JSON.stringify([lookupRecord, removed, identical]);
  const gzip = gzipSync(records);
  const version = createHash('sha256').update(records).digest('hex');
  const reference = (index: number) => {
    const rows = [lookupRecord, removed, identical].map(row => JSON.stringify(row));
    const offset = 1 + rows.slice(0, index).reduce((size, row) => size + Buffer.byteLength(row) + 1, 0);
    return `${version}:${offset}:${Buffer.byteLength(rows[index])}`;
  };
  const putLookup = (body: Buffer, bindings = lookupEnv, authorized = true, target = version, kind = '') => worker.fetch(
    new Request(`${origin}/api/lookup/${target}${kind}`, {
      method: 'PUT', body: new Uint8Array(body), headers: {
        'Content-Length': String(body.length), 'X-Gzip-SHA256': createHash('sha256').update(body).digest('hex'),
        ...(authorized ? { Authorization: `Bearer ${lookupEnv.LOOKUP_UPLOAD_TOKEN}` } : {}),
      },
    }), bindings);
  assert.equal((await putLookup(gzip, { ...lookupEnv, LOOKUP_WRITE_ENV: 'production' })).status, 404);
  assert.equal((await putLookup(gzip, lookupEnv, false)).status, 401);
  assert.equal((await putLookup(Buffer.from(records), lookupEnv, true, '0'.repeat(64), '/records')).status, 422);
  assert.equal((await putLookup(Buffer.alloc(16 * 1024 * 1024 + 1), lookupEnv, true, version, '/records')).status, 413);
  assert.equal((await putLookup(gzip)).status, 409);
  assert.equal((await putLookup(Buffer.from(records), lookupEnv, true, version, '/records')).status, 204);
  assert.equal(await env.LOOKUP!.head('current'), null);
  assert.equal((await putLookup(gzip)).status, 204);
  assert.equal((await worker.fetch(new Request(origin + '/base-de-apoio'), lookupEnv)).status, 303);
  const loadLookup = await worker.fetch(new Request(origin + '/base-de-apoio', { headers: { Cookie: cookie } }), lookupEnv);
  assert.equal(loadLookup.headers.get('X-Lookup-Version'), version);
  assert.deepEqual(Buffer.from(await loadLookup.arrayBuffer()), gzip);
  upload.set('title', lookupRecord.title);
  upload.set('year', '');
  upload.set('directors', '');
  upload.set('image_url', 'https://example.test/cartaz-ancine.png');
  const lookupAction = await action();
  const noSelection = await post(lookupAction, upload, lookupEnv);
  assert.equal(noSelection.status, 422);
  upload.set('lookup_reference', `${version}:2:${Buffer.byteLength(JSON.stringify(lookupRecord)) - 1}`);
  assert.equal((await post(lookupAction, upload, lookupEnv)).status, 422);
  upload.set('lookup_reference', reference(0));
  const draft = await post(lookupAction, upload, lookupEnv);
  assert.equal(draft.headers.get('Location'), '/?salvo=rascunho');
  assert.equal((await post(lookupAction, upload, lookupEnv)).headers.get('Location'), '/?salvo=rascunho');
  const draftPage = await worker.fetch(new Request(origin + '/?salvo=rascunho', { headers: { Cookie: cookie } }), lookupEnv);
  assert.match(await draftPage.text(), /Rascunho salvo[\s\S]*Rascunho · faltam ano e direção/);
  const linkage = await env.DB.prepare('SELECT film_id, external_id, snapshot FROM external_ids')
    .first<{ film_id: string; external_id: string; snapshot: string }>();
  assert.equal(linkage?.external_id, lookupRecord.ids.ancine);
  assert.deepEqual(JSON.parse(linkage!.snapshot), lookupRecord);
  const draftPoster = await env.DB.prepare(
    'SELECT id, editorial_status FROM posters WHERE film_id = ?',
  ).bind(linkage!.film_id).first<{ id: string; editorial_status: string }>();
  assert.equal(draftPoster?.editorial_status, 'in_review');
  const pubStatus = await (await api('status')).json() as {
    pending: { title: string }[]; readyItems: { title: string }[];
  };
  assert.ok(![...pubStatus.pending, ...pubStatus.readyItems].some(item => item.title === lookupRecord.title));
  await env.DB.prepare("UPDATE reproductions SET image_status = 'ready' WHERE poster_id = ?").bind(draftPoster!.id).run();
  await env.DB.prepare("UPDATE posters SET editorial_status = 'published' WHERE id = ?").bind(draftPoster!.id).run();
  const draftSnapshot = await (await api('snapshot')).json() as {
    archive: { films: { id: string }[]; posters: { id: string }[]; external_ids: { film_id: string }[] };
  };
  assert.ok(!draftSnapshot.archive.films.some(film => film.id === linkage!.film_id));
  assert.ok(!draftSnapshot.archive.posters.some(poster => poster.id === draftPoster!.id));
  assert.ok(!draftSnapshot.archive.external_ids.some(record => record.film_id === linkage!.film_id));
  const ficha = `/filmes/${linkage!.film_id}`;
  // O vínculo só aparece no envio: nada é gravado e o formulário volta com os dados e o link para a ficha.
  const filmsBefore = await env.DB.prepare('SELECT count(*) AS n FROM films').first<{ n: number }>();
  upload.set('caption', 'Legenda que a Giu digitou.');
  upload.set('alt_text', 'Descrição que a Giu digitou.');
  upload.set('image_url', 'https://example.test/cartaz-ja-no-acervo.png');
  const alreadyLinked = await post(await action(), upload, lookupEnv);
  assert.equal(alreadyLinked.status, 409);
  const alreadyLinkedHtml = await alreadyLinked.text();
  assert.match(alreadyLinkedHtml, /Este filme já está no acervo\. Nada foi salvo[^<]*<a href="\/filmes\/[0-9A-Z]{26}">Abrir a ficha existente<\/a>/);
  assert.ok(alreadyLinkedHtml.includes(`href="${ficha}"`));
  assert.match(alreadyLinkedHtml, /<textarea id="caption"[^>]*>\nLegenda que a Giu digitou\.<\/textarea>/);
  assert.match(alreadyLinkedHtml, /<textarea id="alt_text"[^>]*>\nDescrição que a Giu digitou\.<\/textarea>/);
  assert.match(alreadyLinkedHtml, /id="image_url"[^>]*value="https:\/\/example\.test\/cartaz-ja-no-acervo\.png"/);
  assert.match(alreadyLinkedHtml, /name="lookup_reference" value="[0-9a-f]{64}:1:\d+"/);
  assert.deepEqual(await env.DB.prepare('SELECT count(*) AS n FROM films').first(), filmsBefore);
  assert.equal((await env.DB.prepare('SELECT count(*) AS n FROM posters WHERE caption = ?')
    .bind('Legenda que a Giu digitou.').first<{ n: number }>())?.n, 0);
  const fichaResponse = await worker.fetch(new Request(origin + ficha, { headers: { Cookie: cookie } }), lookupEnv);
  assert.match(await fichaResponse.text(), /CPB \(ANCINE\) <code>B0300003200000<\/code>/);
  assert.equal((await putLookup(gzip)).status, 204);
  const alternateGzip = Buffer.from(gzip);
  alternateGzip[9] ^= 1; // Identical JSON with a different gzip header.
  assert.equal((await putLookup(alternateGzip)).status, 409);
  assert.deepEqual(await env.DB.prepare("SELECT year, year_kind, directors FROM films WHERE id = ?")
    .bind(linkage!.film_id).first(), { year: null, year_kind: 'unknown', directors: '[]' });
  assert.deepEqual(await env.DB.prepare('SELECT film_id, external_id, snapshot FROM external_ids').first(), linkage);
  await env.DB.prepare("UPDATE posters SET editorial_status = 'in_review' WHERE id = ?").bind(draftPoster!.id).run();
  upload.set('title', removed.title);
  upload.set('lookup_reference', reference(1));
  upload.set('image_url', `https://example.test/cartaz-ancine-${upload.get('lookup_reference')}.png`);
  assert.equal((await post(await action(), upload, lookupEnv)).headers.get('Location'), '/?salvo=rascunho');
  upload.set('title', identical.title);
  upload.set('lookup_reference', reference(2));
  upload.set('image_url', `https://example.test/cartaz-ancine-${upload.get('lookup_reference')}.png`);
  assert.equal((await post(await action(), upload, lookupEnv)).headers.get('Location'), '/?salvo=rascunho');
  const removedFilm = await env.DB.prepare('SELECT film_id FROM external_ids WHERE external_id = ?')
    .bind(removed.ids.ancine).first<string>('film_id');
  assert.ok(removedFilm);
  await env.DB.prepare('UPDATE films SET title = ?, title_normalized = ?, year = ? WHERE id = ?')
    .bind('Título corrigido', 'titulo corrigido', 2025, linkage!.film_id).run();

  const snapshotUrl = origin + '/api/publication/lookup-snapshots';
  assert.equal((await worker.fetch(new Request(snapshotUrl), lookupEnv)).status, 401);
  const auth = { Authorization: `Bearer ${lookupEnv.PUBLICATION_TOKEN}` };
  assert.equal((await worker.fetch(new Request(snapshotUrl, { method: 'POST', headers: auth }), lookupEnv)).status, 404);
  const requests: string[] = [];
  const server = createServer(async (req, res) => {
    requests.push(`${req.method} ${req.url}`);
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const result = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, {
        method: req.method,
        headers: {
          Authorization: req.headers.authorization ?? '',
          'Content-Type': req.headers['content-type'] ?? '',
          'Content-Length': req.headers['content-length'] ?? '',
          'X-Gzip-SHA256': String(req.headers['x-gzip-sha256'] ?? ''),
          ...(req.headers['x-lookup-tmdb-fetched-at'] ? { 'X-Lookup-TMDB-Fetched-At': String(req.headers['x-lookup-tmdb-fetched-at']) } : {}),
        },
        body: chunks.length ? new Uint8Array(Buffer.concat(chunks)) : undefined,
      }), lookupEnv);
      res.writeHead(result.status, Object.fromEntries(result.headers));
      res.end(Buffer.from(await result.arrayBuffer()));
    } catch {
      res.writeHead(500).end();
    }
  });
  const port = Number(process.env.CARTAZES_TEST_HTTP_PORT ?? 0);
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const diffConfig = join(directory, 'cartazes.toml');
  const lookupPath = join(directory, 'lookup.json.gz');
  const editorOrigin = `http://127.0.0.1:${address.port}`;
  await writeFile(diffConfig, `repo = ${JSON.stringify(directory)}\neditor_url = "${editorOrigin}"\n`);
  await writeFile(lookupPath, gzip);
  const cli = fileURLToPath(new URL('../../cli/src/index.ts', import.meta.url));
  const runLookup = (...args: string[]) => promisify(execFile)(process.execPath, [cli, 'lookup', ...args], {
    encoding: 'utf8',
    env: {
      ...process.env, CARTAZES_CONFIG: diffConfig, CARTAZES_PUBLICATION_TOKEN: lookupEnv.PUBLICATION_TOKEN,
      CARTAZES_LOOKUP_TEST_ORIGIN: editorOrigin, CARTAZES_LOOKUP_UPLOAD_TOKEN: lookupEnv.LOOKUP_UPLOAD_TOKEN,
    },
  });
  const diff = () => runLookup('diff', lookupPath);
  const { archive } = await (await api('snapshot')).json() as Snapshot;
  assert.ok(archive.posters.length > 0);
  await exportArchive(directory, archive, archiveDump(archive));
  const dataDir = join(directory, 'data');
  const exports = async () => Promise.all((await readdir(dataDir)).sort().map(async name =>
    [name, await readFile(join(dataDir, name))]));
  const database = async () => (await env.DB.batch([
    'films', 'posters', 'reproductions', 'sources', 'external_ids', 'publication_state', 'publication_queue',
    'editor_sessions', 'login_attempts',
  ].map(table => env.DB.prepare(`SELECT * FROM ${table} ORDER BY 1`)))).map(result => result.results);
  const beforeExports = await exports();
  assert.deepEqual(beforeExports.map(([name]) => name), ['archive.csv', 'archive.sql', 'archive.sqlite']);
  const initialDb = await database();
  const unchanged = (await diff()).stdout;
  assert.equal(unchanged, `Base de apoio: ${version}\nNenhuma diferença nos snapshots.\n`);
  assert.deepEqual(await database(), initialDb);
  assert.deepEqual(await exports(), beforeExports);
  await env.DB.prepare("UPDATE external_ids SET snapshot = ? WHERE source = 'ancine' AND external_id = ?")
    .bind(JSON.stringify({ ...lookupRecord, runtime_min: 12.5 }), lookupRecord.ids.ancine).run();
  const beforeDb = await database();
  const replacement = { ...removed, key: 'ancine:B000123456787', ids: { ancine: 'B000123456787' } };
  const next = JSON.stringify([replacement, identical, {
    ...lookupRecord, title: 'Sinal de Fogo', title_normalized: 'sinal de fogo', year: 2020,
  }]);
  const nextVersion = createHash('sha256').update(next).digest('hex');
  const nextGzip = gzipSync(next);
  await writeFile(lookupPath, nextGzip);
  const expected = [
    `Base de apoio: ${nextVersion}`,
    `"Janela Vazia" (${removedFilm}) · ${removed.key} · Registro: "Janela Vazia" → ausente na Base de apoio`,
    `"Título corrigido" (${linkage!.film_id}) · ${lookupRecord.key} · Título: "Sinal de Água" → "Sinal de Fogo"`,
    `"Título corrigido" (${linkage!.film_id}) · ${lookupRecord.key} · Ano: null → 2020`,
    `"Título corrigido" (${linkage!.film_id}) · ${lookupRecord.key} · Duração (min): 12.5 → 12`,
    '',
  ].join('\n');
  const compared = (await diff()).stdout;
  assert.equal(compared, expected);
  assert.equal(await (await env.LOOKUP!.get('current'))?.text(), version);
  assert.deepEqual(await database(), beforeDb);
  assert.deepEqual(await exports(), beforeExports);
  const activated = (await runLookup('upload', editorOrigin, lookupPath)).stdout;
  assert.equal(activated, `Base de apoio ativa: ${nextVersion} · 3 filmes.\n`);
  assert.deepEqual(await database(), beforeDb);
  assert.deepEqual(await exports(), beforeExports);
  assert.equal((await diff()).stdout, expected);
  assert.deepEqual(requests, [
    'GET /api/publication/lookup-snapshots', 'GET /api/publication/lookup-snapshots',
    `PUT /api/lookup/${nextVersion}/records`, `PUT /api/lookup/${nextVersion}`, 'GET /api/publication/lookup-snapshots',
  ]);
  assert.deepEqual(await database(), beforeDb);
  assert.deepEqual(await exports(), beforeExports);
  assert.equal(await (await env.LOOKUP!.get('current'))?.text(), nextVersion);
  t.diagnostic(unchanged.trim());
  t.diagnostic(compared.trim());
  t.diagnostic(activated.trim());
  t.diagnostic('D1, snapshots e bytes de archive.csv, archive.sql e archive.sqlite preservados.');
  const legacyId = '01K00000000000000000000000';
  await env.DB.prepare("INSERT INTO films (id, public_id, title, title_normalized, year) VALUES (?, ?, ?, ?, ?)")
    .bind(legacyId, 'legacy1', 'Bufo & Spallanzani', 'bufo spallanzani', 2001).run();
  const matches = await worker.fetch(new Request(origin + '/base-de-apoio/vinculos', {
    method: 'POST', headers: { Origin: origin, Cookie: cookie },
    body: JSON.stringify([{ ids: { ancine: 'B000123456786' }, title_normalized: 'bufo e spallanzani', year: 2001 }]),
  }), lookupEnv);
  assert.deepEqual(await matches.json(), [legacyId]);
  upload.delete('lookup_reference');
  upload.set('year', '2024');
  upload.set('directors', 'ANA LUZ');

  const wiki = {
    ...lookupRecord, key: 'wikidata:Q9001', ids: { wikidata: 'Q9001', tmdb: '70001' },
    title: 'Cais da Gaveta', title_normalized: 'cais da gaveta', title_source: 'wikidata',
    year: 1985, directors: ['Ana da Luz'], poster_suggestions: ['/sintetico.jpg'],
    tmdb_fetched_at: new Date().toISOString(),
  };
  const wikiJson = JSON.stringify([wiki]);
  const wikiVersion = createHash('sha256').update(wikiJson).digest('hex');
  await writeFile(lookupPath, gzipSync(wikiJson));
  await runLookup('upload', editorOrigin, lookupPath);
  const lookupUrl = origin + '/base-de-apoio';
  const fromBase = () => worker.fetch(new Request(lookupUrl, { headers: { Cookie: cookie } }), lookupEnv);
  assert.equal((await fromBase()).headers.get('X-Lookup-TMDB-Fetched-At'), wiki.tmdb_fetched_at);
  const wikiForm = new FormData();
  for (const [name, value] of upload) wikiForm.append(name, value);
  wikiForm.set('lookup_reference', `tmdb:${wikiVersion}:1:${Buffer.byteLength(JSON.stringify(wiki))}`);
  wikiForm.set('title', wiki.title);
  wikiForm.set('year', String(wiki.year));
  wikiForm.set('directors', 'Ana da Luz');
  wikiForm.set('image_url', 'https://media.themoviedb.org/t/p/original/sintetico.jpg');
  wikiForm.set('source_name', 'TMDB (The Movie Database)');
  wikiForm.set('source_url', 'https://www.themoviedb.org/movie/70001/images/posters');
  assert.equal((await post(await action(), wikiForm, lookupEnv)).status, 303);
  const wikiLink = await env.DB.prepare("SELECT film_id, snapshot FROM external_ids WHERE source = 'wikidata' AND external_id = 'Q9001'")
    .first<{ film_id: string; snapshot: string }>();
  assert.ok(wikiLink);
  const { tmdb_fetched_at: _fetched, ...snapshotWiki } = wiki;
  assert.deepEqual(JSON.parse(wikiLink.snapshot), { ...snapshotWiki, poster_suggestions: [] });
  assert.deepEqual((await env.DB.prepare("SELECT name, provenance FROM sources WHERE name = 'tmdb'").all()).results,
    [{ name: 'tmdb', provenance: 'tmdb_api' }]);
  assert.deepEqual(await env.DB.prepare(`SELECT s.name, s.url FROM sources s JOIN posters p ON p.id = s.poster_id
    WHERE p.film_id = ?`).bind(wikiLink.film_id).first(), {
    name: wikiForm.get('source_name'), url: wikiForm.get('source_url'),
  });
  assert.equal((await (await api('status')).json() as { pending: { title: string; restricted: number }[] })
    .pending.find(item => item.title === wiki.title)?.restricted, 1);
  const matchWiki = await worker.fetch(new Request(origin + '/base-de-apoio/vinculos', {
    method: 'POST', headers: { Origin: origin, Cookie: cookie },
    body: JSON.stringify([{ ids: wiki.ids, title_normalized: 'grafia alterada', year: wiki.year }]),
  }), lookupEnv);
  assert.deepEqual(await matchWiki.json(), [wikiLink.film_id]);
  await writeFile(lookupPath, gzipSync(JSON.stringify([{ ...wiki, year: 1986 }])));
  assert.match((await diff()).stdout, /wikidata:Q9001 · Ano: 1985 → 1986/);
  const lookupClock = t.mock.method(Date, 'now', () => Date.parse(wiki.tmdb_fetched_at) + 185 * 86_400_000);
  try {
    assert.equal((await readLookup(lookupEnv)).status, 410);
    await worker.scheduled(undefined, lookupEnv);
    assert.equal((await readLookup(lookupEnv)).status, 410);
    assert.equal(await env.LOOKUP!.head(`tmdb-lookup-${wikiVersion}.json.gz`), null);
    assert.equal(await env.LOOKUP!.head(`tmdb-lookup-${wikiVersion}.json`), null);
    assert.ok(await env.LOOKUP!.head(`lookup-${nextVersion}.json.gz`));
  } finally {
    lookupClock.mock.restore();
  }

  const before = verification.mock.callCount();
  for (let attempt = 1; attempt <= 20; attempt++) {
    assert.equal((await login('test-accepted', 'wrong password', '192.0.2.2')).status, attempt <= 5 ? 401 : 429);
  }
  assert.equal(verification.mock.callCount() - before, 5);

  for (let attempt = 0; attempt < 4; attempt++) {
    assert.equal((await login('test-rejected', password, '192.0.2.3')).status, 401);
  }
  assert.equal((await login('test-accepted', password, '192.0.2.3')).status, 303);
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal((await login('test-rejected', password, '192.0.2.3')).status, 401);
  }
  assert.equal((await login('test-accepted', password, '192.0.2.3')).status, 429);

  const pendingLogin = login('test-delayed', password, '192.0.2.4');
  await reserved.promise;
  try {
    assert.equal((await login('test-rejected', password, '192.0.2.4')).status, 401);
  } finally {
    delayed.resolve(Response.json({ success: true }));
  }
  assert.equal((await pendingLogin).status, 303);
  for (let attempt = 0; attempt < 4; attempt++) {
    assert.equal((await login('test-rejected', password, '192.0.2.4')).status, 401);
  }
  assert.equal((await login('test-rejected', password, '192.0.2.4')).status, 429);

  const directEnv = {
    ...env,
    R2_S3_ENDPOINT: 'https://storage.example.test',
    R2_S3_BUCKET: 'private-fixtures',
    R2_S3_ACCESS_KEY_ID: 'SYNTHETICACCESS',
    R2_S3_SECRET_ACCESS_KEY: 'synthetic-secret-for-testing',
  };
  const directGet = await worker.fetch(new Request(origin, { headers: { Cookie: cookie } }), directEnv);
  assert.match(directGet.headers.get('Content-Security-Policy') ?? '', /connect-src 'self' https:\/\/storage.example.test/);
  const directAction = (await directGet.text()).match(/action="(\/cartazes\/[^"]+)"/)?.[1];
  assert.ok(directAction);
  const checksum = createHash('sha256').update(image).digest('base64');
  const authorize = (size: number, requestOrigin = origin) =>
    worker.fetch(new Request(origin + directAction + '/upload', {
      method: 'POST', headers: { Origin: requestOrigin, Cookie: cookie },
      body: new URLSearchParams({ size: String(size), sha256: checksum }),
    }), directEnv);
  assert.equal((await authorize(10485761)).status, 422);
  assert.equal((await authorize(1, 'https://example.test')).status, 403);
  const grant = await authorize(image.length);
  assert.equal(grant.status, 200);
  const signed = await grant.json() as { url: string; receipt: string; contentType: string };
  const target = new URL(signed.url);
  assert.equal(target.origin, directEnv.R2_S3_ENDPOINT);
  assert.match(target.pathname, /^\/private-fixtures\/staging\/[A-Z0-9]{26}$/);
  const key = target.pathname.slice('/private-fixtures/'.length);
  assert.equal(target.searchParams.get('X-Amz-Expires'), '900');
  assert.equal(target.searchParams.get('X-Amz-SignedHeaders'), 'content-type;host;x-amz-checksum-sha256');
  const signature = target.searchParams.get('X-Amz-Signature');
  target.searchParams.delete('X-Amz-Signature');
  target.searchParams.sort();
  const date = target.searchParams.get('X-Amz-Date')!;
  const credentialScope = `${date.slice(0, 8)}/auto/s3/aws4_request`;
  assert.equal(target.searchParams.get('X-Amz-Credential'), `${directEnv.R2_S3_ACCESS_KEY_ID}/${credentialScope}`);
  const canonical = [
    'PUT', target.pathname, target.searchParams.toString(), `content-type:${signed.contentType}\nhost:${target.host}\nx-amz-checksum-sha256:${checksum}\n`,
    'content-type;host;x-amz-checksum-sha256', 'UNSIGNED-PAYLOAD',
  ].join('\n');
  const hash = createHash('sha256').update(canonical).digest('hex');
  let signingKey = Buffer.from('AWS4' + directEnv.R2_S3_SECRET_ACCESS_KEY);
  for (const part of credentialScope.split('/')) signingKey = createHmac('sha256', signingKey).update(part).digest();
  assert.equal(signature, createHmac('sha256', signingKey)
    .update(`AWS4-HMAC-SHA256\n${date}\n${credentialScope}\n${hash}`).digest('hex'));

  upload.set('title', 'Cartaz enviado diretamente');
  upload.set('image_url', '');
  upload.set('source_name', 'Catálogo sintético');
  upload.set('image_source_name', 'Arquivo pessoal sintético');
  upload.set('image_source_url', 'https://example.test/origem');
  upload.set('upload_receipt', signed.receipt);
  const finalize = (path = directAction) => worker.fetch(new Request(origin + path, {
    method: 'POST', headers: { Origin: origin, Cookie: cookie }, body: upload,
  }), directEnv);
  assert.equal((await finalize()).status, 422);
  await env.MASTERS.put(key, 'Documento de texto da amostra');
  assert.match(await (await finalize()).text(), /id="image_file-error"/);
  await env.MASTERS.put(key, new Uint8Array(10485761));
  assert.match(await (await finalize()).text(), /id="image_file-error"/);
  await env.MASTERS.put(key, image, { sha256: masterHash });
  assert.equal((await finalize(await action())).status, 422);
  upload.set('image_source_name', '');
  assert.match(await (await finalize()).text(), /id="image_source_name-error"/);
  upload.set('image_source_name', 'Arquivo pessoal sintético');
  const longSourceUrl = 'https://example.test/' + '界'.repeat(2000);
  const longCaption = '字'.repeat(1000);
  upload.set('source_url', longSourceUrl);
  upload.set('caption', longCaption);
  upload.set('alt_text', '画'.repeat(1000));
  for (const name of noteFields) {
    upload.set(name, 'other');
    upload.set(name + '_note', unicodeNote);
  }
  upload.set('extra', 'x'.repeat(64 * 1024));
  assert.equal((await finalize()).status, 400);
  upload.delete('extra');
  assert.equal((await finalize()).status, 303);
  await env.MASTERS.put(key, 'Objeto temporário substituído');
  const saved = await env.DB.prepare(`
    SELECT r.upload_key, s.name, s.url, p.design, p.caption, p.alt_text
    FROM films f JOIN posters p ON p.film_id = f.id
    JOIN reproductions r ON r.poster_id = p.id
    JOIN sources s ON s.reproduction_id = r.id
    WHERE f.title = 'Cartaz enviado diretamente'
  `).first<{ upload_key: string; name: string; url: string; design: string; caption: string; alt_text: string }>();
  assert.ok(saved);
  assert.match(saved.upload_key, /^uploads\//);
  assert.equal(saved.name, 'Arquivo pessoal sintético');
  assert.equal(saved.url, 'https://example.test/origem');
  assert.equal(saved.caption, longCaption);
  assert.equal(saved.alt_text, '画'.repeat(1000));
  assert.deepEqual(JSON.parse(saved.design), {
    ...Object.fromEntries(noteFields.map(name => [name, 'other'])),
    manual_notes: Object.fromEntries(noteFields.map(name => [name, unicodeNote])),
  });
  const identification = await env.DB.prepare(`SELECT s.url FROM sources s JOIN posters p ON p.id = s.poster_id
    JOIN films f ON f.id = p.film_id WHERE f.title = 'Cartaz enviado diretamente'`).first<{ url: string }>();
  assert.equal(identification?.url, longSourceUrl);
  const finalObject = await env.MASTERS.get(saved.upload_key);
  assert.ok(finalObject);
  assert.deepEqual(Buffer.from(await finalObject.arrayBuffer()), image);

  const delayedLinkAction = await action();
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now + 16 * 60 * 1000);
  try {
    assert.equal((await finalize()).status, 422);
    assert.equal((await authorize(image.length)).status, 200);
    upload.delete('upload_receipt');
    upload.set('title', 'Link cadastrado depois do prazo de envio');
    upload.set('image_url', 'https://example.test/apos-o-prazo.png');
    upload.set('source_url', '');
    assert.equal((await finalize(delayedLinkAction)).status, 303);
    assert.ok(await env.DB.prepare("SELECT id FROM films WHERE title = 'Link cadastrado depois do prazo de envio'").first());
  } finally {
    clock.mock.restore();
  }

  await t.test('retirada limpa Derivados atuais e substituídos e preserva objetos compartilhados', async () => {
    const ids = ['00000000000000000000000401', '00000000000000000000000402'];
    const [firstId, otherId] = ids;
    const [old, latest, shared] = ['1', '2', '3'].map(digit => `p/${digit.repeat(64)}/320.jpg`);
    const [uniqueMaster, sharedMaster] = ['4', '5'].map(digit => `${digit.repeat(64)}.png`);
    const manifest = (filename: string) => JSON.stringify({ sha256: filename.slice(0, 64), format: 'png' });
    for (const [index, id] of ids.entries()) {
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO films (id, public_id, slug, title, title_normalized, year, directors)
          VALUES (?, ?, ?, ?, ?, 2001, '["Direção de teste"]')`).bind(id, `000040${index}`, `retirada-${index}`, `Retirada ${index}`, `retirada ${index}`),
        env.DB.prepare(`INSERT INTO posters (id, film_id, editorial_status, is_test, caption, alt_text)
          VALUES (?, ?, 'published', 1, 'Legenda', 'Descrição')`).bind(id, id),
        env.DB.prepare(`INSERT INTO reproductions (id, poster_id, image_status, master, derivatives, upload_key)
          VALUES (?, ?, 'ready', ?, ?, ?)`).bind(id, id, manifest(index ? sharedMaster : uniqueMaster),
          JSON.stringify((index ? [shared] : [old, shared]).map(path => ({ path }))), `uploads/${id}`),
      ]);
    }
    await env.DB.prepare('UPDATE reproductions SET master = ?, derivatives = ? WHERE id = ?')
      .bind(manifest(sharedMaster), JSON.stringify([latest, shared].map(path => ({ path }))), firstId).run();
    for (const path of [old, latest, shared]) await env.DERIVATIVES!.put(path, 'derivado sintético');
    for (const path of [`masters/${uniqueMaster}`, `masters/${sharedMaster}`, `uploads/${firstId}`, `uploads/${otherId}`]) {
      await env.MASTERS.put(path, 'matriz sintética');
    }
    const url = `${origin}/direitos/${firstId}`;
    const form = await (await worker.fetch(new Request(url, { headers: { Cookie: cookie } }), env)).text();
    assert.match(form, /value="CNE" selected/);
    const token = form.match(/name="token" value="([^"]+)"/)![1];
    const send = (fields: Record<string, string>) => worker.fetch(new Request(url, {
      method: 'POST', headers: { Cookie: cookie, Origin: origin }, body: new URLSearchParams({ token, ...fields }),
    }), env);
    const rights = { action: 'rights', rights_statement: 'invalid', rights_holder: 'Detentor sintético',
      reproduction_credit: 'Crédito sintético' };
    const invalid = await send(rights);
    assert.equal(invalid.status, 422);
    assert.match(await invalid.text(), /Detentor sintético/);
    assert.equal((await send({ ...rights, rights_statement: 'UND' })).status, 303);
    const snapshot = async () => await (await api('snapshot')).json() as Snapshot;
    const before = await snapshot();
    assert.equal(before.archive.posters.find(row => row.id === firstId)?.rights_statement, 'UND');
    assert.equal(before.archive.reproductions.find(row => row.id === firstId)?.reproduction_credit, 'Crédito sintético');
    const note = 'NOTA-PRIVADA-DA-RETIRADA';
    const requestErase = { action: 'withdraw', withdrawal_note: note, erase_master: '1' };
    assert.equal((await send(requestErase)).status, 422);
    assert.equal((await env.DB.prepare('SELECT withdrawn_at FROM posters WHERE id = ?').bind(firstId).first())?.withdrawn_at, null);
    assert.equal((await send({ ...requestErase, confirm_erase: '1' })).status, 303);
    await env.DB.prepare("UPDATE posters SET withdrawn_at = '2020-01-01' WHERE id = ?").bind(firstId).run();
    const stale = await snapshot();
    assert.equal((await send({ action: 'cancel_erase' })).status, 303);
    const complete = (state: Snapshot) => api('complete', 'POST', JSON.stringify({
      ready: state.ready, withdrawalIds: state.withdrawalIds, withdrawalDate: state.withdrawalDate, digest: masterHash, deployed: true,
    }));
    await complete(stale);
    assert.deepEqual(await (await api('master-erasures')).json(), []);
    const after = await snapshot();
    const cleanup = (state: Snapshot) => api('withdrawals', 'POST', JSON.stringify({ withdrawalIds: state.withdrawalIds }));
    assert.ok(after.withdrawalIds?.includes(firstId));
    assert.ok(!after.archive.posters.some(row => row.id === firstId));
    assert.ok(after.archive.posters.some(row => row.id === otherId));
    assert.ok(!JSON.stringify(after).includes(note));
    assert.ok(!archiveDump(after.archive).includes(note));
    const notice = after.archive.withdrawal_notices?.find(row => row.public_id === '0000400');
    assert.deepEqual(notice, { public_id: '0000400', kind: 'poster', slug: 'retirada-0', at: after.withdrawalDate });
    assert.notEqual(notice!.at, '2020-01-01');
    assert.equal((await cleanup(after)).status, 200);
    await complete(after);
    assert.deepEqual(await (await api('master-erasures')).json(), []);
    assert.equal((await (await api('snapshot?withdrawalDate=2030-01-01')).json() as Snapshot)
      .archive.withdrawal_notices?.find(row => row.public_id === '0000400')?.at, notice!.at);
    assert.equal(await env.DERIVATIVES!.head(old), null);
    assert.equal(await env.DERIVATIVES!.head(latest), null);
    assert.ok(await env.DERIVATIVES!.head(shared));
    assert.ok(await env.MASTERS.head(`masters/${uniqueMaster}`));
    assert.ok(await env.MASTERS.head(`uploads/${firstId}`));
    assert.equal((await send({ ...requestErase, confirm_erase: '1' })).status, 303);
    const erase = await snapshot();
    await complete(erase);
    const masterErasePath = `master-erasures/${firstId}`;
    assert.equal((await send({ action: 'cancel_erase' })).status, 409);
    assert.ok((await (await api('status')).json() as { masterErasuresPending: boolean }).masterErasuresPending);
    assert.deepEqual(await (await api(masterErasePath)).json(), {
      masters: [uniqueMaster], uploads: [`uploads/${firstId}`], incoming: [firstId],
    });
    assert.equal((await api(masterErasePath, 'POST')).status, 200);
    const erasedAt = (await env.DB.prepare('SELECT master_erased_at FROM posters WHERE id = ?').bind(firstId).first())?.master_erased_at;
    assert.match(String(erasedAt), /^\d{4}-\d{2}-\d{2}T/);
    assert.equal((await api(masterErasePath, 'POST')).status, 200);
    assert.deepEqual(await (await api('master-erasures')).json(), []);
    assert.equal((await env.DB.prepare('SELECT master_erased_at FROM posters WHERE id = ?').bind(firstId).first())?.master_erased_at, erasedAt);
    assert.equal(await env.MASTERS.head(`masters/${uniqueMaster}`), null);
    assert.equal(await env.MASTERS.head(`uploads/${firstId}`), null);
    assert.ok(await env.MASTERS.head(`masters/${sharedMaster}`));
    assert.ok(await env.MASTERS.head(`uploads/${otherId}`));
  });

  await t.test('Coleções preservam a ordem, a revisão e a página após retirada', async collectionsTest => {
    const ids = ['00000000000000000000000001', '00000000000000000000000002'];
    for (const [index, id] of ids.entries()) {
      const slug = `colecao-filme-${index}`;
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO films (id, public_id, slug, title, title_normalized, year, directors)
          VALUES (?, ?, ?, ?, ?, 2001, '["Direção de teste"]')`).bind(id, `000010${index}`, slug, slug, slug),
        env.DB.prepare(`INSERT INTO posters (id, film_id, editorial_status, is_test, caption, alt_text)
          VALUES (?, ?, 'published', 1, 'Legenda', 'Descrição')`).bind(id, id),
        env.DB.prepare(`INSERT INTO reproductions (id, poster_id, image_status) VALUES (?, ?, 'ready')`).bind(id, id),
      ]);
    }
    const additional = '00000000000000000000000003';
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO posters (id, film_id, is_primary, editorial_status, is_test, caption, alt_text)
        VALUES (?, ?, 0, 'published', 1, 'Cartaz adicional', 'Descrição')`).bind(additional, ids[0]),
      env.DB.prepare(`INSERT INTO reproductions (id, poster_id, image_status) VALUES (?, ?, 'ready')`).bind(additional, additional),
    ]);
    const newPath = '/colecoes/nova';
    const read = (path: string) => worker.fetch(new Request(origin + path, { headers: { Cookie: cookie } }), env);
    const tokenFrom = async (path: string) => (await (await read(path)).text()).match(/name="token" value="([^"]+)"/)![1];
    const token = await tokenFrom(newPath);
    const form = (action: string, posterIds = ids) => {
      const body = new URLSearchParams({ action, token, title: 'Água e papel 水', description: 'Uma seleção sintética.' });
      for (const id of posterIds) body.append('poster', id);
      return body;
    };
    const send = (path: string, body: URLSearchParams) =>
      worker.fetch(new Request(origin + path, { method: 'POST', headers: { Cookie: cookie, Origin: origin }, body }), env);

    assert.equal((await send(newPath, form('publish', []))).status, 422);
    const visibilityWithoutCollection = await send(newPath, form('unpublish'));
    assert.equal(visibilityWithoutCollection.status, 400);
    assert.match(await visibilityWithoutCollection.text(), /Salve a Coleção antes/);
    assert.doesNotMatch(await (await read(newPath)).text(), new RegExp(`value="${additional}"`));
    assert.equal((await send(newPath, form('publish', [additional]))).status, 422);
    const reorder = await (await send(newPath, form(`up:${ids[1]}`))).text();
    const ordered = [...reorder.matchAll(/name="poster" value="([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(ordered, [...ids].reverse());
    const marked = form('publish', ordered);
    marked.set('is_test', '1');
    const saved = await send(newPath, marked);
    assert.equal(saved.status, 303);
    const path = saved.headers.get('Location')!.split('?')[0];
    assert.equal((await send(newPath, marked)).headers.get('Location'), saved.headers.get('Location'));
    assert.equal((await send(newPath, form('publish', ordered))).status, 409);
    const differentTitle = new URLSearchParams(marked);
    differentTitle.set('title', 'Edição que precisa ser copiada');
    const rejected = await send(newPath, differentTitle);
    assert.equal(rejected.status, 409);
    const conflictPage = await rejected.text();
    assert.match(conflictPage, /copie suas alterações/);
    assert.match(conflictPage, /value="Edição que precisa ser copiada"/);
    assert.ok(conflictPage.includes(`href="${path}" target="_blank"`));
    const differentDescription = new URLSearchParams(marked);
    differentDescription.set('description', 'Outro texto.');
    assert.equal((await send(newPath, differentDescription)).status, 409);
    assert.equal((await send(newPath, form('publish', ids))).status, 409);
    assert.equal((await send(newPath, form('publish', []))).status, 409);
    const first = await (await api('snapshot')).json() as Snapshot;
    const [collection] = first.archive.collections;
    assert.equal(collection.slug, 'agua-e-papel');
    assert.ok(!Object.hasOwn(collection, 'is_test'));
    assert.match(await (await read(path)).text(), /id="collection-test"[^>]+checked/);
    assert.deepEqual(JSON.parse(String(collection.poster_ids)), ordered);
    assert.ok(first.ready.some(entry => entry.id === collection.id));

    const edit = form('publish', ordered);
    edit.set('token', await tokenFrom(path));
    edit.set('title', 'Título corrigido');
    edit.set('is_test', '1');
    assert.equal((await send(path, edit)).status, 303);
    assert.equal((await send(path, edit)).status, 409);
    const complete = ({ ready, withdrawalDate, withdrawalIds, collectionPublications }: Snapshot, deployed = true) => api('complete', 'POST', JSON.stringify({
      ready, withdrawalDate, withdrawalIds, collectionPublications, digest: masterHash, deployed,
    }));
    assert.equal((await complete(first)).status, 200);
    const updated = await (await api('snapshot')).json() as Snapshot;
    assert.ok(updated.ready.some(entry => entry.id === collection.id));
    assert.equal(updated.archive.collections[0].title, 'Título corrigido');
    assert.equal(updated.archive.collections[0].slug, collection.slug);
    assert.equal(updated.archive.collections[0].public_id, collection.public_id);
    assert.equal((await complete(updated)).status, 200);
    const clean = await (await api('snapshot')).json() as Snapshot;
    assert.ok(!clean.ready.some(entry => entry.id === collection.id));

    const unpublish = new URLSearchParams({ action: 'unpublish', token: await tokenFrom(path) });
    assert.equal((await send(path, unpublish)).status, 303);
    assert.equal((await send(path, unpublish)).status, 409);
    assert.equal((await send(path, new URLSearchParams({ action: 'republish', token }))).status, 403);
    const publicDay = '2026-12-04';
    const withdrawnNotice = { kind: 'collection', public_id: collection.public_id, slug: collection.slug, at: publicDay };
    const unpublished = await (await api('snapshot?withdrawalDate=' + publicDay)).json() as Snapshot;
    assert.deepEqual(unpublished.archive.collections, []);
    assert.deepEqual(unpublished.archive.withdrawal_notices?.find(item => item.public_id === collection.public_id), withdrawnNotice);
    assert.equal(unpublished.withdrawalDate, publicDay);
    const hiddenExport = new DatabaseSync(':memory:');
    try {
      hiddenExport.exec(archiveDump(unpublished.archive));
      assert.equal(hiddenExport.prepare('SELECT * FROM collections').all().length, 0);
      assert.equal(hiddenExport.prepare('SELECT slug FROM withdrawal_notices WHERE public_id = ?')
        .get(collection.public_id!)?.slug, collection.slug);
    } finally {
      hiddenExport.close();
    }
    assert.ok(unpublished.ready.some(entry => entry.id === collection.id));
    assert.equal((await complete(unpublished)).status, 200);
    const settled = await (await api('snapshot')).json() as Snapshot;
    assert.ok(!settled.ready.some(entry => entry.id === collection.id));
    assert.deepEqual(settled.archive.withdrawal_notices?.find(item => item.public_id === collection.public_id), withdrawnNotice);

    const republish = new URLSearchParams({ action: 'republish', token: await tokenFrom(path) });
    assert.equal((await send(path, republish)).status, 303);
    assert.equal((await complete(unpublished)).status, 200);
    const republished = await (await api('snapshot')).json() as Snapshot;
    assert.deepEqual(republished.archive.collections, updated.archive.collections);
    assert.ok(!republished.archive.withdrawal_notices?.some(item => item.public_id === collection.public_id));
    assert.ok(republished.ready.some(entry => entry.id === collection.id));
    assert.equal((await complete(republished)).status, 200);

    const unpublishAgain = new URLSearchParams({ action: 'unpublish', token: await tokenFrom(path) });
    assert.equal((await send(path, unpublishAgain)).status, 303);
    const nextDay = '2026-12-10';
    const unpublishedAgain = await (await api('snapshot?withdrawalDate=' + nextDay)).json() as Snapshot;
    assert.deepEqual(unpublishedAgain.archive.withdrawal_notices?.find(item => item.public_id === collection.public_id),
      { ...withdrawnNotice, at: nextDay });
    assert.equal((await complete(unpublishedAgain)).status, 200);
    const republishAgain = new URLSearchParams({ action: 'republish', token: await tokenFrom(path) });
    assert.equal((await send(path, republishAgain)).status, 303);
    assert.equal((await complete(await (await api('snapshot')).json() as Snapshot)).status, 200);

    await collectionsTest.test('Coleção despublicada antes de aparecer no site permanece privada', async () => {
      const newDraft = form('publish', ordered);
      newDraft.set('token', await tokenFrom(newPath));
      newDraft.set('title', 'Seleção inédita');
      const created = await send(newPath, newDraft);
      assert.equal(created.status, 303);
      const draftPath = created.headers.get('Location')!.split('?')[0];
      const visibility = new URLSearchParams({ action: 'unpublish', token: await tokenFrom(draftPath) });
      assert.equal((await send(draftPath, visibility)).status, 303);
      for (const settled of [false, true]) {
        const snapshot = await (await api('snapshot')).json() as Snapshot;
        assert.ok(!snapshot.archive.collections.some(item => item.slug === 'selecao-inedita'));
        assert.ok(!snapshot.archive.withdrawal_notices?.some(item => item.slug === 'selecao-inedita'));
        if (!settled) assert.equal((await complete(snapshot, false)).status, 200);
        else assert.ok(!snapshot.ready.some(entry => draftPath.endsWith('/' + entry.id)));
      }

      const changeVisibility = async (action: string) =>
        send(draftPath, new URLSearchParams({ action, token: await tokenFrom(draftPath) }));
      assert.equal((await changeVisibility('republish')).status, 303);
      const firstVisible = await (await api('snapshot')).json() as Snapshot;
      const visible = firstVisible.archive.collections.find(item => item.slug === 'selecao-inedita');
      assert.ok(visible);
      assert.equal((await changeVisibility('unpublish')).status, 303);
      assert.equal((await complete(firstVisible)).status, 200);
      const hiddenAfterFirstPublication = await (await api('snapshot?withdrawalDate=' + publicDay)).json() as Snapshot;
      assert.deepEqual(hiddenAfterFirstPublication.archive.withdrawal_notices?.find(item => item.public_id === visible.public_id),
        { kind: 'collection', public_id: visible.public_id, slug: visible.slug, at: publicDay });
      assert.equal((await complete(hiddenAfterFirstPublication)).status, 200);
    });

    await env.DB.prepare('UPDATE posters SET withdrawn_at = CURRENT_TIMESTAMP WHERE id = ?').bind(ids[1]).run();
    const after = await (await api('snapshot')).json() as Snapshot;
    assert.deepEqual(JSON.parse(String(after.archive.collections[0].poster_ids)), [ids[0]]);
    assert.ok(after.ready.some(entry => entry.id === ids[1]));
    const sqlite = new DatabaseSync(':memory:');
    try {
      sqlite.exec(archiveDump(after.archive));
      assert.equal(sqlite.prepare('SELECT poster_ids FROM collections WHERE slug = ?').get(collection.slug!)?.poster_ids,
        JSON.stringify([ids[0]]));
    } finally {
      sqlite.close();
    }
    await env.DB.prepare('UPDATE posters SET withdrawn_at = CURRENT_TIMESTAMP WHERE id = ?').bind(ids[0]).run();
    const empty = await (await api('snapshot')).json() as Snapshot;
    assert.equal(empty.archive.collections[0].poster_ids, '[]');

    await collectionsTest.test('slugs longos terminam numa palavra inteira, inclusive com colisão', async () => {
      const title = `${'Palavras '.repeat(9)}seguintes`;
      const cases = [
        { title, expected: /^(?:palavras-){8}palavras$/ },
        { title, expected: /^(?:palavras-){8}[0-9a-hjkmnp-tv-z]{7}$/ },
        { title: 'a'.repeat(81), expected: /^colecao$/ },
      ];
      await env.DB.prepare('UPDATE posters SET withdrawn_at = NULL WHERE id = ?').bind(ids[0]).run();
      for (const { title, expected } of cases) {
        const long = form('publish', [ids[0]]);
        long.set('token', await tokenFrom(newPath));
        long.set('title', title);
        const created = await send(newPath, long);
        assert.equal(created.status, 303);
        const createdId = created.headers.get('Location')!.split('?')[0].split('/').at(-1);
        const row = await env.DB.prepare('SELECT slug FROM collections WHERE id = ?').bind(createdId).first<{ slug: string }>();
        assert.match(row!.slug, expected);
        assert.ok(row!.slug.length <= 80);
      }
    });
  });

  await t.test('edição, substituição e cadastros adicionais preservam Filme, fila e histórico', async () => {
    const newForm = (fields: Record<string, string>) => {
      const body = new FormData();
      for (const [key, value] of Object.entries(fields)) body.set(key, value);
      return body;
    };
    const getPage = (path: string) => worker.fetch(new Request(origin + path, { headers: { Cookie: cookie } }), env);
    const formAction = async (path: string) => (await (await getPage(path)).text())
      .match(/id="poster-form"[^>]*action="([^"]+)"/)![1];
    const snapshotNow = async () => await (await api('snapshot')).json() as Snapshot;
    const fields = {
      source_name: 'Arquivo sintético', source_url: 'https://example.test/fonte-original',
      caption: 'Principal de teste', alt_text: 'Descrição original', image_url: '',
    };
    const primary = newForm({ ...fields, title: 'Espelho de Papel', year: '2024', directors: 'Direção sintética',
      image_source_name: 'Digitalização sintética', is_test: '1' });
    primary.set('image_file', new File([image], 'principal.png'));
    assert.equal((await post(await action(), primary)).status, 303);
    const film = await env.DB.prepare("SELECT * FROM films WHERE title = 'Espelho de Papel'").first<{ id: string; public_id: string }>();
    assert.ok(film);
    const filmPath = `/filmes/${film.id}`;
    const poster = await env.DB.prepare('SELECT id FROM posters WHERE film_id = ? AND is_primary = 1')
      .bind(film.id).first<{ id: string }>();
    assert.ok(poster);
    const editPath = `/cartazes/editar/${poster.id}`;
    const additionalPath = filmPath + '/novo-cartaz';
    assert.match(await (await getPage(additionalPath)).text(), /id="poster-test" name="is_test" value="1" checked/);
    assert.match(await (await getPage('/')).text(), /class="meta">De teste/);
    const ficha = await (await getPage(filmPath)).text();
    assert.match(ficha, /class="meta">De teste/);
    assert.ok(ficha.includes(editPath) && ficha.includes(additionalPath) && ficha.includes(fields.caption));
    const pending = async () => (await (await api('status')).json() as { pending: { id: string; title: string }[] }).pending;
    const initial = (await pending()).find(item => item.title === 'Espelho de Papel')!;
    const ready = (id: string, data = report) => api('images/' + id, 'POST', JSON.stringify(data));
    assert.equal((await ready(initial.id)).status, 200);
    const deployed = await snapshotNow();
    assert.ok(deployed.ready.some(item => item.id === poster.id));
    const edit = await (await getPage(editPath)).text();
    assert.match(edit, /Editar Cartaz/);
    assert.ok(edit.includes(fields.caption) && edit.includes(fields.alt_text) && edit.includes(fields.source_url));
    const invalid = await post(await formAction(editPath), newForm({ ...fields, caption: ' ' }));
    assert.equal(invalid.status, 422);
    assert.match(await invalid.text(), /aria-invalid="true" autofocus/);
    const revised = { ...fields, title: 'Tentativa de mudar Filme', caption: 'Legenda editada',
      alt_text: 'Descrição editada', source_url: 'https://example.test/fonte-editada' };
    assert.equal((await post(await formAction(editPath), newForm(revised))).status, 303);
    const complete = (snapshot: Snapshot) => api('complete', 'POST', JSON.stringify({ digest: masterHash, ready: snapshot.ready, deployed: true }));
    assert.equal((await complete(deployed)).status, 200);
    const revisedSnapshot = await snapshotNow();
    assert.ok(revisedSnapshot.ready.some(item => item.id === poster.id));
    assert.equal(revisedSnapshot.archive.posters.find(item => item.id === poster.id)?.is_test, 0);
    assert.equal(revisedSnapshot.archive.posters.find(item => item.id === poster.id)?.caption, revised.caption);
    assert.equal(revisedSnapshot.archive.posters.find(item => item.id === poster.id)?.alt_text, revised.alt_text);
    assert.deepEqual(revisedSnapshot.archive.sources.filter(item => item.poster_id === poster.id).map(item => item.url), [revised.source_url]);
    const historical = await env.DB.prepare('SELECT url, superseded_at FROM sources WHERE poster_id = ? ORDER BY id')
      .bind(poster.id).all();
    assert.equal(historical.results.length, 2);
    assert.equal(historical.results[0].url, fields.source_url);
    assert.ok(historical.results[0].superseded_at);
    assert.equal((await complete(revisedSnapshot)).status, 200);

    const failedImage = newForm({ ...revised, image_url: 'https://example.test/imagem-com-erro.png' });
    assert.equal((await post(await formAction(editPath), failedImage)).status, 303);
    const failedId = (await pending()).find(item => item.title === 'Espelho de Papel')!.id;
    assert.equal((await api('images/' + failedId, 'POST', JSON.stringify({
      image_status: 'error', image_error: 'Imagem de teste ilegível.',
    }))).status, 200);
    assert.match(await (await getPage(editPath)).text(), /Erro na nova imagem/);
    assert.equal((await snapshotNow()).archive.reproductions.find(item => item.poster_id === poster.id)?.id, initial.id);

    await env.DB.prepare("UPDATE reproductions SET reproduction_credit = 'Crédito herdado' WHERE id = ?").bind(initial.id).run();
    const reviewed = newForm({ color_family: 'blue' });
    assert.equal((await post('/cores/' + initial.id, reviewed)).status, 303);
    assert.match(await (await getPage(editPath)).text(), /name="reproduction_credit"[^>]*value="Crédito herdado"/);

    const unused = newForm({ ...revised, image_source_name: 'Envio ainda pendente' });
    unused.set('image_file', new File([image], 'pendente.png'));
    const unusedAction = await formAction(editPath);
    assert.equal((await post(unusedAction, unused)).status, 303);
    const unusedId = unusedAction.split('/').at(-1)!.split('.')[0];
    const unusedRow = await env.DB.prepare('SELECT upload_key FROM reproductions WHERE id = ?')
      .bind(unusedId).first<{ upload_key: string }>();
    assert.ok(await env.MASTERS.head(unusedRow!.upload_key));

    const next = newForm({ ...revised, reproduction_credit: 'Crédito editado', image_source_name: 'Cópia sintética nova' });
    const newImage = Buffer.concat([image, Buffer.from('sintético')]);
    const newHash = createHash('sha256').update(newImage).digest('hex');
    next.set('image_file', new File([newImage], 'reproducao.png'));
    const nextAction = await formAction(editPath);
    assert.equal((await post(nextAction, next)).status, 303);
    assert.equal((await post(nextAction, next)).status, 303);
    assert.equal(await env.MASTERS.head(unusedRow!.upload_key), null);
    assert.equal((await ready(unusedId)).status, 409);
    const discarded = await env.DB.prepare('SELECT upload_cleared_at FROM reproductions WHERE id = ? AND discarded = 1')
      .bind(unusedId).first<{ upload_cleared_at: string }>();
    assert.ok(discarded?.upload_cleared_at);
    // Retry after a temporary R2 failure or an interrupted response.
    await env.MASTERS.put(unusedRow!.upload_key, image);
    await env.DB.prepare('UPDATE reproductions SET upload_cleared_at = NULL WHERE id = ?').bind(unusedId).run();
    assert.equal((await api('images/' + unusedId + '/input')).status, 404);
    assert.ok(!(await (await api('master-inputs')).json() as { id: string }[]).some(item => item.id === unusedId));
    const replacement = (await pending()).filter(item => item.title === 'Espelho de Papel');
    assert.equal(replacement.length, 1);
    assert.equal(await env.MASTERS.head(unusedRow!.upload_key), null);
    assert.equal((await snapshotNow()).archive.reproductions.find(item => item.poster_id === poster.id)?.id, initial.id);

    const newJpeg = Buffer.concat([jpeg, Buffer.from('sintético')]);
    const replacementDerivative = { ...derivative, path: `p/${newHash.slice(0, 12)}/1.jpg`,
      sha256: createHash('sha256').update(newJpeg).digest('hex'), bytes: newJpeg.length };
    assert.equal((await api('objects/' + replacementDerivative.path, 'PUT', new Uint8Array(newJpeg))).status, 200);
    assert.equal((await ready(replacement[0].id, { ...report, master: { ...report.master, sha256: newHash, bytes: newImage.length },
      derivatives: [replacementDerivative] })).status, 200);
    const displayed = (await snapshotNow()).archive.reproductions.find(item => item.poster_id === poster.id)!;
    assert.equal(displayed.id, replacement[0].id);
    assert.equal(displayed.reproduction_credit, 'Crédito editado');
    assert.deepEqual(JSON.parse(String(displayed.color)), report.color);
    assert.match(await (await getPage(editPath)).text(), /Conferir Famílias de cor/);
    assert.ok(await env.MASTERS.head(`masters/${masterHash}.png`));
    assert.deepEqual(new Uint8Array(await (await env.DERIVATIVES!.get(derivative.path))!.arrayBuffer()), new Uint8Array(jpeg));
    assert.ok(await env.DB.prepare("SELECT 1 FROM reproduction_objects WHERE poster_id = ? AND path = ?")
      .bind(poster.id, derivative.path).first());

    const incoming = newForm({ ...fields, caption: 'Adicional', image_url: 'https://example.test/adicional.png' });
    const additionalAction = await formAction(additionalPath);
    const warned = await post(additionalAction, incoming);
    assert.equal(warned.status, 409);
    const warning = await warned.text();
    assert.match(warning, /Uma URL de Fonte já está cadastrada/);
    assert.ok(warning.includes(editPath) && warning.includes('value="https://example.test/adicional.png"'));
    assert.equal((await env.DB.prepare('SELECT count(*) AS n FROM posters WHERE film_id = ?').bind(film.id).first())?.n, 1);
    incoming.set('source_url', 'https://example.test/fonte-adicional');
    const concurrent = newForm({ ...fields, source_url: '', caption: 'Outro adicional', image_url: 'https://example.test/outro-adicional.png' });
    const responses = await Promise.all([post(additionalAction, incoming), post(await formAction(additionalPath), concurrent)]);
    assert.deepEqual(responses.map(response => response.status), [303, 303]);
    const siblings = (await env.DB.prepare(`SELECT p.id, p.is_primary, p.public_id, r.is_displayed FROM posters p
      JOIN reproductions r ON r.poster_id = p.id AND r.is_displayed = 1 WHERE p.film_id = ? ORDER BY p.is_primary DESC, p.id`)
      .bind(film.id).all()).results;
    assert.deepEqual(siblings.map(row => [row.is_primary, row.is_displayed]), [[1, 1], [0, 1], [0, 1]]);
    assert.equal(siblings[0].id, poster.id);
    await env.DB.prepare('UPDATE sources SET url = ? WHERE poster_id = ?').bind(revised.source_url, siblings[1].id).run();
    assert.equal((await post(await formAction(editPath), newForm({ ...revised, caption: 'Mesma Fonte compartilhada' }))).status, 303);
    for (const sibling of siblings.slice(1)) assert.match(String(sibling.public_id), /^[0-9a-hjkmnp-tv-z]{7}$/);
    assert.equal(new Set(siblings.slice(1).map(row => row.public_id)).size, 2);
    assert.deepEqual(await env.DB.prepare('SELECT id, public_id, title FROM films WHERE id = ?').bind(film.id).first(),
      { id: film.id, public_id: film.public_id, title: 'Espelho de Papel' });

    const tmdbUrl = 'https://media.themoviedb.org/t/p/original/adicional-sintetico.jpg';
    const tmdbAdditional = newForm({ ...fields, source_url: '', caption: 'Adicional TMDB', image_url: tmdbUrl });
    assert.equal((await post(await formAction(additionalPath), tmdbAdditional)).status, 303);
    const tmdbRow = await env.DB.prepare(`SELECT p.id AS poster_id, r.id AS reproduction_id, s.name, s.provenance
      FROM posters p JOIN reproductions r ON r.poster_id = p.id JOIN sources s ON s.reproduction_id = r.id
      WHERE p.film_id = ? AND p.is_primary = 0 AND r.input_url = ?`)
      .bind(film.id, tmdbUrl).first<{ poster_id: string; reproduction_id: string; name: string; provenance: string }>();
    assert.ok(tmdbRow);
    assert.equal(tmdbRow.name, 'tmdb');
    assert.equal(tmdbRow.provenance, 'tmdb_api');
    const publicationStatus = await (await api('status')).json() as { pending: { id: string; restricted: number }[] };
    assert.equal(publicationStatus.pending.find(item => item.id === tmdbRow.reproduction_id)?.restricted, 1);
    assert.equal((await ready(tmdbRow.reproduction_id)).status, 409);
    const published = (await snapshotNow()).archive.posters;
    assert.ok(published.some(item => item.id === poster.id));
    assert.ok(!published.some(item => item.id === tmdbRow.poster_id));
    assert.equal((await post(await formAction(additionalPath), tmdbAdditional)).status, 409);
  });

  const logout = await worker.fetch(new Request(origin + '/sair', {
    method: 'POST', headers: { Origin: origin, Cookie: cookie },
  }), env);
  assert.equal(logout.status, 303);
  assert.match(logout.headers.get('Set-Cookie') ?? '', /Max-Age=0/);
  const afterLogout = await get();
  assert.equal(afterLogout.headers.get('Location'), '/entrar');
  assert.equal((await authorize(image.length)).headers.get('Location'), '/entrar');
});
