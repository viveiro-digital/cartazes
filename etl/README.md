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

## Contrato para o editor

O conteúdo descomprimido é um array JSON UTF-8, ordenado pela chave `key`.
Exemplo sintético:

```json
{
  "key": "ancine:0000123456789",
  "title": "Título de Exemplo",
  "title_normalized": "titulo de exemplo",
  "title_source": "ancine",
  "year": 2024,
  "directors": ["ANA DA SILVA"],
  "countries": ["AR", "BR"],
  "work_type": "fiction",
  "runtime_min": 3.5,
  "ids": { "ancine": "0000123456789" },
  "poster_suggestions": []
}
```

- `title` usa capitalização heurística para títulos em caixa alta. A grafia
  confirmada poderá vir do enriquecimento ou da Giu.
- `year` vem do ano inicial de produção e é `null` quando ausente ou fora
  do formato de quatro algarismos. `runtime_min` aceita minutos fracionários
  e é `null` quando ausente. `work_type` também admite `documentary` e `animation`.
- `ids.ancine` é o CPB textual tal como lido do CSV. Use a mesma string em
  `external_ids.external_id`, com `source: "ancine"`. Ao escolher um resultado,
  copie os campos e guarde o registro selecionado como snapshot. Consulte o
  Acervo pelo par fonte e ID para detectar uma ficha existente.
- Use `normalizeTitle` de `@cartazes/normalize` na consulta. A ordem do array
  é para montagem determinística. O editor define o ranking e a tolerância a
  erros de digitação.
- Na integração, o envio publica `lookup-<versão>.json.gz` no R2 antes de o
  editor apontar para a nova versão. A leitura da nova versão alimenta a
  busca local do navegador. A gravação no Acervo acontece na escolha e no
  salvamento da ficha.

Fonte dos metadados desta etapa: Agência Nacional do Cinema (ANCINE).
