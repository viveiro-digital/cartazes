# Dataset aberto

O comando lê os CSVs e o ZIP originais da ANCINE, o resultado JSON da consulta
[Wikidata](sources/wikidata.rq) e o `archive.sqlite` da última Publicação.
Use o Node da `.node-version`, `pnpm install --frozen-lockfile` e diretórios
privados para as entradas e a preparação. Mantenha cada conjunto bruto em
uma pasta datada e preserve as versões anteriores. A data passada ao comando
é a data de corte dos insumos e do relatório.

```sh
pnpm --filter @cartazes/etl dataset:build "$ANCINE" "$WIKIDATA" "$ARCHIVE" "$PACOTE" \
  --date "$DATA" --history "$HISTORICO"
```

Use uma saída nova a cada execução. O histórico registra fonte, data e
SHA-256 em um arquivo por snapshot. Uma divergência em relação ao manifesto
ANCINE ou ao histórico conhecido avisa em stderr. Compare os hashes com a
origem antes de aprovar um snapshot divergente. A construção preserva os
insumos e os registros anteriores.

A camada de Filmes cruza ANCINE e Wikidata pelo mesmo algoritmo da Base de
apoio. Um vínculo do Acervo que falta no cruzamento ou aponta para dois
Filmes interrompe a preparação. Confira os snapshots com
`cartazes lookup diff` contra uma Base de apoio montada dos mesmos insumos e
resolva o vínculo no Acervo antes de exportar novamente. Para Filmes do
Acervo sem CPB nem QID, confirme título, ano e direção na própria peça.
Passe `--confirmed /caminho/privado/confirmed.json` com os fatos conferidos,
por exemplo `[{"public_id":"00000cd","title":"Luz na Peça","year":1972,"directors":["Bia Luz"]}]`.
Uma mudança nesses campos exige nova conferência. Revise
também a origem dos campos editoriais livres e dos Créditos antes de
aprovar a edição pública.

Confira o descritor, os recursos e os checksums com `frictionless[json]`
(o ensaio usa a versão 5.18.1). Abra `films.csv` no
Numbers/Excel como UTF-8, com vírgula como separador e CPB textual. No
Excel pt-BR, use **Dados > De Texto/CSV**, escolha UTF-8 (65001) e vírgula
e mantenha a coluna CPB como Texto. Leia as
anomalias em `quality-report.md`, inclusive vínculos que ficaram sem fusão e
datas comerciais posteriores ao corte. Repita a montagem para outra saída
com os mesmos insumos e compare todos os arquivos.

```sh
frictionless validate "$PACOTE/datapackage.json"
(cd "$PACOTE" && shasum -a 256 -c SHA256SUMS)
diff -r "$PACOTE" "$SEGUNDA_MONTAGEM"
```

## Preparar a release

1. Após a aprovação dos dados e a autorização de lançamento, identifique o
   commit de origem e escolha uma tag versionada, por exemplo
   `dataset-v0.1.0`. Prepare notas com data de corte, fontes e crédito à
   Agência Nacional do Cinema (ANCINE), licença CC0, alterações e anomalias
   relevantes. Use o título e a descrição do descritor como metadados
   iniciais do depósito. Informe criadores e demais créditos aprovados.
2. Em um diretório de trabalho privado, compacte os **arquivos gerados**
   na raiz do ZIP. Extraia em outra pasta e rode novamente Frictionless e
   `shasum -a 256 -c SHA256SUMS`. Confira que o ZIP contém só os arquivos
   públicos validados. Guarde o SHA-256 do ZIP ao lado dele.

   ```sh
   ZIP="/caminho/privado/$TAG.zip"
   python3 etl/zip-dataset.py "$PACOTE" "$ZIP"
   (cd "$(dirname "$ZIP")" && shasum -a 256 "$(basename "$ZIP")" > "$(basename "$ZIP").sha256")
   ```

3. Com autorização, crie a [release em rascunho no GitHub](https://cli.github.com/manual/gh_release_create)
   com `gh release create "$TAG" "$ZIP" "$ZIP.sha256" --draft --target "$COMMIT" --title "$TAG" --notes-file "$NOTAS"`.
   No Zenodo, [prepare um depósito](https://help.zenodo.org/docs/deposit/create-new-upload/)
   do tipo **Dataset**, escolha CC0 e envie
   o mesmo ZIP e checksum. Deposite o ZIP explicitamente para garantir
   que o registro arquive o pacote gerado.
4. Quando ambas as publicações estiverem autorizadas, publique o depósito,
   confira se o **DOI da versão** resolve e se o ZIP baixado do Zenodo tem
   o SHA-256 esperado. Inclua o DOI e o link de citação nas notas da release.
   Publique a release, baixe o ZIP do GitHub e confira o mesmo SHA-256.
   Registre os dois links na documentação do projeto. Em `config/site.json`,
   preencha `dataset.releaseUrl` com a URL HTTPS da edição publicada e
   `dataset.downloadUrl` com o endereço direto do ZIP. Marque
   `dataset.enabled` como `true` para exibir o link e o JSON-LD Dataset na
   página Sobre. O build exige a URL da edição quando o Dataset está habilitado.
5. Em caso de correção, preserve a tag e o DOI anteriores, corrija o
   Acervo ou os insumos na origem e monte outra versão. Registre no
   changelog o motivo e a versão substituída. No Zenodo, use [New
   version](https://help.zenodo.org/docs/deposit/manage-versions/) no registro original para manter o DOI do conjunto e emitir
   outro DOI para a versão corrigida. Atualize a página Sobre quando a
   edição nova estiver pública. Se a correção exigir retirada urgente,
   acione também o responsável pelo depósito para decidir como tratar as
   versões anteriores.

A Base de apoio continua sendo gerada no fluxo atual durante o
pré-lançamento. Quando a equipe passar a consumir a release, confira os
pares CPB/QID, a grafia e a ordem de países e direção contra a montagem
original. As sugestões de Reprodução continuam no fluxo privado.
