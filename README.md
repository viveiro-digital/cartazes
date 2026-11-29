# Ticket 12 · Recortes na galeria

Ensaio local de `ae472a4` com 10.000 Cartazes sintéticos do ticket 09, seis Derivados por Cartaz e 60.000 hashes distintos. Chrome 158.0.8127.37 em Apple M2 Pro, perfil Pixel 5 (393 × 727 CSS px, DPR 2,75), CPU 4× mais lenta e rede local. O tempo vai do evento ao segundo quadro depois da aplicação do filtro, como no ticket 09.

| Interação | Amostras | Mediana | p95 |
| --- | ---: | ---: | ---: |
| Índice carregado, cor | 20 | 51,2 ms | 69,1 ms |
| Índice carregado, cor + técnica + década | 20 | 34,9 ms | 51,0 ms |
| Índice carregado, busca | 20 | 33,4 ms | 34,9 ms |
| Primeira combinação, inclui os dois JSONs | 5 | 533,5 ms | 758,7 ms |

As medições quentes de cor mostram 48 Cartazes em cada modo. O p95 combinado ficou abaixo dos 84 ms obtidos com cor e dos 100 ms da meta no [ensaio do ticket 09](https://github.com/viveiro-digital/cartazes/tree/f01479f6853abc905ee976aeab14cf35214f041f/rodada-1). A busca quente do 09 ficou em 35 ms no p95. O ensaio frio mede aplicação de um estado combinado a partir da galeria recém-aberta, sem os JSONs em memória. O 09 mediu a primeira busca textual nessa condição, com mediana de 576,8 ms.

- [Cor, técnica e década no celular](combinacao-celular.png), [busca combinada com os Recortes](busca-e-recortes.png) e [mesmo slug depois de trocar o rótulo no vocabulário](rotulo-alterado.png).
- [Falha de carregamento do índice](erro.png), [recuperação acionada pelo teclado](recuperacao.png) e [paginação sem JavaScript](paginacao-sem-js.png).
- [Amostras](medicao.json) e [saída da execução](playwright.log).

## Reprodução

Gere os 10.000 dados sintéticos com a versão da fixture do ticket 09. A partir da raiz do repositório:

```sh
export PATH=~/.nvm/versions/node/v24.22.3/bin:$PATH
pnpm install --frozen-lockfile
qa="$(mktemp -d)"
git show af4d34d:scripts/homologacao/galeria-fixture.mjs > scripts/homologacao/.fixture-ticket-12.mjs
node scripts/homologacao/.fixture-ticket-12.mjs "$qa/archive.sqlite" "$qa/preview" 10000
rm scripts/homologacao/.fixture-ticket-12.mjs
sqlite3 "$qa/archive.sqlite" < /caminho/para/recortes.sql
```

Siga a [montagem do preview local](https://github.com/viveiro-digital/cartazes/blob/f01479f6853abc905ee976aeab14cf35214f041f/README.md#reprodução) com o export acima, copiando também `gallery-cards.json`. Para o segundo preview, altere somente o rótulo `Colagem / fotomontagem` para `Colagem (rótulo de teste)` em `config/vocabularies.json`, repita o build para outro diretório de saída e restaure o arquivo. Use o mesmo export nos dois builds. Os previews locais usaram as portas 8830 e 8832 e diretórios de persistência distintos.

```sh
SITE_URL=http://127.0.0.1:8830 RENAMED_URL=http://127.0.0.1:8832 OUT="$qa/evidencia" \
  PLAYWRIGHT_CORE=/caminho/node_modules/playwright-core \
  CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  node /caminho/para/galeria-recortes.mjs
```
