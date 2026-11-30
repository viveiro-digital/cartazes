import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { posterTestScript } from '../src/poster-test-client.ts';
import { lookupScript } from '../src/lookup-client.ts';
import { directUploadScript } from '../src/upload-client.ts';

// Absorve qualquer acesso ao DOM para rodar os scripts no topo da página.
function anything(): unknown {
  const target = function () {};
  return new Proxy(target, {
    get: (_, key) => key === Symbol.toPrimitive ? () => '' : key === 'value' ? '' : anything(),
    set: () => true,
    apply: () => anything(),
    construct: () => anything() as object,
  });
}

class Element {
  value = '';
  textContent = '';
  files = [];
  children: Element[] = [];
  listeners = new Map<string, (event: { preventDefault(): void }) => unknown>();
  addEventListener(type: string, listener: (event: { preventDefault(): void }) => unknown) {
    this.listeners.set(type, listener);
  }
  async trigger(type: string) {
    await this.listeners.get(type)?.({ preventDefault() {} });
  }
  dispatchEvent(event: Event) {
    this.listeners.get(event.type)?.(event);
  }
  replaceChildren(...children: Element[]) { this.children = children; }
  append(child: Element) { this.children.push(child); }
  prepend(...children: Element[]) { this.children.unshift(...children); }
  focus() {}
  setAttribute() {}
}

test('TMDB suggestions update only automatic Source values', async () => {
  const elements = {
    lookup_reference: new Element(), title: new Element(), year: new Element(), directors: new Element(),
    image_url: new Element(), image_file: new Element(), source_name: new Element(), source_url: new Element(),
  };
  const search = new Element();
  const query = new Element();
  const results = new Element();
  const status = new Element();
  const manual = new Element();
  const nodes = new Map<string, unknown>([
    ['#poster-form', { elements, querySelector: () => new Element() }],
    ['#lookup-search', search], ['#lookup-query', query], ['#lookup-results', results],
    ['#lookup-status', status], ['#lookup-manual', manual],
  ]);
  const records = [
    { title: 'Filme A', ids: { wikidata: 'Q1', tmdb: '101' } },
    { title: 'Filme B', ids: { wikidata: 'Q2', tmdb: '102' } },
    { title: 'Filme C', ids: { wikidata: 'Q3' } },
  ].map(row => ({
    ...row, title_normalized: row.title.toLowerCase(), alt_titles: [], year: 2000,
    directors: ['Ana Luz'], work_type: 'fiction', runtime_min: null, poster_suggestions: ['/sintetico.jpg'],
  }));
  runInContext(lookupScript, createContext({
    document: { querySelector: (id: string) => nodes.get(id) ?? new Element(), createElement: () => new Element() },
    fetch: async (url: string) => new Response(url.endsWith('/vinculos') ? '[null]' : JSON.stringify(records)),
    Event, TextEncoder, URLSearchParams,
  }));
  async function select(title: string) {
    query.value = title;
    await search.trigger('submit');
    await results.children[0].children[2].trigger('click');
  }

  const { image_url, source_name, source_url } = elements;
  await select('Filme A');
  assert.match(image_url.value, /\/sintetico\.jpg$/);
  assert.equal(source_name.value, 'TMDB (The Movie Database)');
  assert.equal(source_url.value, 'https://www.themoviedb.org/movie/101/images/posters');
  assert.match(status.textContent, /Fonte preenchida com o TMDB.*fonte original/);

  await select('Filme B');
  assert.equal(source_url.value, 'https://www.themoviedb.org/movie/102/images/posters');
  await select('Filme C');
  assert.equal(source_name.value, 'TMDB (The Movie Database)');
  assert.equal(source_url.value, '');
  await select('Filme A');
  image_url.value = '';
  await image_url.trigger('input');
  assert.equal(source_name.value, '');
  assert.equal(source_url.value, '');

  source_name.value = 'Acervo de teste';
  await select('Filme A');
  assert.equal(source_name.value, 'Acervo de teste');
  source_url.value = 'https://example.test/cartaz';
  await source_url.trigger('input');
  await select('Filme B');
  await manual.trigger('click');
  assert.equal(image_url.value, '');
  assert.equal(source_name.value, 'Acervo de teste');
  assert.equal(source_url.value, 'https://example.test/cartaz');
});

test('the upload and lookup scripts share one page without redeclaring globals', () => {
  // O editor hospedado carrega envio.js e busca.js como scripts clássicos na mesma página.
  const page = createContext({ document: anything() });
  runInContext(posterTestScript, page);
  runInContext(directUploadScript, page);
  assert.doesNotThrow(() => runInContext(lookupScript, page));
});

test('uma Reprodução do TMDB sugere Cartaz de teste sem desfazer a escolha manual', () => {
  const inputs = { image_url: { value: '' }, image_source_name: { value: '' }, image_source_url: { value: '' } };
  let changeImage: (event: { target: { name: string } }) => void = () => {};
  let changeFlag = () => {};
  const flag = { checked: false, addEventListener: (_event: string, listener: () => void) => { changeFlag = listener; } };
  const form = { elements: inputs, addEventListener: (_event: string, listener: typeof changeImage) => { changeImage = listener; } };
  runInContext(posterTestScript, createContext({ URL, document: { getElementById: (id: string) => id === 'poster-form' ? form : flag } }));
  assert.equal(flag.checked, false);
  inputs.image_url.value = 'https://image.tmdb.org/t/p/original/sintetico.jpg';
  changeImage({ target: { name: 'image_url' } });
  assert.equal(flag.checked, true);
  flag.checked = false;
  changeFlag();
  changeImage({ target: { name: 'image_url' } });
  assert.equal(flag.checked, false);
});
