# Homologação hospedada por lote

Roteiro único para ensaiar a `main` num ambiente Cloudflare de homologação, com dados sintéticos e as chaves oficiais de teste do Turnstile. Ele cobre o editor (login, Base de apoio, cadastro por upload e por link, design com “Outro” e nota), a Publicação pela CLI, o site publicado (galeria paginada, página do Filme, Open Graph, sitemap, `/id/`, `noindex`, `robots.txt`, cabeçalhos), a manutenção (`derivatives --all`, `backup`, `fixity`, `lookup diff`) e o tempo de CPU do editor pelo `wrangler tail`.

| Arquivo | Papel |
| --- | --- |
| `roteiro.sh` | Executa tudo em ordem e devolve código 1 se algum passo falhar |
| `fixtures.mjs` | Gera os Cartazes sintéticos (um JPEG com EXIF e GPS falsos, um PNG para o link e os de preenchimento) |
| `editor.mjs` | Playwright no editor, com asserções e capturas |
| `site.mjs` | Playwright e HTTP no site e no editor |
| `cli.sh` | CPB literal, Matriz, `derivatives --all`, `backup`, `fixity`, `lookup diff`, buckets e MDN HTTP Observatory |
| `lookup-16mib.mjs` | Monta uma Base sintética com exatamente 16 MiB descomprimidos para medir o PUT no limite |
| `cpu.mjs` | Resume o `wrangler tail` por rota, sem IPs nem cabeçalhos |

## Ambiente

Use um prefixo próprio por lote, por exemplo `cartazes-loteN`. Crie na conta do projeto:

- D1 `<prefixo>-editor`, com `wrangler d1 migrations apply DB --remote`.
- R2 `<prefixo>-masters` (privado, CORS só para a origem do editor com `PUT` e `Content-Type`, expiração de 1 dia em `staging/`), `<prefixo>-derivatives` e `<prefixo>-lookup`.
- Worker `<prefixo>-editor` com os bindings `DB`, `MASTERS`, `DERIVATIVES` e `LOOKUP`, as variáveis `TURNSTILE_SITE_KEY=1x00000000000000000000AA`, `LOOKUP_WRITE_ENV=test`, `EDITOR_EMAIL`, `R2_S3_ENDPOINT` e `R2_S3_BUCKET`, e os segredos `EDITOR_PASSWORD_HASH`, `SESSION_SECRET`, `TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA`, `PUBLICATION_TOKEN`, `LOOKUP_UPLOAD_TOKEN`, `R2_S3_ACCESS_KEY_ID` e `R2_S3_SECRET_ACCESS_KEY` (token R2 limitado ao bucket de Matrizes).
- Worker `<prefixo>-site`, criado no primeiro `cartazes` pela configuração `site.json` (ver [cli/README.md](../../cli/README.md)).

Mantenha fora do repositório uma pasta privada (`chmod 700`), indicada em `HOMOLOG_DIR`:

```
HOMOLOG_DIR/
  secrets/password, publication-token, lookup-token   (permissão 600)
  cli.toml        repo apontando para este checkout, masters = "masters",
                  git_remote para um repositório bare local de teste
  editor.json, site.json   configurações Wrangler com os nomes do prefixo
  masters/
```

O checkout é descartável: clone a `main` num diretório temporário e rode `pnpm install --frozen-lockfile`. O roteiro cadastra Macunaíma e Pixote, então espera um D1 sem esses Filmes. Para repetir, recrie o D1 e esvazie os buckets do prefixo, ou use um prefixo novo.

A imagem do cadastro por link precisa de uma URL HTTPS pública. Publique `fixtures/link.png` gerado por `fixtures.mjs` na branch de evidências do lote e use o endereço `raw.githubusercontent.com` dela.

## Execução

Use o Node de `.node-version`, `sqlite3`, `unzip` e o Chrome do sistema. Passe o token Cloudflare só no comando:

```sh
CLOUDFLARE_API_TOKEN="$(security find-generic-password -s cartazes-cloudflare -w)" \
CLOUDFLARE_ACCOUNT_ID=<conta> HOMOLOG_DIR=<pasta privada> BUCKET_PREFIX=<prefixo> \
EDITOR_WORKER=<prefixo>-editor EDITOR_URL=https://<prefixo>-editor.<subdomínio>.workers.dev \
SITE_URL=https://<prefixo>-site.<subdomínio>.workers.dev HOMOLOG_EMAIL=<e-mail sintético> \
LINK_IMAGE_URL=<URL pública de link.png> ANCINE_DIR=<pasta com os insumos da ANCINE> \
PLAYWRIGHT_CORE=<pasta do pacote playwright-core> CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
OBSERVATORY=1 bash scripts/homologacao/roteiro.sh
```

`OBSERVATORY=1` envia os hostnames do site e do editor ao MDN HTTP Observatory. As capturas, os logs e os JSON de resultado ficam em `$HOMOLOG_DIR/out`. Antes de publicar as evidências, confira que nenhum log contém token ou IP. O `tail-editor.jsonl` bruto tem IPs e não deve ser publicado: publique só `cpu-editor.log`.
