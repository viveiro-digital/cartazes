# Homologação hospedada por lote

Roteiro único para ensaiar a `main` num ambiente Cloudflare de homologação, com dados sintéticos e as chaves oficiais de teste do Turnstile. Ele cobre o editor (login, Base de apoio, cadastro por upload e por link, design com “Outro” e nota), a Publicação pela CLI, o site publicado (galeria paginada, página do Filme, Open Graph, sitemap, `/id/`, `noindex`, `robots.txt`, cabeçalhos), a manutenção (`derivatives --all`, `backup`, `fixity`, `lookup diff`) e o tempo de CPU do editor pelo `wrangler tail`.

| Arquivo | Papel |
| --- | --- |
| `ambiente.sh` | Monta, reaproveita e desmonta os recursos do lote |
| `roteiro.sh` | Executa tudo em ordem e devolve código 1 se algum passo falhar |
| `fixtures.mjs` | Gera os Cartazes sintéticos (um JPEG com EXIF e GPS falsos, um PNG para o link e os de preenchimento) |
| `editor.mjs` | Playwright no editor, com asserções e capturas |
| `site.mjs` | Playwright e HTTP no site e no editor |
| `cli.sh` | CPB literal, Matriz, `derivatives --all`, `backup`, `fixity`, `lookup diff`, buckets e MDN HTTP Observatory |
| `lookup-16mib.mjs` | Monta uma Base sintética com exatamente 16 MiB descomprimidos para medir o PUT no limite |
| `cpu.mjs` | Resume o `wrangler tail` por rota e falha se o máximo observado superar 10 ms |
| `cpu-editor.mjs` | Mede todas as rotas no prefixo descartável `cartazes-cpu-lote*`, exige cinco amostras por cenário e aplica o limite de 10 ms |

## Ambiente

Use um checkout descartável da `main`, em uma branch, com `pnpm install --frozen-lockfile` já executado. A CLI grava e publica os exports a partir desse checkout. A montagem usa `jq`, `curl`, Git, o Node de `.node-version` e o Wrangler instalado no projeto. A conta precisa ter R2 e um subdomínio `workers.dev` ativos. Use um prefixo exclusivo por lote e um diretório privado fora do checkout.

```sh
CLOUDFLARE_API_TOKEN="$(security find-generic-password -s cartazes-cloudflare -w)" \
CLOUDFLARE_ACCOUNT_ID=<conta> HOMOLOG_DIR=<pasta privada> \
scripts/homologacao/ambiente.sh cartazes-lote2
```

O script cria ou reaproveita o D1 do editor, aplica as migrações, prepara os três buckets privados e implanta o Worker do editor. O bucket de Matrizes aceita `PUT` com `Content-Type` e `X-Amz-Checksum-Sha256` apenas da origem do editor via CORS e expira objetos em `staging/` após um dia. O token S3 fica limitado a esse bucket, e o token de administração da Cloudflare precisa poder criá-lo e revogá-lo. O Worker do site nasce na primeira Publicação pela CLI.

O script imprime `EDITOR_URL`, `SITE_URL` e `HOMOLOG_EMAIL` para o comando de execução. O e-mail sintético padrão é `<prefixo>@example.test`. Se passar `HOMOLOG_EMAIL` na montagem, use o mesmo valor no roteiro. O diretório fica com permissão `700` e guarda `cli.toml`, `editor.json`, `site.json`, os segredos com permissão `600`, `masters/` e o remoto bare `export.git`. Repetir a montagem com o mesmo diretório e checkout preserva os dados e as credenciais.

Para desmontar, use a mesma conta, diretório e checkout.

```sh
CLOUDFLARE_API_TOKEN="$(security find-generic-password -s cartazes-cloudflare -w)" \
CLOUDFLARE_ACCOUNT_ID=<conta> HOMOLOG_DIR=<pasta privada> \
scripts/homologacao/ambiente.sh --destroy cartazes-lote2
```

O comando esvazia e remove os três buckets, apaga os Workers e o D1 do prefixo, revoga o token S3 e remove o remoto Git e os arquivos locais da montagem, incluindo as cópias de Matrizes. As evidências do roteiro ficam preservadas. Para repetir o roteiro, use um lote novo ou desmonte o atual e monte com outro diretório vazio e um checkout limpo. O roteiro cadastra Macunaíma e Pixote e espera um D1 sem esses Filmes.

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

Para o ensaio dedicado, execute `cpu-editor.mjs` com `HOMOLOG_DIR` e o token no comando, conforme o cabeçalho do script. O ensaio usa uma Base de 16 MiB e uma Matriz de 40 MP. Com Access desligado, o custo conhecido do PBKDF2 em `POST /entrar` gera um aviso. Todas as outras rotas continuam sujeitas ao máximo de 10 ms. Defina `CPU_SAMPLES_PATH` para guardar a ordem e a CPU de cada amostra sem IPs nem cabeçalhos.
