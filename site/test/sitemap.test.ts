import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sitemapXml } from '../src/lib/sitemap.ts';

test('the sitemap uses the latest known change date on each gallery page', () => {
  const site = new URL('https://cartazes.example');
  const films = Array.from({ length: 14 }, (_, index) => ({
    slug: `filme-${index + 1}`,
    lastmod: index === 12 ? undefined : `2026-11-${String(index + 1).padStart(2, '0')}`,
  }));
  const xml = sitemapXml(films, site);
  assert.match(xml, /<loc>https:\/\/cartazes\.example\/<\/loc><lastmod>2026-11-12<\/lastmod>/);
  assert.match(xml, /<loc>https:\/\/cartazes\.example\/pagina\/2\/<\/loc><lastmod>2026-11-14<\/lastmod><\/url>/);
  assert.match(xml, /filme-1\/<\/loc><lastmod>2026-11-01<\/lastmod>/);
  assert.match(xml, /filme-13\/<\/loc><\/url>/);
  assert.match(sitemapXml([], site), /<loc>https:\/\/cartazes\.example\/<\/loc><\/url>/);
});

test('lista o Derivado principal na URL amigável do Filme e as imagens exibidas pelo designer, sem duplicatas', () => {
  const site = new URL('https://cartazes.example');
  const first = { slug: 'filme-1', poster: { path: 'p/principal/960.jpg' } };
  const additional = { slug: first.slug, poster: { path: 'p/adicional/960.jpg' } };
  const xml = sitemapXml([first], site, [], [{ slug: 'estudio', films: [first, additional, additional] }]);
  assert.match(xml, /xmlns:image="http:\/\/www.google.com\/schemas\/sitemap-image\/1.1"/);
  assert.match(xml, /filmes\/filme-1\/<\/loc><image:image><image:loc>https:\/\/cartazes.example\/p\/principal\/960.jpg<\/image:loc>/);
  const design = xml.split('\n').find(line => line.includes('/design/estudio/'));
  assert.equal(design?.match(/<image:image>/g)?.length, 2);
  assert.ok(design?.includes('/p/adicional/960.jpg'));
});
