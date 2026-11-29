import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sitemapXml } from '../src/lib/sitemap.ts';

test('the sitemap gives lastmod only where every listed film has a change date', () => {
  const site = new URL('https://cartazes.example');
  const films = Array.from({ length: 13 }, (_, index) => ({
    slug: `filme-${index + 1}`,
    lastmod: index === 12 ? undefined : `2026-11-${String(index + 1).padStart(2, '0')}`,
  }));
  const xml = sitemapXml(films, site);
  assert.match(xml, /<loc>https:\/\/cartazes\.example\/<\/loc><lastmod>2026-11-12<\/lastmod>/);
  assert.match(xml, /<loc>https:\/\/cartazes\.example\/pagina\/2\/<\/loc><\/url>/);
  assert.match(xml, /filme-1\/<\/loc><lastmod>2026-11-01<\/lastmod>/);
  assert.match(xml, /filme-13\/<\/loc><\/url>/);
  assert.match(sitemapXml([], site), /<loc>https:\/\/cartazes\.example\/<\/loc><\/url>/);
});
