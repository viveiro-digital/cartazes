# Ticket 24 · Rodada 1

Comparação entre o commit inicial da PR (`be2be76`) e a correção (`07ba580`). Chromium no Pixel 5 emulado, CPU 4× mais lenta, 10.000 Cartazes sintéticos. São 20 aberturas de link e 30 amostras por interação. A terceira escolha usa um conjunto que admite quase todo o Acervo.

| Caminho | p95 antes (ms) | p95 depois (ms) |
|---|---:|---:|
| Abrir link com 3 cores, após ler os dois JSONs e com cache de pontuação frio | 186,8 | 81,6 |
| Limpar → Voltar, com as 3 pontuações já calculadas | 68,3 | 69,6 |
| Adicionar a primeira cor, com índice carregado e um hex inédito a cada tentativa | 101,9 | 68,2 |
| Adicionar a terceira cor, com duas cores já ativas | 102,5 | 67,6 |
| Navegação completa para o link, incluindo transferência e leitura dos JSONs | 678,7 | 320,0 |

Os tempos medem até o quadro após a atualização da lista. O caminho Limpar → Voltar já reaproveitava pontuações no commit original, pois Limpar faz renderização sem chamar a busca. O teste de abertura direta cria um documento novo e exercita as três pontuações frias. A meta de interação fica abaixo de 100 ms após os dados estarem disponíveis. O tempo de navegação completa continua acima disso em loopback e deve ser acompanhado separadamente na homologação hospedada.

O roteiro funcional registrou as amostras visuais, os nomes acessíveis das etiquetas, a mensagem de limite, a remoção sem envio do rascunho de busca e a recuperação de erro. A árvore de acessibilidade foi inspecionada pelo Chromium.

O roteiro de regressão do ticket 09 passou com p95 de 70,9 ms para uma cor e 68,6 ms para busca textual. A primeira busca textual da série após o uso de cor levou 233,7 ms, incluindo a construção do índice de texto sob demanda.

## Reproduzir

Use o ambiente local descrito no README da raiz desta branch. Execute `scripts/homologacao/galeria-cores-desempenho.mjs` com `SITE_URL`, `OUT` e `PLAYWRIGHT_CORE`. Para repetir a linha de base, sirva um build do SHA inicial e execute o mesmo roteiro com `BASELINE=1`.
