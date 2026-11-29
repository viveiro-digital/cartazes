# Ticket 24 · Ensaio local do filtro de cor

Código medido em `be2be76b971fa861b661a5fbd9a64a4960c3f866`. O build Astro leu um Acervo sintético com 10.000 Cartazes. Um adaptador HTTP em Node executou o mesmo `siteWorker` da PR com os assets do build em loopback, sem R2. A homologação hospedada fica para o lote.

O roteiro `scripts/homologacao/galeria-varias-cores.mjs` testa as URLs de uma, duas e três cores, Famílias e mistura dos dois tipos, bloqueio da quarta escolha, remoção por teclado e restauração pelo histórico, além da recuperação após um 503 no índice. A árvore de acessibilidade do Chromium registra o nome de cada botão de remoção. O ensaio não executou um leitor de tela real.

O p95 foi de **82,3 ms** em 30 adições da terceira cor com o índice já carregado em Chromium com Pixel 5 e CPU 4× mais lenta. Cada amostra mede do acionamento até o quadro após a atualização da lista. A terceira cor é removida entre amostras, e as três cores deixam quase todo o Acervo no resultado. As amostras estão em `medicao.json`.

O roteiro anterior da galeria também passou com outros 10.000 Cartazes sintéticos. A medição do [ticket 09](regressao-ticket-09.json) registrou p95 de 87,1 ms para uma cor e 35,8 ms para a busca textual.

## Reproduzir

A partir da raiz da PR, após instalar as dependências com a versão de Node do projeto, com Google Chrome e playwright-core disponíveis:

```sh
ACERVO24_RUN=$(mktemp -d /tmp/acervo24.XXXXXX)
node scripts/homologacao/galeria-fixture.mjs "$ACERVO24_RUN/archive.sqlite" "$ACERVO24_RUN/assets" 10000 varias-cores
CARTAZES_ARCHIVE_SQLITE="$ACERVO24_RUN/archive.sqlite" CARTAZES_SITE_URL=http://127.0.0.1:8826 pnpm --filter @cartazes/site build
cp -R "$ACERVO24_RUN/assets/p" site/dist/
lsof -i :8826
node /caminho/para/servidor-local.mjs
```

Em outro terminal, a partir da raiz da PR:

```sh
SITE_URL=http://127.0.0.1:8826 OUT=/tmp/acervo24-capturas PLAYWRIGHT_CORE=/caminho/para/playwright-core node scripts/homologacao/galeria-varias-cores.mjs
```
