/// <reference lib="dom" />

import { colorFamilies, type ColorFamily } from '@cartazes/publication';
import { hexColorFamily } from './gallery-color.ts';
import type { GalleryCard, GalleryEntry, GalleryFacetIndex, GalleryFilters } from './gallery-data.ts';
import { galleryBatchSize, galleryPageSize, galleryQuery, galleryTitle, maxGalleryColors, posterAnchor, readGalleryFilters, writeGalleryColors } from './gallery.ts';

const defaultColor = '#ffffff';

async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Falha ao carregar ${path}`);
  return response.json();
}

function loadSearch() {
  return Promise.all([import('./gallery-search.ts'), fetchJson<GalleryEntry[]>('/gallery-index.json')])
    .then(([{ createGallerySearch }, entries]) => createGallerySearch(entries));
}

function enhance(gallery: HTMLElement) {
  const form = gallery.querySelector('form')!;
  const query = form.querySelector<HTMLInputElement>('[name="q"]')!;
  const color = form.querySelector<HTMLInputElement>('[name="cor"]')!;
  const addColor = form.querySelector<HTMLButtonElement>('[data-add-color]')!;
  const colorFeedback = form.querySelector<HTMLElement>('[data-color-feedback]')!;
  const tags = form.querySelector<HTMLUListElement>('[data-selected-colors]')!;
  const tagTemplate = form.querySelector<HTMLTemplateElement>('[data-color-tag]')!;
  const families = Array.from(form.querySelectorAll<HTMLButtonElement>('[data-family]'));
  const facets = form.querySelector<HTMLDetailsElement>('[data-facets]');
  const facetControls = Array.from(facets?.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[name]') ?? []);
  const facetOptions = new Map<string, Set<string>>();
  for (const control of facetControls) {
    if (!facetOptions.has(control.name)) facetOptions.set(control.name, new Set());
    const values = control instanceof HTMLSelectElement
      ? Array.from(control.options, option => option.value) : [control.value];
    for (const value of values) if (value) facetOptions.get(control.name)!.add(value);
  }
  const list = gallery.querySelector<HTMLUListElement>('.gallery')!;
  const status = gallery.querySelector<HTMLElement>('[role="status"]')!;
  const more = gallery.querySelector<HTMLButtonElement>('[data-more]')!;
  const retry = gallery.querySelector<HTMLButtonElement>('[data-retry]')!;
  const nav = gallery.querySelector('nav');
  const fallbackEmpty = gallery.querySelector<HTMLElement>('[data-empty]');
  const template = gallery.querySelector<HTMLTemplateElement>(':scope > template')!;
  const heading = gallery.querySelector('h1')!;
  const canonical = document.querySelector<HTMLLinkElement>('link[rel=canonical]');
  const staticCanonical = canonical?.href;
  const staticCards = new Map(Array.from(list.children, card => [card.querySelector('a')!.id, card]));
  let cardRequest: Promise<{ cards: GalleryCard[]; byId: Map<string, GalleryCard> }> | undefined;
  let facetRequest: Promise<GalleryFacetIndex> | undefined;
  let searchRequest: ReturnType<typeof loadSearch> | undefined;
  let renderVersion = 0;
  let active = false;
  let results: GalleryCard[] = [];
  let shown = 0;

  const readFilters = () => readGalleryFilters(new URLSearchParams(location.search), facetOptions);

  function loadFacets() {
    facetRequest ??= fetchJson<GalleryFacetIndex>('/gallery-facets.json').catch(error => {
      facetRequest = undefined;
      throw error;
    });
    return facetRequest;
  }

  function syncFacetControls(values: GalleryFilters['facets']) {
    for (const control of facetControls) {
      const value = values?.[control.name] ?? '';
      if (control instanceof HTMLSelectElement) control.value = value;
      else control.checked = control.value === value;
    }
  }

  function syncColorControls({ colors, families: selected }: GalleryFilters) {
    const full = colors.length + selected.length >= maxGalleryColors;
    addColor.setAttribute('aria-disabled', String(full));
    for (const button of families) {
      const pressed = selected.includes(button.dataset.family as ColorFamily);
      button.setAttribute('aria-pressed', String(pressed));
      button.setAttribute('aria-disabled', String(full && !pressed));
    }

    const key = [...colors, ...selected].join(',');
    if (tags.dataset.selection === key) return;
    tags.dataset.selection = key;
    const focused = [...tags.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement);
    const options = [
      ...colors.map(value => ({ label: value, hex: value, remove: () => apply({ ...readFilters(), colors: colors.filter(hex => hex !== value) }) })),
      ...selected.map(value => ({
        label: colorFamilies[value],
        hex: undefined,
        remove: () => apply({ ...readFilters(), families: selected.filter(family => family !== value) }),
      })),
    ];
    tags.replaceChildren(...options.map(({ label, hex, remove }) => {
      const tag = tagTemplate.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
      const button = tag.querySelector('button')!;
      button.lastElementChild!.textContent = `${label} ×`;
      const family = hex && hexColorFamily(hex);
      const name = family ? `cor ${colorFamilies[family].toLowerCase()}, ${label}` : label;
      button.setAttribute('aria-label', `Remover ${name}`);
      if (hex) {
        const swatch = button.querySelector<HTMLElement>('.color-swatch')!;
        swatch.style.backgroundColor = hex;
        swatch.hidden = false;
      }
      button.addEventListener('click', remove);
      return tag;
    }));
    tags.hidden = !options.length;
    if (focused >= 0) {
      (tags.children[Math.min(focused, options.length - 1)]?.querySelector('button') ?? addColor).focus();
    }
  }

  function makeCard(entry: GalleryCard) {
    const [id, slug, title, year, caption, alt, [width, height], variants] = entry;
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
    for (const [hash, variantWidth, isAvif] of variants) {
      const path = `p/${hash}/${variantWidth}.${isAvif ? 'avif' : 'jpg'}`;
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

  async function render(preserveStaticCards = false, restorePosition = false) {
    const version = ++renderVersion;
    const filters = readFilters();
    const hasFacets = Object.keys(filters.facets ?? {}).length > 0;
    const filtered = Boolean(filters.query || filters.colors.length || filters.families.length || hasFacets);
    syncFacetControls(filters.facets);
    colorFeedback.textContent = '';
    syncColorControls(filters);
    if (canonical && staticCanonical) canonical.href = new URL(filtered ? '/' : location.pathname, staticCanonical).href;

    const page = Number(/^\/pagina\/(\d+)/.exec(location.pathname)?.[1] ?? 1);
    const title = galleryTitle(filtered ? 1 : page);
    heading.textContent = title;
    document.title = `${title} | Acervo de cartazes`;
    try {
      if (!active) status.textContent = 'Carregando a galeria…';
      cardRequest ??= fetchJson<GalleryCard[]>('/gallery-cards.json').then(cards => ({
        cards, byId: new Map(cards.map(card => [card[0], card])),
      })).catch(error => { cardRequest = undefined; throw error; });
      if (filtered) searchRequest ??= loadSearch().catch(error => { searchRequest = undefined; throw error; });
      const [{ cards, byId }, search, facetIndex] = await Promise.all([
        cardRequest, filtered ? searchRequest : undefined, hasFacets ? loadFacets() : undefined,
      ]);
      if (version !== renderVersion) return;

      const start = filtered ? 0 : (page - 1) * galleryPageSize;
      let matches = cards;
      if (search) {
        matches = [];
        for (const [id] of search(filters, facetIndex)) {
          const card = byId.get(id);
          if (card) matches.push(card);
        }
      }
      results = matches.slice(start);
      const saved = history.state?.galleryShown;
      const limit = Number.isInteger(saved) && saved >= galleryBatchSize ? saved : galleryBatchSize;
      shown = preserveStaticCards && !active && !filtered ? list.children.length : 0;
      if (!shown) list.replaceChildren();
      showThrough(limit);
      const count = matches.length;
      status.textContent = count === 0 ? 'Nenhum cartaz encontrado.'
        : count === 1 ? '1 cartaz' : `${count.toLocaleString('pt-BR')} cartazes`;
      retry.hidden = true;
      if (nav) nav.hidden = true;
      if (fallbackEmpty) fallbackEmpty.hidden = true;
      active = true;
      if (restorePosition) {
        const scroll = history.state?.galleryScroll;
        if (typeof scroll === 'number') window.scrollTo(0, scroll);
        else if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
      }
    } catch {
      if (version !== renderVersion) return;
      status.textContent = 'Não foi possível atualizar a galeria.';
      retry.hidden = false;
      if (nav) nav.hidden = false;
    }
  }

  function apply(filters: GalleryFilters) {
    const params = new URLSearchParams();
    if (filters.query) params.set('q', filters.query);
    writeGalleryColors(params, filters);
    for (const [param, slug] of Object.entries(filters.facets ?? {})) params.set(param, slug);
    const next = params.size ? `/?${galleryQuery(params)}` : '/';
    if (next !== location.pathname + location.search + location.hash) history.pushState(null, '', next);
    void render();
  }

  function append() {
    const first = showThrough(shown + galleryBatchSize);
    history.replaceState({ ...history.state, galleryShown: shown }, '');
    return first;
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    apply({ ...readFilters(), query: query.value.trim() });
  });
  function chooseColor() {
    const filters = readFilters();
    if (filters.colors.includes(color.value)) {
      colorFeedback.textContent = 'Essa cor já está selecionada.';
      return;
    }
    if (addColor.getAttribute('aria-disabled') === 'true') {
      colorFeedback.textContent = 'Remova uma cor para adicionar outra.';
      return;
    }
    apply({ ...filters, colors: [...filters.colors, color.value] });
  }
  color.addEventListener('change', chooseColor);
  addColor.addEventListener('click', chooseColor);
  for (const button of families) button.addEventListener('click', () => {
    if (button.getAttribute('aria-disabled') === 'true') {
      colorFeedback.textContent = 'Remova uma cor para adicionar outra.';
      return;
    }
    const filters = readFilters();
    const family = button.dataset.family as ColorFamily;
    const next = filters.families.includes(family)
      ? filters.families.filter(value => value !== family) : [...filters.families, family];
    apply({ ...filters, families: next });
  });
  facets?.addEventListener('toggle', () => {
    if (facets.open) void loadFacets().catch(() => {
      // Selecting a Recorte retries the request and shows the recovery control if it fails.
    });
  });
  facets?.addEventListener('change', () => {
    const data = new FormData(form);
    const values = Object.fromEntries([...facetOptions.keys()].flatMap(param => {
      const slug = data.get(param);
      return typeof slug === 'string' && slug ? [[param, slug]] : [];
    }));
    apply({ ...readFilters(), facets: values });
  });
  form.querySelector('[data-clear]')!.addEventListener('click', () => {
    query.value = '';
    color.value = defaultColor;
    apply({ query: '', colors: [], families: [] });
  });
  more.addEventListener('click', () => append()?.focus());
  list.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('a')) {
      history.replaceState({ ...history.state, galleryScroll: window.scrollY }, '');
    }
  });
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.target === more && entry.isIntersecting) && !more.hidden && document.activeElement !== more) append();
      if (entries.some(entry => entry.target === nav && entry.isIntersecting) && !cardRequest && !location.search && retry.hidden) {
        observer.unobserve(nav!);
        void render(true);
      }
    }, { rootMargin: '250px' });
    observer.observe(more);
    if (nav?.querySelector('[rel=next]')) observer.observe(nav);
  }

  retry.addEventListener('click', async () => {
    await render(true);
    if (retry.hidden) query.focus();
  });
  function restoreInputs() {
    const filters = readFilters();
    query.value = filters.query;
    color.value = filters.colors.at(-1) ?? defaultColor;
  }
  window.addEventListener('popstate', () => {
    restoreInputs();
    void render();
  });
  restoreInputs();
  if (facets && Object.keys(readFilters().facets ?? {}).length) facets.open = true;
  form.hidden = false;
  form.inert = false;
  if (location.search || history.state?.galleryShown) void render(true, true);
  else syncColorControls(readFilters());
}

const gallery = document.querySelector<HTMLElement>('cartazes-gallery');
if (gallery) enhance(gallery);
