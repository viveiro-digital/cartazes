import { colorFamilies } from '@cartazes/publication';
import type { ReproductionColor } from '@cartazes/publication';
import { designFields, designGroups, designNoteLimit, designOptions, other, readDesign } from '@cartazes/publication/design';
import type { PosterRow } from './archive.ts';
import { altTitlesLimit } from './input.ts';

export function escape(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]!);
}

export function page(content: string, loggedIn = false) {
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${loggedIn ? 'Editor' : 'Entrar'} · Acervo de cartazes</title>
<meta name="theme-color" content="#fff">
<style>
  :root { color-scheme: light; font: 100%/1.5 system-ui, sans-serif; color: #000; background: #fff; }
  *, *::before, *::after { box-sizing: border-box; }
  body { margin: 0; }
  header { border-block-end: 1px solid; }
  .bar, main { max-inline-size: 68rem; margin-inline: auto; padding-inline: clamp(1rem, 4vw, 3rem); }
  .bar { display: flex; align-items: center; justify-content: space-between; gap: .75rem; padding-block: .5rem; }
  .brand { margin: 0; font-weight: 700; }
  .submitted-value { white-space: pre-wrap; overflow-wrap: anywhere; }
  main { padding-block: clamp(1.5rem, 4vw, 3rem); }
  h1, h2 { line-height: 1.2; margin: 0; text-wrap: balance; }
  h1 { font-size: clamp(1.75rem, 4vw, 2.5rem); }
  h2 { font-size: 1.25rem; }
  p { margin: 0; }
  a { color: inherit; text-underline-offset: .2em; }
  a:hover { text-decoration-thickness: 2px; }
  a, button { touch-action: manipulation; }
  .skip { position: absolute; inset-block-start: .5rem; inset-inline-start: 1rem; background: #fff; padding: .75rem; }
  .skip:not(:focus) { clip-path: inset(50%); }
  .editor { display: grid; gap: 2rem clamp(2rem, 5vw, 4rem); align-items: start; }
  .login { max-inline-size: 28rem; margin-inline: auto; }
  .publication { margin-block: .5rem 1rem; }
  .queue-link { display: inline-flex; align-items: center; min-block-size: 3rem; }
  fieldset { min-inline-size: 0; border: 0; margin: 0 0 1.5rem; padding: 0; }
  legend { padding: 0; font-size: 1.125rem; font-weight: 700; }
  .fields { display: grid; gap: 1rem; border-block-start: 1px solid; padding-block-start: .75rem; margin-block-start: .4rem; }
  .field { min-inline-size: 0; }
  .collection-edit .field, .collection-posters li { margin-block: .75rem; }
  .collection-posters { padding-inline-start: 1.5rem; overflow-wrap: anywhere; }
  .lookup { margin-block-end: 1rem; }
  .lookup-actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-block-start: .5rem; }
  .lookup-results li { margin-block: .65rem; overflow-wrap: anywhere; }
  .lookup-results img { display: block; width: 3rem; height: 4.5rem; object-fit: contain; }
  .lookup-results button:has(img) { margin: .25rem .25rem .25rem 0; }
  .tmdb-credit { margin-block: .65rem; }
  .tmdb-credit img { display: block; }
  .lookup-results .meta { display: block; }
  .lookup-results button { background: #fff; color: #000; text-align: start; }
  [hidden] { display: none !important; }
  .image-choice { display: grid; gap: .65rem; }
  .image-choice .hint { overflow-wrap: anywhere; }
  .choice-divider { font-size: .9rem; font-weight: 600; }
  .login .field { margin-block: 1rem; }
  label { display: block; font-weight: 600; margin-block-end: .25rem; }
  input, select, textarea, button { font: inherit; font-size: max(1rem, 1em); }
  input, select, textarea { display: block; inline-size: 100%; min-block-size: 3rem; border: 1px solid; border-radius: 0; padding: .65rem; background: #fff; color: #000; }
  select { text-overflow: ellipsis; }
  textarea { resize: vertical; }
  .design { margin-block-end: 1.5rem; }
  .design summary { cursor: pointer; font-weight: 700; padding-block: .75rem; }
  .design-note { margin-block-start: .5rem; }
  .design-field:has(select option:checked:not([value="${other.slug}"]), input[type=radio]:checked:not([value="${other.slug}"])) .design-note { display: none; }
  .design-presence { margin: 0; }
  .design-presence legend { font-size: 1rem; font-weight: 600; }
  .design-choices { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 8rem), 1fr)); gap: .25rem; }
  .design-choices label { display: flex; align-items: center; gap: .4rem; min-block-size: 3rem; margin: 0; cursor: pointer; font-weight: 400; }
  .design-choices input { inline-size: 1rem; min-block-size: 0; margin: 0; accent-color: #000; }
  .design-edit { max-inline-size: 36rem; }
  .design-edit h1 { overflow-wrap: anywhere; }
  .design-edit form { margin-block-start: 1.5rem; }
  .design-edit .checks:has(#erase) { grid-template-columns: 1fr; }
  .review-note { white-space: pre-wrap; }
  input[type=file] { padding: .25rem; }
  input::file-selector-button { font: inherit; min-block-size: 2.5rem; margin-inline-end: .5rem; border: 1px solid; background: #fff; color: #000; cursor: pointer; }
  button { min-block-size: 3rem; border: 1px solid #000; border-radius: 0; cursor: pointer; padding: .55rem .9rem; background: #000; color: #fff; font-weight: 700; }
  button:hover { background: #fff; color: #000; }
  button:disabled { background: #fff; color: #000; border-style: dashed; cursor: default; }
  .logout button { background: #fff; color: #000; }
  .logout button:hover { background: #000; color: #fff; }
  :focus-visible { outline: 2px solid; outline-color: #000; outline-offset: 3px; }
  [aria-invalid=true] { border-style: dashed; }
  .error { font-weight: 700; }
  .hint, .error, .meta { font-size: .9rem; }
  .hint, .error { display: block; margin-block: .35rem; }
  .notice { padding: .65rem .85rem; border-inline-start: .25rem solid; margin-block: .75rem; }
  .queue { border-block-start: 1px solid; padding-block-start: 1rem; }
  .empty { margin-block-start: .5rem; }
  .posters { list-style: none; margin: .75rem 0 0; padding: 0; }
  .posters li { border-block-start: 1px solid; padding-block: .55rem; overflow-wrap: anywhere; }
  .posters li > * { display: block; }
  .meta { font-variant-numeric: tabular-nums; }
  summary { padding-block: .6rem; cursor: pointer; }
  .checks { display: grid; grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr)); gap: 0 .75rem; margin-block: .25rem .75rem; }
  .checks label { display: flex; align-items: center; gap: .5rem; min-block-size: 2.75rem; margin: 0; font-weight: 400; }
  .checks input { inline-size: 1.25rem; block-size: 1.25rem; min-block-size: 0; margin: 0; padding: 0; flex: none; accent-color: #000; }
  @media (min-width: 36rem) {
    .film-fields { grid-template-columns: minmax(0, 1fr) 8rem; }
    .film-fields .field:nth-child(n+3) { grid-column: 1 / -1; }
  }
  @media (min-width: 52rem) {
    .editor { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
    .queue { border-block-start: 0; border-inline-start: 1px solid; padding-block-start: 0; padding-inline-start: 1.25rem; }
  }
</style>
</head>
<body>
<a class="skip" href="#conteudo">Pular para o conteúdo</a>
<header><div class="bar"><p class="brand">Acervo de cartazes</p>
${loggedIn ? '<form class="logout" method="post" action="/sair"><button type="submit">Sair</button></form>' : ''}
</div></header>
<main id="conteudo" tabindex="-1">${content}</main>
</body></html>`;
}

export function loginPage(siteKey: string, message = '') {
  return page(`<section class="login" aria-labelledby="login-title">
<h1 id="login-title">Entrar no editor</h1>
${message ? `<p class="notice error" tabindex="-1" autofocus>${escape(message)}</p>` : ''}
<form method="post" action="/entrar">
<div class="field"><label for="email">E-mail</label><input id="email" name="email" type="email" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="254" required></div>
<div class="field"><label for="password">Senha</label><input id="password" name="password" type="password" autocomplete="current-password" maxlength="256" required></div>
<div class="field cf-turnstile" data-sitekey="${escape(siteKey)}" data-size="flexible" data-language="pt-br"></div>
<button type="submit">Entrar</button>
</form>
</section>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`);
}

type FormErrors = Record<string, string[] | undefined>;

export function formField(data: Record<string, unknown>, errors: FormErrors, message: string) {
  const firstError = Object.keys(errors).find(name => errors[name]?.length);
  return function field(name: string, label: string, attributes: string, hint = '', textarea = false, choices?: { slug: string; label: string }[], radios = false) {
    const error = errors[name]?.[0];
    const description = [hint && `${name}-hint`, error && `${name}-error`].filter(Boolean).join(' ');
    const common = `id="${name}" name="${name}" ${attributes}
      ${description ? `aria-describedby="${description}"` : ''}
      ${error ? 'aria-invalid="true"' : ''} ${!message && firstError === name ? 'autofocus' : ''}`;
    if (radios && choices) {
      const selection = choices.some(choice => choice.slug === data[name]) ? data[name] : '';
      return `<fieldset class="design-presence"><legend>${label}</legend><div class="design-choices">
        ${choices.map(({ slug, label: optionLabel }, index) => `<label for="${name}-${index}">
          <input type="radio" id="${name}-${index}" name="${name}" value="${escape(slug)}"
            ${selection === slug ? 'checked' : ''}
            ${error ? `aria-invalid="true" aria-describedby="${name}-error"` : ''}
            ${!message && firstError === name && selection === slug ? 'autofocus' : ''}>
          ${escape(optionLabel)}
        </label>`).join('')}
      </div>${error ? `<span class="error" id="${name}-error">${escape(error)}</span>` : ''}</fieldset>`;
    }
    return `<div class="field"><label for="${name}">${label}</label>
      ${hint ? `<small class="hint" id="${name}-hint">${hint}</small>` : ''}
      ${choices ? `<select ${common}>${choices.map(({ slug, label }) =>
        `<option value="${escape(slug)}"${(data[name] ?? '') === slug && slug !== '' ? ' selected' : ''}>${escape(label)}</option>`).join('')}</select>`
        : textarea ? `<textarea ${common}>\n${escape(data[name])}</textarea>`
        : `<input ${common} ${name === 'image_file' ? '' : `value="${escape(data[name])}"`}>`}
      ${error ? `<span class="error" id="${name}-error">${escape(error)}</span>` : ''}
    </div>`;
  }
}

function alternateTitlesField(field: ReturnType<typeof formField>) {
  return field('alt_titles', 'Títulos alternativos', `maxlength="${altTitlesLimit}" rows="3"`, 'Um título por linha. Campo opcional.', true);
}

function designControls(field: ReturnType<typeof formField>, stored: Record<string, unknown> = {}) {
  return `<p class="hint">Todos os campos são opcionais. Use “Outro” para sugerir um valor e deixar uma nota para revisão.</p>
  ${designGroups.map(group => `<fieldset><legend>${escape(group.label)}</legend><div class="fields">
    ${group.fields.map(config => `<div class="design-field">
      ${field(config.key, escape(config.label), '', '', false, designOptions(config, stored[config.key]), !config.values)}
      <div class="design-note">${field(config.key + '_note', `Nota para “Outro” · ${escape(config.label)}`,
        `maxlength="${designNoteLimit}" rows="2"`, '', true)}</div>
    </div>`).join('')}
  </div></fieldset>`).join('')}`;
}

export function conflictDraft(fields: [string, unknown][]) {
  return `<section aria-labelledby="submitted-values"><h2 id="submitted-values">Seu envio anterior</h2>
<p>Copie para o formulário apenas as alterações que quiser aplicar à versão atual.</p>
<dl>${fields.map(([label, value]) => `<dt>${escape(label)}</dt><dd class="submitted-value">${escape(value || '—')}</dd>`).join('')}</dl>
</section>`;
}

export function designEditorPage(poster: { id: string; title: string; design: string }, token: string, data: Record<string, unknown>,
  errors: FormErrors = {}, saved = false, message = '', draft = '') {
  return page(`<div class="design-edit">
    <p><a href="/">Voltar ao editor</a> · <a href="/notas-de-design">Notas de design</a></p>
    <h1 id="edit-design">Editar design de ${escape(poster.title)}</h1>
    ${draft ? `<p role="alert" class="notice error" tabindex="-1" autofocus>${escape(message)}</p>` : message ? `<p class="notice error" tabindex="-1" autofocus>${escape(message)} Suas alterações continuam abaixo.
      <a href="/design/${escape(poster.id)}" target="_blank" rel="noopener">Abrir a versão atual em outra aba</a> e copiar a nota para lá.</p>` : ''}
    ${saved ? '<p class="notice" role="status" tabindex="-1" autofocus>Metadados de design salvos.</p>' : ''}
    ${draft}
    ${draft ? '<h2>Versão atual</h2>' : ''}
    <form action="/design/${escape(poster.id)}" method="post" aria-labelledby="edit-design">
      <input type="hidden" name="token" value="${escape(token)}">
      ${designControls(formField(data, errors, message), readDesign(poster.design))}
      ${message && !draft ? '' : '<button type="submit">Salvar metadados</button>'}
    </form>
  </div>`, true);
}

export function designNotesPage(notes: { id: string; title: string; field: string; note: string }[]) {
  return page(`<div class="design-edit">
    <p><a href="/">Voltar ao editor</a></p>
    <h1>Notas de design</h1>
    ${notes.length ? `<ul class="posters" role="list">${notes.map(note => `<li>
      <a href="/design/${escape(note.id)}">Editar design de ${escape(note.title)}</a>
      <strong>${escape(note.field)}</strong>
      <p class="review-note" dir="auto">${escape(note.note)}</p>
    </li>`).join('')}</ul>` : '<p class="empty">Nenhuma nota para revisar.</p>'}
  </div>`, true);
}

interface EditorPageModel {
  posters: PosterRow[];
  publication: { lastPublishedAt?: string; awaiting: number };
  action: string;
  target?: { mode: 'edit' | 'additional'; id: string; filmId: string; title: string };
  duplicate?: { posters: { id: string; title: string; caption: string | null }[]; key: string };
  form: Record<string, unknown>;
  errors: FormErrors;
  saved: 'draft' | 'queued' | null;
  message: string;
  existingFilm?: string;
  directUpload: boolean;
  lookupEnabled: boolean;
  testFlagEnabled?: boolean;
}

export function editorPage({ posters, publication, action, target, duplicate, form, errors, saved, message, existingFilm, directUpload, lookupEnabled, testFlagEnabled }: EditorPageModel) {
  const firstError = Object.keys(errors).find(name => errors[name]?.length);
  const editing = target?.mode === 'edit';
  const keptReceipt = directUpload && duplicate ? form.upload_receipt : '';
  const reselectFile = Boolean((firstError || message || duplicate) && !keptReceipt && (form.image_file instanceof File || form.upload_receipt));
  const field = formField(form, errors, message);

  const { awaiting, lastPublishedAt } = publication;
  const lastPublication = lastPublishedAt
    ? `<time datetime="${escape(lastPublishedAt)}">${new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Belem',
    }).format(new Date(lastPublishedAt))}</time>`
    : 'nenhuma';
  const count = new Intl.NumberFormat('pt-BR').format(awaiting);
  const feedback = saved === 'draft' ? 'Rascunho salvo. Confira os dados que faltam na lista de cartazes.'
    : 'Cartaz salvo na fila da próxima publicação.';
  function posterStatus(poster: PosterRow) {
    if (poster.withdrawn_at) return poster.awaiting ? 'Retirada aguardando Publicação' : 'Retirado';
    if (poster.year === null && !poster.has_directors) return 'Rascunho · faltam ano e direção';
    if (poster.year === null) return 'Rascunho · falta o ano';
    if (!poster.has_directors) return 'Rascunho · falta a direção';
    if (poster.editorial_status === 'in_review') return 'Rascunho';
    if (poster.image_status === 'error') return 'Erro na imagem';
    if (poster.publication_blocked) return 'Publicação bloqueada pela origem';
    return poster.image_status === 'ready' && !poster.awaiting ? 'Publicado' : 'Aguardando publicação';
  }
  return page(`<div class="editor">
<div>
${target ? `<p><a href="/">Voltar ao editor</a> · <a href="/filmes/${escape(target.filmId)}">Abrir ficha do Filme</a></p>` : ''}
<h1 id="new">${editing ? 'Editar Cartaz' : target ? 'Cadastrar Cartaz adicional' : 'Cadastrar cartaz'}</h1>
${target ? `<p>${escape(target.title)}</p>` : ''}
${target?.mode === 'additional' ? '<p class="notice">Este Filme já tem um Cartaz principal. O Cartaz adicional terá sua própria página após a Publicação.</p>' : ''}
<a class="queue-link" href="/colecoes">Coleções</a>
${saved && !firstError && !message ? `<p class="notice" role="status" tabindex="-1" autofocus>${feedback}</p>` : ''}
<div class="publication">
<p class="meta">Pré-lançamento. Última publicação: ${lastPublication}</p>
<a class="queue-link" href="#fila">${count} ${awaiting === 1 ? 'cartaz aguardando publicação' : 'cartazes aguardando publicação'}</a>
</div>
${message ? `<p class="notice error" tabindex="-1" autofocus>${escape(message)}${existingFilm
  ? ` <a href="/filmes/${escape(existingFilm)}">Abrir a ficha existente</a>.` : ''}</p>` : ''}
${lookupEnabled ? `<div class="lookup">
<form id="lookup-search" role="search" hidden>
<label for="lookup-query">Buscar filme na Base de apoio</label>
<input id="lookup-query" type="search" maxlength="300" autocomplete="off">
<div class="lookup-actions"><button type="submit">Buscar</button>
<button type="button" id="lookup-manual">Não encontrei</button></div>
</form>
<p id="lookup-status" role="status">${form.lookup_reference ? 'Filme selecionado da Base de apoio.' : ''}</p>
<p id="lookup-warning" role="status"></p>
<ol id="lookup-results" class="lookup-results"></ol>
<div id="tmdb-credit" class="tmdb-credit meta" hidden>
  <a href="https://www.themoviedb.org/"><img src="/tmdb.svg" alt="The Movie Database (TMDB)" width="77" height="10" loading="lazy"></a>
  <p lang="en">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
</div>
</div>` : ''}
<form id="poster-form" aria-labelledby="new" action="${escape(action)}" method="post" enctype="multipart/form-data" autocomplete="off">
${directUpload ? `<input type="hidden" name="upload_receipt" value="${escape(keptReceipt)}">` : ''}
${duplicate ? `<div class="notice">
<p tabindex="-1" autofocus>Uma URL de Fonte já está cadastrada.</p>
<ul>${duplicate.posters.map(poster => `<li><a href="/cartazes/editar/${escape(poster.id)}" target="_blank" rel="noopener">${escape(poster.title)}${poster.caption ? ` · ${escape(poster.caption)}` : ''} (abre em nova aba)</a></li>`).join('')}</ul>
<div class="checks"><label><input type="checkbox" name="duplicate_confirmation" value="${escape(duplicate.key)}"> Usar a mesma URL de Fonte</label></div>
</div>` : ''}
${lookupEnabled ? `<input type="hidden" name="lookup_reference" value="${escape(form.lookup_reference)}">` : ''}
${target ? '' : `<fieldset id="film-fields"><legend>Filme</legend><div class="fields film-fields">
${field('title', 'Título do filme', 'required maxlength="300"')}
${field('year', 'Ano', `${form.lookup_reference && !form.year ? '' : 'required'} inputmode="numeric" pattern="[0-9]{4}" maxlength="4"`)}
${field('directors', 'Direção', `${form.lookup_reference && !form.directors ? '' : 'required'} maxlength="500" rows="2"`, 'Um nome por linha.', true)}
${alternateTitlesField(field)}
</div></fieldset>`}
<fieldset><legend>Imagem</legend><div class="fields">
<div class="image-choice">
<p>${editing ? 'Preencha uma opção para trocar a imagem da mesma peça. A imagem atual continua em uso até a nova ficar pronta.' : 'Preencha uma das opções abaixo.'}</p>
${keptReceipt ? '<p role="status">Arquivo enviado. Você pode confirmar a Fonte ou selecionar outro arquivo.</p>' : ''}
${lookupEnabled ? '<p class="meta">Se reconheceu o Cartaz no TMDB, procure a mesma peça na fonte original (imprensa, site oficial, distribuidora ou acervo). Uma Reprodução do TMDB exige autorização antes da Publicação.</p>' : ''}
${field('image_file', 'Arquivo da imagem', 'type="file" accept=".jpg,.jpeg,.png,.tif,.tiff,.webp,image/jpeg,image/png,image/tiff,image/webp"',
  reselectFile ? 'Selecione o arquivo novamente. Use JPEG, PNG, TIFF ou WebP de até 10&nbsp;MiB.' : 'JPEG, PNG, TIFF ou WebP de até 10&nbsp;MiB.')}
${field('image_source_name', 'Procedência do arquivo', 'maxlength="300"', 'Para arquivo, indique de quem ou de onde veio a imagem.')}
${field('image_source_url', 'Link da procedência (opcional)', 'type="url" maxlength="2048"')}
<p class="choice-divider">ou</p>
${field('image_url', 'Link da imagem', 'type="url" maxlength="2048" spellcheck="false" autocapitalize="none"', 'Use um endereço HTTPS.')}
</div>
${editing ? field('reproduction_credit', 'Crédito da nova imagem (opcional)', 'maxlength="300"',
  'O crédito da imagem atual já vem preenchido. Ao trocar a imagem, você pode editá-lo. As Famílias de cor serão recalculadas para conferência.') : ''}
${field('source_name', 'Fonte do cartaz', 'required maxlength="300"', 'Nome do acervo, coleção ou outra fonte.')}
${field('source_url', 'Link da fonte (opcional)', 'type="url" maxlength="2048"')}
</div></fieldset>
<fieldset><legend>Ficha pública</legend><div class="fields">
${field('caption', 'Legenda', 'required maxlength="1000" rows="2"', '', true)}
${field('alt_text', 'Descrição visual', 'required maxlength="1000" rows="3"', 'Descreva o que aparece no cartaz.', true)}
</div></fieldset>
${editing ? '' : `<details class="design"${designFields.some(({ key }) => form[key] || errors[key]) ? ' open' : ''}>
<summary>Metadados de design (opcional)</summary>
${designControls(field)}
</details>`}
${testFlagEnabled ? `<div class="checks"><label for="poster-test"><input type="checkbox" id="poster-test" name="is_test" value="1"${form.is_test === '1' ? ' checked' : ''}> Cartaz de teste</label></div>` : ''}
<button type="submit">${editing ? 'Salvar alterações' : 'Marcar para publicar'}</button>
${directUpload ? '<p id="upload-status" role="status"></p>' : ''}
</form>
${testFlagEnabled ? '<script src="/teste.js" defer></script>' : ''}
${directUpload ? '<script src="/envio.js" defer></script>' : ''}
${lookupEnabled ? '<script src="/busca.js" defer></script>' : ''}
</div>
<aside class="queue" aria-labelledby="fila">
<h2 id="fila" tabindex="-1">Cartazes cadastrados</h2>
<a class="queue-link" href="/notas-de-design">Notas de design</a>
${posters.length ? `<ul class="posters" role="list">${posters.map(poster => {
  const color: Partial<ReproductionColor> = JSON.parse(poster.color);
  return `<li>
<strong dir="auto">${escape(poster.title)}</strong>
<span class="meta">${poster.year ? `${escape(poster.year)} · ` : ''}${poster.image_kind === 'file' ? 'Arquivo enviado' : 'Link registrado'}</span>
<span class="meta">${posterStatus(poster)}</span>
${poster.is_test ? '<span class="meta">De teste</span>' : ''}
${poster.replacement_status === 'pending' ? '<span class="meta">Nova imagem aguardando processamento</span>' : ''}
${poster.replacement_error ? `<span class="error">Erro na nova imagem. ${escape(poster.replacement_error)}</span>` : ''}
<p>${escape(poster.caption)}</p>
<a class="meta" href="/filmes/${escape(poster.film_id)}">Abrir ficha de ${escape(poster.title)}</a>
${poster.withdrawn_at ? '' : `<a class="meta" href="/cartazes/editar/${escape(poster.id)}">Editar Cartaz ${poster.is_primary ? 'principal' : 'adicional'}</a>`}
<a class="meta" href="/creditos/${escape(poster.id)}">Créditos de ${escape(poster.title)}</a>
<a class="meta" href="/direitos/${escape(poster.id)}">Direitos e retirada de ${escape(poster.title)}</a>
<a class="meta" href="/design/${escape(poster.id)}">Editar design de ${escape(poster.title)}</a>
${poster.image_error ? `<span class="error">${escape(poster.image_error)}</span>` : ''}
<details>
<summary>${color.palette?.length && !color.design_reviewed ? 'Conferir Famílias de cor' : 'Corrigir Famílias de cor'}</summary>
<form method="post" action="/cores/${escape(poster.reproduction_id)}">
<fieldset class="checks"><legend>Famílias de cor do cartaz</legend>
${Object.entries(colorFamilies).map(([key, label]) =>
  `<label><input type="checkbox" name="color_family" value="${key}"${color.color_families?.includes(key as keyof typeof colorFamilies) ? ' checked' : ''}> ${label}</label>`).join(' ')}
</fieldset>
<button type="submit">Salvar cores</button>
</form>
</details>
</li>`; }).join('')}</ul>` : '<p class="empty">Nenhum cartaz cadastrado. Os cartazes salvos aparecem aqui.</p>'}
</aside>
</div>`, true);
}

export function filmPage(film: { id: string; title: string; alt_titles: string; year: number | null; directors: string; cpb: string | null },
  posters: { id: string; is_primary: number; is_test: number; caption: string | null; withdrawn_at: string | null }[],
  token: string, value: string, errors: FormErrors = {}, saved = false, message = '', draft = '') {
  const directors: string[] = JSON.parse(film.directors);
  return page(`<p><a href="/">Voltar ao editor</a></p>
<h1 id="film-title">${escape(film.title)}</h1>
<p>${escape(film.year ?? 'Ano não registrado')} · ${escape(directors.join(', ') || 'Direção não registrada')}</p>
${film.cpb ? `<p>CPB (ANCINE) <code>${escape(film.cpb)}</code></p>` : ''}
${posters.some(poster => poster.is_primary) ? `<p><a class="queue-link" href="/filmes/${escape(film.id)}/novo-cartaz">Cadastrar outro Cartaz</a></p>` : ''}
<ul class="posters" role="list">${posters.map(poster => `<li>
<strong>Cartaz ${poster.is_primary ? 'principal' : 'adicional'}${poster.withdrawn_at ? ' · Retirado' : ''}</strong>
${poster.is_test ? '<span class="meta">De teste</span>' : ''}
<p>${escape(poster.caption)}</p>
${poster.withdrawn_at ? '' : `<a href="/cartazes/editar/${escape(poster.id)}">Editar Cartaz</a>`}
<a href="/creditos/${escape(poster.id)}">Créditos do Cartaz</a>
</li>`).join('')}</ul>
${saved ? '<p role="status" class="notice" tabindex="-1" autofocus>Títulos alternativos salvos.</p>' : ''}
${message ? `<p role="alert" class="notice error" tabindex="-1" autofocus>${escape(message)}</p>` : ''}
${draft}
${draft ? '<h2>Versão atual</h2>' : ''}
<form action="/filmes/${escape(film.id)}" method="post" aria-labelledby="film-title">
  <input type="hidden" name="token" value="${escape(token)}">
  ${alternateTitlesField(formField({ alt_titles: value }, errors, message))}
  <button type="submit">Salvar títulos alternativos</button>
</form>`, true);

}
