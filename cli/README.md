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

- O R2 privado recebe os uploads e as Matrizes vindas de links. A CLI grava a Matriz no Mac em `<masters>/<sha256>.<ext>`, relê o arquivo e confere o SHA-256. Após registrar a Reprodução como pronta e concluir a rodada, a CLI remove a entrada privada somente se conferir o SHA-256 das duas cópias, no Mac e no HD. Com HD desmontado ou desatualizado, a entrada continua no R2 como segunda cópia. Uma falha mantém a entrada disponível para retomar com `cartazes publish`. Os Derivados usam `p/<sha256-do-derivado>/<largura>.<avif|jpg>` e `p/<sha256-do-derivado>/share.jpg`. O Worker também serve as URLs legadas da issue 03.
- Uma revisão da fila é confirmada após o build local ou após deploy, commit e push remotos. Se o deploy for interrompido sem confirmação, a CLI publica de novo o snapshot atual. Se a resposta já tiver sido registrada no diário local, ela retoma o Git sem repetir o deploy do mesmo snapshot. Alterações feitas durante a Publicação continuam na fila. Use um checkout e um Mac por ambiente.

## Direitos e retirada

No editor, abra **Direitos e retirada** na ficha do Cartaz. A declaração usa o vocabulário [RightsStatements.org 1.0](https://rightsstatements.org/page/1.0/), com a opção inicial CNE. O endereço público de `/sobre/` vem de `contactEmail` em `config/site.json`.

Na Publicação seguinte, o aviso ocupa o endereço do Cartaz, e a CLI remove do R2 os Derivados sem outro Cartaz que precise deles. A planilha CSV exclui o Cartaz. O SQLite e o dump operacional preservam só o identificador público, o slug e a data necessários para servir o aviso. O motivo fica no D1 privado.

Para solicitar a exclusão da Matriz, marque o pedido e a confirmação no editor. O pedido pode ser cancelado até a Publicação que o confirmar. Monte o HD externo e configure `external_masters` e `external_volume_uuid` conforme a rotina de backup abaixo. Mantenha as cópias de uploads sob `uploads/` ao lado de `masters/`, seguindo as chaves do R2. A exclusão cobre o Mac, o HD e qualquer entrada ainda presente no R2. Se o HD estiver indisponível, a CLI confirma a Publicação e mantém pendente apenas a exclusão da Matriz. Monte o HD e rode `cartazes publish` novamente. O editor mostra a data da Retirada publicada e, depois da limpeza, a data da exclusão da Matriz. Confira separadamente outras cópias que a operação mantém fora desses caminhos, incluindo snapshots e backups antigos, antes de confirmar o atendimento.

A migração registra os objetos dos manifestos existentes e preserva o histórico a partir da instalação. Se a operação tiver substituído manifestos fora da CLI antes da migração, confira o histórico privado dessas URLs e vincule os objetos aos Cartazes antes de processar pedidos. Confirme a indisponibilidade dos Derivados na URL pública após cada Retirada.
- O site lê `data/archive.sqlite` e verifica `archive_metadata.schema_version`. O dump `data/archive.sql` é determinístico e tem um INSERT por registro. Recrie o banco com `sqlite3 novo.sqlite < data/archive.sql`. O CSV derivado tem uma linha por Cartaz. O export inclui apenas Cartazes publicados com imagem pronta e exclui os caminhos de upload, erros, credenciais e dados EXIF.
- `/id/<public_id>/` redireciona por meio de um mapa gerado no build. No Pré-lançamento, toda resposta do Worker serve `X-Robots-Tag: noindex`, inclusive redirects, erros e Derivados. `/robots.txt` bloqueia todo o site.

## Comparar a Base de apoio

Use o gzip do [ETL](../etl/README.md) e a mesma configuração de acesso da Publicação:

```sh
cartazes lookup diff /caminho/para/lookup-ancine.json.gz
```

O relatório mostra a versão da Base e compara os campos da ANCINE pelo CPB literal de cada vínculo, inclusive em rascunhos. O título atual identifica o Filme no relatório. Os valores anteriores vêm do snapshot preservado na seleção. A comparação pode ser feita antes do upload e consulta o Acervo em modo de leitura.

## Derivados e cores

A Publicação aceita Matrizes JPEG, PNG, TIFF e WebP de uma página, até 10 MiB e 40 megapixels. As proporções precisam caber no limite de 16.384 pixels por lado das variantes AVIF.

`cartazes derivatives --all` restaura os Derivados registrados no Acervo a partir das Matrizes locais. Cada Derivado registra em `recipe` a qualidade e as versões do sharp e da libvips. O comando recusa uma Reprodução gerada com outras versões e segue para as demais. Veja o [ADR-0005](../docs/adr/0005-derivados-nomeados-pelo-hash-do-conteudo.md). O sharp fica fixado em versão exata no `package.json`. O comando valida o hash das Matrizes e confere as URLs calculadas antes de gravar os objetos de cada Reprodução. Um JPEG legado exige SHA-256, tamanho e dimensões registrados para verificar que os bytes coincidem. Para registros antigos sem esses metadados, recupere o objeto da cópia de segurança.

O editor permite corrigir as Famílias de cor. A Publicação mantém a correção e preenche as métricas calculadas da Reprodução. A Paleta e as Famílias saem no JSON `color` do SQLite, do dump e do CSV.

## Backup e integridade das Matrizes

As cópias permanentes ficam no Mac e em uma pasta comum do HD criptografado `HD-Acervo` (APFS), guardado em outro endereço. Com o HD montado, consulte o **Volume UUID** com `diskutil info /Volumes/HD-Acervo` e configure o mesmo TOML da CLI.

```toml
external_masters = "/Volumes/HD-Acervo/backup/masters"
external_volume_uuid = "UUID-DO-VOLUME-APFS"
external_backup_marker = "/Volumes/HD-Acervo/ultima-copia-confirmada"
editor_wrangler_config = "/caminho/para/wrangler-do-editor.jsonc"
```

Implante primeiro o Worker do Editor com o cabeçalho `X-Upload-Key` na resposta de download dos uploads. Depois, use a CLI nova. O cabeçalho confirma que cada upload corresponde à chave registrada no dump.

Quando o `diskutil` não informa se o dispositivo é interno, a CLI exige o ponto de montagem em `/Volumes`, o UUID configurado e um dispositivo distinto dos discos usados pelo sistema, checkout e Matrizes do Mac. Quando o `diskutil` indica um disco interno, a CLI só aceita se ele também identificar mídia removível ou externa.

1. Conecte e desbloqueie o HD. Pause as edições e as Publicações durante a cópia.
2. Rode `cartazes backup`. O comando exporta o Acervo em `data/archive.sqlite`, `data/archive.sql` e `data/archive.csv`. No HD, copia esses arquivos, o D1 completo em `backup/editor.sql` e os uploads ainda registrados e disponíveis no R2 em `backup/uploads/` ou `backup/staging/`, com suas chaves originais. O dump inclui rascunhos e dados privados do Editor. Um upload ausente no R2 só conta como já limpo quando a Reprodução está pronta e a Matriz foi conferida no Mac e no HD. Nessa situação, `cartazes cleanup-masters` pode atualizar o registro pendente antes do `fixity`. O Wrangler precisa ter acesso ao D1 da configuração, usando o estado local junto ao arquivo de configuração ou as credenciais do Cloudflare para um editor remoto.
3. Confira o resumo. As Matrizes do inventário são copiadas para `backup/masters/` e verificadas por SHA-256. Uma Matriz ausente no Mac pode ser recuperada do HD ou do R2 enquanto o HD está montado. O comando atualiza o marcador só após a cópia e as conferências. Com o HD desmontado, só gera o export local e avisa que a cópia externa ficou pendente.
4. Rode `cartazes fixity` com o HD ainda montado. Ejete o HD e guarde-o em outro endereço depois que os dois comandos terminarem com sucesso.

Para um estado local do Wrangler criado com `--persist-to`, use uma configuração isolada com o mesmo ID do D1 e disponibilize o estado em `.wrangler/state` ao lado dela. Preserve separadamente os Derivados históricos que continuam servíveis após substituição.

Rode `cartazes fixity` mensalmente. O comando calcula o SHA-256 das Matrizes no Mac e no HD. No R2, baixa apenas as entradas ainda pendentes de processamento ou limpeza e confere seu checksum (MD5 para uploads legados sem SHA-256). O relatório em `data/reports/fixity-AAAA-MM-DD.md` (UTC) aponta a cópia íntegra. Divergências, ausências e falhas de leitura produzem saída 1. Com o HD desmontado, o comando avisa uma vez que a conferência do HD ficou pendente. Revise as referências privadas antes de versionar o relatório.

### Ensaio de recuperação do zero

Use um checkout com a versão original do código e do codificador e um editor com D1 e R2 locais vazios. Use as Matrizes íntegras do Mac ou copie as do HD para o caminho `masters` da configuração de recuperação. Preserve os nomes com SHA-256 e a extensão original. Aponte `CARTAZES_CONFIG` para o TOML desse ambiente e use apenas o token dele. Na raiz do checkout, substitua `backup` pelo diretório que contém o dump preservado:

```sh
backup="/caminho/para/o/backup"
recuperacao="$(mktemp -d)"
sqlite3 "$recuperacao/archive.sqlite" < "$backup/archive.sql"
{
  echo 'PRAGMA defer_foreign_keys = ON;'
  for tabela in films posters reproductions sources external_ids; do
    colunas=$(sqlite3 "$recuperacao/archive.sqlite" \
      "SELECT group_concat(name, ',' ORDER BY cid) FROM pragma_table_info('$tabela') WHERE name <> 'rights_statement_uri'")
    sqlite3 -header -cmd ".mode insert $tabela" "$recuperacao/archive.sqlite" "SELECT $colunas FROM $tabela ORDER BY id"
  done
} > "$recuperacao/d1-insert.sql"

pnpm --filter @cartazes/editor exec wrangler d1 migrations apply DB --local --persist-to "$recuperacao/estado"
pnpm --filter @cartazes/editor exec wrangler d1 execute DB --local --persist-to "$recuperacao/estado" --file "$recuperacao/d1-insert.sql"
pnpm --filter @cartazes/editor exec wrangler dev --local --port 8787 --persist-to "$recuperacao/estado"
```

Com o editor local em execução, rode em outro terminal (use o mesmo caminho absoluto de `recuperacao`):

```sh
cartazes derivatives --all
CARTAZES_ARCHIVE_SQLITE="$recuperacao/archive.sqlite" CARTAZES_SITE_URL="http://localhost:8788" \
  pnpm --filter @cartazes/site build
pnpm --filter @cartazes/site exec wrangler dev --local --port 8788 --persist-to "$recuperacao/estado"
```

Confira os caminhos `/filmes/<slug>/`, `/id/<public_id>/` e os Derivados do dump. Preserve a origem pública original ao reconstruir URLs absolutas para produção.

Para recuperar também o editor, importe `editor.sql` da cópia operacional no D1 **vazio**, em vez de rodar as migrações e importar `d1-insert.sql`. Use `wrangler d1 execute DB --local --persist-to "$recuperacao/estado" --file "$backup/editor.sql"` a partir do pacote do editor. Use o dump do Acervo para o build do site.

Antes de reabrir o editor, restaure só os uploads pendentes no bucket privado. Use `wrangler r2 object put "$bucket/$chave" --local --persist-to "$recuperacao/estado" --file "$backup/$chave"`, com a chave `uploads/...` registrada no D1. Para os Derivados históricos preservados, defina `chave` como o caminho original `p/...` e use o PUT autenticado da Publicação.

```sh
curl --fail --request PUT --header "Authorization: Bearer $CARTAZES_PUBLICATION_TOKEN" \
  --data-binary "@$backup/$chave" "http://localhost:8787/api/publication/objects/$chave"
```

Para preservar o histórico, use o mesmo PUT para restaurar os Derivados publicados substituídos que devem continuar servíveis, usando a chave `p/...` original. Confira a lista com o estado de retirada antes de restaurar. O Worker confere o hash dos Derivados modernos e grava os cabeçalhos de imagem. Para um Derivado legado, compare primeiro o SHA-256 com o manifesto original. Carregue a URL antiga no site restaurado e compare os bytes com a cópia preservada.

## Contratos para os próximos tickets

- **04** usa `@cartazes/normalize` para a busca e o ETL. A seleção no editor continua gravando o Filme no batch de `savePoster`; `films.slug` inicia nulo e a Publicação o preenche. Use `films.metadata_origin` para a origem dos metadados e `sources.provenance` para a da fonte. Campos de origem desconhecida ficam como `unknown`. A publicação exclui conteúdo identificado como vindo da API do TMDB até haver um fluxo de autorização. Acrescente os identificadores externos permitidos à projeção explícita de `@cartazes/publication` e ao snapshot D1. Registre alterações nas tabelas novas na fila por Cartaz, caso ocorram fora do batch inicial.
- **08** calibra larguras, qualidade e limiares de cor com os Cartazes de teste. Os presets da issue 05 e o uso de Color Thief são provisórios. A Paleta exporta o hexadecimal, a proporção e as coordenadas OKLab de cada cor.
- **11** grava o JSON de design em `posters.design`, que já sai no SQLite/dump e CSV. O snapshot publica só os campos de `config/vocabularies.json` com valores vigentes: `manual_notes`, `other` e valores ou campos retirados do vocabulário ficam só no D1 e na lista de revisão do editor (`/notas-de-design`), e a página do Filme aplica o mesmo filtro. Salvar a tela de design preserva um valor retirado até alguém escolher outro. A publicação reexporta as edições desse campo pelo trigger de `posters`. `readFilms()` fornece o design à página do Filme.

## URLs e lançamento

Use o código de sete caracteres do Link permanente do Filme. Depois de registrar
a correção, a mudança deliberada ou a fusão, rode `cartazes publish`.

- `cartazes film title <public_id> "Título corrigido"` preserva a URL.
- `cartazes film slug <public_id> <novo-slug>` muda a URL e reserva o slug anterior.
- `cartazes film merge <public_id-duplicado> <public_id-que-fica>` mantém os
  registros do Filme removido no editor e redireciona seus endereços para o Filme
  que fica. Confira a seleção antes de registrar a fusão.

No Pré-lançamento, a publicação hospedada preserva o bloqueio de indexação e não
serve o histórico de slugs. Para ensaiar esses 301 no Wrangler local, rode
`CARTAZES_REHEARSE_REDIRECTS=1 cartazes publish` com dados sintéticos.

No Pré-lançamento, a caixa **Cartaz de teste** começa desmarcada. Uma Fonte da
Reprodução identificada como TMDB marca a caixa, que pode ser desmarcada. O
Cartaz adicional começa com a classificação do Cartaz principal.

Use `cartazes test-flag --list` para revisar as marcações existentes e
`cartazes test-flag --set <id-cartaz>` ou `cartazes test-flag --unset <id-cartaz>`
para simular a mudança. Acrescente `--apply` para gravar.

`cartazes launch` simula por padrão. Ele lista Cartazes, Coleções, Agentes,
Derivados e objetos privados no R2 que serão removidos, além das Coleções que
ficarão vazias e serão despublicadas, dos Agentes que liberarão o slug de
Pré-lançamento e das Coleções que perderão o aviso desse período. Confira o inventário. Encerre as sessões de trabalho no editor e valide a cópia de
segurança, o domínio, as rotas, DNS/TLS, Access e o checklist de manutenção e
direitos. O comando efetivo exige a autorização da Luma e a origem HTTPS
definitiva configurada em `site_url`:

```sh
cartazes launch --confirm https://dominio-definitivo.example --inventory <sha256>
```

O export de operação conserva linhas com os endereços de Filmes fundidos ou
retirados para que o site sirva os 301 ou avisos. O Dataset aberto lê os
Cartazes reais elegíveis e ignora essas linhas de endereço.

A limpeza remove os Cartazes e as Coleções de teste do D1 e os objetos
exclusivos deles dos buckets. Matrizes arquivadas no Mac e no HD seguem a
política de cópias do Acervo. O histórico de endereços anterior à abertura não
entra no registro público. A partir da abertura, o export registra a data do
lançamento e as URLs publicadas. O build exige que os caminhos registrados
continuem resolvendo para páginas do Acervo, inclusive Links permanentes,
redirecionamentos e páginas com avisos de Retirada. Uma falha entre a limpeza e
o fim da Publicação pode ser retomada pelo mesmo comando com a mesma
confirmação de domínio. Se parar depois da limpeza, rode `cartazes launch`
de novo, confira o inventário vazio e use o novo SHA-256.
