import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { archiveSchema, schemaVersion } from '@cartazes/publication';
import { createGallerySearch } from '../src/lib/gallery-search.ts';
import { addressHistory, permanentLinks, readFilms } from '../src/lib/archive.ts';
import { siteWorker } from '../worker.ts';
import siteConfig from '../../config/site.json' with { type: 'json' };
const { contactEmail } = siteConfig;

test('o endereço público aparece literalmente só na configuração do site', () => {
  const cwd = fileURLToPath(new URL('../../', import.meta.url));
  const paths = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd, encoding: 'utf8' });
  for (const path of paths.split('\0').filter(Boolean)) {
    if (path === 'config/site.json') continue;
    const contents = readFileSync(join(cwd, path));
    assert.ok(!contents.includes(contactEmail), path);
  }
});

test('the static site paginates ready posters and gives each film a way back to its card', async () => {
  const previousArchive = process.env.CARTAZES_ARCHIVE_SQLITE;
  // Astro shares its fallback prerender directory when builds target paths outside the project.
  const astroDir = fileURLToPath(new URL('../.astro/', import.meta.url));
  mkdirSync(astroDir, { recursive: true });
  const dir = mkdtempSync(join(astroDir, 'gallery-test-'));
  try {
    const archive = join(dir, 'archive.sqlite');
    const db = new DatabaseSync(archive);
    db.exec(`CREATE TABLE archive_metadata (schema_version INTEGER); INSERT INTO archive_metadata VALUES (${schemaVersion});`);
    for (const [table, schema] of Object.entries(archiveSchema)) db.exec(`CREATE TABLE ${table} (${schema});`);
    db.exec(`CREATE TABLE withdrawal_notices (public_id TEXT PRIMARY KEY, kind TEXT, slug TEXT, at TEXT);
      INSERT INTO withdrawal_notices VALUES ('0000023', 'poster', 'retirado', '2026-11-29'), ('0000024', 'collection', 'retirada', '2026-11-29'), ('0000027', 'agent', 'perfil-retirado', ''), ('0000032', 'additional_poster', 'filme-13', '2026-11-29');`);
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
      db.prepare(`INSERT INTO reproductions (id, poster_id, is_displayed, image_status, derivatives, color, reproduction_credit)
        VALUES (?, ?, 1, ?, ?, '{}', ?)`).run(id, id, number === 15 ? 'pending' : 'ready', derivatives, number === 14 ? null : 'Arquivo sintético');
      if (number === 13) {
        db.prepare('UPDATE posters SET design = ? WHERE id = ?')
          .run(JSON.stringify({ title_lettering: 'mao', technique: 'colagem', has_tagline: 'absent', layout: 'retirado', photo_treatment: 'other', manual_notes: { layout: 'Nota reservada' } }), id);
        db.prepare('UPDATE reproductions SET color = ? WHERE id = ?').run(JSON.stringify({
          palette: [
            { hex: '#e1e1e1', proportion: .9998 },
            { hex: '#6e4c53', proportion: .0002 },
            { hex: '#111111', proportion: 0 },
          ],
        }), id);
      }
    }
    db.exec(`UPDATE posters SET design = '{"technique":"pintura"}' WHERE id IN ('0000015', '0000016');`);
    db.prepare('INSERT INTO collections VALUES (?, ?, ?, ?, ?, ?)').run(
      'colecao', '0000020', 'ordem-curada', 'Ordem curada', 'Um texto curto.', JSON.stringify(['0000014', '0000013', '0000015']));
    db.prepare('INSERT INTO collections VALUES (?, ?, ?, ?, ?, ?)').run(
      'vazia', '0000021', 'sem-cartazes', 'Sem Cartazes', 'Texto preservado.', '[]');
    db.prepare('INSERT INTO collections VALUES (?, ?, ?, ?, ?, ?)').run(
      'indisponivel', '0000022', 'cartazes-indisponiveis', 'Cartazes indisponíveis', 'Texto preservado.', '["0000015"]');
    db.exec(`INSERT INTO agents VALUES
      ('studio', '0000025', 'estudio-orbita', 'Estúdio Órbita', '["Órbita Gráfica"]', 'studio', '[{"source":"wikidata","external_id":"Q9002"}]'),
      ('pending', '0000026', 'agente-pendente', 'Agente Pendente', '[]', 'person', '[]');
      INSERT INTO credits VALUES
      ('1', '0000013', NULL, 'A', 'design', 'Fonte sintética', 'recorded'),
      ('2', '0000013', 'studio', 'Órbita', 'printer', 'Rodapé', 'signature_visible'),
      ('3', '0000001', 'studio', 'Estúdio Órbita', 'studio', 'Ficha', 'attributed'),
      ('4', '0000015', 'pending', 'Agente Pendente', 'design', 'Fonte sintética', 'recorded'),
      ('5', '0000001', 'studio', 'Estúdio Órbita', 'illustration', 'Ficha', 'recorded');`);
    db.exec(`INSERT INTO posters (id, film_id, is_primary, caption, alt_text, rights_statement, editorial_status, public_id)
      VALUES ('adicional', '0000013', 0, 'Cartaz adicional', 'Reprodução adicional', 'CNE', 'published', '0000030'),
             ('adicional-com-credito', '0000013', 0, 'Outro Cartaz adicional', 'Outra Reprodução', 'CNE', 'published', '0000031'),
             ('adicional-sem-principal-pronto', '0000015', 0, 'Adicional sem principal pronto', 'Outra Reprodução', 'CNE', 'published', '0000033');
      INSERT INTO credits VALUES ('6', 'adicional-com-credito', 'studio', 'Estúdio Órbita', 'studio', 'Ficha', 'recorded');`);
    const additionalImage = 'p/abcdeffedcba/320.jpg';
    const additionalDerivatives = derivatives.replace('p/abcdef123456/320.jpg', additionalImage);
    db.prepare(`INSERT INTO reproductions (id, poster_id, is_displayed, image_status, derivatives, color)
      VALUES ('adicional', 'adicional', 1, 'ready', ?1, '{}'),
             ('adicional-com-credito', 'adicional-com-credito', 1, 'ready', ?2, '{}'),
             ('adicional-sem-principal-pronto', 'adicional-sem-principal-pronto', 1, 'ready', ?2, '{}')`).run(additionalDerivatives, derivatives);
    db.exec(`INSERT INTO external_ids VALUES
      ('wiki', '0000013', 'wikidata', 'Q9001', '{"ids":{"wikidata":"Q9001","tmdb":"70001"}}', ''),
      ('wiki-only', '0000001', 'wikidata', 'Q9003', '{}', ''),
      ('tmdb-api', '0000014', 'tmdb', '70002', '{}', '');`);
    db.exec(`INSERT INTO sources (id, poster_id, kind, name, url) VALUES
      ('personal', '0000013', 'personal_collection', 'NOME_PRIVADO', 'https://drive.google.com/file/d/LINK_PRIVADO'),
      ('signed', '0000013', 'institution_catalog', 'Fonte assinada', 'https://example.test/PATH_PRIVADO?token=ABC'),
      ('public', '0000013', 'institution_catalog', 'Arquivo Público', 'https://example.test/acervo?utm_source=x');`);
    db.close();
    process.env.CARTAZES_ARCHIVE_SQLITE = archive;
    const worker = siteWorker(permanentLinks());
    const env = { ASSETS: { fetch: async () => new Response(null, { status: 404 }) } };
    const noticeLink = await worker.fetch(new Request('https://cartazes.example/id/0000023/'), env);
    assert.equal(noticeLink.headers.get('location'), '/filmes/retirado/');
    const collectionNotice = await worker.fetch(new Request('https://cartazes.example/id/0000024/'), env);
    assert.equal(collectionNotice.headers.get('location'), '/colecoes/retirada/');
    for (const [id, slug] of [['0000020', 'ordem-curada'], ['0000021', 'sem-cartazes']]) {
      const response = await worker.fetch(new Request(`https://cartazes.example/id/${id}/`), env);
      assert.equal(response.status, 301);
      assert.equal(response.headers.get('location'), `/colecoes/${slug}/`);
    }

    const build = () => execFileSync(process.execPath, ['node_modules/astro/bin/astro.mjs', 'build', '--outDir', dir + '/dist'], {
      cwd: new URL('../', import.meta.url),
      env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1', CARTAZES_ARCHIVE_SQLITE: archive, CARTAZES_SITE_URL: 'https://cartazes.example' },
    });

    build();
    const output = (path: string) => readFileSync(join(dir, 'dist', path), 'utf8');
    const additionalPath = '/filmes/filme-13/0000030/';
    const additionalLink = await worker.fetch(new Request('https://cartazes.example/id/0000030/'), env);
    assert.equal(additionalLink.status, 301);
    assert.equal(additionalLink.headers.get('location'), additionalPath);
    const additionalPage = output('filmes/filme-13/0000030/index.html');
    assert.ok(additionalPage.includes(`rel="canonical" href="https://cartazes.example${additionalPath}"`));
    const otherAdditional = output('filmes/filme-13/0000031/index.html');
    for (const [html, id] of [[additionalPage, '0000030'], [otherAdditional, '0000031']]) {
      assert.match(html, new RegExp(`<title>[^<]+${id}`));
      assert.match(html, new RegExp(`<h1[^>]*>[^<]+${id}</h1>`));
    }
    assert.match(additionalPage, /Abrir página do Filme/);
    const withoutPrimary = output('filmes/filme-15/0000033/index.html');
    assert.doesNotMatch(withoutPrimary, /href="\/filmes\/filme-15\/"/);
    assert.match(additionalPage, /alt="Reprodução adicional"/);
    assert.match(additionalPage, /href="\/id\/0000030\/"/);
    assert.ok(output('filmes/filme-13/index.html').includes(`href="${additionalPath}"`));
    const additionalArtwork = JSON.parse(additionalPage.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)![1]);
    assert.equal(additionalArtwork.url, `https://cartazes.example${additionalPath}`);
    assert.equal(additionalArtwork.identifier, 'https://cartazes.example/id/0000030/');
    assert.equal(additionalArtwork.image.contentUrl, `https://cartazes.example/${additionalImage}`);
    assert.equal(additionalArtwork.image.description, 'Reprodução adicional');
    assert.equal(additionalArtwork.creator, undefined);
    assert.equal(additionalArtwork.image.license, undefined);
    assert.equal(additionalArtwork.image.acquireLicensePage, undefined);
    assert.ok(output('sitemap.xml').includes(
      `<url><loc>https://cartazes.example${additionalPath}</loc><image:image><image:loc>https://cartazes.example/${additionalImage}</image:loc></image:image></url>`));
    const withdrawnAdditional = '/filmes/filme-13/0000032/';
    const withdrawnLink = await worker.fetch(new Request('https://cartazes.example/id/0000032/'), env);
    assert.equal(withdrawnLink.headers.get('location'), withdrawnAdditional);
    assert.match(output('filmes/filme-13/0000032/index.html'), /name="robots" content="noindex"/);
    assert.ok(!output('sitemap.xml').includes(withdrawnAdditional));
    const notice = output('filmes/retirado/index.html');
    assert.match(notice, /name="robots" content="noindex"/);
    assert.match(notice, /<time datetime="2026-11-29">29 de novembro de 2026<\/time>/);
    assert.doesNotMatch(notice, /<img|og:image|application\/ld\+json/);
    assert.doesNotMatch(output('sitemap.xml'), /retirado/);
    assert.doesNotMatch(output('index.html'), /filmes\/retirado/);
    assert.ok(output('sobre/index.html').includes(`href="mailto:${contactEmail}">${contactEmail}</a>`));
    const about = output('sobre/index.html');
    assert.match(about, /This product uses the TMDB API but is not endorsed or certified by TMDB\./);
    const attributionLogo = about.match(/src="(\/_astro\/tmdb[^"]+\.svg)"/)?.[1];
    assert.ok(attributionLogo);
    assert.ok(output(attributionLogo.slice(1)).startsWith('<svg'));
    assert.match(about, /Agência Nacional do Cinema.*Wikidata/s);
    const home = output('index.html');
    assert.match(home, /href="\/pagina\/2\/"/);
    assert.match(home, /rel="canonical" href="https:\/\/cartazes\.example\/"/);
    assert.doesNotMatch(home, /href="\/filmes\/filme-13\/"/);
    assert.match(home, /<script type="module" src="\/_astro\//);
    assert.doesNotMatch(home, /<script[^>]* src="https?:\/\//i);
    assert.match(home, /<form hidden/);
    const index = JSON.parse(output('gallery-index.json'));
    const { facets, posters } = JSON.parse(output('gallery-facets.json'));
    assert.equal(index.length, 14);
    assert.ok(index.every(([id]: [string]) => id !== '0000015' && id !== '0000016'));
    assert.deepEqual(index[12][4].map((swatch: number[]) => swatch[3]), [.9998]);
    assert.equal(index[12][1], 'filme 13');
    assert.deepEqual(facets, [
      ['decada', ['2000']], ['decada-peca', ['2000']], ['letreiro', ['mao']], ['tecnica', ['colagem']], ['slogan', ['nao']],
    ]);
    assert.deepEqual(posters['0000013'], [1, 1, 1, 1, 1]);
    assert.deepEqual(posters['0000001'], [1, 1, 0, 0, 0]);
    assert.doesNotMatch(output('gallery-facets.json'), /Nota reservada|retirado|other/);
    assert.equal(posters['0000015'], undefined);
    assert.equal(posters['0000016'], undefined);
    const find = createGallerySearch(index);
    assert.deepEqual(find({ query: 'orbita grafica', colors: [], families: [] }).map(entry => entry[0]).sort(), ['0000001', '0000013']);
    assert.equal(find({ query: 'agente pendente', colors: [], families: [] }).length, 0);
    const cards = JSON.parse(output('gallery-cards.json'));
    assert.deepEqual(cards.map(([id]: [string]) => id), index.map(([id]: [string]) => id));
    assert.deepEqual(cards[12][7], [['abcdef123456', 320, 0]]);
    const second = output('pagina/2/index.html');
    for (const page of [home, second]) {
      assert.match(page, /<select[^>]*name="tecnica"[\s\S]*<option value="colagem"[^>]*>Colagem/);
      assert.match(page, /type="radio" name="slogan" value="nao"/);
      assert.doesNotMatch(page, /name="(?:composicao|tratamento-foto|layout|photo_treatment)"|value="(?:retirado|other|pintura|gravura|sim|present)"/);
    }
    assert.match(second, /<title>Galeria de cartazes — Página 2 \| Acervo de cartazes<\/title>/);
    assert.match(second, /name="description" content="Explore a página 2 de 2/);
    assert.match(second, /href="\/" rel="prev"/);
    assert.match(second, /id="cartaz-0000013"/);
    assert.match(second, /href="\/filmes\/filme-13\/"/);
    assert.match(second, /rel="canonical" href="https:\/\/cartazes\.example\/pagina\/2\/"/);
    assert.doesNotMatch(second, /filme-1[56]/);
    assert.match(second, /<script type="module" src="\/_astro\//);
    // Each card is one link named by the title, with the caption once as plain text.
    assert.doesNotMatch(second, /<figure|<figcaption/);
    assert.match(second, /<p class="caption"[^>]*>Legenda de teste\r?\nSegunda linha<\/p>/);
    assert.throws(() => output('pagina/1/index.html'), { code: 'ENOENT' });
    assert.throws(() => output('filmes/filme-15/index.html'), { code: 'ENOENT' });
    assert.throws(() => output('filmes/filme-16/index.html'), { code: 'ENOENT' });

    const film = output('filmes/filme-13/index.html');
    assert.match(film, /Fontes do Cartaz/);
    assert.match(film, /Coleção particular/);
    assert.match(film, /href="https:\/\/example\.test\/acervo"[^>]*>Arquivo Público/);
    assert.doesNotMatch(film, /NOME_PRIVADO|LINK_PRIVADO|PATH_PRIVADO|drive\.google\.com/);
    assert.match(film, /vocab\/CNE\/1.0\/[\s\S]*href="\/sobre\/#correcao-ou-retirada"[\s\S]*<picture/);
    assert.match(film, /href="\/pagina\/2\/#cartaz-0000013"/);
    assert.match(film, /Letreiramento desenhado à mão/);
    assert.match(film, /#6e4c53 · menos de 0,1%/);
    assert.match(film, /#e1e1e1 · mais de 99,9%/);
    assert.doesNotMatch(film, /#111111/);
    assert.match(film, /rel="canonical" href="https:\/\/cartazes\.example\/filmes\/filme-13\/"/);
    assert.match(film, /property="og:image" content="https:\/\/cartazes\.example\/p\/[a-f0-9]+\/share\.jpg"/);
    assert.doesNotMatch(film, /<script(?!\s+type="application\/ld\+json")/i);
    const artwork = JSON.parse(film.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)![1]);
    assert.equal(artwork['@type'], 'VisualArtwork');
    assert.equal(artwork.identifier, 'https://cartazes.example/id/0000013/');
    assert.equal(artwork.dateCreated, '2002');
    assert.equal(artwork.image.description, '</script><svg onload=x>');
    assert.equal(artwork.about.dateCreated, '2001');
    assert.deepEqual(artwork.about.sameAs, ['https://www.wikidata.org/wiki/Q9001', 'https://www.themoviedb.org/movie/70001']);
    assert.deepEqual(additionalArtwork.about.sameAs, artwork.about.sameAs);
    assert.match(film, /name="robots" content="noindex"/);
    assert.match(film, />A<\/span>/);
    assert.match(film, /Gráfica<\/dt>[\s\S]*href="\/design\/estudio-orbita\/"[^>]*>Estúdio Órbita<\/a>/);
    assert.equal(artwork.creator, undefined);
    const designer = output('design/estudio-orbita/index.html');
    assert.match(designer, /rel="canonical" href="https:\/\/cartazes\.example\/design\/estudio-orbita\/"/);
    assert.match(designer, /href="\/filmes\/filme-1\/"/);
    assert.match(designer, /href="\/filmes\/filme-13\/0000031\/"/);
    assert.match(designer, /alt="Outra Reprodução"/);
    assert.doesNotMatch(film, /Reprodução adicional/);
    const profile = JSON.parse(designer.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)![1]);
    assert.equal(profile['@type'], 'ProfilePage');
    assert.equal(profile.mainEntity['@type'], 'Organization');
    assert.deepEqual(profile.mainEntity.sameAs, ['https://www.wikidata.org/wiki/Q9002']);
    assert.deepEqual(profile.mainEntity.alternateName, ['Órbita Gráfica']);
    assert.equal(permanentLinks()['0000025'], '/design/estudio-orbita/');
    assert.equal(permanentLinks()['0000026'], undefined);
    const dormantLink = await worker.fetch(new Request('https://cartazes.example/id/0000027/'), env);
    assert.equal(dormantLink.status, 301);
    assert.equal(dormantLink.headers.get('location'), '/design/perfil-retirado/');
    const dormant = output('design/perfil-retirado/index.html');
    assert.match(dormant, /Esta página está indisponível no acervo\./);
    assert.match(dormant, /name="robots" content="noindex"/);
    assert.doesNotMatch(dormant, /<img|rel="canonical"|application\/ld\+json/);
    const creditedFilm = output('filmes/filme-1/index.html');
    const creditedArt = JSON.parse(creditedFilm.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)![1]);
    assert.deepEqual(creditedArt.about.sameAs, ['https://www.wikidata.org/wiki/Q9003']);
    assert.deepEqual(creditedArt.creator, [{
      '@type': 'Organization', '@id': 'https://cartazes.example/id/0000025/', name: 'Estúdio Órbita',
      sameAs: ['https://www.wikidata.org/wiki/Q9002'],
    }]);
    assert.throws(() => output('design/agente-pendente/index.html'), { code: 'ENOENT' });
    const unrecorded = output('filmes/filme-14/index.html');
    assert.match(unrecorded, /name="description" content="Cartaz de Filme 14 \(2001\)\. Legenda de teste Segunda linha"/);
    assert.match(unrecorded, /autoria não identificada/);
    const sparse = JSON.parse(unrecorded.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)![1]);
    assert.equal(sparse.image.description, '</script><svg onload=x>');
    assert.equal(sparse.image.creditText, undefined);
    assert.equal(sparse.about.director, undefined);
    assert.equal(sparse.about.sameAs, undefined);
    assert.equal(sparse.about.countryOfOrigin, undefined);
    assert.deepEqual(artwork.about.countryOfOrigin, [{ '@type': 'Country', name: 'Brasil' }]);
    assert.match(film, /href="\/colecoes\/ordem-curada\/"[^>]*>Ordem curada/);
    const collectionListing = output('colecoes/index.html');
    assert.match(collectionListing, /href="\/colecoes\/ordem-curada\/"/);
    assert.doesNotMatch(collectionListing, /href="\/colecoes\/(?:sem-cartazes|cartazes-indisponiveis|retirada)\/"/);
    const collection = output('colecoes/ordem-curada/index.html');
    assert.match(collection, /name="description" content="Um texto curto."/);
    assert.match(collection, /rel="canonical" href="https:\/\/cartazes\.example\/colecoes\/ordem-curada\/"/);
    assert.match(collection, /href="\/id\/0000020\/"[^>]*>Link permanente/);
    assert.match(collection, /filme-14[\s\S]*filme-13/);
    assert.doesNotMatch(collection, /filme-15/);
    assert.match(collection, /Seleção da curadoria do Acervo/);
    assert.doesNotMatch(collection, /\bGiu\b/i);
    const metadata = JSON.parse(collection.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)![1]);
    assert.equal(metadata['@type'], 'CollectionPage');
    assert.equal(metadata.author, undefined);
    assert.equal(metadata.creator, undefined);
    assert.doesNotMatch(JSON.stringify(metadata), /\b(?:Giu|Person)\b/i);
    for (const slug of ['sem-cartazes', 'cartazes-indisponiveis']) {
      const empty = output(`colecoes/${slug}/index.html`);
      assert.match(empty, /Nenhum Cartaz publicado nesta Coleção/);
      assert.match(empty, /name="robots" content="noindex"/);
      assert.doesNotMatch(empty, /rel="canonical"/);
    }
    const sitemap = output('sitemap.xml');
    assert.match(sitemap, /<loc>https:\/\/cartazes\.example\/pagina\/2\/<\/loc>/);
    assert.match(sitemap, /<loc>https:\/\/cartazes\.example\/filmes\/filme-14\/<\/loc>/);
    assert.match(sitemap, /<loc>https:\/\/cartazes\.example\/colecoes\/ordem-curada\/<\/loc>/);
    assert.match(sitemap, /<loc>https:\/\/cartazes\.example\/design\/estudio-orbita\/<\/loc>/);
    assert.doesNotMatch(sitemap, /perfil-retirado|agente-pendente|filme-1[56]\/<\/loc>|sem-cartazes|cartazes-indisponiveis|\/id\//);

    const changed = new DatabaseSync(archive);
    changed.exec(`CREATE TABLE launch_state (origin TEXT, launched_at TEXT);
      INSERT INTO launch_state VALUES ('https://cartazes.example', '2026-11-29');
      CREATE TABLE published_paths (path TEXT PRIMARY KEY);
      INSERT INTO published_paths VALUES ('/pagina/2/'), ('/filmes/filme-14/'), ('/id/0000014/'),
        ('/colecoes/ordem-curada/'), ('/id/0000020/');
      DELETE FROM posters WHERE id IN ('0000013', '0000014');
      INSERT INTO withdrawal_notices VALUES ('0000014', 'poster', 'filme-14', '2026-11-29');
      DELETE FROM collections WHERE slug = 'ordem-curada';
      INSERT INTO withdrawal_notices VALUES ('0000020', 'collection', 'ordem-curada', '2026-11-29');
      UPDATE films SET slug_history = '["intermediario"]' WHERE id = '0000001';
      INSERT INTO films (id, public_id, slug, slug_history, merged_into) VALUES
        ('merge-a', '0000041', 'duplicata-a', '["primeiro"]', 'merge-b'),
        ('merge-b', '0000042', 'duplicata-b', '[]', '0000001');
    `);
    const permanent = permanentLinks();
    const history = addressHistory(permanent);
    assert.equal(permanent['0000041'], undefined);
    assert.equal(history.links['0000041'], '/filmes/filme-1/');
    assert.equal(history.redirects['/filmes/duplicata-b/'], '/filmes/filme-1/');
    assert.equal(history.redirects['/filmes/primeiro/'], '/filmes/filme-1/');
    assert.equal(history.redirects['/filmes/intermediario/'], '/filmes/filme-1/');
    assert.equal(history.redirects['/filmes/filme-1/'], undefined, 'Voltar a um slug anterior não cria redirecionamento para si mesmo');
    build();
    assert.throws(() => output('pagina/2/index.html'), { code: 'ENOENT' });
    assert.match(output('filmes/filme-14/index.html'), /name="robots" content="noindex"/);
    assert.match(output('colecoes/ordem-curada/index.html'), /name="robots" content="noindex"/);
    changed.exec("INSERT INTO published_paths VALUES ('/filmes/endereco-ausente/')");
    assert.throws(build, /URLs publicadas desapareceram: \/filmes\/endereco-ausente\//);
    changed.close();

    const legacy = new DatabaseSync(archive);
    legacy.exec('DROP TABLE credits; DROP TABLE agents; UPDATE archive_metadata SET schema_version = 4');
    legacy.close();
    assert.ok(readFilms().every(entry => entry.credits.length === 0));
    assert.equal(permanentLinks()['0000025'], undefined);
  } finally {
    if (previousArchive === undefined) delete process.env.CARTAZES_ARCHIVE_SQLITE;
    else process.env.CARTAZES_ARCHIVE_SQLITE = previousArchive;
    rmSync(dir, { recursive: true, force: true });
  }
});
