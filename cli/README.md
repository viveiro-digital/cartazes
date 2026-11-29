# Publicação do Acervo

Instale as dependências a partir da raiz com o Node de `.node-version` e `pnpm install --frozen-lockfile`. Com `~/.local/bin` no `PATH`, instale o comando uma vez:

```sh
mkdir -p ~/.local/bin
ln -s "$(pwd)/cli/src/index.ts" ~/.local/bin/cartazes
```

Crie `~/.config/cartazes/config.toml` com permissão 600. Use `CARTAZES_CONFIG` para apontar para outro arquivo.

```toml
repo = "/caminho/absoluto/do/checkout"
editor_url = "http://localhost:8787"
site_url = "http://localhost:8788"
masters = "~/Acervo/masters"
```

Configure o mesmo segredo aleatório (32 caracteres ou mais) em `PUBLICATION_TOKEN` no Worker e em `CARTAZES_PUBLICATION_TOKEN` no ambiente da CLI. A CLI também aceita `keychain_service` no TOML para ler o item correspondente pelo Keychain do macOS, ou `token` em um TOML privado. A sessão do editor e o token da Publicação têm usos separados.

## Rodar localmente

Siga o [guia do editor](../editor/README.md) para configurar a conta, acrescentando `PUBLICATION_TOKEN` ao `editor/.dev.vars`. O editor e o site precisam apontar para o mesmo diretório de persistência do Wrangler. Use o mesmo caminho absoluto nas três chamadas abaixo e cadastre um cartaz sintético no formulário do editor.

```sh
pnpm --filter @cartazes/editor exec wrangler d1 migrations apply DB --local --persist-to /caminho/local/estado
pnpm --filter @cartazes/editor exec wrangler dev --local --port 8787 --persist-to /caminho/local/estado
```

De qualquer pasta:

```sh
cartazes status
cartazes publish --dry-run
cartazes
```

Depois do primeiro build, rode o site em outro terminal:

```sh
pnpm --filter @cartazes/site exec wrangler dev --local --port 8788 --persist-to /caminho/local/estado
```

O modo local confirma a Publicação após o build. Para validar o HTTP, sirva o resultado com o comando acima. Uma execução remota requer `editor_url` e `site_url` HTTPS e `site_wrangler_config` apontando para a configuração do Worker do site, com o nome, as rotas e o bucket do ambiente desejado. Use [site/wrangler.jsonc](../site/wrangler.jsonc) como referência para os caminhos do entrypoint e dos assets, resolvidos a partir do arquivo de configuração. O editor remoto precisa das migrações D1, do bucket privado `MASTERS`, do bucket de Derivados `DERIVATIVES` (também vinculado ao Worker do site) e do segredo `PUBLICATION_TOKEN`. Use a credencial de deploy do Wrangler no ambiente. Configure também `git_branch` com o nome da branch local e remota já existente e `git_remote` com o nome do remoto (padrão `origin`). Depois do deploy, a CLI faz commit apenas de `data/archive.sql` e `data/archive.csv` e faz push normal para essa branch. Commits locais fora do export e divergências precisam ser resolvidos antes de reenviar. Mudanças locais nos demais arquivos ficam preservadas.

## Retomada e export

- As Matrizes ficam em `<masters>/<sha256>.<ext>` no Mac e em `masters/<sha256>.<ext>` no R2 privado, com o hash em metadados do objeto. Os Derivados usam `p/<sha256-12>/<largura>.jpg`. Novas tentativas reutilizam as chaves e verificam o hash antes de aceitar um objeto existente. Erros da imagem ficam visíveis no editor. Falhas de infraestrutura deixam o trabalho na fila.
- Uma revisão da fila é confirmada após o build local ou após deploy, commit e push remotos. Se o deploy for interrompido sem confirmação, a CLI publica de novo o snapshot atual. Se a resposta já tiver sido registrada no diário local, ela retoma o Git sem repetir o deploy do mesmo snapshot. Alterações feitas durante a Publicação continuam na fila. Use um checkout e um Mac por ambiente.
- O site lê `data/archive.sqlite` e verifica `archive_metadata.schema_version`. O dump `data/archive.sql` é determinístico e tem um INSERT por registro. Recrie o banco com `sqlite3 novo.sqlite < data/archive.sql`. O CSV derivado tem uma linha por Cartaz. O export inclui apenas Cartazes publicados com imagem pronta e exclui os caminhos de upload, erros, credenciais e dados EXIF.
- `/id/<public_id>/` redireciona por meio de um mapa gerado no build. Toda resposta do Worker serve `X-Robots-Tag: noindex`, inclusive redirects, erros e Derivados. `/robots.txt` bloqueia todo o site.

## Comparar a Base de apoio

Use o gzip do [ETL](../etl/README.md) e a mesma configuração de acesso da Publicação:

```sh
cartazes lookup diff /caminho/para/lookup-ancine.json.gz
```

O relatório mostra a versão da Base e compara os campos da ANCINE pelo CPB literal de cada vínculo, inclusive em rascunhos. O título atual identifica o Filme no relatório. Os valores anteriores vêm do snapshot preservado na seleção. A comparação pode ser feita antes do upload e consulta o Acervo em modo de leitura.

## Contratos para os próximos tickets

- **04** usa `@cartazes/normalize` para a busca e o ETL. A seleção no editor continua gravando o Filme no batch de `savePoster`; `films.slug` inicia nulo e a Publicação o preenche. Use `films.metadata_origin` para a origem dos metadados e `sources.provenance` para a da fonte. Campos de origem desconhecida ficam como `unknown`. A publicação exclui conteúdo identificado como vindo da API do TMDB até haver um fluxo de autorização. Acrescente os identificadores externos permitidos à projeção explícita de `@cartazes/publication` e ao snapshot D1. Registre alterações nas tabelas novas na fila por Cartaz, caso ocorram fora do batch inicial.
- **05** amplia `prepareImage` em `cli/src/image.ts`, que recebe os bytes originais e entrega a Matriz e o JPEG com dimensões reais. `reproductions.derivatives` exporta um array de `{ path, width, height, format, bytes, sha256 }` para novas imagens. Registros anteriores preservam os quatro campos originais. Atualize a validação da rota `POST /api/publication/images/:id` e o leitor SQLite junto com os novos formatos e caminhos. A coluna `reproductions.color` já está no contrato. Ela fica intacta na atualização atual da imagem.
- **11** grava o JSON de design em `posters.design`, que já sai no SQLite/dump e CSV. O snapshot publica só os campos de `config/vocabularies.json` com valores vigentes: `manual_notes`, `other` e valores ou campos retirados do vocabulário ficam só no D1 e na lista de revisão do editor (`/notas-de-design`), e a página do Filme aplica o mesmo filtro. Salvar a tela de design preserva um valor retirado até alguém escolher outro. A publicação reexporta as edições desse campo pelo trigger de `posters`. `readFilms()` fornece o design à página do Filme.
