# Evidência local da rodada 1

O roteiro `scripts/homologacao/creditos.mjs` foi executado com Chromium em viewport Pixel 5, Turnstile de teste e D1/R2 locais isolados. Os nove arquivos registram o percurso da PR #26 com dois Cartazes sintéticos.

- [Crédito em duas abas](07-conflito-credito.png) — após HTTP 409, “Nota da primeira aba” fica em “Seu envio anterior” e o campo editável contém “Rodapé conferido”, gravado pela outra aba.
- [Edição do Agente](08-agente-editado.png) — o nome muda no Editor antes da primeira Publicação. O site usa `/design/estudio-orbita-revista/` e o endereço curto redireciona para esse slug.
- [Metadados de design em duas abas](09-conflito-design.png) — após HTTP 409, a nota anterior fica disponível para consulta e o formulário mantém “Gravura”, gravado pela outra aba.
- [Perfil público](05-pagina-agente.png) — os dois Cartazes, com links para os Filmes, continuam encontráveis pela variante sem acento.

Os testes de integração da PR cobrem a alteração de nome, tipo e variantes depois da Publicação, preservando slug e link permanente, e o desaparecimento e retorno do perfil ao mesmo endereço. A captura de navegador cobre o perfil ativo. O aviso genérico sem imagem, sem canonical e fora do sitemap foi verificado no build local pelo teste do site.
