import { cacheAge, tmdbImageOrigin, tmdbOriginal } from '@cartazes/lookup';

import { displayName, normalizeTitle } from '@cartazes/normalize';
import { rankLookup } from './lookup-search.ts';

// O editor serve o JS na própria origem, usando funções sem dependências de escopo.
export const lookupScript = `
{
const cacheAge = ${cacheAge.toString()};
const normalizeTitle = ${normalizeTitle.toString()};
const displayName = ${displayName.toString()};
const rankLookup = ${rankLookup.toString()};
const search = document.querySelector('#lookup-search');
const query = document.querySelector('#lookup-query');
const results = document.querySelector('#lookup-results');
const status = document.querySelector('#lookup-status');
const attribution = document.querySelector('#tmdb-credit');
const warning = document.querySelector('#lookup-warning');
const manual = document.querySelector('#lookup-manual');
const fields = document.querySelector('#film-fields');
const form = document.querySelector('#poster-form');
const reference = form.elements.lookup_reference;
const submit = form.querySelector('button[type=submit]');
const { title, year, directors, image_url, source_name, source_url } = form.elements;
const types = { fiction: 'Ficção', documentary: 'Documentário', animation: 'Animação' };
const imageStatus = ' Link do TMDB preenchido.';

let dataset;
let searchId = 0;
let selectedImage;
const automaticSource = new Map();
for (const field of [source_name, source_url]) {
  field.addEventListener('input', () => automaticSource.delete(field));
}
function fillSource(field, value) {
  if (field.value || !value) return;
  field.value = value;
  automaticSource.set(field, value);
}
function clearSelectedImage() {
  if (image_url.value === selectedImage) image_url.value = '';
  selectedImage = undefined;
  for (const [field, value] of automaticSource) {
    if (field.value === value) field.value = '';
  }
  automaticSource.clear();
}
image_url.addEventListener('input', () => {
  if (selectedImage && image_url.value !== selectedImage) {
    clearSelectedImage();
    status.textContent = status.textContent.split(imageStatus)[0];
  }
});
fields.hidden = submit.disabled = !title.value;
search.hidden = false;
function updateSubmitLabel() {
  submit.textContent = reference.value && (!year.value || !directors.value.trim())
    ? 'Salvar rascunho' : 'Marcar para publicar';
}
updateSubmitLabel();
year.addEventListener('input', updateSubmitLabel);
directors.addEventListener('input', updateSubmitLabel);
function openFields() {
  fields.hidden = false;
  submit.disabled = false;
  updateSubmitLabel();
  title.focus();
}
manual.addEventListener('click', () => {
  clearSelectedImage();
  if (reference.value) {
    reference.value = '';
    title.value = year.value = directors.value = '';
  }
  year.required = directors.required = true;
  status.textContent = '';
  results.replaceChildren();
  attribution.hidden = true;
  searchId++;
  openFields();
});

async function load() {
  const response = await fetch('/base-de-apoio', { redirect: 'error' });
  if (response.status === 410) throw new Error('expired');
  if (!response.ok) throw new Error();
  const fetched = response.headers.get('X-Lookup-TMDB-Fetched-At');
  const version = (fetched ? 'tmdb:' : '') + response.headers.get('X-Lookup-Version');
  const text = await response.text();
  return { text, records: JSON.parse(text), version, fetched };
}

query.addEventListener('input', () => {
  searchId++;
  results.replaceChildren();
  attribution.hidden = true;
  status.textContent = '';
});
search.addEventListener('submit', async event => {
  event.preventDefault();
  const id = ++searchId;
  const literal = query.value.trim();
  const key = normalizeTitle(literal);
  results.replaceChildren();
  attribution.hidden = true;
  status.textContent = '';
  warning.textContent = '';
  if (!literal) {
    status.textContent = 'Digite um título.';
    return;
  }
  try {
    const { text, records, version, fetched } = await (dataset ??= load().catch(error => {
      dataset = undefined;
      throw error;
    }));
    if (id !== searchId) return;
    const age = fetched && cacheAge(fetched);
    if (age === 'expired') {
      dataset = undefined;
      throw new Error('expired');
    }
    warning.textContent = age === 'renew' ? 'As sugestões do TMDB têm mais de cinco meses. Renove a Base de apoio.' : '';
    const matches = rankLookup(records, key, literal);
    if (!matches.length) {
      status.textContent = 'Nenhum filme encontrado. Use o cadastro manual.';
      return;
    }
    const identities = matches.map(({ ids, title, title_normalized, year }) => ({ ids, title, title_normalized, year }));
    const response = await fetch('/base-de-apoio/vinculos', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(identities),
      redirect: 'error',
    });
    if (!response.ok) throw new Error();
    const existing = await response.json();
    if (id !== searchId) return;
    results.replaceChildren(...matches.map((row, index) => {
      const item = document.createElement('li');
      const action = document.createElement(existing[index] ? 'a' : 'button');
      action.textContent = row.title;
      if (existing[index]) {
        action.href = '/filmes/' + encodeURIComponent(existing[index]);
        action.textContent += ' — já no acervo';
      } else {
        action.type = 'button';
        function select(path) {
          if (fetched && cacheAge(fetched) === 'expired') {
            dataset = undefined;
            results.replaceChildren();
            attribution.hidden = true;
            status.textContent = 'A Base de apoio venceu. Use o cadastro manual ou busque após a atualização.';
            query.focus();
            return;
          }
          if (path && (form.elements.image_file.files.length || form.elements.upload_receipt?.value)) {
            status.textContent = 'Remova o arquivo selecionado para usar uma sugestão do TMDB.';
            return;
          }
          if (path && form.elements.image_url.value && form.elements.image_url.value !== selectedImage &&
              form.elements.image_url.value !== '${tmdbOriginal}' + path) {
            status.textContent = 'Limpe o link da imagem para usar uma sugestão do TMDB.';
            return;
          }
          const serialized = JSON.stringify(row);
          const start = text.indexOf(serialized);
          if (start < 1) {
            status.textContent = 'Atualize a página para selecionar este filme.';
            return;
          }
          clearSelectedImage();
          if (path) {
            fillSource(source_name, 'TMDB (The Movie Database)');
            fillSource(source_url, row.ids.tmdb ? 'https://www.themoviedb.org/movie/' + row.ids.tmdb + '/images/posters' : '');
            selectedImage = '${tmdbOriginal}' + path;
            form.elements.image_url.value = selectedImage;
            form.elements.image_url.dispatchEvent(new Event('change', { bubbles: true }));
          }
          const encoder = new TextEncoder();
          reference.value = [version, encoder.encode(text.slice(0, start)).length, encoder.encode(serialized).length].join(':');
          title.value = row.title;
          year.value = row.year ?? '';
          // O snapshot preserva os nomes da fonte.
          directors.value = (row.ids.ancine ? row.directors.map(displayName) : row.directors).join('\\n');
          year.required = row.year !== null;
          directors.required = row.directors.length > 0;
          status.textContent = row.title + ' selecionado.' + (path
            ? imageStatus + (automaticSource.size ? ' Fonte preenchida com o TMDB como alternativa.' : '') +
              ' Se encontrar a fonte original, use-a.'
            : '');
          results.replaceChildren();
          attribution.hidden = true;
          openFields();
          if (path) form.elements.image_url.focus();
        }
        action.addEventListener('click', () => select());
        for (const [suggestion, path] of row.poster_suggestions.entries()) {
          const choice = document.createElement('button');
          choice.type = 'button';
          choice.setAttribute('aria-label', 'Usar sugestão ' + (suggestion + 1) + ' do TMDB para ' + row.title);
          const image = document.createElement('img');
          image.src = '${tmdbImageOrigin}/t/p/w92' + path;
          image.alt = '';
          image.loading = 'lazy';
          image.referrerPolicy = 'no-referrer';
          image.addEventListener('error', () => {
            image.hidden = true;
            choice.textContent = 'Usar sugestão ' + (suggestion + 1) + ' do TMDB';
          });
          choice.prepend(image);
          choice.addEventListener('click', () => select(path));
          item.append(choice);
        }
      }
      const details = document.createElement('span');
      details.id = 'lookup-result-detail-' + index;
      action.setAttribute('aria-describedby', details.id);
      details.className = 'meta';
      const runtime = row.runtime_min === null ? '' : row.runtime_min.toLocaleString('pt-BR') + ' min';
      details.textContent = [row.year ?? 'Ano não registrado', types[row.work_type], runtime,
        (row.ids.ancine ? row.directors.map(displayName) : row.directors).join(', ') || 'Direção não registrada',
        [row.ids.ancine && 'ANCINE', row.ids.wikidata && 'Wikidata'].filter(Boolean).join(' + ')].filter(Boolean).join(' · ');
      item.prepend(action, details);
      const external = document.createElement('div');
      external.className = 'lookup-actions';
      for (const [name, domain] of [['Cinemateca (BCC)', 'bcc.org.br'], ['IMP Awards', 'impawards.com'], ['Posteritati', 'posteritati.com']]) {
        const link = document.createElement('a');
        link.textContent = 'Procurar em ' + name;
        link.href = 'https://www.google.com/search?' + new URLSearchParams({ q: 'site:' + domain + ' ' + row.title });
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        external.append(link);
      }
      item.append(external);
      return item;
    }));
    status.textContent = matches.length === 1 ? '1 resultado.' : matches.length + ' resultados.';
    attribution.hidden = !matches.some((row, index) => !existing[index] && row.poster_suggestions.length);
    if (!attribution.hidden) {
      status.textContent += ' Sugestões do TMDB. Procure a mesma peça na fonte original primeiro.';
    }
  } catch (error) {
    if (id === searchId) status.textContent = error.message === 'expired'
      ? 'A Base de apoio venceu. Use o cadastro manual ou busque após a atualização.'
      : 'A Base de apoio está indisponível. Use o cadastro manual ou tente novamente.';
  }
});
}
`;
