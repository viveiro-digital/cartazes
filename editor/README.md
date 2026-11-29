# Editor local do Acervo

Use o Node indicado em `.node-version`. A partir da raiz do workspace, crie a configuração local com uma conta sintética e as chaves de teste públicas do Turnstile. O script de senha escreve somente o salt e o hash PBKDF2.

```sh
pnpm install --frozen-lockfile
umask 077
{
  printf 'EDITOR_EMAIL=giu@example.test\nEDITOR_PASSWORD_HASH='
  printf '%s' 'Cartaz Local 2026! teste' | node editor/scripts/hash-password.ts
  printf 'SESSION_SECRET='
  openssl rand -hex 32
  printf '%s\n' 'TURNSTILE_SITE_KEY=1x00000000000000000000AA'
  printf '%s\n' 'TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA'
} > editor/.dev.vars

pnpm --filter @cartazes/editor exec wrangler d1 migrations apply DB --local
pnpm --filter @cartazes/editor exec wrangler dev --local --ip localhost
```

Abra `http://localhost:8787` e entre como `giu@example.test` com a senha sintética acima. Use um arquivo JPEG, PNG, TIFF ou WebP de até 10 MiB ou um link HTTPS, por exemplo `https://example.test/cartaz.png`. Informe a fonte, a legenda e a descrição visual. **Marcar para publicar** salva o registro na fila local.

D1 e R2 persistem em `editor/.wrangler/state`. O Turnstile usa os endpoints públicos de widget e Siteverify com chaves de teste. No upload local, o formulário envia a imagem a uma URL do Worker assinada por 15 minutos e vinculada à sessão. O Worker confere os bytes iniciais e grava o arquivo intacto via binding privado. O fluxo hospedado com URL S3 pré-assinada de R2 fica pendente. O editor registra links sem acessá-los.

```sh
pnpm typecheck
node --test editor/test/editor.test.ts
pnpm test
```

## Contrato para a Publicação

O cadastro grava Filme, Cartaz principal, imagem exibida e duas Fontes em um batch D1. Consulte as migrações em `migrations/`. A fila inicial usa `posters.editorial_status = 'published'`, `reproductions.is_displayed = 1` e `reproductions.image_status = 'pending'`, com junção por `reproductions.poster_id` e `posters.film_id`.

- `posters.is_test = 1` marca os registros deste Pré-lançamento. `caption` e `alt_text` estão preenchidos nos Cartazes da fila.
- Cada entrada usa `reproductions.upload_key` (a chave `uploads/<id>` no binding privado `MASTERS`) ou `reproductions.input_url` (HTTPS a baixar pela CLI). `master` começa nulo e `derivatives` começa como `[]`.
- `films.public_id` já é único. `films.slug` começa nulo para ser gerado na primeira Publicação. `films.directors` contém uma lista em JSON na ordem informada.
- A Fonte ligada por `sources.poster_id` usa `["identification"]`. A Fonte ligada por `sources.reproduction_id` usa `["reproduction"]`. A coluna `uses` armazena JSON.

O ticket 03 ainda precisa acrescentar a interface de acesso da CLI à fila e o processamento, export e publicação.
