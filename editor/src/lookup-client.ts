
import { displayName, normalizeTitle } from '@cartazes/normalize';
import { rankLookup } from './lookup-search.ts';

// O editor serve o JS na própria origem, usando funções sem dependências de escopo.
export const lookupScript = `
{
const normalizeTitle = ${normalizeTitle.toString()};
const displayName = ${displayName.toString()};
const rankLookup = ${rankLookup.toString()};
const search = document.querySelector('#lookup-search');
const query = document.querySelector('#lookup-query');
const results = document.querySelector('#lookup-results');
const status = document.querySelector('#lookup-status');
const manual = document.querySelector('#lookup-manual');
const fields = document.querySelector('#film-fields');
const form = document.querySelector('#poster-form');
const reference = form.elements.lookup_reference;
const submit = form.querySelector('button[type=submit]');
const { title, year, directors } = form.elements;
const types = { fiction: 'Ficção', documentary: 'Documentário', animation: 'Animação' };

let dataset;
let searchId = 0;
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
  if (reference.value) {
    reference.value = '';
    title.value = year.value = directors.value = '';
  }
  year.required = directors.required = true;
  status.textContent = '';
  results.replaceChildren();
  searchId++;
  openFields();
});

async function load() {
  const response = await fetch('/base-de-apoio', { redirect: 'error' });
  if (!response.ok) throw new Error();
  const text = await response.text();
  return { text, records: JSON.parse(text), version: response.headers.get('X-Lookup-Version') };
}

query.addEventListener('input', () => {
  searchId++;
  results.replaceChildren();
  status.textContent = '';
});
search.addEventListener('submit', async event => {
  event.preventDefault();
  const id = ++searchId;
  const literal = query.value.trim();
  const key = normalizeTitle(literal);
  results.replaceChildren();
  status.textContent = '';
  if (!literal) {
    status.textContent = 'Digite um título.';
    return;
  }
  try {
    const { text, records, version } = await (dataset ??= load().catch(error => {
      dataset = undefined;
      throw error;
    }));
    if (id !== searchId) return;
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
        action.addEventListener('click', () => {
          const serialized = JSON.stringify(row);
          const start = text.indexOf(serialized);
          if (start < 1) {
            status.textContent = 'Atualize a página para selecionar este filme.';
            return;
          }
          const encoder = new TextEncoder();
          reference.value = [version, encoder.encode(text.slice(0, start)).length, encoder.encode(serialized).length].join(':');
          title.value = row.title;
          year.value = row.year ?? '';
          // O snapshot guarda os nomes da ANCINE; o Filme recebe a grafia de exibição.
          directors.value = row.directors.map(displayName).join('\\n');
          year.required = row.year !== null;
          directors.required = row.directors.length > 0;
          status.textContent = row.title + ' selecionado da ANCINE.';
          results.replaceChildren();
          openFields();
        });
      }
      const details = document.createElement('span');
      details.id = 'lookup-result-detail-' + index;
      action.setAttribute('aria-describedby', details.id);
      details.className = 'meta';
      const runtime = row.runtime_min === null ? '' : row.runtime_min.toLocaleString('pt-BR') + ' min';
      details.textContent = [row.year ?? 'Ano não registrado', types[row.work_type], runtime,
        row.directors.map(displayName).join(', ') || 'Direção não registrada', 'ANCINE'].filter(Boolean).join(' · ');
      item.append(action, details);
      return item;
    }));
    status.textContent = matches.length === 1 ? '1 resultado.' : matches.length + ' resultados.';
  } catch {
    if (id === searchId) status.textContent = 'A Base de apoio está indisponível. Use o cadastro manual ou tente novamente.';
  }
});
}
`;
