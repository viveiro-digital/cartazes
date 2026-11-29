# Calibração de Derivados e cor

Ensaio local do ticket 08 sobre o SHA `3f54abc`, com Node 24.22.3, sharp 0.35.5 e libvips 8.18.7. As dez Matrizes correspondem às referências de [Cartazes de teste](../docs/cartazes-de-teste.md). As Matrizes, os Derivados e as capturas ficaram no diretório privado da homologação do Lote 1.

## Decisão da Luma em 29/11/2026

A Luma aprovou a receita A, o Color Thief 3.5.0 e os limites atuais de Família de cor e modo cromático. Esses valores já eram os padrões da CLI. A receita A mantém a leitura no zoom dos créditos de Cidade; Campo a um custo de 1.194 KiB, entre os 788 KiB da receita B e os 1.965 KiB da C. No AVIF, a receita B suaviza a textura escura de Pixote. A receita C preserva um pouco mais dos créditos de baixo contraste de O Agente Secreto.

A página do Filme exibe proporções positivas abaixo de 0,1% como “menos de 0,1%”. Amostras com proporção zero ficam fora da Paleta exibida. Os valores armazenados mantêm a precisão original.

O Color Thief representou toda a amostra dos dez Cartazes. O node-vibrant 4.0.4 foi mais rápido, porém os papéis retornados para Câncer representaram 24,3% da amostra e omitiram a Família branca. A amostra é orientada em sRGB, com até 160 px por lado, seis cores e sem exclusão de pixels brancos. Para node-vibrant, cada proporção é a população do papel dividida pelo número de pixels da amostra. Papéis com população zero são omitidos. Os tempos de Paleta são medianas de cinco chamadas após aquecimento.

Limites atuais em OKLCH: preto abaixo de L 0,20, neutro abaixo de C 0,035, branco acima de L 0,92, com pelo menos 5% por amostra de cor. A alternativa usa preto abaixo de L 0,24, neutro abaixo de C 0,045 e pelo menos 8% por Família após somar as amostras. O modo usa o número de Famílias cromáticas, com 0 para P&B, 1 para monocromático, 2 para duotone e 3 ou mais para policromático.

## Derivados

As larguras são limitadas pela Matriz orientada. A imagem de compartilhamento usa JPEG 85 a 1200 × 630 px. Os pesos somam todas as variantes, e o tempo mede uma geração sequencial por receita, incluindo preparação e codificação. A CLI recusou a Matriz de Cidade; Campo (83,9 MP) no limite de 40 MP. A linha desse Cartaz vem do ensaio de codificação privado com a Matriz intacta e o limite desativado só para a medição.

Cidade; Campo fica na comparação privada até haver uma Reprodução autorizada de até 40 MP.

| Receita | Larguras (px) | Zoom (px) | AVIF / JPEG | Total (KiB) | Total (s) |
| --- | --- | ---: | ---: | ---: | ---: |
| A | 320, 480, 640, 960, 1440 | 2400 | 50 / 85 | 9.385,0 | 11,8 |
| B | 320, 640, 960, 1280 | 2000 | 45 / 82 | 7.287,9 | 9,0 |
| C | 320, 480, 640, 960, 1600 | 2800 | 55 / 90 | 11.445,3 | 14,7 |

| Cartaz | Matriz (KiB) | A (KiB / ms) | B (KiB / ms) | C (KiB / ms) |
| --- | ---: | ---: | ---: | ---: |
| | Deus e o Diabo na Terra do Sol (1964) | 3.981,9 | 2.059,9 / 2.303,8 | 1.625,6 / 1.785,6 | 2.686,4 / 3.543,8 |
| | São Paulo, Sociedade Anônima (1965) | 94,8 | 209,0 / 349,1 | 195,4 / 312,2 | 235,2 / 342,5 |
| | Macunaíma (1969) | 118,9 | 271,1 / 371,4 | 252,7 / 407,6 | 304,4 / 373,5 |
| | Meteorango Kid, Herói Intergalático (1969) | 113,1 | 208,5 / 396,2 | 192,5 / 307,1 | 237,8 / 333,1 |
| | Câncer (1972) | 93,6 | 189,7 / 283,3 | 132,7 / 186,5 | 215,4 / 294,5 |
| | Pixote, a Lei do Mais Fraco (1980) | 92,7 | 211,1 / 301,6 | 196,4 / 287,0 | 238,1 / 325,1 |
| | Nove Crônicas para um Coração aos Berros (2012) | 564,7 | 979,2 / 1.581,2 | 803,8 / 1.288,8 | 1.247,3 / 1.600,5 |
| | O Menino e o Mundo (2013) | 138,0 | 661,9 / 998,1 | 496,8 / 738,2 | 772,6 / 963,4 |
| | Cidade; Campo (2024) | 2.140,6 | 2.491,1 / 2.859,4 | 1.746,5 / 2.094,5 | 3.754,3 / 4.827,6 |
| | O Agente Secreto (2025) | 437,0 | 2.103,5 / 2.337,2 | 1.645,6 / 1.570,4 | 1.753,8 / 2.083,5 |

A Matriz de cada fixture sintética local foi codificada com a receita B para simular objetos já publicados. Com nove fixtures, o Worker serviu as 61 URLs anteriores com os mesmos bytes, ETags e cache imutável depois da troca. Com a receita A, apareceram 62 novas URLs e as nove imagens de compartilhamento conservaram suas URLs. Duas execuções de `cartazes derivatives --all` restauraram 71 Derivados cada, com URLs, bytes e ETags iguais. [ADR-0005](../docs/adr/0005-derivados-nomeados-pelo-hash-do-conteudo.md).

## Paletas e Famílias

| Cartaz | Biblioteca | Paleta (% por amostra) | Tempo (ms) | Limites atuais | Limites alternativos |
| --- | --- | --- | ---: | --- | --- |
| | Deus e o Diabo na Terra do Sol (1964) | Color Thief 3.5.0 | `#d7c2a5` 48,5%, `#61584f` 20,1%, `#2e2c28` 17,1%, `#958470` 12,7%, `#1e1f22` 1,6%, `#f7fdfd` 0,0% | 6,3 | Laranja, Cinza, Marrom / Duotone | Laranja, Cinza / Monocromático |
| | Deus e o Diabo na Terra do Sol (1964) | node-vibrant 4.0.4 | `#b9a78e` 67,8%, `#585048` 5,9%, `#f1ebe4` 3,3%, `#87733f` 0,6% | 4,6 | Laranja, Cinza / Monocromático | Cinza / P&B |
| | São Paulo, Sociedade Anônima (1965) | Color Thief 3.5.0 | `#d0bfa6` 58,5%, `#fe5e25` 25,7%, `#644f47` 10,5%, `#2d110a` 4,7%, `#cfe1cd` 0,4%, `#5a434c` 0,2% | 7,4 | Laranja, Vermelho, Cinza / Duotone | Cinza, Vermelho / Monocromático |
| | São Paulo, Sociedade Anônima (1965) | node-vibrant 4.0.4 | `#d8c8b5` 50,5%, `#bb7a62` 14,8%, `#4c3633` 13,1%, `#fb5c2a` 13,1%, `#fb4b18` 8,6% | 3,5 | Cinza, Vermelho / Monocromático | Cinza, Vermelho / Monocromático |
| | Macunaíma (1969) | Color Thief 3.5.0 | `#c79b44` 45,7%, `#448d95` 18,7%, `#c9c3ab` 13,9%, `#6d5226` 11,4%, `#3a2d13` 5,3%, `#4b344a` 4,9% | 5,3 | Laranja, Azul, Cinza, Marrom / Policromático | Laranja, Azul, Cinza, Marrom / Policromático |
| | Macunaíma (1969) | node-vibrant 4.0.4 | `#c19a4d` 47,0%, `#326569` 20,0%, `#b6c5b5` 16,2%, `#6b763c` 9,1%, `#603e2c` 7,8% | 3,4 | Laranja, Azul, Cinza, Verde, Marrom / Policromático | Laranja, Azul, Cinza, Verde / Policromático |
| | Meteorango Kid, Herói Intergalático (1969) | Color Thief 3.5.0 | `#d7d8bf` 39,3%, `#e96400` 22,3%, `#5d671f` 15,3%, `#2d3b1b` 11,8%, `#0c718b` 7,8%, `#2b5689` 3,6% | 5,2 | Cinza, Laranja, Verde, Azul / Policromático | Cinza, Laranja, Verde, Azul / Policromático |
| | Meteorango Kid, Herói Intergalático (1969) | node-vibrant 4.0.4 | `#dbdcc9` 36,8%, `#1c5a48` 34,9%, `#cb6826` 20,1%, `#ef526e` 6,3%, `#878a76` 1,9% | 3,1 | Cinza, Verde, Marrom, Vermelho / Policromático | Cinza, Verde, Marrom / Duotone |
| | Câncer (1972) | Color Thief 3.5.0 | `#f8f7f3` 45,8%, `#e4e3e7` 35,1%, `#292724` 14,1%, `#7a7874` 2,8%, `#454245` 1,7%, `#dde2e3` 0,6% | 4,5 | Branco, Cinza / P&B | Branco, Cinza / P&B |
| | Câncer (1972) | node-vibrant 4.0.4 | `#373634` 19,0%, `#989899` 5,2%, `#7c7478` 0,1% | 2,6 | Cinza / P&B | Cinza / P&B |
| | Pixote, a Lei do Mais Fraco (1980) | Color Thief 3.5.0 | `#461e13` 63,6%, `#ddbf7c` 20,5%, `#b56a42` 15,2%, `#514252` 0,5%, `#a61915` 0,1%, `#60605c` 0,0% | 5,4 | Vermelho, Amarelo, Marrom / Policromático | Vermelho, Amarelo, Marrom / Policromático |
| | Pixote, a Lei do Mais Fraco (1980) | node-vibrant 4.0.4 | `#421d13` 59,8%, `#e1a255` 26,0%, `#8e5c41` 12,0%, `#a49c90` 2,0% | 3,4 | Vermelho, Laranja, Marrom / Policromático | Vermelho, Laranja, Marrom / Policromático |
| | Nove Crônicas para um Coração aos Berros (2012) | Color Thief 3.5.0 | `#c7bba5` 81,3%, `#493b32` 10,8%, `#8b6b55` 6,7%, `#e9a56f` 1,1%, `#777a99` 0,0%, `#9da8a7` 0,0% | 5,1 | Cinza, Marrom / Monocromático | Cinza / P&B |
| | Nove Crônicas para um Coração aos Berros (2012) | node-vibrant 4.0.4 | `#c5b6a1` 86,5%, `#453831` 9,0%, `#8b654b` 0,8%, `#eee3d6` 0,2% | 3,2 | Cinza / P&B | Cinza / P&B |
| | O Menino e o Mundo (2013) | Color Thief 3.5.0 | `#4fbadc` 78,4%, `#d18555` 10,5%, `#103265` 4,9%, `#ad66a7` 3,4%, `#006f94` 2,5%, `#67c336` 0,3% | 5,7 | Azul, Laranja / Duotone | Azul, Laranja / Duotone |
| | O Menino e o Mundo (2013) | node-vibrant 4.0.4 | `#1da9d9` 51,1%, `#87c6db` 19,2%, `#d4b5a6` 19,0%, `#46564a` 7,7%, `#563e87` 3,1% | 3,4 | Azul, Laranja, Cinza / Duotone | Azul, Cinza / Monocromático |
| | Cidade; Campo (2024) | Color Thief 3.5.0 | `#cfc9b2` 31,0%, `#342b1e` 30,5%, `#1b1e2a` 29,5%, `#887a59` 7,2%, `#1f2a2c` 1,4%, `#b0b1b8` 0,3% | 5,3 | Cinza, Amarelo / Monocromático | Cinza, Preto / P&B |
| | Cidade; Campo (2024) | node-vibrant 4.0.4 | `#cecaae` 30,7%, `#795f42` 11,7%, `#6d7d91` 0,3% | 3,0 | Amarelo, Marrom / Duotone | Cinza, Marrom / Monocromático |
| | O Agente Secreto (2025) | Color Thief 3.5.0 | `#dcd0bc` 60,5%, `#352314` 19,0%, `#7b502e` 16,1%, `#c38438` 2,9%, `#f3f9f8` 0,8%, `#f7f7fb` 0,7% | 8,4 | Cinza, Marrom / Monocromático | Cinza, Marrom / Monocromático |
| | O Agente Secreto (2025) | node-vibrant 4.0.4 | `#f0eae4` 47,4%, `#a47c4f` 22,6%, `#342315` 18,7%, `#754228` 10,8% | 3,5 | Branco, Marrom / Monocromático | Branco, Marrom, Cinza / Monocromático |
