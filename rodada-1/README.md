# Rodada 1 da galeria

Ensaio local do SHA `af4d34d4d25c3686180d57a7609635a1394a2d71`. Chrome 158, perfil Pixel 5 (393 × 727 CSS px, DPR 2,75), CPU 4× mais lenta em Apple M2 Pro, rede local. Cada Cartaz tem seis variantes AVIF/JPEG de 320, 640 e 960 px nas qualidades da receita A, com SHA-256 próprio por variante, legenda, texto alternativo e Paleta variada. O preview serve os arquivos de imagem dos primeiros 100 Cartazes. Todos os registros e seus hashes entram nos dois JSONs.

| Medida | 500 Cartazes | 10.000 Cartazes |
| --- | ---: | ---: |
| HTML, CSS e JS antes da interação, bruto / gzip | 37.968 / 10.603 B | 37.969 / 10.603 B |
| Índice antes da interação | 0 B | 0 B |
| Índice sob demanda, bruto / gzip | 155.418 / 38.253 B | 3.112.973 / 747.543 B |
| Dados dos cartões sob demanda, bruto / gzip | 422.922 / 156.141 B | 8.479.418 / 3.110.110 B |
| Navegação até controles disponíveis, mediana | 132,5 ms | 163,6 ms |
| Envio da primeira busca até a atualização visual, mediana | 83,8 ms | 576,8 ms |
| Cor / busca com dados carregados, p95 | 36,2 / 36,7 ms | 84,0 / 35,0 ms |

Cinco execuções frias por tamanho, cada uma em contexto novo. O tempo dos controles é observado antes de enviar a busca. O tempo da primeira busca inclui transferência, decodificação, indexação e atualização até o segundo frame. A tabela inicial cobre HTML, CSS e JS, com os Derivados estáticos à parte. As medições individuais registram as durações de fetch, os bytes codificados e as tarefas longas observadas. Em 500 Cartazes, nenhuma tarefa longa foi observada durante a primeira busca. Em 10.000, as tarefas longas chegaram a 309 ms.

- [500 Cartazes](500/medicao.json)
- [10.000 Cartazes](10000/medicao.json)
- [Busca por prefixo após recuperar o índice](10000/recuperacao.png)
- [Filtro por cor e Família no link compartilhado](10000/vermelho-link-compartilhado.png)
- [Paginação sem JS](10000/sem-js-pagina-2.png) e [retorno ao ponto do Cartaz](10000/voltar-ao-cartaz.png)

## Reprodução

Use os passos do [primeiro ensaio](../README.md) com o SHA acima, incluindo `gallery-cards.json` na cópia dos assets. Passe `500` ou `10000` como terceiro argumento de `galeria-fixture.mjs` e defina `EXPECTED_FILMS` com o mesmo número ao executar `galeria.mjs`. Foram usados 8826/8827 para 500 e 8828/8829 para 10.000, com `CARTAZES_SITE_URL` alinhada à porta de cada preview e estado isolado.
