import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { passwordHash, toHex } from '../src/auth.ts';
import worker from '../src/index.ts';
import type { Env } from '../src/index.ts';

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
  const { getPlatformProxy, unstable_splitSqlQuery } = createRequire(import.meta.url)('wrangler') as {
    getPlatformProxy(options: {
      configPath: string; persist: false; envFiles: string[]; remoteBindings: false;
    }): Promise<{ env: Env; dispose(): Promise<void> }>;
    unstable_splitSqlQuery(sql: string): string[];
  };
  const directory = await mkdtemp(join(tmpdir(), 'cartazes-editor-test-'));
  const configPath = join(directory, 'wrangler.jsonc');
  await copyFile(new URL('../wrangler.jsonc', import.meta.url), configPath);
  const platform = await getPlatformProxy({
    configPath,
    persist: false,
    envFiles: [],
    remoteBindings: false,
  });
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
  };
  for (const file of ['0001_archive.sql', '0002_login_attempts.sql']) {
    const sql = await readFile(new URL(`../migrations/${file}`, import.meta.url), 'utf8');
    await env.DB.batch(unstable_splitSqlQuery(sql).map(statement => env.DB.prepare(statement)));
  }

  const originalFetch = globalThis.fetch;
  const verification = t.mock.method(globalThis, 'fetch', (url: string | URL | Request, options?: RequestInit) => {
    if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
      const token = (options?.body as URLSearchParams).get('response');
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
  upload.set('year', '2024');
  upload.set('directors', 'Ana Sobral\nLia Cunha');
  upload.set('image_url', '');
  upload.set('source_name', 'Coleção sintética');
  upload.set('source_url', '');
  upload.set('caption', 'Cartaz de teste.');
  upload.set('alt_text', 'Um quadrado claro.');
  const post = (path: string, body: FormData) => worker.fetch(new Request(origin + path, {
    method: 'POST', headers: { Origin: origin, Cookie: cookie }, body,
  }), env);

  const uploadAction = await action();
  upload.set('image_file', new File(['<!doctype html><title>Amostra</title>'], 'sample.jpg', { type: 'image/jpeg' }));
  const rejectedFile = await post(uploadAction, upload);
  assert.equal(rejectedFile.status, 422);
  assert.match(await rejectedFile.text(), /id="image_file-error"/);
  assert.equal((await env.MASTERS.list()).objects.length, 0);
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X3uoAAAAASUVORK5CYII=', 'base64');
  upload.set('image_file', new File([image], 'sample.png', { type: 'image/png' }));
  assert.equal((await post(uploadAction, upload)).status, 303);
  assert.equal((await post(uploadAction, upload)).status, 303);

  upload.set('image_file', '');
  upload.set('title', 'O Farol da Serra');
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
  assert.match(invalidHtml, /id="alt_text-error"/);
  upload.set('caption', 'Cartaz de teste.');
  upload.set('alt_text', 'O farol ao fundo.');
  assert.equal((await post(linkAction, upload)).status, 303);

  const html = await (await get()).text();
  assert.match(html, /2 cartazes aguardando publicação/);
  assert.match(html, /Maré de Papel/);
  assert.match(html, /O Farol da Serra/);
  assert.doesNotMatch(html, /Reprodução/);

  const queue = await env.DB.prepare(`
    SELECT f.title_normalized, p.is_test, r.is_displayed, r.upload_key, r.input_url
    FROM films f JOIN posters p ON p.film_id = f.id JOIN reproductions r ON r.poster_id = p.id
    WHERE p.editorial_status = 'published' AND r.image_status = 'pending'
    ORDER BY f.title
  `).all<{ upload_key: string | null; input_url: string | null; is_test: number; is_displayed: number }>();
  assert.equal(queue.results.length, 2);
  assert.deepEqual(queue.results.map(row => [row.is_test, row.is_displayed]), [[1, 1], [1, 1]]);
  const stored = await env.MASTERS.get(queue.results[0].upload_key!);
  assert.ok(stored);
  assert.deepEqual(Buffer.from(await stored.arrayBuffer()), image);
  assert.equal(queue.results[1].input_url, 'https://example.test/cartaz.png');
  assert.deepEqual(await env.DB.prepare('SELECT uses, COUNT(*) total FROM sources GROUP BY uses ORDER BY uses')
    .all().then(result => result.results), [
    { uses: '["identification"]', total: 2 },
    { uses: '["reproduction"]', total: 2 },
  ]);

  const before = verification.mock.callCount();
  for (let attempt = 1; attempt <= 20; attempt++) {
    assert.equal((await login('test-accepted', 'wrong password', '192.0.2.2')).status, attempt <= 5 ? 401 : 429);
  }
  assert.equal(verification.mock.callCount() - before, 5);
});
