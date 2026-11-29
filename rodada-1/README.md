# Ticket 12 · Rodada 1

Comparação entre `add2c89` (main) e `7864e59`, com 10.000 Cartazes e 12 Recortes preenchidos por Cartaz. Chrome 158.0.8127.37, perfil Pixel 5 (393 × 727 CSS px, DPR 2,75), CPU 4× mais lenta em Apple M2 Pro e rede local. Os dois builds usaram o mesmo export e o mesmo servidor HTTP local, com os JSONs pré-compactados em gzip.

| Arquivo | Main, bytes | PR, bytes | Main, gzip | PR, gzip |
| --- | ---: | ---: | ---: | ---: |
| Índice de busca e cor | 3.142.973 | 3.142.973 | 749.488 | 749.488 |
| Índice de Recortes sob demanda | — | 360.430 | — | 37.700 |

O índice principal dos dois builds tem SHA-256 `3742166d6f4898be2372d4d3cc8ac2eb5b6241c5a4ba79f9a4ab32fb759a3d9c`. No primeiro ensaio, os Recortes viajavam no índice principal. O índice chegou a 3.453.402 bytes sem compactação e 783.374 em gzip, com piora fria de 46,9% no p95. [Amostras do ensaio com Recortes embutidos](medicao-embutido.json)

| Interação | Main p95 / máximo | PR p95 / máximo |
| --- | ---: | ---: |
| Cor, fria | 309,6 / 331,0 ms | 340,5 / 344,9 ms |
| Cor, quente | 53,5 / 54,0 ms | 53,7 / 86,4 ms |
| Cor + técnica + década, fria | — | 427,0 / 431,6 ms |
| Cor + técnica + década, quente | — | 50,1 / 50,6 ms |

O p95 frio de cor aumentou **9,98%**, no limite da meta de 10% nesta execução. Foram 30 amostras por cenário, da aplicação até o segundo quadro, com 48 Cartazes renderizados. A amostra fria usa um contexto novo e inclui a carga dos JSONs. A quente reaplica a mesma seleção depois de limpar, com dados e pontuações de cor em memória. Os dois builds alternaram a ordem por rodada. O cenário combinado restaura um link com Recortes ativos e inclui a carga do arquivo adicional na primeira aplicação. [Amostras e máximos](medicao-ab.json) · [Saída do ensaio](medicao-ab.log)

O Playwright confirmou o download ao abrir Recortes, o caminho por URL direta, a recuperação após falha dos índices de busca e de Recortes e o uso dos mesmos slugs após trocar o rótulo no vocabulário. [Captura no celular](combinacao-celular.png) · [Parâmetros em português com busca e Recortes](busca-e-recortes.png) · [Rótulo alterado](rotulo-alterado.png) · [Saída do roteiro](playwright.log)

## Reprodução

Use o Node do projeto e a fixture sintética do ticket 09. A geração mantém os mesmos 10.000 Cartazes, Paletas, textos e seis Derivados por Cartaz. O SQL preenche 12 Recortes por Cartaz em ambos os builds. Assim como no ticket 09, o preview serve os Derivados dos primeiros 100 Cartazes.

```sh
export PATH=~/.nvm/versions/node/v24.22.3/bin:$PATH
qa="$(mktemp -d)"
mkdir -p "$qa/main" "$qa/assets"
git archive add2c89 | tar -x -C "$qa/main"
pnpm install --frozen-lockfile
pnpm --dir "$qa/main" install --frozen-lockfile
git show af4d34d:scripts/homologacao/galeria-fixture.mjs > scripts/homologacao/.fixture-ticket-12.mjs
node scripts/homologacao/.fixture-ticket-12.mjs "$qa/archive.sqlite" "$qa/assets" 10000
rm scripts/homologacao/.fixture-ticket-12.mjs
sqlite3 "$qa/archive.sqlite" < recortes.sql

export CARTAZES_ARCHIVE_SQLITE="$qa/archive.sqlite" ASTRO_TELEMETRY_DISABLED=1
CARTAZES_SITE_URL=http://127.0.0.1:8834 pnpm --dir "$qa/main" --filter @cartazes/site build
CARTAZES_SITE_URL=http://127.0.0.1:8836 pnpm --filter @cartazes/site build --outDir "$qa/pr"
```

Para confirmar a troca de rótulo, altere somente o rótulo de `colagem` para `Colagem (rótulo de teste)` em `config/vocabularies.json`, repita o build com `CARTAZES_SITE_URL=http://127.0.0.1:8838` e `--outDir "$qa/renamed"` e restaure o arquivo. Copie os scripts e o SQL desta pasta para o diretório de trabalho ou ajuste seus caminhos.

```sh
lsof -i :8834 -i :8836 -i :8838
node preview.mjs "$qa/assets" 8834 "$qa/main/site/dist" 8836 "$qa/pr" 8838 "$qa/renamed"
```

Em outro terminal com Node e Playwright Core:

```sh
export SITE_URL=http://127.0.0.1:8836 MAIN_URL=http://127.0.0.1:8834 RENAMED_URL=http://127.0.0.1:8838
export PLAYWRIGHT_CORE=/caminho/node_modules/playwright-core
export CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
OUT="$qa/capturas" node galeria-recortes.mjs
OUT="$qa/medicao-ab.json" node medir-ab.mjs
```
