# Editor local do Acervo

Use o Node indicado em `.node-version`. A partir da raiz do workspace, crie a configuração local com uma conta sintética e as chaves de teste públicas do Turnstile. O script de senha escreve somente o salt e o hash PBKDF2.

```sh
pnpm install --frozen-lockfile
umask 077
{
  printf 'EDITOR_EMAIL=homologacao@example.test\nEDITOR_PASSWORD_HASH='
  printf '%s' 'Cartaz Local 2026! teste' | node editor/scripts/hash-password.ts
  printf 'SESSION_SECRET='
  openssl rand -hex 32
  printf '%s\n' 'TURNSTILE_SITE_KEY=1x00000000000000000000AA'
  printf '%s\n' 'TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA'
} > editor/.dev.vars

pnpm --filter @cartazes/editor exec wrangler d1 migrations apply DB --local
pnpm --filter @cartazes/editor exec wrangler dev --local --ip localhost
```

Abra `http://localhost:8787` e entre como `homologacao@example.test` com a senha sintética acima. Use um arquivo JPEG, PNG, TIFF ou WebP de até 10 MiB ou um link HTTPS, por exemplo `https://example.test/cartaz.png`. Informe a fonte, a legenda e a descrição visual. **Marcar para publicar** salva o registro na fila local.

D1 e R2 persistem em `editor/.wrangler/state`. O Turnstile usa os endpoints públicos de widget e Siteverify com chaves de teste. Com as variáveis S3 ausentes, o formulário local envia a imagem pelo Worker, que confere o tamanho e os bytes iniciais antes de gravar o arquivo intacto via binding privado. Para arquivo, informe também a procedência da imagem. O editor registra links sem acessá-los.

A migração `0003_sessions_and_login_reservations.sql` adiciona sessões revogáveis e preserva as contagens de login existentes. Aplique as migrações antes de reiniciar o editor. Cookies emitidos pela versão anterior exigem novo login.

```sh
pnpm typecheck
node --test editor/test/editor.test.ts
pnpm test
```

## Upload direto no ambiente hospedado

Configure as quatro variáveis juntas no Worker do ambiente de homologação:

| Variável | Valor |
| --- | --- |
| `R2_S3_ENDPOINT` | Endpoint HTTPS da API S3 da conta, como `https://<account-id>.r2.cloudflarestorage.com` |
| `R2_S3_BUCKET` | Nome do bucket privado ligado ao binding `MASTERS` desse mesmo ambiente |
| `R2_S3_ACCESS_KEY_ID` | Secret do Worker com a Access Key ID de um token R2 limitado ao bucket |
| `R2_S3_SECRET_ACCESS_KEY` | Secret do Worker com a Secret Access Key correspondente, com permissão de escrita de objetos |

Mantenha o acesso público do bucket desligado. Configure o CORS para a origem HTTPS exata do editor, com método `PUT` e cabeçalho `Content-Type` permitido. Configure expiração de um dia exclusivamente no prefixo `staging/` para remover objetos temporários de tentativas concluídas ou abandonadas. Consulte a documentação de [URLs pré-assinadas](https://developers.cloudflare.com/r2/api/s3/presigned-urls/), [CORS](https://developers.cloudflare.com/r2/buckets/cors/) e [ciclo de vida](https://developers.cloudflare.com/r2/buckets/object-lifecycles/).

Ao enviar um arquivo, o navegador solicita uma nova autorização e envia os bytes por `PUT` direto ao endpoint R2. A URL e o comprovante duram 15 minutos. Uma falha no envio mantém o arquivo selecionado e os campos preenchidos para a próxima tentativa. O caminho por link usa o formulário normal, com validade vinculada à sessão, sem solicitar autorização de upload.

O Worker confere o tamanho real (1 byte a 10 MiB) via binding e lê a versão do objeto correspondente ao ETag conferido. Se os bytes iniciais forem de JPEG, PNG, TIFF ou WebP, grava uma cópia intacta separada em `uploads/` antes do batch D1. A URL assinada só aponta para o objeto temporário. O limite é aplicado antes de aceitar o Cartaz e pode haver um objeto temporário maior no bucket até a limpeza por ciclo de vida. As checagens de imagem desta etapa usam assinatura binária, conforme a spec. A CLI faz a leitura da imagem completa ao gerar os derivados.

Após um erro recuperável de R2 ou D1, o Worker consulta a Reprodução antes de remover a cópia final. Uma interrupção brusca ou falha nessa consulta pode deixar objetos sem referência em `uploads/`. Para reconciliar, pause as escritas do editor e da Publicação, liste apenas os objetos sob `uploads/` e compare com todas as chaves `reproductions.upload_key` do D1 primário. Revise as diferenças antes de excluir objetos. A expiração automática se aplica apenas a `staging/`.

Para homologar após configurar os bindings, credenciais e CORS, use uma imagem sintética no navegador, confirme o `PUT` no endpoint S3 e depois o POST de metadados ao Worker nas ferramentas de rede. Confirme no D1 que a fila usa `upload_key` com prefixo `uploads/` e que os bytes do objeto são os mesmos da imagem enviada. Repita por link e confira que esse caminho não emite `PUT`.

## Contrato para a Publicação

O cadastro grava Filme, Cartaz principal, imagem exibida e duas Fontes em um batch D1. Consulte as migrações em `migrations/`. A fila inicial usa `posters.editorial_status = 'published'`, `reproductions.is_displayed = 1` e `reproductions.image_status = 'pending'`, com junção por `reproductions.poster_id` e `posters.film_id`.

- `posters.is_test = 1` marca os registros deste Pré-lançamento. `caption` e `alt_text` estão preenchidos nos Cartazes da fila.
- Cada entrada usa `reproductions.upload_key` (a chave `uploads/<id>` no binding privado `MASTERS`) ou `reproductions.input_url` (HTTPS a baixar pela CLI). `master` começa nulo e `derivatives` começa como `[]`.
- `films.public_id` já é único. `films.slug` começa nulo para ser gerado na primeira Publicação. `films.directors` contém uma lista em JSON na ordem informada.
- A Fonte ligada por `sources.poster_id` usa `["identification"]`. A Fonte ligada por `sources.reproduction_id` usa `["reproduction"]` e registra o nome e o link opcional da procedência do arquivo, ou o URL da imagem no cadastro por link. A coluna `uses` armazena JSON.

O ticket 03 ainda precisa acrescentar a interface de acesso da CLI à fila e o processamento, export e publicação.
