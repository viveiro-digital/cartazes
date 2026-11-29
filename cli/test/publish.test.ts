import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import sharp from 'sharp';
import { archiveDump } from '../src/export.ts';
import { prepareImage } from '../src/image.ts';
import { createHash } from 'node:crypto';

test('publication reconciles uncertain deploys and rolls back a confirmed deploy before pushing only the export', t => {
  const root = mkdtempSync(join(tmpdir(), 'cartazes-publish-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  const remote = join(root, 'remote.git');
  mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-b', 'main');
  git('config', 'user.name', 'Teste');
  git('config', 'user.email', 'test@example.test');
  git('init', '--bare', remote);
  git('remote', 'add', 'test-remote', remote);
  writeFileSync(join(repo, 'unrelated'), 'original');
  git('add', 'unrelated');
  git('commit', '-m', 'Base de teste');
  git('push', 'test-remote', 'main');
  writeFileSync(join(repo, 'unrelated'), 'staged');
  git('add', 'unrelated');

  const archive = (caption: string) => ({
    films: [{ id: 'film', title: 'Filme sintético', public_id: 'abc1234' }],
    posters: [{ id: 'poster', film_id: 'film', caption }], reproductions: [], sources: [], collections: [], agents: [], credits: [], external_ids: [],
  });
  const aDigest = createHash('sha256').update(archiveDump(archive('A'))).digest('hex');
  const snapshot = join(root, 'snapshot.json');
  const complete = join(root, 'complete.json');
  const journal = join(repo, 'data/archive.sqlite.deployed');
  const setCaption = (caption: string, revisions = true) => writeFileSync(snapshot, JSON.stringify({
    archive: archive(caption), ready: revisions ? [{ id: 'poster', revision: 'latest' }] : [],
  }));
  setCaption('B');

  const config = join(root, 'config.toml');
  writeFileSync(config, `repo = "${repo}"\neditor_url = "https://editor.example.test"\nsite_url = "https://site.example.test"\nsite_wrangler_config = "synthetic.jsonc"\ngit_remote = "test-remote"\ngit_branch = "main"\n`);
  const preload = join(root, 'preload.mjs');
  writeFileSync(preload, `
    import {readFileSync, writeFileSync} from 'node:fs';
    globalThis.fetch = async (url, options) => {
      const snapshot = JSON.parse(readFileSync(${JSON.stringify(snapshot)}, 'utf8'));
      const route = new URL(url).pathname.split('/').at(-1);
      if (route === 'status') return Response.json({lastPublishedAt: null, publishedDigest: '${aDigest}',
        awaiting: snapshot.ready.length, readyItems: [], readyChanges: snapshot.ready.length, pending: [], errors: []});
      if (route === 'snapshot') return Response.json(snapshot);
      if (route === 'complete') {
        writeFileSync(${JSON.stringify(complete)}, options.body);
        return Response.json({ok: true});
      }
      throw new Error(route);
    };
  `);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const deployLog = join(root, 'deploy.log');
  writeFileSync(join(bin, 'pnpm'), `#!/bin/sh
case "$*" in
  *build) test "$CARTAZES_ARCHIVE_SQLITE" = "${repo}/data/archive.sqlite" && test -f "$CARTAZES_ARCHIVE_SQLITE";;
  *deploy*) echo confirmed-on-service >> "${deployLog}"; test "$SIMULATE_LOST_DEPLOY" != yes;;
esac
`, { mode: 0o700 });
  const run = (extra: Record<string, string> = {}) => spawnSync(process.execPath, [
    '--import', preload, fileURLToPath(new URL('../src/index.ts', import.meta.url)),
  ], {
    cwd: root, encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CARTAZES_CONFIG: config,
      CARTAZES_PUBLICATION_TOKEN: 'synthetic-publication-token-for-tests',
      CARTAZES_ARCHIVE_SQLITE: join(root, 'wrong.sqlite'), ...extra },
  });
  assert.equal(run({ SIMULATE_LOST_DEPLOY: 'yes' }).status, 1);
  assert.match(readFileSync(journal, 'utf8'), /^intent /);

  const hook = join(repo, '.git/hooks/pre-commit');
  writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  assert.equal(run().status, 1);
  assert.match(readFileSync(journal, 'utf8'), /^confirmed /);

  setCaption('A', false);
  rmSync(hook);
  const receive = join(remote, 'hooks/pre-receive');
  writeFileSync(receive, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  assert.equal(run().status, 1);
  assert.equal(readFileSync(journal, 'utf8'), `confirmed ${aDigest}`);
  assert.equal(git('diff', '--cached', '--name-only'), 'unrelated');
  assert.equal(git('show', 'HEAD:unrelated'), 'original');
  assert.equal(git('show', 'HEAD:data/archive.sql'), archiveDump(archive('A')).trim());

  rmSync(receive);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.throws(() => readFileSync(journal));
  assert.equal(readFileSync(deployLog, 'utf8').trim().split('\n').length, 3);
  assert.equal(JSON.parse(readFileSync(complete, 'utf8')).digest, aDigest);
  assert.equal(git('rev-parse', 'HEAD'), git('ls-remote', 'test-remote', 'refs/heads/main').split(/\s+/)[0]);
});

test('a Publicação preserva a imagem pendente e a Matriz temporária após falha do codificador', async t => {
  const root = mkdtempSync(join(tmpdir(), 'cartazes-retry-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const id = '01J00000000000000000000000';
  const input = await sharp({ create: { width: 2, height: 3, channels: 3, background: '#fff' } }).png().toBuffer();
  const config = join(root, 'config.toml');
  writeFileSync(config, `repo = "${root}"\neditor_url = "http://localhost:8787"\nmasters = "${root}/masters"\n`);
  const preload = join(root, 'preload.mjs');
  writeFileSync(preload, `
    import sharp from ${JSON.stringify(import.meta.resolve('sharp'))};
    sharp.prototype.avif = () => { throw new Error('synthetic encoder failure'); };
    globalThis.fetch = async (url, { method }) => {
      if (method !== 'GET') throw new Error('Unexpected publication write: ' + url);
      const route = new URL(url).pathname.split('/').at(-1);
      if (route === 'status') return Response.json({ readyChanges: 0, pending: [{
        id: '${id}', title: 'Filme sintético', input_url: null,
      }] });
      if (route === 'input') return new Response(Buffer.from('${input.toString('base64')}', 'base64'));
      if (route === 'snapshot') return Response.json({ ready: [] });
      throw new Error(route);
    };
  `);
  const result = spawnSync(process.execPath, [
    '--import', preload, fileURLToPath(new URL('../src/index.ts', import.meta.url)),
  ], {
    cwd: root, encoding: 'utf8',
    env: { ...process.env, CARTAZES_CONFIG: config, CARTAZES_PUBLICATION_TOKEN: 'synthetic-publication-token-for-tests' },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Imagem ainda pendente.*Filme sintético/);
  const staged = id + '-' + createHash('sha256').update('upload').digest('hex');
  assert.deepEqual(readFileSync(join(root, 'masters', '.incoming', staged)), input);
});

test('derivatives --all restaura as Reproduções disponíveis e relata as que faltam', async t => {
  const root = mkdtempSync(join(tmpdir(), 'cartazes-restore-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const input = await sharp({ create: { width: 30, height: 45, channels: 3, background: '#1f4fd4' } }).png().toBuffer();
  const { master, derivatives } = await prepareImage(input);
  mkdirSync(join(root, 'masters'));
  writeFileSync(join(root, 'masters', `${master.sha256}.${master.format}`), input);
  const missing = { ...master, sha256: 'f'.repeat(64) };
  const otherEncoder = derivatives.map(({ derivative }) => ({ ...derivative, recipe: { ...derivative.recipe!, libvips: '0.0.1' } }));
  const reproductions = [
    { id: 'ausente', master: JSON.stringify(missing), derivatives: JSON.stringify([]) },
    { id: 'outra-libvips', master: JSON.stringify(master), derivatives: JSON.stringify(otherEncoder) },
    { id: 'presente', master: JSON.stringify(master), derivatives: JSON.stringify(derivatives.map(item => item.derivative)) },
  ];
  const config = join(root, 'config.toml');
  const puts = join(root, 'puts.log');
  writeFileSync(config, `repo = "${root}"\neditor_url = "http://localhost:8787"\nmasters = "${root}/masters"\n`);
  const preload = join(root, 'preload.mjs');
  writeFileSync(preload, `
    import { appendFileSync } from 'node:fs';
    globalThis.fetch = async (url, { method }) => {
      const path = new URL(url).pathname.replace('/api/publication/', '');
      if (method === 'GET' && path === 'snapshot') return Response.json({ ready: [], archive: { reproductions: ${JSON.stringify(reproductions)} } });
      if (method === 'PUT' && path.startsWith('objects/')) {
        appendFileSync(${JSON.stringify(puts)}, path.slice(8) + '\\n');
        return new Response(null, { status: 204 });
      }
      throw new Error('Unexpected request: ' + method + ' ' + path);
    };
  `);
  const result = spawnSync(process.execPath, [
    '--import', preload, fileURLToPath(new URL('../src/index.ts', import.meta.url)), 'derivatives', '--all',
  ], {
    cwd: root, encoding: 'utf8',
    env: { ...process.env, CARTAZES_CONFIG: config, CARTAZES_PUBLICATION_TOKEN: 'synthetic-publication-token-for-tests' },
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, new RegExp(`${derivatives.length} Derivados restaurados`));
  assert.match(result.stderr, /2 Reproduções não restauradas:\n- ausente: Matriz ausente/);
  assert.match(result.stderr, /- outra-libvips: Derivados gerados com sharp [\d.]+ e libvips 0\.0\.1/);
  assert.deepEqual(readFileSync(puts, 'utf8').trim().split('\n'), derivatives.map(item => item.derivative.path));
});
