# Evidência local do ticket 10

Implementação testada em `4b1dc6b`, com Node 24.22.3, Wrangler local, D1 e R2 isolados e Chromium em viewport Pixel 5. O roteiro `scripts/homologacao/creditos.mjs` passou pelo login com as chaves oficiais de teste do Turnstile, pelo Editor, pela CLI de Publicação e pelo site. Os dois Cartazes e todos os dados são sintéticos.

| Captura | Asserções |
| --- | --- |
| [01](01-editor-erro.png) | HTTP 422 ao informar variante sem nome de exibição. O campo recebe o foco e os dados digitados são preservados. |
| [02](02-editor-recuperado.png) | Envio por Enter após corrigir o nome. A fila de Créditos mostra “A” e a gráfica separadamente. |
| [03](03-busca-variante.png) | “orbita grafica” encontra os dois Cartazes creditados ao estúdio. |
| [04](04-filme-creditos.png) | “A” aparece sem link, “Gráfica” tem seu Crédito e a direção do Filme segue texto. |
| [05](05-pagina-agente.png) | Perfil com os dois Filmes, URL canônica no sitemap, JSON-LD de Organização e link permanente 301. |
| [06](06-autoria-nao-identificada.png) | Um Cartaz com apenas Crédito de gráfica mostra “autoria não identificada”. |

A CLI gerou duas Reproduções prontas e nenhum erro. A indexação efetiva continua bloqueada pelo `noindex` de Pré-lançamento. A homologação hospedada pertence ao lote.
