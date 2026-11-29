# Ensaio local do ticket 17

O roteiro [validar.mjs](validar.mjs) usa o editor Wrangler local com D1 e R2
isolados. Aplique todas as migrações locais antes de iniciar o Worker. Use um
estado vazio e as [chaves oficiais de teste do Turnstile](https://developers.cloudflare.com/turnstile/troubleshooting/testing/). O roteiro usa
`giu@example.test` / `synthetic password` e os tokens sintéticos definidos no
arquivo. Configure `EDITOR_URL` com a porta local, `PLAYWRIGHT_CORE` com o
diretório do pacote e `CHROME` com o caminho do executável, quando necessário.

```sh
node evidencias/ticket-17/validar.mjs
```

| Cenário | Captura |
| --- | --- |
| Erro temporário na Base de apoio | [01-erro.png](01-erro.png) |
| Nova busca e resultado exclusivo do Wikidata | [02-recuperacao.png](02-recuperacao.png) |
| Grafia do Wikidata, sugestões, atribuição do TMDB e buscas externas | [03-sugestao.png](03-sugestao.png) |
| Reprodução selecionada por teclado e bloqueada pela origem | [04-bloqueio.png](04-bloqueio.png) |
| Aviso de renovação no quinto mês | [05-renovacao.png](05-renovacao.png) |
| Base vencida e recuperação pelo cadastro manual | [06-cadastro-manual.png](06-cadastro-manual.png) |

Todos os Filmes e miniaturas das capturas são sintéticos. O script também
confere o resultado da Publicação e a detecção de QID ausente no `lookup diff`.
O [relatório de cobertura](cobertura.md) foi gerado separadamente com
ANCINE e Wikidata reais e chamadas de metadados ao TMDB para a lista de dez
Filmes. Nenhum arquivo de imagem retornado pelo TMDB foi baixado ou publicado.

O [diagnóstico do login local](login-local.md) registra a comparação da main e da PR #34 e a causa do HTTP 401.
