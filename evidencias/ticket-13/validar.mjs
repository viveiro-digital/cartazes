import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = process.cwd();
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const sharp = createRequire(join(root, 'cli/package.json'))('sharp');
const evidence = resolve(process.env.EVIDENCE_DIR || '.');
const scratch = await mkdtemp(join(tmpdir(), 'acervo13-'));
const state = join(scratch, 'wrangler');
const editorPort = 8820;
const sitePort = 8821;
const editor = `http://localhost:${editorPort}`;
const site = `http://localhost:${sitePort}`;
const email = 'giu@example.test';
const password = 'senha sintetica de colecoes 13';
const token = 'publicacao-local-sintetica-ticket-treze';
const config = join(scratch, 'cartazes.toml');
const env = { ...process.env, CARTAZES_CONFIG: config, CARTAZES_PUBLICATION_TOKEN: token };
const workers = [];
const command = (bin, args, more = {}) => execFileSync(bin, args, { cwd: root, env, encoding: 'utf8', ...more });
const wrangler = (project, ...args) => ['--filter', `@cartazes/${project}`, 'exec', 'wrangler', ...args];
const d1 = (...args) => command('pnpm', wrangler('editor', 'd1', ...args, '--local', '--persist-to', state));
const publish = () => process.stdout.write(command('node', ['cli/src/index.ts', 'publish']));
const screenshot = (page, name) => page.screenshot({ path: join(evidence, name + '.png'), fullPage: true });
const sql = query => d1('execute', 'DB', '--command', query);
const expectText = async (locator, text) => {
  await locator.waitFor();
  assert.match(await locator.innerText(), text);
};
const stop = async child => {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise(done => child.once('exit', done));
  process.kill(-child.pid, 'SIGTERM');
  await exited;
};

async function start(project, port, vars = []) {
  const child = spawn('pnpm', wrangler(project, 'dev', '--local', '--ip', 'localhost', '--port', String(port),
    '--inspector-port', String(port + 2), '--persist-to', state, ...vars.flatMap(value => ['--var', value])),
    { detached: true, stdio: ['ignore', 'inherit', 'inherit'], env });
  workers.push(child);
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw Error(`Worker ${project} saiu com código ${child.exitCode}`);
    try {
      await fetch(`http://localhost:${port}/`);
      return child;
    } catch {
      await new Promise(wait => setTimeout(wait, 200));
    }
  }
  throw Error(`Worker ${project} não iniciou`);
}

function exported(file, slug, wantedTitles) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const collection = db.prepare('SELECT * FROM collections WHERE slug = ?').get(slug);
    assert.ok(collection);
    const titles = JSON.parse(collection.poster_ids).map(id => db.prepare(
      'SELECT f.title FROM films f JOIN posters p ON p.film_id = f.id WHERE p.id = ?').get(id)?.title);
    assert.deepEqual(titles, wantedTitles);
    return collection.public_id;
  } finally {
    db.close();
  }
}

await mkdir(evidence, { recursive: true });
const archive = join(root, 'data/archive.sqlite');
await assert.rejects(readFile(archive), { code: 'ENOENT' });
for (const port of [editorPort, sitePort, editorPort + 2, sitePort + 2]) {
  const check = spawn('lsof', ['-i', `:${port}`], { stdio: 'ignore' });
  assert.equal(await new Promise(done => check.on('exit', done)), 1, `porta ${port} livre`);
}
await writeFile(config, `repo = "${root}"\neditor_url = "${editor}"\nsite_url = "${site}"\nmasters = "${join(scratch, 'masters')}"\n`);
const hash = command('node', ['editor/scripts/hash-password.ts'], { input: password }).trim();
d1('migrations', 'apply', 'DB');
const browser = await chromium.launch();
try {
  await start('editor', editorPort, [
    `EDITOR_EMAIL:${email}`, `EDITOR_PASSWORD_HASH:${hash}`,
    'SESSION_SECRET:sessao-local-sintetica-de-colecoes', `PUBLICATION_TOKEN:${token}`,
    'TURNSTILE_SITE_KEY:1x00000000000000000000AA', 'TURNSTILE_SECRET_KEY:1x0000000000000000000000000000000AA',
  ]);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(10000);
  await page.goto(editor);
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(password);
  await page.waitForFunction(() => document.querySelector('[name="cf-turnstile-response"]')?.value, null, { timeout: 40000 });
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expectText(page.getByRole('heading', { level: 1 }), /Cadastrar cartaz/);

  for (const [title, color] of [['Papel Lunar', '#414141'], ['Mar de Letras', '#bebebe']]) {
    const image = await sharp({
      create: { width: 440, height: 630, channels: 3, background: color },
    }).png().toBuffer();
    const manual = page.getByRole('button', { name: 'Não encontrei' });
    if (await manual.isVisible()) await manual.click();
    await page.getByLabel('Título do filme').fill(title);
    await page.getByLabel('Ano', { exact: true }).fill('2001');
    await page.getByLabel('Direção').fill('Direção de Teste');
    await page.getByLabel('Arquivo da imagem').setInputFiles({ name: 'cartaz.png', mimeType: 'image/png', buffer: image });
    await page.getByLabel('Procedência do arquivo', { exact: true }).fill('Imagem sintética');
    await page.getByLabel('Fonte do cartaz', { exact: true }).fill('Catálogo sintético');
    await page.getByLabel('Legenda', { exact: true }).fill(`Cartaz de ${title}`);
    await page.getByLabel('Descrição visual', { exact: true }).fill('Retângulo cinza');
    await page.getByRole('button', { name: 'Marcar para publicar', exact: true }).click();
    await expectText(page.getByRole('status').first(), /Cartaz salvo/);
  }
  publish();

  await page.getByRole('link', { name: 'Coleções', exact: true }).click();
  await page.getByRole('link', { name: 'Criar Coleção' }).click();
  const title = page.getByLabel(/Título da Coleção/);
  const description = page.getByLabel(/Texto curto/);
  const picker = page.getByLabel('Escolher Cartaz publicado');
  const mark = page.getByRole('button', { name: 'Marcar Coleção para publicar' });
  await title.fill('Letras à mostra');
  await description.fill('Dois Cartazes em uma seleção sintética.');
  const invalid = page.waitForResponse(response => response.request().method() === 'POST');
  await mark.focus();
  await page.keyboard.press('Enter');
  assert.equal((await invalid).status(), 422);
  await expectText(page.locator('.notice.error'), /pelo menos um Cartaz/);
  assert.equal(await title.inputValue(), 'Letras à mostra');
  assert.equal(await page.locator('.notice.error').evaluate(node => document.activeElement === node), true);
  await screenshot(page, '01-erro-e-recuperacao');

  for (const label of ['Mar de Letras (2001)', 'Papel Lunar (2001)']) {
    await picker.selectOption({ label });
    await page.getByRole('button', { name: 'Adicionar' }).click();
  }
  const rows = page.locator('.collection-posters > li');
  assert.match(await rows.first().innerText(), /Mar de Letras/);
  await rows.last().getByRole('button', { name: 'Subir' }).focus();
  const reordered = page.waitForNavigation();
  await page.keyboard.press('Enter');
  await reordered;
  assert.match(await rows.first().innerText(), /Papel Lunar/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await screenshot(page, '02-editor-ordem-celular');
  const submitted = await page.locator('main form').evaluate(form => [...new FormData(form)]);
  await mark.click();
  await expectText(page.getByRole('status'), /marcada para a próxima Publicação/);
  await screenshot(page, '03-editor-publicacao-marcada');

  const current = new URL(page.url()).pathname;
  const conflict = page.waitForResponse(response => response.url() === editor + '/colecoes/nova'
    && response.request().method() === 'POST');
  await page.evaluate(entries => {
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = '/colecoes/nova';
    for (const [name, value] of entries) {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = name;
      input.value = name === 'title' ? 'Título que precisa ser copiado' : value;
      form.append(input);
    }
    document.body.append(form);
    form.submit();
  }, submitted);
  assert.equal((await conflict).status(), 409);
  await expectText(page.locator('.notice.error'), /copie suas alterações/);
  assert.equal(await title.inputValue(), 'Título que precisa ser copiado');
  assert.equal(await page.getByRole('link', { name: 'Abrir formulário em outra aba' }).getAttribute('href'), current);
  await screenshot(page, '08-reenvio-com-alteracoes');

  const slug = 'letras-a-mostra';
  const route = `/colecoes/${slug}/`;
  const target = site + route;
  publish();
  const permanent = `/id/${exported(archive, slug, ['Papel Lunar', 'Mar de Letras'])}/`;
  let publicWorker = await start('site', sitePort);

  const publicPage = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  const check = async titles => {
    const response = await publicPage.goto(target);
    assert.equal(response.status(), 200);
    assert.doesNotMatch(await response.text(), /\bGiu\b/i);
    await expectText(publicPage.locator('main'), /Seleção da curadoria do Acervo/);
    const jsonLd = JSON.parse(await publicPage.locator('script[type="application/ld+json"]').textContent());
    assert.equal(jsonLd.author, undefined);
    assert.equal(jsonLd.creator, undefined);
    await expectText(publicPage.getByRole('heading', { level: 1 }), /Letras à mostra/);
    const canonical = publicPage.locator('link[rel=canonical]');
    if (titles.length) assert.equal(await canonical.getAttribute('href'), target);
    else {
      assert.equal(await canonical.count(), 0);
      assert.equal(await publicPage.locator('meta[name=robots]').getAttribute('content'), 'noindex');
    }
    assert.equal(await publicPage.locator('meta[name=description]').getAttribute('content'), 'Dois Cartazes em uma seleção sintética.');
    assert.equal(await publicPage.getByRole('link', { name: 'Link permanente' }).getAttribute('href'), permanent);
    assert.deepEqual(await publicPage.locator('ol figure figcaption a').allTextContents(), titles);
    assert.equal((await (await fetch(site + '/sitemap.xml')).text()).includes(target), titles.length > 0);
    const redirect = await fetch(site + permanent, { redirect: 'manual' });
    assert.equal(redirect.status, 301);
    assert.equal(redirect.headers.get('location'), route);
    for (const image of await publicPage.locator('ol img').all()) {
      await image.scrollIntoViewIfNeeded();
      assert.ok(await image.evaluate(async node => { await node.decode(); return node.naturalWidth > 0; }));
    }
  };
  await check(['Papel Lunar', 'Mar de Letras']);
  await screenshot(publicPage, '04-colecao-publicada');
  await publicPage.getByRole('link', { name: 'Papel Lunar' }).click();
  await expectText(publicPage.getByRole('heading', { name: 'Coleções' }), /Coleções/);
  assert.equal(await publicPage.getByRole('link', { name: 'Letras à mostra' }).getAttribute('href'), route);
  await screenshot(publicPage, '05-cartaz-com-colecao');

  // O ticket 14 entrega a interface de Retirada. Aqui exercitamos o mesmo estado persistido.
  for (const [index, film] of ['Papel Lunar', 'Mar de Letras'].entries()) {
    sql(`UPDATE posters SET withdrawn_at = CURRENT_TIMESTAMP WHERE film_id IN (SELECT id FROM films WHERE title = '${film}')`);
    await stop(publicWorker);
    publish();
    const remaining = index === 0 ? ['Mar de Letras'] : [];
    exported(archive, slug, remaining);
    publicWorker = await start('site', sitePort);
    await check(remaining);
    if (!remaining.length) await expectText(publicPage.locator('main'), /Nenhum Cartaz publicado nesta Coleção/);
    await screenshot(publicPage, index === 0 ? '06-apos-retirada' : '07-colecao-vazia');
  }
  assert.match(command('node', ['cli/src/index.ts', 'publish']), /Nenhuma alteração aguardando publicação/);
  console.log('PASS: editor, teclado, celular, erro e recuperação, Publicação, SQLite, SEO, 301, vínculo, duas retiradas e Coleção vazia fora do sitemap, reenvio 409 e assinatura institucional.');
} finally {
  if (process.env.PAUSE_ON_FAILURE) await new Promise(wait => setTimeout(wait, 30000));
  await browser.close();
  for (const child of workers.reverse()) await stop(child);
}
