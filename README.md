# Evidências locais do ticket 09

Código ensaiado em `332049c871d6dc447d0ffd149a2887e034aa69b0`. O roteiro do Playwright passou no Chrome 158.0.8127.37, perfil Pixel 5 (393 × 727 CSS px, DPR 2,75), CPU 4× mais lenta em Apple M2 Pro e rede local. Foram 20 aplicações de cada tipo após carregar os 10.000 registros. A duração vai do evento de aplicação ao segundo `requestAnimationFrame`, incluindo a atualização visível do resultado.

| Interação | Mediana | p95 | Máximo |
| --- | ---: | ---: | ---: |
| Seletor de cor com 48 Cartazes visíveis | 50,7 ms | 65,3 ms | 67,6 ms |
| Consulta com erro em título ou direção | 33,7 ms | 35,7 ms | 36,0 ms |

[Durações individuais e tamanho do índice](medicao.json) · [Saída do roteiro](playwright.log)

- [Busca digitada pelo teclado](busca-titulo-teclado.png) e [link compartilhado com seletor e Família](vermelho-link-compartilhado.png). O vermelho dominante ficou em primeiro e o Cartaz com 4,9% de vermelho saiu do resultado.
- [Retorno ao Cartaz depois de abrir o Filme](voltar-ao-cartaz.png). O roteiro conferiu o lote de 48, a rolagem para mais 48, a posição no retorno e a preservação dos filtros pelo botão Voltar.
- [Falha simulada do índice](erro.png), [recuperação pelo teclado](recuperacao.png) e [segunda página com JavaScript desativado](sem-js-pagina-2.png).
- [Galeria da medição](desempenho-10000-cartazes.png). O roteiro também confirmou o canonical da galeria, lazy loading, CSP e ausência de pedidos de scripts externos.

## Reprodução

Na raiz do checkout do SHA indicado, use Node 24.22.3 e `pnpm install --frozen-lockfile`. O preview local usa o Worker da Publicação e uma cópia das rotas visitadas, com as imagens sintéticas servidas como assets. A seleção de rotas evita o limite do observador de arquivos do Wrangler ao vigiar mais de 10.000 páginas. O índice continua íntegro, com o mesmo conteúdo do build.

```sh
export PATH=~/.nvm/versions/node/v24.22.3/bin:$PATH
qa="$(mktemp -d)"
mkdir -p "$qa/preview/filmes" "$qa/preview/pagina"
node scripts/homologacao/galeria-fixture.mjs "$qa/archive.sqlite" "$qa/preview"
CARTAZES_ARCHIVE_SQLITE="$qa/archive.sqlite" CARTAZES_SITE_URL=http://127.0.0.1:8824 \
  ASTRO_TELEMETRY_DISABLED=1 pnpm --filter @cartazes/site build
cp -R site/dist/_astro site/dist/gallery-index.json site/dist/index.html "$qa/preview/"
cp -R site/dist/pagina/2 "$qa/preview/pagina/"
for i in $(seq 1 100); do cp -R "site/dist/filmes/filme-$i" "$qa/preview/filmes/"; done
node -e '
  const { readFileSync, writeFileSync } = require("node:fs");
  const { resolve, join } = require("node:path");
  const qa = process.argv[1];
  const config = JSON.parse(readFileSync("site/wrangler.jsonc", "utf8"));
  delete config.$schema;
  delete config.r2_buckets;
  config.main = resolve("site", config.main);
  config.assets.directory = join(qa, "preview");
  writeFileSync(join(qa, "wrangler.json"), JSON.stringify(config));
' "$qa"
lsof -i :8824 -i :8825
site/node_modules/.bin/wrangler dev --local --config "$qa/wrangler.json" \
  --port 8824 --inspector-port 8825 --persist-to "$qa/state"
```

Em outro terminal, com o mesmo Node e com Playwright Core e Chrome instalados, rode o navegador e a tabela de calibração.

```sh
SITE_URL=http://127.0.0.1:8824 OUT=/tmp/evidencia-galeria \
  PLAYWRIGHT_CORE=/caminho/node_modules/playwright-core \
  CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  node scripts/homologacao/galeria.mjs
node scripts/homologacao/galeria-calibracao.mjs
```
