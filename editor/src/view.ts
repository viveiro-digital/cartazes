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
<style>
  :root { color-scheme: light; font: 100%/1.5 system-ui, sans-serif; color: #241e1a; background: #f5f0e8; }
  *, *::before, *::after { box-sizing: border-box; }
  body { margin: 0; }
  header { background: #291f19; color: #fff8eb; }
  .bar, main { max-width: 72rem; margin-inline: auto; padding-inline: clamp(1rem, 4vw, 3rem); }
  .bar { min-height: 5rem; display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
  .brand { margin: 0; font: bold clamp(1.25rem, 3vw, 1.7rem)/1.1 Georgia, serif; }
  main { padding-block: clamp(1.5rem, 4vw, 3rem); }
  h1, h2 { font-family: Georgia, serif; line-height: 1.08; margin: 0 0 1rem; }
  h1 { font-size: clamp(2.15rem, 6vw, 3.5rem); letter-spacing: -.04em; }
  h2 { font-size: 1.8rem; letter-spacing: -.025em; }
  .meta { color: #594b41; margin: 0 0 .4rem; font-size: .9rem; }
  .editor { display: grid; gap: clamp(1rem, 3vw, 2rem); align-items: start; }
  .card { background: #fffdf8; border: 1px solid #cbbeb0; border-radius: .65rem; padding: clamp(1rem, 3vw, 2rem); min-width: 0; }
  .login { max-width: 29rem; margin-inline: auto; }
  fieldset { min-width: 0; border: 0; margin: 0 0 1.4rem; padding: 0; }
  fieldset + fieldset { border-top: 1px solid #ded4c8; padding-top: .8rem; }
  legend { font: bold 1.35rem Georgia, serif; padding: 0 .55rem 0 0; }
  .field { margin-block: .75rem; }
  label { display: block; font-weight: 650; margin-block-end: .3rem; }
  input, textarea, button { font: inherit; font-size: max(1rem, 1em); }
  input, textarea { display: block; width: 100%; min-height: 3rem; border: 1px solid #8d7b6e; border-radius: .35rem; padding: .55rem .7rem; background: white; color: inherit; }
  textarea { resize: vertical; }
  input[type=file] { padding: .5rem; }
  input::file-selector-button { font: inherit; margin-inline-end: .5rem; }
  button { min-height: 3rem; border: 1px solid transparent; border-radius: .35rem; cursor: pointer; padding: .55rem .95rem; background: #f1c14c; color: #241e1a; font-weight: 700; }
  .logout button { background: transparent; color: inherit; border-color: #a49485; }
  :focus-visible { outline: 3px solid #155582; outline-offset: 3px; }
  header :focus-visible { outline-color: #f1c14c; }
  :user-invalid, [aria-invalid=true] { border-color: #9a2520; }
  .error { color: #8e211a; font-weight: 650; }
  .hint, .error { display: block; font-size: .9rem; }
  .hint { color: #594b41; }
  .notice { padding: .7rem .85rem; border-left: .25rem solid #87631a; background: #fff0c8; margin: 0 0 1rem; }
  .posters { list-style: none; margin: 0; padding: 0; }
  .posters li { border-top: 1px solid #ded4c8; padding-block: .85rem; overflow-wrap: anywhere; }
  .posters strong { display: block; font-size: 1.05rem; }
  .badge { display: inline-block; margin-top: .35rem; background: #fae9b8; color: #48370e; border-radius: .25rem; padding: .18rem .45rem; font-size: .85rem; }
  @media (min-width: 55rem) { .editor { grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); } }
</style>
</head>
<body>
<header><div class="bar"><p class="brand">Acervo de cartazes</p>
${loggedIn ? '<form class="logout" method="post" action="/sair"><button type="submit">Sair</button></form>' : ''}
</div></header>
<main>${content}</main>
</body></html>`;
}

export function loginPage(siteKey: string, message = '') {
  return page(`<section class="card login" aria-labelledby="login-title">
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

export function editorPage(posters: PosterRow[], token: string, data: Record<string, unknown> = {},
  errors: Record<string, string[] | undefined> = {}, saved = false, message = '', directUpload = false) {
  const firstError = Object.keys(errors)[0];
  function field(name: string, label: string, attributes: string, hint = '', textarea = false) {
    const error = errors[name]?.[0];
    const description = [hint && `${name}-hint`, error && `${name}-error`].filter(Boolean).join(' ');
    const common = `id="${name}" name="${name}" ${attributes}
      ${description ? `aria-describedby="${description}"` : ''}
      ${error ? 'aria-invalid="true"' : ''} ${firstError === name ? 'autofocus' : ''}`;
    return `<div class="field"><label for="${name}">${label}</label>
      ${textarea ? `<textarea ${common}>\n${escape(data[name])}</textarea>`
        : `<input ${common} ${name === 'image_file' ? '' : `value="${escape(data[name])}"`}>`}
      ${hint ? `<small class="hint" id="${name}-hint">${hint}</small>` : ''}
      ${error ? `<span class="error" id="${name}-error">${escape(error)}</span>` : ''}
    </div>`;
  }

  const pending = posters.filter(poster => poster.editorial_status === 'published' && poster.image_status === 'pending').length;
  return page(`<p class="meta">Pré-lançamento · Última publicação: nenhuma</p>
<h1>Cartazes</h1>
${saved ? '<p class="notice" role="status" tabindex="-1" autofocus>Cartaz salvo. Aguardando publicação.</p>' : ''}
<div class="editor">
<aside class="card" aria-labelledby="list">
<h2 id="list">Cartazes salvos</h2>
<p>${pending === 1 ? '1 cartaz aguardando publicação' : `${pending} cartazes aguardando publicação`}</p>
${posters.length ? `<ul class="posters" role="list">${posters.map(poster => `<li>
<strong>${escape(poster.title)}</strong>
<span class="meta">${escape(poster.year)} · ${poster.image_kind === 'file' ? 'Arquivo enviado' : 'Link registrado'}</span><br>
<span class="badge">${poster.image_status === 'error' ? 'Erro na imagem' :
  poster.image_status === 'ready' ? 'Imagem pronta' : 'Aguardando publicação'}</span>
</li>`).join('')}</ul>` : '<p class="meta">Nenhum cartaz salvo.</p>'}
</aside>
<section class="card" aria-labelledby="new">
<h2 id="new">Novo cartaz</h2>
${message ? `<p class="notice error" tabindex="-1" autofocus>${escape(message)}</p>` : ''}
${(firstError || message) && (data.image_file instanceof File || data.upload_receipt) ? '<p class="notice">Selecione o arquivo novamente antes de salvar.</p>' : ''}
<form id="poster-form" aria-labelledby="new" action="/cartazes/${escape(token)}" method="post" enctype="multipart/form-data">
${directUpload ? '<input type="hidden" name="upload_receipt">' : ''}
<fieldset><legend>Filme</legend>
${field('title', 'Título', 'required maxlength="300"')}
${field('year', 'Ano', 'required inputmode="numeric" pattern="[0-9]{4}" maxlength="4"')}
${field('directors', 'Direção', 'required maxlength="500" rows="2"', 'Um nome por linha.', true)}
</fieldset>
<fieldset><legend>Imagem</legend>
<p class="hint">Escolha um arquivo ou cole o link da imagem.</p>
${field('image_file', 'Arquivo', 'type="file" accept=".jpg,.jpeg,.png,.tif,.tiff,.webp,image/jpeg,image/png,image/tiff,image/webp"', 'JPEG, PNG, TIFF ou WebP de até 10 MiB.')}
${field('image_source_name', 'Procedência do arquivo', 'maxlength="300"', 'Para arquivo, indique de quem ou de onde veio a imagem.')}
${field('image_source_url', 'Link da procedência (opcional)', 'type="url" maxlength="2048"')}
${field('image_url', 'Link da imagem', 'type="url" maxlength="2048"', 'Use um endereço HTTPS.')}
${field('source_name', 'Fonte do cartaz', 'required maxlength="300"', 'Nome do acervo, coleção ou outra fonte que identifica o cartaz.')}
${field('source_url', 'Link da fonte (opcional)', 'type="url" maxlength="2048"')}
</fieldset>
<fieldset><legend>Ficha pública</legend>
${field('caption', 'Legenda', 'required maxlength="1000" rows="2"', '', true)}
${field('alt_text', 'Descrição visual', 'required maxlength="1000" rows="3"', 'Descreva o que aparece no cartaz para quem usa leitor de tela.', true)}
</fieldset>
<button type="submit">Marcar para publicar</button>
${directUpload ? '<p id="upload-status" role="status"></p>' : ''}
</form>
${directUpload ? '<script src="/envio.js" defer></script>' : ''}
</section>
</div>`, true);
}
