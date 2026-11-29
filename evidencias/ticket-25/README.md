# Ticket 25

Playwright com Chrome, viewport Pixel 5 e export sintético. As capturas 01 a 05 foram feitas sem JavaScript. As capturas 06 e 07 registram a resposta à falha 503 do índice e a busca recuperada. O Worker local manteve a política do Pré-lançamento.

O XML é a resposta local de sitemap. O arquivo `schema-org.json` resume os resultados do validador do Schema.org com o HTML sintético das quatro páginas. O arquivo `lighthouse.json` resume Lighthouse móvel 13.6.0. O bloqueio de indexação foi esperado. Em Filme, designer e Coleção, a política CSP impediu a consulta a `robots.txt` dentro da auditoria do Lighthouse. O teste HTTP direto confirmou o arquivo e o bloqueio.
