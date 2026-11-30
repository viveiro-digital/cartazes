# Homologação hospedada por lote

Roteiro único para ensaiar a `main` num ambiente Cloudflare de homologação, com dados sintéticos e as chaves oficiais de teste do Turnstile. Ele cobre o editor (login, Base de apoio, cadastro por upload e por link, design com “Outro” e nota), a Publicação pela CLI, o site publicado (galeria paginada, página do Filme, Open Graph, sitemap, `/id/`, `noindex`, `robots.txt`, cabeçalhos), a curadoria (Créditos e página do Agente, direitos visíveis, Coleções e Retirada), a galeria com busca e filtro de cor, a Paleta e os Derivados da receita A, a manutenção (`derivatives --all`, Matrizes no R2 com e sem o HD, `backup`, `cleanup-masters`, `fixity`, `lookup diff`) e o tempo de CPU do editor pelo `wrangler tail`.

| Arquivo | Papel |
| --- | --- |
| `ambiente.sh` | Monta, reaproveita e desmonta os recursos do lote |
| `roteiro.sh` | Executa tudo em ordem e devolve código 1 se algum passo falhar |
| `fixtures.mjs` | Gera os Cartazes sintéticos (um JPEG com EXIF e GPS falsos, um PNG para o link e os de preenchimento) |
| `editor.mjs` | Playwright no editor, com asserções e capturas |
| `site.mjs` | Playwright e HTTP no site e no editor |
| `curadoria.mjs` | Playwright no editor: `colecao` registra Créditos, direitos e uma Coleção reordenada; `retirada` retira um Cartaz, recusa a exclusão da Matriz sem confirmação, confirma e cancela o pedido; `despublicar` e `republicar` alternam a publicação da Coleção |
| `publicado.mjs` | Site depois de cada etapa da curadoria: `colecao` confere Coleção (ordem, assinatura, `/id/`, nenhum nome de pessoa), direitos, Créditos, página do Agente, galeria (prefixo, erro de digitação, Crédito, `?cor=` e `?familia=`, corte 0,10, JSON só no primeiro uso), Paleta e receita A; `retirada` confere aviso 200 com `noindex`, Derivados 404 e a ausência na galeria, na busca, na Coleção, no sitemap e no export |
| `despublicacao.sh` | Despublica a Coleção da curadoria, cria uma Coleção de teste despublicada antes de qualquer Publicação, publica, confere, republica e confere de novo. Roda dentro do `roteiro.sh` ou sozinho no mesmo ambiente |
| `curadoria-dados.mjs` | Nomes e textos sintéticos compartilhados pelos dois roteiros |
| `cli.sh` | CPB literal, Matriz, `derivatives --all`, Matrizes preservadas no R2 sem o HD, `backup`, `fixity`, `cleanup-masters` com o HD sintético, `lookup diff`, buckets e MDN HTTP Observatory |
| `lookup-16mib.mjs` | Monta uma Base sintética com exatamente 16 MiB descomprimidos para medir o PUT no limite |
| `cpu.mjs` | Resume o `wrangler tail` por rota (mediana, máximo, amostras dentro e acima de 10 ms) e falha se o máximo superar 10 ms |
| `cpu-editor.mjs` | Mede todas as rotas num ambiente descartável `cartazes-cpu-*` ou `<lote>-cpu`, exige cinco amostras por cenário e aplica o limite de 10 ms |
| `fluxos.sh` | Fluxos que entraram no Lote 3, depois da manutenção. Roda dentro do `roteiro.sh` ou sozinho com `OUT=<pasta>` |
| `cartaz-adicional.mjs` | Edição, troca de imagem com Derivado anterior acessível, Fonte repetida e Cartaz adicional sem Crédito (página, `/id/` com 301, sitemap e título próprio). Sem `PERSIST_TO`, usa o ambiente hospedado |
| `base-apoio-tmdb.mjs` | Base com Wikidata e TMDB real: grafia do Wikidata, Filme só do Wikidata publicado com `sameAs`, sugestões, Fonte como fallback e Publicação bloqueada para Reprodução tmdb. Grava só contagens e estados, sem capturas |
| `galeria-hospedada.mjs` | Até 3 cores e Família por E, link compartilhável, remover e Voltar, Recortes em português com cor e busca, arquivo de Recortes sob demanda e p95 frio e quente no Pixel 5 com CPU 4× |
| `descoberta-hospedada.mjs` | Títulos e descrições únicos, sitemap de imagens sem retirados, JSON-LD sem licença inventada e com `sameAs`, atribuição do TMDB, Dataset e conferência no schema.org |
| `dataset.sh` | Dataset aberto do export: duas montagens iguais, Frictionless, `SHA256SUMS`, CC0, nenhum Cartaz de teste ou retirado e Fontes sintéticas filtradas |
| `lancamento.sh`, `lancamento.mjs` | URLs e lançamento: título corrigido, troca de slug, barra final, Agente e Coleção de teste, `launch` simulado e confirmado, D1, R2, export, 301 de slug e de fusão, gate do build e reversão para o Pré-lançamento |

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

O comando esvazia e remove os três buckets, apaga os Workers e o D1 do prefixo, revoga o token S3 (sem `secrets/s3.json`, revoga o token com o nome `<prefixo>-masters-s3` e o bucket exato do prefixo) e remove o remoto Git e os arquivos locais da montagem, incluindo as cópias de Matrizes. As evidências do roteiro ficam preservadas. Para repetir o roteiro, use um lote novo ou desmonte o atual e monte com outro diretório vazio e um checkout limpo. O roteiro cadastra Macunaíma e Pixote e espera um D1 sem esses Filmes.

A imagem do cadastro por link precisa de uma URL HTTPS pública. Publique `fixtures/link.png` gerado por `fixtures.mjs` na branch de evidências do lote e use o endereço `raw.githubusercontent.com` dela.

## Descoberta em buscadores

No lote que inclui o ticket 25, use exemplos sintéticos de galeria, Filme, designer e Coleção. Confira nos quatro tipos o título e a descrição, o `h1`, o texto alternativo, o canonical e os links com o JavaScript desligado. Compare o `sitemap.xml` às URLs amigáveis e aos Derivados exibidos. Confira que a retirada fica fora do XML e que a página de aviso continua com `noindex` e sem imagem. Mantenha o bloqueio do `robots.txt` e o cabeçalho `X-Robots-Tag: noindex` em toda a homologação.

Cole o HTML sintético de cada página no modo **Código** do [Rich Results Test](https://search.google.com/test/rich-results) e do [validador do Schema.org](https://validator.schema.org/). Registre erros e avisos por página, inclusive se o Google não detectar um tipo elegível. Confira a Declaração de direitos registrada, o crédito e o contato no JSON-LD. Só considere `license` quando houver uma licença documentada para a Reprodução.

Rode o Lighthouse com a configuração móvel padrão em cada uma das quatro URLs e guarde os quatro JSONs com o SHA do lote e a versão da ferramenta. Registre SEO, acessibilidade e desempenho. O teste de indexabilidade deve falhar no Pré-lançamento.

```sh
pnpx lighthouse@13.6.0 "$SITE_URL/caminho/" --only-categories=seo,accessibility,performance \
  --output=json --output-path="$HOMOLOG_DIR/out/lighthouse-pagina.json"
```

Para repetir a evidência local, gere um export sintético com `galeria-fixture.mjs` (100 Cartazes), passe o caminho ao `descoberta-fixture.mjs` e guarde o caminho de Derivado retirado que ele imprime. Faça o build Astro com `CARTAZES_ARCHIVE_SQLITE` apontando para o export e `CARTAZES_SITE_URL` para o Worker local. No ensaio local, sirva os Derivados sintéticos como assets estáticos. Com o Worker rodando, execute `descoberta.mjs` com `SITE_URL`, `OUT`, `REMOVED_IMAGE` e `PLAYWRIGHT_CORE`. O roteiro verifica a navegação e a busca móvel, simula uma falha de rede e salva as capturas.

No ensaio de layout móvel com a fixture de 100 Cartazes, rode `node scripts/homologacao/galeria-layout.mjs` com `SITE_URL`, `OUT` e `PLAYWRIGHT_CORE`. O roteiro verifica a posição da galeria durante a montagem, o fallback quando o módulo falha e a paginação sem JavaScript.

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

Depois da primeira Publicação, o roteiro executa `curadoria.mjs colecao`, publica, executa `publicado.mjs colecao`, guarda uma cópia do export em `$HOMOLOG_DIR/archive-antes-retirada.sqlite`, executa `curadoria.mjs retirada`, publica de novo e executa `publicado.mjs retirada`. Em seguida, `despublicacao.sh` despublica e republica a Coleção. Para rodar só esse trecho num ambiente que já passou pela curadoria, use as mesmas variáveis do roteiro e `OUT=<pasta> bash scripts/homologacao/despublicacao.sh`. O Cartaz retirado é `Filme Sintético 02`; para outro, defina `RETIRAR_TITULO`. O `cli.sh` só passa se a Publicação e um `cleanup-masters` sem HD preservarem todas as entradas no R2 e se, com a imagem APFS montada, o UUID configurado e o `backup` conferido, o `cleanup-masters` esvaziar `uploads/` e `masters/` no bucket. A imagem é desmontada e apagada ao sair.

`OBSERVATORY=1` envia os hostnames do site e do editor ao MDN HTTP Observatory. As capturas, os logs e os JSON de resultado ficam em `$HOMOLOG_DIR/out`. Antes de publicar as evidências, confira que nenhum log contém token ou IP. O `tail-editor.jsonl` bruto tem IPs e não deve ser publicado: publique só `cpu-editor.log`.

Os fluxos do Lote 3 em diante ficam em `fluxos.sh`, chamado pelo roteiro depois da manutenção. `TMDB=1` monta a Base com `--wikidata live --tmdb-cache --lista-teste` (o token sai do Keychain `cartazes-tmdb`), envia e roda `base-apoio-tmdb.mjs`. `SCHEMA_VALIDATOR=1` envia o HTML sintético das quatro páginas-tipo ao validador do schema.org. Quando o validador devolve o captcha do Google para clientes automatizados, a conferência usa o vocabulário oficial e registra o HTTP recebido; nesse caso, cole o HTML no validador à mão. `LIGHTHOUSE=1` roda o Lighthouse 13.6.0 no celular nas quatro páginas-tipo. `WIKIDATA_JSON` (o resultado de `etl/sources/wikidata.rq`) e `FRICTIONLESS` (o executável 5.18.1) ligam o `dataset.sh`. O Dataset só ganha JSON-LD na página Sobre quando `config/site.json` habilita a release.

`LAUNCH=1` roda `lancamento.sh` no fim do roteiro. Ele é destrutivo: marca Cartazes de teste, cria um Agente e uma Coleção de teste, lança e depois reverte o ambiente para o Pré-lançamento apagando `launch_state` no D1. O `definitiveOrigin` recusa `*.workers.dev`, então a confirmação usa a origem fictícia `https://<prefixo>.example` no `site_url` do `cli.toml`. Enquanto o lançamento vale, o Worker responde 301 do `workers.dev` para essa origem, e o roteiro confere que nenhuma página indexável é servida ali. A troca de slug e a fusão só geram 301 depois do lançamento, porque o Pré-lançamento hospedado não serve o histórico e o `launch` o descarta. `PULAR_PRE=1` retoma a partir da marcação dos testes.

Para o ensaio dedicado, monte um segundo ambiente, por exemplo `ambiente.sh cartazes-lote2-cpu` com outro `HOMOLOG_DIR` e outro checkout, e execute `cpu-editor.mjs` com esse `HOMOLOG_DIR` e o token no comando, conforme o cabeçalho do script. Desmonte-o ao final. O ensaio usa uma Base de 16 MiB e uma Matriz de 40 MP. Com Access desligado, o custo conhecido do PBKDF2 em `POST /entrar` gera um aviso. Todas as outras rotas continuam sujeitas ao máximo de 10 ms. Defina `CPU_SAMPLES_PATH` para guardar a ordem e a CPU de cada amostra sem IPs nem cabeçalhos.
