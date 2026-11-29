/// <reference lib="dom" />

import { createGallerySearch } from './gallery-search.ts';
import type { GalleryEntry, GalleryFilters } from './gallery-search.ts';
import { galleryBatchSize, galleryPageSize, galleryTitle, posterAnchor } from './gallery.ts';

const colorHex = /^#[0-9a-f]{6}$/i;

function enhance(gallery: HTMLElement) {
  const form = gallery.querySelector('form')!;
  const query = form.querySelector<HTMLInputElement>('[name="q"]')!;
  const color = form.querySelector<HTMLInputElement>('[name="cor"]')!;
  const useColor = form.querySelector<HTMLInputElement>('[name="usar-cor"]')!;
  const families = Array.from(form.querySelectorAll<HTMLButtonElement>('[data-family]'));
  const list = gallery.querySelector('ul')!;
  const status = gallery.querySelector<HTMLElement>('[role="status"]')!;
  const more = gallery.querySelector<HTMLButtonElement>('[data-more]')!;
  const retry = gallery.querySelector<HTMLButtonElement>('[data-retry]')!;
  const nav = gallery.querySelector('nav');
  const fallbackEmpty = gallery.querySelector<HTMLElement>('[data-empty]');
  const template = gallery.querySelector('template')!;
  const heading = gallery.querySelector('h1')!;
  const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  const staticCanonical = canonical?.href;
  const staticCards = new Map(Array.from(list.children, card => [card.querySelector('a')!.id, card]));
  let search: ReturnType<typeof createGallerySearch>;
  let results: GalleryEntry[] = [];
  let shown = 0;

  function readFilters(): GalleryFilters {
    const params = new URLSearchParams(location.search);
    const requestedColor = params.get('cor') ?? '';
    const family = families.find(button => button.dataset.family === params.get('familia'))?.dataset.family ?? '';
    return { query: (params.get('q') ?? '').trim().slice(0, 200), color: colorHex.test(requestedColor) ? requestedColor.toLowerCase() : '', family };
  }

  function makeCard(entry: GalleryEntry) {
    const [id, slug, title, year, , caption, alt, [width, height], variants] = entry;
    const anchor = posterAnchor(id);
    const existing = staticCards.get(anchor);
    if (existing) return existing;
    const card = template.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
    const link = card.querySelector('a')!;
    const label = card.querySelector<HTMLElement>('.film-title')!;
    const image = card.querySelector('img')!;
    const source = card.querySelector('source')!;
    const jpeg: string[] = [];
    const avif: string[] = [];
    let imagePath = '';
    for (const [path, variantWidth, isAvif] of variants) {
      (isAvif ? avif : jpeg).push(`/${path} ${variantWidth}w`);
      if (!isAvif) imagePath = path;
    }
    if (avif.length) source.srcset = avif.join(', ');
    else source.remove();
    image.width = width;
    image.height = height;
    image.alt = alt;
    image.srcset = jpeg.join(', ');
    image.src = `/${imagePath}`;
    link.id = anchor;
    link.href = `/filmes/${slug}/`;
    link.setAttribute('aria-labelledby', `${anchor}-titulo`);
    label.id = `${anchor}-titulo`;
    label.textContent = year ? `${title} (${year})` : title;
    card.querySelector('p')!.textContent = caption;
    return card;
  }

  function showThrough(limit: number) {
    const cards = results.slice(shown, limit).map(makeCard);
    list.append(...cards);
    shown += cards.length;
    more.hidden = shown >= results.length;
    return cards[0]?.querySelector('a');
  }

  function render(preserveStaticCards = false) {
    const filters = readFilters();
    const filtered = Boolean(filters.query || filters.color || filters.family);
    query.value = filters.query;
    color.value = filters.color || '#000000';
    useColor.checked = Boolean(filters.color);
    for (const button of families) button.setAttribute('aria-pressed', String(button.dataset.family === filters.family));
    if (canonical && staticCanonical) canonical.href = new URL(filtered ? '/' : location.pathname, staticCanonical).href;

    const page = Number(/^\/pagina\/(\d+)/.exec(location.pathname)?.[1] ?? 1);
    const title = galleryTitle(filtered ? 1 : page);
    heading.textContent = title;
    document.title = `${title} | Acervo de cartazes`;
    const start = filtered ? 0 : (page - 1) * galleryPageSize;
    results = search(filters).slice(start);
    const saved = history.state?.galleryShown;
    const limit = Number.isInteger(saved) && saved >= galleryBatchSize ? saved : galleryBatchSize;
    shown = preserveStaticCards && !filtered ? list.children.length : 0;
    if (!shown) list.replaceChildren();
    showThrough(limit);
    status.textContent = results.length === 0 ? 'Nenhum cartaz encontrado.'
      : results.length === 1 ? '1 cartaz' : `${results.length.toLocaleString('pt-BR')} cartazes`;
  }

  function apply(family = readFilters().family) {
    const params = new URLSearchParams();
    if (query.value.trim()) params.set('q', query.value.trim());
    if (useColor.checked) params.set('cor', color.value);
    if (family) params.set('familia', family);
    const next = params.size ? `/?${params}` : '/';
    if (next !== location.pathname + location.search + location.hash) history.pushState(null, '', next);
    render();
  }

  function append() {
    const first = showThrough(shown + galleryBatchSize);
    history.replaceState({ ...history.state, galleryShown: shown }, '');
    return first;
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    apply();
  });
  color.addEventListener('change', () => {
    useColor.checked = true;
    apply();
  });
  useColor.addEventListener('change', () => apply());
  for (const button of families) button.addEventListener('click', () => {
    apply(button.dataset.family === readFilters().family ? '' : button.dataset.family);
  });
  form.querySelector('[data-clear]')!.addEventListener('click', () => {
    query.value = '';
    useColor.checked = false;
    apply('');
  });
  more.addEventListener('click', () => append()?.focus());
  list.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('a')) {
      history.replaceState({ ...history.state, galleryScroll: window.scrollY }, '');
    }
  });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting) && !more.hidden && document.activeElement !== more) append();
    }, { rootMargin: '250px' }).observe(more);
  }

  async function load() {
    const wasRetry = document.activeElement === retry;
    retry.disabled = true;
    status.textContent = 'Carregando a busca…';
    try {
      const response = await fetch('/gallery-index.json');
      if (!response.ok) throw new Error('Índice indisponível');
      search = createGallerySearch(await response.json());
      render(true);
      form.hidden = false;
      retry.hidden = true;
      if (nav) nav.hidden = true;
      if (fallbackEmpty) fallbackEmpty.hidden = true;
      window.addEventListener('popstate', () => render());
      if (wasRetry) query.focus();
      // Browser Back can restore scroll before the expanded cards have been rendered.
      const scroll = history.state?.galleryScroll;
      if (typeof scroll === 'number') window.scrollTo(0, scroll);
      else if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
    } catch {
      status.textContent = 'A busca está indisponível. A galeria paginada continua disponível.';
      retry.hidden = false;
      retry.disabled = false;
    }
  }

  retry.addEventListener('click', load);
  void load();
}

const gallery = document.querySelector<HTMLElement>('cartazes-gallery');
if (gallery) enhance(gallery);
