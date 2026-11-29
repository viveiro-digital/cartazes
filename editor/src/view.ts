import type { PosterRow } from './archive.ts';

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
  .lookup { margin-block-end: 1rem; }
  .lookup-actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-block-start: .5rem; }
  .lookup-results li { margin-block: .65rem; overflow-wrap: anywhere; }
  .lookup-results .meta { display: block; }
  .lookup-results button { background: #fff; color: #000; text-align: start; }
  [hidden] { display: none !important; }
  .image-choice { display: grid; gap: .65rem; }
  .image-choice .hint { overflow-wrap: anywhere; }
  .choice-divider { font-size: .9rem; font-weight: 600; }
  .login .field { margin-block: 1rem; }
  label { display: block; font-weight: 600; margin-block-end: .25rem; }
  input, textarea, button { font: inherit; font-size: max(1rem, 1em); }
  input, textarea { display: block; inline-size: 100%; min-block-size: 3rem; border: 1px solid; border-radius: 0; padding: .65rem; background: #fff; color: #000; }
  textarea { resize: vertical; }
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
  @media (min-width: 36rem) {
    .film-fields { grid-template-columns: minmax(0, 1fr) 8rem; }
    .film-fields .field:last-child { grid-column: 1 / -1; }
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

interface EditorPageModel {
  posters: PosterRow[];
  publication: { lastPublishedAt?: string; awaiting: number };
  token: string;
  form: Record<string, unknown>;
  errors: Record<string, string[] | undefined>;
  saved: 'draft' | 'queued' | null;
  message: string;
  existingFilm?: string;
  directUpload: boolean;
  lookupEnabled: boolean;
}

export function editorPage({ posters, publication, token, form, errors, saved, message, existingFilm, directUpload, lookupEnabled }: EditorPageModel) {
  const firstError = Object.keys(errors).find(name => errors[name]?.length);
  const reselectFile = Boolean((firstError || message) && (form.image_file instanceof File || form.upload_receipt));
  function field(name: string, label: string, attributes: string, hint = '', textarea = false) {
    const error = errors[name]?.[0];
    const description = [hint && `${name}-hint`, error && `${name}-error`].filter(Boolean).join(' ');
    const common = `id="${name}" name="${name}" ${attributes}
      ${description ? `aria-describedby="${description}"` : ''}
      ${error ? 'aria-invalid="true"' : ''} ${!message && firstError === name ? 'autofocus' : ''}`;
    return `<div class="field"><label for="${name}">${label}</label>
      ${hint ? `<small class="hint" id="${name}-hint">${hint}</small>` : ''}
      ${textarea ? `<textarea ${common}>\n${escape(form[name])}</textarea>`
        : `<input ${common} ${name === 'image_file' ? '' : `value="${escape(form[name])}"`}>`}
      ${error ? `<span class="error" id="${name}-error">${escape(error)}</span>` : ''}
    </div>`;
  }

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
<h1 id="new">Cadastrar cartaz</h1>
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
<p id="lookup-status" role="status">${form.lookup_reference ? 'Filme selecionado da ANCINE.' : ''}</p>
<ol id="lookup-results" class="lookup-results"></ol>
</div>` : ''}
<form id="poster-form" aria-labelledby="new" action="/cartazes/${escape(token)}" method="post" enctype="multipart/form-data" autocomplete="off">
${directUpload ? '<input type="hidden" name="upload_receipt">' : ''}
${lookupEnabled ? `<input type="hidden" name="lookup_reference" value="${escape(form.lookup_reference)}">` : ''}
<fieldset id="film-fields"><legend>Filme</legend><div class="fields film-fields">
${field('title', 'Título do filme', 'required maxlength="300"')}
${field('year', 'Ano', `${form.lookup_reference && !form.year ? '' : 'required'} inputmode="numeric" pattern="[0-9]{4}" maxlength="4"`)}
${field('directors', 'Direção', `${form.lookup_reference && !form.directors ? '' : 'required'} maxlength="500" rows="2"`, 'Um nome por linha.', true)}
</div></fieldset>
<fieldset><legend>Imagem</legend><div class="fields">
<div class="image-choice">
<p>Preencha uma das opções abaixo.</p>
${field('image_file', 'Arquivo da imagem', 'type="file" accept=".jpg,.jpeg,.png,.tif,.tiff,.webp,image/jpeg,image/png,image/tiff,image/webp"',
  reselectFile ? 'Selecione o arquivo novamente. Use JPEG, PNG, TIFF ou WebP de até 10&nbsp;MiB.' : 'JPEG, PNG, TIFF ou WebP de até 10&nbsp;MiB.')}
${field('image_source_name', 'Procedência do arquivo', 'maxlength="300"', 'Para arquivo, indique de quem ou de onde veio a imagem.')}
${field('image_source_url', 'Link da procedência (opcional)', 'type="url" maxlength="2048"')}
<p class="choice-divider">ou</p>
${field('image_url', 'Link da imagem', 'type="url" maxlength="2048" spellcheck="false" autocapitalize="none"', 'Use um endereço HTTPS.')}
</div>
${field('source_name', 'Fonte do cartaz', 'required maxlength="300"', 'Nome do acervo, coleção ou outra fonte.')}
${field('source_url', 'Link da fonte (opcional)', 'type="url" maxlength="2048"')}
</div></fieldset>
<fieldset><legend>Ficha pública</legend><div class="fields">
${field('caption', 'Legenda', 'required maxlength="1000" rows="2"', '', true)}
${field('alt_text', 'Descrição visual', 'required maxlength="1000" rows="3"', 'Descreva o que aparece no cartaz.', true)}
</div></fieldset>
<button type="submit">Marcar para publicar</button>
${directUpload ? '<p id="upload-status" role="status"></p>' : ''}
</form>
${directUpload ? '<script src="/envio.js" defer></script>' : ''}
${lookupEnabled ? '<script src="/busca.js" defer></script>' : ''}
</div>
<aside class="queue" aria-labelledby="fila">
<h2 id="fila" tabindex="-1">Cartazes cadastrados</h2>
${posters.length ? `<ul class="posters" role="list">${posters.map(poster => `<li>
<strong dir="auto">${escape(poster.title)}</strong>
<span class="meta">${poster.year ? `${escape(poster.year)} · ` : ''}${poster.image_kind === 'file' ? 'Arquivo enviado' : 'Link registrado'}</span>
<span class="meta">${posterStatus(poster)}</span>
${poster.image_error ? `<span class="error">${escape(poster.image_error)}</span>` : ''}
</li>`).join('')}</ul>` : '<p class="empty">Nenhum cartaz cadastrado. Os cartazes salvos aparecem aqui.</p>'}
</aside>
</div>`, true);
}

export function filmPage(film: { title: string; year: number | null; directors: string; cpb: string | null; caption: string | null }) {
  const directors: string[] = JSON.parse(film.directors);
  return page(`<p><a href="/">Voltar ao editor</a></p>
<h1>${escape(film.title)}</h1>
<p>${escape(film.year ?? 'Ano não registrado')} · ${escape(directors.join(', ') || 'Direção não registrada')}</p>
${film.cpb ? `<p>CPB (ANCINE) <code>${escape(film.cpb)}</code></p>` : ''}
${film.caption ? `<p>${escape(film.caption)}</p>` : ''}`, true);
}
