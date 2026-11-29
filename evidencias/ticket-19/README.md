# Validação local do ticket 19

Ensaio com um Filme e dois Cartazes sintéticos no Chromium emulado como Pixel 5. O roteiro `scripts/homologacao/cartaz-adicional.mjs` foi executado com Turnstile de teste, Wrangler local e estado D1/R2 próprio. O Editor respondeu na porta 8834 e o site na 8837. A Publicação foi executada pela CLI local.

| Captura | O que foi conferido |
|---|---|
| [01](01-edicao-erro.png) | Edição com erro na legenda, foco no campo e valores preservados. |
| [02](02-edicao-na-fila.png) | Edição recuperada por teclado e imagem substituta aguardando processamento. |
| [03](03-cartaz-adicional.png) | Cadastro a partir da ficha, com aviso de que o principal será preservado. |
| [04](04-fonte-repetida.png) | Foco no aviso, link para o Cartaz existente e confirmação acessível por teclado. |
| [05](05-filme-e-cartaz-principal.png) | Página principal com a edição e o link do Cartaz adicional. |
| [06](06-cartaz-adicional-publicado.png) | Página pública do Cartaz adicional sem Crédito. |

O roteiro também conferiu a igualdade dos bytes do Derivado anterior, a presença das duas páginas no sitemap, os dois redirecionamentos 301 e um único Cartaz na galeria. Os testes de integração exercitaram os cadastros paralelos, a conclusão de uma Publicação com revisão desatualizada e a recuperação após erro no processamento de uma imagem substituta.
