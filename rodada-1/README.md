# Rodada 1 da PR #40

A é a base `d934f5b`. B é o commit aprovado `061450b` em `ab-approved.json` e o commit com fallback `567d4b2` em `ab-final.json`.

O script usa 20 pares A/B em sequência e descarta um aquecimento de cada versão. Cada navegação usa um contexto novo, Pixel 5, CPU 4× e a URL `/?cor=f0ebdf,817970,d1ad95`. Ambos os Workers locais serviram os mesmos índices e Derivados sintéticos. O script confirma 10 mil entradas em cada índice e mede da navegação até dois quadros depois de atualizar o resultado. O p95 usa o 19º valor das 20 amostras ordenadas.

Para repetir, passe `BASE`, `CANDIDATE` e `PLAYWRIGHT_CORE` e execute `node ab.mjs`. Cada origem deve servir o build correspondente com os dados de 10 mil Cartazes.

As capturas de erro foram feitas com o roteiro `galeria-layout.mjs` e a fixture de 100 Cartazes. A inicial bloqueou a requisição do módulo. Na página 2, o módulo lançou um erro na execução. O roteiro também bloqueou ambos os scripts e confirmou a paginação.
