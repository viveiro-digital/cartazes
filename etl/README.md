# Base de apoio da ANCINE

Com as dependências do workspace instaladas, use a versão de Node indicada em
`.node-version` e o utilitário `unzip`. Passe o diretório que contém o ZIP
original de obras e os CSVs de diretores e países. Para conferir o conjunto de
novembro de 2026, execute `shasum -a 256 -c /caminho/do/repo/etl/sources/ancine.sha256`
no diretório dos insumos.

```sh
pnpm --silent --filter @cartazes/etl lookup:build /caminho/para/ancine > /tmp/lookup-ancine.json.gz
```

O comando lê os insumos e escreve apenas o gzip em stdout. Use o artefato
somente quando o comando terminar com sucesso. Duas execuções com os mesmos
insumos e a mesma versão do Node produzem bytes iguais.

O filtro G3 exige obra não seriada de ficção, documentário ou animação e
`BRASIL` no CSV de países de origem, em qualquer posição. Obras sem país
registrado ficam fora. Duração e participação na coprodução não são critérios
de exclusão. A junção por CPB preserva a ordem dos nomes e países na fonte,
suprime repetições e descarta nomes mascarados. O CSV de lançamentos comerciais
fica disponível para conferência, pois o registro da Base de apoio não usa seus
campos nesta etapa.

A duração sai em minutos inteiros, arredondada ao minuto mais próximo (meio
minuto sobe); uma duração positiva menor que meio minuto vira 1. O título vai
para a grafia de exibição quando a fonte está toda em caixa alta, preservando
numerais romanos. Os nomes de direção ficam como a ANCINE registra, e é assim
que o snapshot do Acervo os guarda; o editor preenche o Filme com a grafia de
exibição provisória (`displayName`), com partículas em minúsculas (de, da, do,
dos, das, e), que a Giu pode corrigir antes de salvar.

## Envio para o editor de teste

O editor precisa da migração D1 `0006_external_ids.sql` e do binding `LOOKUP`
para um bucket R2 privado. Habilite a escrita apenas na configuração do Worker
de teste, com `LOOKUP_WRITE_ENV=test` e o segredo `LOOKUP_UPLOAD_TOKEN`.
Na máquina do operador, carregue o mesmo segredo em `CARTAZES_LOOKUP_UPLOAD_TOKEN`
por um meio local seguro e configure `CARTAZES_LOOKUP_TEST_ORIGIN` com a origem
exata do editor de teste. Envie o arquivo gerado:

```sh
cartazes lookup upload https://editor-de-teste.example /tmp/lookup-ancine.json.gz
```

O comando valida os registros e envia apenas o gzip. O Worker descomprime,
confere o SHA-256 do JSON e grava ambas as representações em chaves imutáveis
antes de ativar a versão. Reenviar os mesmos bytes é seguro. Objetos
preexistentes com bytes diferentes causam HTTP 409 e preservam a versão ativa.
O navegador lê o gzip pela sessão
do editor. O Worker consulta apenas o trecho JSON selecionado ao salvar,
inclusive quando uma versão mais nova já está ativa. Mantenha as versões
usadas por formulários abertos. O envio escreve somente no bucket LOOKUP.

## Contrato para o editor

O conteúdo descomprimido é um array JSON UTF-8, ordenado pela chave `key`.
Exemplo sintético:

```json
{
  "key": "ancine:B000123456789",
  "title": "Título de Exemplo",
  "title_normalized": "titulo de exemplo",
  "title_source": "ancine",
  "year": 2024,
  "directors": ["ANA DA SILVA"],
  "countries": ["AR", "BR"],
  "work_type": "fiction",
  "runtime_min": 3.5,
  "ids": { "ancine": "B000123456789" },
  "poster_suggestions": []
}
```

- `title` usa capitalização heurística para títulos em caixa alta. A grafia
  confirmada poderá vir do enriquecimento ou da Giu.
- `year` vem do ano inicial de produção e é `null` quando ausente ou fora
  do formato de quatro algarismos. `runtime_min` aceita minutos fracionários
  e é `null` quando ausente. `work_type` também admite `documentary` e `animation`.
- `ids.ancine` é o CPB textual tal como lido do CSV, com `B` e 12 ou 13
  dígitos. Use a mesma string em
  `external_ids.external_id`, com `source: "ancine"`. Ao escolher um resultado,
  copie os campos e guarde o registro selecionado como snapshot. Consulte o
  Acervo pelo par fonte e ID para detectar uma ficha existente.
- Use `normalizeTitle` de `@cartazes/normalize` na consulta. A ordem do array
  é para montagem determinística. O editor define o ranking e a tolerância a
  erros de digitação. Títulos compostos só de pontuação entram apenas por
  correspondência literal do título inteiro.
- A gravação no Acervo acontece ao salvar a ficha. Se ainda faltar ano ou
  direção, o editor salva um rascunho, indica os campos faltantes e mantém
  o cartaz e o vínculo ANCINE fora da publicação. Quando os dados são
  preenchidos no cadastro, as lacunas da fonte continuam no snapshot.
  A edição de cartazes já salvos fica para o ticket 19. O export SQLite/SQL v2
  preserva o vínculo e o snapshot em `external_ids`. O CSV inclui a coluna
  `ancine_cpb`.

Fonte dos metadados desta etapa: Agência Nacional do Cinema (ANCINE).

## Wikidata e TMDB

`cartazes lookup build` aceita os mesmos argumentos do comando pnpm. Para
cruzar as fontes e medir a lista de teste:

```sh
umask 077
cartazes lookup build /caminho/para/ancine --wikidata live \
  --tmdb-cache ~/.cache/cartazes/tmdb --lista-teste \
  --report-dir data/reports > /tmp/lookup.json.gz
```

`--wikidata` aceita `live` ou o JSON SPARQL da consulta
[`sources/wikidata.rq`](sources/wikidata.rq). A grafia vem do Wikidata quando
há um par único nos dois sentidos por título normalizado, ano ±1 e direção
(primeiro e último nome, sem sufixos familiares). Filmes sem candidato por título e ano na ANCINE entram por QID. Empates e divergências são contados
no relatório e ficam sem fusão. Em fichas mistas, `title_source` registra a
fonte da grafia e o CPB identifica a fonte de ano, direção, países, tipo e
duração. O QID identifica a origem do eventual ID TMDB.

Para enriquecer a Base inteira, retire `--lista-teste`. A consulta é sequencial,
com pausa de 250 ms por chamada, e reaproveita respostas válidas. Em HTTP 429,
aguarde o intervalo indicado pelo serviço e retome com o mesmo diretório.
O token de leitura Bearer vem de `cartazes-tmdb` no Keychain do macOS ou de
`TMDB_READ_ACCESS_TOKEN` no ambiente (`TMDB_TOKEN` é um apelido). Cada resposta tem a data da consulta,
é renovada a partir do quinto mês e é descartada se vencer. Mantenha o cache e
o gzip enriquecido em armazenamento privado e exclua cópias locais vencidas.
O relatório em Markdown contém apenas contagens e a cobertura da lista de teste.

O editor avisa a partir do quinto mês e recusa ler versões vencidas. Ao configurar
o Worker hospedado, mantenha o Cron da configuração do editor. Ele elimina
diariamente versões enriquecidas a até dois dias do vencimento no bucket LOOKUP.
O editor indica que a Base venceu se a versão ativa já tiver sido
removida. Refaça e envie a montagem antes do vencimento. Versões sem TMDB
continuam disponíveis para cadastros abertos.

This product uses the TMDB API but is not endorsed or certified by TMDB.
A marca é usada nos termos descritos no [README principal](../README.md#atribuição-do-tmdb).

O editor consulta miniaturas direto no CDN do TMDB e oferece buscas web
restritas a Cinemateca/BCC, IMP Awards e Posteritati. Os snapshots conservam
os vínculos ANCINE e Wikidata sem sugestões nem datas do cache. A seleção de uma
sugestão registra `tmdb` na Fonte da Reprodução. O fluxo de Publicação rejeita
essa Reprodução enquanto a origem depender de autorização (ADR-0004).
