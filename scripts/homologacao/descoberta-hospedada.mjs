// Descoberta em buscadores no ambiente do lote (25 e o JSON-LD Dataset do 18), só por HTTP.
// Uso: SITE_URL=… OUT=… ARCHIVE_SQLITE=<export publicado> [ARCHIVE_ANTES=<export antes da Retirada>]
//      [SCHEMA_VALIDATOR=1] node descoberta-hospedada.mjs
// SCHEMA_VALIDATOR=1 envia o HTML sintético das quatro páginas-tipo ao validador do schema.org.
// Imprime as quatro URLs das páginas-tipo em OUT/paginas-tipo.txt para o Lighthouse.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const { SITE_URL, OUT, ARCHIVE_SQLITE, ARCHIVE_ANTES, SCHEMA_VALIDATOR } = process.env;
assert.ok(SITE_URL && OUT && ARCHIVE_SQLITE, 'Defina SITE_URL, OUT e ARCHIVE_SQLITE.');
await mkdir(OUT, { recursive: true });
const at = path => new URL(path, SITE_URL).href;
let failed = false;
const report = [];
const check = async (name, fn) => {
  try {
    const detail = await fn();
    console.log(`ok   ${name}${detail ? ' · ' + detail : ''}`);
    report.push({ name, ok: true, detail });
  } catch (error) {
    failed = true;
    console.log(`FAIL ${name} · ${error.message}`);
    report.push({ name, ok: false, detail: error.message });
  }
};
const text = async url => {
  const response = await fetch(url, { redirect: 'manual' });
  assert.equal(response.status, 200, `${url} HTTP ${response.status}`);
  return response.text();
};
// Uma passada só: &amp;lt; vira &lt;, sem ser decodificado de novo.
const entities = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>' };
const decode = value => value.replace(/&(?:amp|quot|#39|lt|gt);/g, entity => entities[entity]);
const pick = (html, pattern) => { const match = pattern.exec(html); return match ? decode(match[1]) : null; };
const jsonLd = html => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(match => JSON.parse(match[1]));
const walk = function* (node) {
  if (Array.isArray(node)) for (const item of node) yield* walk(item);
  else if (node && typeof node === 'object') { yield node; for (const value of Object.values(node)) yield* walk(value); }
};

const sitemap = await text(at('/sitemap.xml'));
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => decode(match[1]));
const images = [...sitemap.matchAll(/<image:loc>([^<]+)<\/image:loc>/g)].map(match => decode(match[1]));
const pages = new Map();
for (const loc of locs) {
  const path = new URL(loc).pathname;
  const html = await text(at(path));
  pages.set(path, { loc, html, title: pick(html, /<title>([^<]*)<\/title>/), description: pick(html, /<meta name="description" content="([^"]*)"/),
    h1: (html.match(/<h1[\s>]/g) ?? []).length, canonical: pick(html, /<link rel="canonical" href="([^"]+)"/), data: jsonLd(html) });
}
const typePages = {
  galeria: '/',
  filme: [...pages.keys()].find(path => /^\/filmes\/[^/]+\/$/.test(path) && pages.get(path).data.some(item => item.about?.sameAs)) ??
    [...pages.keys()].find(path => /^\/filmes\/[^/]+\/$/.test(path)),
  designer: [...pages.keys()].find(path => path.startsWith('/design/')),
  colecao: [...pages.keys()].find(path => /^\/colecoes\/[^/]+\/$/.test(path)),
};

await check('títulos e descrições únicos, um h1 e canonical', async () => {
  const seen = { title: new Map(), description: new Map() };
  for (const [path, page] of pages) {
    assert.ok(page.title && page.description, `${path} sem título ou descrição`);
    for (const key of ['title', 'description']) {
      assert.ok(!seen[key].has(page[key]), `${key} repetido em ${path} e ${seen[key].get(page[key])}`);
      seen[key].set(page[key], path);
    }
    assert.equal(page.h1, 1, `${path} com ${page.h1} h1`);
    assert.equal(page.canonical, page.loc, `${path} canonical ${page.canonical}`);
  }
  for (const [name, path] of Object.entries(typePages)) assert.ok(path, `Sem página-tipo ${name} no sitemap`);
  return `${pages.size} páginas do sitemap`;
});

await check('sitemap de imagens sem retirados', async () => {
  assert.ok(images.length, 'sitemap sem image:loc');
  const db = new DatabaseSync(ARCHIVE_SQLITE, { readOnly: true });
  const notices = db.prepare("SELECT kind, slug FROM withdrawal_notices WHERE kind = 'poster'").all();
  db.close();
  for (const { slug } of notices) assert.ok(!locs.some(loc => loc.includes(`/filmes/${slug}/`)), `retirado ${slug} no sitemap`);
  let withdrawnImages = 0;
  if (ARCHIVE_ANTES) {
    const before = new DatabaseSync(ARCHIVE_ANTES, { readOnly: true });
    const now = new DatabaseSync(ARCHIVE_SQLITE, { readOnly: true });
    const id = 'coalesce(p.public_id, f.public_id)';
    const current = new Set(now.prepare(`SELECT ${id} AS public_id FROM posters p JOIN films f ON f.id = p.film_id`).all().map(row => row.public_id));
    for (const row of before.prepare(`SELECT ${id} AS public_id, r.derivatives FROM posters p JOIN films f ON f.id = p.film_id
      JOIN reproductions r ON r.poster_id = p.id`).all()) {
      if (current.has(row.public_id)) continue;
      for (const { path } of JSON.parse(row.derivatives)) {
        withdrawnImages++;
        assert.ok(!images.some(image => image.endsWith(path)), `Derivado retirado ${path} no sitemap`);
      }
    }
    before.close();
    now.close();
  }
  for (const image of images.slice(0, 5)) assert.equal((await fetch(image, { method: 'HEAD' })).status, 200, image);
  return `${images.length} imagens; ${notices.length} aviso(s) de retirada fora; ${withdrawnImages} Derivados retirados ausentes`;
});

await check('JSON-LD sem licença inventada e com sameAs quando há vínculo', async () => {
  let withSameAs = 0;
  let objects = 0;
  let credited = 0;
  for (const [path, page] of pages) {
    for (const node of walk(page.data)) {
      if (node['@type'] === 'ImageObject') {
        objects++;
        // O Google pede crédito, autoria, copyright ou licença; sem dado registrado, o campo fica de fora.
        if (node.creditText || node.copyrightNotice) credited++;
        assert.equal(node.license, undefined, `${path} com license sem licença documentada nos dados sintéticos`);
        assert.equal(node.acquireLicensePage, undefined, `${path} com acquireLicensePage`);
      }
      if (node.sameAs) {
        withSameAs++;
        for (const url of [node.sameAs].flat()) assert.match(url, /^https:\/\/(www\.wikidata\.org\/(entity|wiki)|www\.themoviedb\.org)\//, url);
      }
    }
  }
  const db = new DatabaseSync(ARCHIVE_SQLITE, { readOnly: true });
  const linked = db.prepare("SELECT count(DISTINCT film_id) AS n FROM external_ids WHERE source IN ('wikidata', 'tmdb')").get().n;
  db.close();
  if (linked) assert.ok(withSameAs, 'Há Filmes com Wikidata ou TMDB e nenhum sameAs no site.');
  return `${objects} ImageObject (${credited} com crédito ou copyright, nenhum com license); ${withSameAs} nó(s) com sameAs; ${linked} Filme(s) com vínculo externo`;
});

await check('Sobre: atribuição do TMDB e Dataset', async () => {
  const html = await text(at('/sobre/'));
  assert.ok(html.includes('This product uses the TMDB API but is not endorsed or certified by TMDB.'), 'sem a frase de atribuição');
  assert.match(html, /<img[^>]+alt="The Movie Database \(TMDB\)"/);
  const dataset = jsonLd(html).flatMap(item => [...walk(item)]).find(node => node['@type'] === 'Dataset');
  const enabled = JSON.parse(await readFile(new URL('../../config/site.json', import.meta.url), 'utf8')).dataset.enabled;
  if (!enabled) {
    assert.equal(dataset, undefined, 'Dataset no JSON-LD antes da release');
    return 'atribuição visível; Dataset desligado até a release (config/site.json), sem JSON-LD';
  }
  assert.ok(dataset?.license && dataset.url && dataset.name, 'Dataset sem license, url ou name');
  return `atribuição visível; ${dataset.name} · ${dataset.license}`;
});

// O validador do schema.org devolve um captcha do Google para clientes automatizados. Nesse caso, a conferência
// usa o vocabulário oficial: cada @type é uma classe e cada propriedade aceita o tipo (ou um supertipo) no domínio.
let vocabulary;
async function vocabularyCheck(html) {
  if (!vocabulary) {
    const graph = (await (await fetch('https://schema.org/version/latest/schemaorg-current-https.jsonld')).json())['@graph'];
    const id = value => String(value['@id'] ?? value).replace(/^schema:/, '');
    const list = value => [value ?? []].flat().map(id);
    vocabulary = { classes: new Map(), properties: new Map() };
    for (const node of graph) {
      const types = [node['@type']].flat();
      if (types.includes('rdfs:Class')) vocabulary.classes.set(id(node), list(node['rdfs:subClassOf']));
      if (types.includes('rdf:Property')) vocabulary.properties.set(id(node), list(node['schema:domainIncludes']));
    }
  }
  const ancestors = type => {
    const seen = new Set([type]);
    for (const current of seen) for (const parent of vocabulary.classes.get(current) ?? []) seen.add(parent);
    return seen;
  };
  const errors = [];
  const types = new Set();
  for (const node of walk(jsonLd(html))) {
    const type = node['@type'];
    if (!type) continue;
    types.add(type);
    if (!vocabulary.classes.has(type)) { errors.push(`tipo ${type}`); continue; }
    const lineage = ancestors(type);
    for (const key of Object.keys(node).filter(key => !key.startsWith('@'))) {
      const domain = vocabulary.properties.get(key);
      if (!domain) errors.push(`${type}.${key} inexistente`);
      else if (!domain.some(item => lineage.has(item))) errors.push(`${type}.${key} fora do domínio`);
    }
  }
  return { errors, types: [...types].join(', ') };
}

if (SCHEMA_VALIDATOR === '1') {
  for (const [name, path] of Object.entries(typePages)) {
    await check(`schema.org: ${name}`, async () => {
      const html = pages.get(path).html;
      const response = await fetch('https://validator.schema.org/validate', {
        method: 'POST', body: new URLSearchParams({ html }), redirect: 'manual',
      });
      if (response.status === 200) {
        const result = JSON.parse((await response.text()).replace(/^\)\]\}'\s*/, ''));
        assert.equal(result.numErrors, 0, `${result.numErrors} erro(s)`);
        return `validator.schema.org · ${path} · ${result.numErrors} erros, ${result.numWarnings} avisos`;
      }
      const { errors, types } = await vocabularyCheck(html);
      assert.deepEqual(errors, []);
      return `vocabulário schema.org (validador respondeu HTTP ${response.status}) · ${path} · 0 erros · ${types}`;
    });
  }
}

await writeFile(join(OUT, 'paginas-tipo.txt'), Object.entries(typePages).map(([name, path]) => `${name} ${at(path)}`).join('\n') + '\n');
await writeFile(join(OUT, 'descoberta-hospedada.json'), JSON.stringify(report, null, 2) + '\n');
process.exitCode = failed ? 1 : 0;
