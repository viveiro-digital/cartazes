# Evidências locais do ticket 06

PR #11, commit `c4289eb07bbd151747a42c9f9b6a2c80ca20abac`. Node 24.22.3, Wrangler local e Chromium com Playwright.

- `cadastrar.mjs` gravou 15 Cartazes sintéticos pelo formulário. O script cria uma sessão de teste no D1 local para isolar o ensaio do Turnstile. A CLI gerou 14 Reproduções prontas e manteve na fila a Reprodução inacessível do Cartaz 15.
- `ensaiar.mjs` verificou a galeria, a página 2, o Filme e a recuperação da 404. Asserções e capturas cobrem teclado, foco visível, posição estável do conteúdo ao focar o atalho, restauração de rolagem, foco no Cartaz no retorno e zoom por gesto no dispositivo emulado.
- `ensaio.json` contém a árvore de acessibilidade e os resultados de axe-core 4.14.1 para desktop e celular. A árvore expõe um link, uma legenda e uma descrição visual por Cartaz examinado. O ensaio não aferiu a fala de um leitor de tela físico.
- `share-filme-13.jpg` é o JPEG de 1200 × 630 baixado do `og:image` do Filme 13. A galeria não contém tags de script. O Filme contém somente um bloco de dados JSON-LD.
- `headers.txt` registra o 301 HTTP→HTTPS em chamada direta ao Worker e respostas locais 200, 404 e 301 com TLS. A nota do Observatory fica para a homologação hospedada.
- `sitemap.xml` tem 16 entradas (duas páginas da galeria e 14 Filmes) e exclui o Cartaz sem Reprodução pronta. `lastmod` fica para o ticket 15.
- `nu.log` registra zero erros em HTML/CSS. O aviso informativo de `role="list"` é esperado para listas com marcadores removidos. `jsonld.log` registra 14 documentos expandidos e conferidos no vocabulário Schema.org. O sitemap passou no XSD oficial.
- `lighthouse.json` registra desempenho móvel local de 100 na galeria e no Filme. `checks.log` registra os 31 testes e os demais checks locais.

## Reproduzir o ensaio

A partir da raiz do checkout, siga as instruções locais do editor e da CLI com um diretório de persistência novo. Use as portas 8840 para o editor e 8841 para o site. Configure a CLI com o checkout atual e as URLs locais e passe o mesmo token sintético ao editor e à CLI:

- `SESSION_SECRET=synthetic-session-for-ticket06-local-only`
- `PUBLICATION_TOKEN=synthetic-publication-for-ticket06-local-only`
- `CARTAZES_PUBLICATION_TOKEN=synthetic-publication-for-ticket06-local-only`

Instale `playwright` e `axe-core` junto aos scripts de evidência e tenha o Google Chrome instalado. Rode `node /caminho/cadastrar.mjs /caminho/ensaio`, onde `/caminho/ensaio/state` é a persistência local. Execute `cartazes publish` e inicie o site. Rode `node /caminho/ensaiar.mjs /caminho/saída` para gravar as capturas e os resultados.
