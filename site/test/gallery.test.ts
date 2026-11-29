import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { archiveSchema, schemaVersion } from '@cartazes/publication';

test('the static site paginates ready posters and gives each film a way back to its card', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cartazes-site-'));
  try {
    const archive = join(dir, 'archive.sqlite');
    const db = new DatabaseSync(archive);
    db.exec(`CREATE TABLE archive_metadata (schema_version INTEGER); INSERT INTO archive_metadata VALUES (${schemaVersion});`);
    for (const [table, schema] of Object.entries(archiveSchema)) db.exec(`CREATE TABLE ${table} (${schema});`);
    const derivatives = JSON.stringify([
      { path: 'p/abcdef123456/320.jpg', width: 320, height: 480, format: 'jpeg' },
      { path: `p/${'a'.repeat(64)}/share.jpg`, width: 1200, height: 630, format: 'jpeg', kind: 'share' },
    ]);
    for (let number = 1; number <= 16; number++) {
      const id = String(number).padStart(7, '0');
      db.prepare(`INSERT INTO films (id, public_id, slug, title, title_normalized, year, directors, countries)
        VALUES (?, ?, ?, ?, ?, 2001, ?, ?)`).run(id, id, `filme-${number}`, `Filme ${number}`, id,
        number === 14 ? '[]' : '["Diretora de teste"]', number === 14 ? '[]' : '["BR"]');
      db.prepare(`INSERT INTO posters (id, film_id, is_primary, year, caption, alt_text, rights_statement, editorial_status)
        VALUES (?, ?, 1, 2002, ?, '</script><svg onload=x>', 'copyright_not_evaluated', ?)`)
        .run(id, id, number === 14 ? 'Legenda de teste\r\nSegunda linha' : 'Legenda de teste', number === 16 ? 'draft' : 'published');
      db.prepare(`INSERT INTO reproductions (id, poster_id, is_displayed, image_status, derivatives, color)
        VALUES (?, ?, 1, ?, ?, '{}')`).run(id, id, number === 15 ? 'pending' : 'ready', derivatives);
      if (number === 13) db.prepare('UPDATE posters SET design = ? WHERE id = ?')
        .run(JSON.stringify({ title_lettering: 'mao' }), id);
    }
    db.prepare('INSERT INTO collections VALUES (?, ?, ?, ?, ?, ?)').run(
      'colecao', '0000020', 'ordem-curada', 'Ordem curada', 'Um texto curto.', JSON.stringify(['0000014', '0000013', '0000015']));
    db.prepare('INSERT INTO collections VALUES (?, ?, ?, ?, ?, ?)').run(
      'vazia', '0000021', 'sem-cartazes', 'Sem Cartazes', 'Texto preservado.', '[]');
    db.close();

    execFileSync(process.execPath, ['node_modules/astro/bin/astro.mjs', 'build', '--outDir', dir + '/dist'], {
      cwd: new URL('../', import.meta.url),
      env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1', CARTAZES_ARCHIVE_SQLITE: archive, CARTAZES_SITE_URL: 'https://cartazes.example' },
    });

    const output = (path: string) => readFileSync(join(dir, 'dist', path), 'utf8');
    const home = output('index.html');
    assert.match(home, /href="\/pagina\/2\/"/);
    assert.match(home, /rel="canonical" href="https:\/\/cartazes\.example\/"/);
    assert.doesNotMatch(home, /href="\/filmes\/filme-13\/"/);
    assert.doesNotMatch(home, /<script\b/i);
    const second = output('pagina/2/index.html');
    assert.match(second, /<title>Galeria de cartazes — Página 2 \| Acervo de cartazes<\/title>/);
    assert.match(second, /name="description" content="Explore a página 2 de 2/);
    assert.match(second, /href="\/" rel="prev"/);
    assert.match(second, /id="cartaz-0000013"/);
    assert.match(second, /href="\/filmes\/filme-13\/"/);
    assert.match(second, /rel="canonical" href="https:\/\/cartazes\.example\/pagina\/2\/"/);
    assert.doesNotMatch(second, /filme-1[56]/);
    assert.doesNotMatch(second, /<script\b/i);
    // Each card is one link named by the title, with the caption once as plain text.
    assert.doesNotMatch(second, /<figure|<figcaption/);
    assert.match(second, /<p class="caption"[^>]*>Legenda de teste\r?\nSegunda linha<\/p>/);
    assert.throws(() => output('pagina/1/index.html'), { code: 'ENOENT' });
    assert.throws(() => output('filmes/filme-15/index.html'), { code: 'ENOENT' });
    assert.throws(() => output('filmes/filme-16/index.html'), { code: 'ENOENT' });

    const film = output('filmes/filme-13/index.html');
    assert.match(film, /href="\/pagina\/2\/#cartaz-0000013"/);
    assert.match(film, /Letreiramento desenhado à mão/);
    assert.match(film, /rel="canonical" href="https:\/\/cartazes\.example\/filmes\/filme-13\/"/);
    assert.match(film, /property="og:image" content="https:\/\/cartazes\.example\/p\/[a-f0-9]+\/share\.jpg"/);
    assert.doesNotMatch(film, /<script(?!\s+type="application\/ld\+json")/i);
    const artwork = JSON.parse(film.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)![1]);
    assert.equal(artwork['@type'], 'VisualArtwork');
    assert.equal(artwork.identifier, 'https://cartazes.example/id/0000013/');
    assert.equal(artwork.dateCreated, '2002');
    assert.equal(artwork.image.description, '</script><svg onload=x>');
    assert.equal(artwork.about.dateCreated, '2001');
    assert.match(film, /name="robots" content="noindex"/);
    const unrecorded = output('filmes/filme-14/index.html');
    assert.match(unrecorded, /name="description" content="Cartaz de Filme 14 \(2001\)\. Legenda de teste Segunda linha"/);
    const sparse = JSON.parse(unrecorded.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)![1]);
    assert.equal(sparse.about.director, undefined);
    assert.equal(sparse.about.countryOfOrigin, undefined);
    assert.deepEqual(artwork.about.countryOfOrigin, [{ '@type': 'Country', name: 'Brasil' }]);
    assert.match(film, /href="\/colecoes\/ordem-curada\/"[^>]*>Ordem curada/);
    const collection = output('colecoes/ordem-curada/index.html');
    assert.match(collection, /name="description" content="Um texto curto."/);
    assert.match(collection, /rel="canonical" href="https:\/\/cartazes\.example\/colecoes\/ordem-curada\/"/);
    assert.match(collection, /href="\/id\/0000020\/"[^>]*>Link permanente/);
    assert.match(collection, /filme-14[\s\S]*filme-13/);
    assert.doesNotMatch(collection, /filme-15/);
    assert.match(output('colecoes/sem-cartazes/index.html'), /Nenhum Cartaz publicado nesta Coleção/);
    const sitemap = output('sitemap.xml');
    assert.match(sitemap, /<loc>https:\/\/cartazes\.example\/pagina\/2\/<\/loc>/);
    assert.match(sitemap, /<loc>https:\/\/cartazes\.example\/filmes\/filme-14\/<\/loc>/);
    assert.match(sitemap, /<loc>https:\/\/cartazes\.example\/colecoes\/ordem-curada\/<\/loc>/);
    assert.doesNotMatch(sitemap, /filme-1[56]|\/id\//);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
