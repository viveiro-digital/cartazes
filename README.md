# Homologação hospedada do Lote 3 (tickets 24, 25, 19, 17, 12, 18 e 15 · #38)

- **Código:** `main` em `d934f5b`, clonada num checkout descartável. O roteiro é o da `main` mais a [PR #39](https://github.com/viveiro-digital/cartazes/pull/39), que acrescenta `fluxos.sh` e `lancamento.sh` e corrige `cpu-editor.mjs` e `publicado.mjs`.
- **Ambiente que fica no ar para o ensaio:** Workers `cartazes-lote3-editor` e `cartazes-lote3-site` (workers.dev), D1 `cartazes-lote3-editor`, R2 `cartazes-lote3-masters`, `-derivatives` e `-lookup`, e token S3 `cartazes-lote3-masters-s3` restrito ao bucket de Matrizes. O Turnstile usa as chaves oficiais de teste. O ambiente passou pelo `launch` e voltou ao Pré-lançamento (ver URLs e lançamento).
- **Recursos temporários removidos:** `cartazes-lote3-cpu-*` (Worker, D1, 3 buckets e token S3), usado na medição de CPU. O `cartazes-lote2-*` foi desmontado com `ambiente.sh --destroy cartazes-lote2`.
- **Dados:** todos sintéticos. São 13 Filmes e 14 Cartazes reais (`is_test=0`), entre eles Macunaíma (upload), Pixote (link), os Filmes Sintéticos de preenchimento, Farol de Papel com Cartaz principal e adicional e A Mordida (Filme só do Wikidata). Há também uma Coleção e um Agente. A Base de apoio ativa cruza ANCINE e Wikidata e traz sugestões do TMDB para a lista de teste.
- **TMDB:** o token real foi usado só pela CLI. Nenhuma imagem do TMDB foi capturada: o fluxo 17 registra só contagens e estados.

## Roteiro original (`roteiro.log`)

Todos os passos passaram, com duas exceções. As duas eram expectativas antigas do script, já corrigidas na #39:

- **Fora do export:** desde o 15, o export conserva uma linha só com o endereço do Filme retirado (id, `public_id` e slug, sem título nem metadados) para servir o aviso. Sem a falha, o restante da conferência passou: o título não aparece no CSV nem no dump, e o motivo fica fora do export.
- **Direitos visíveis:** o link “Pedir correção ou retirada” agora aponta para `/sobre/#correcao-ou-retirada` (25), e a âncora existe. As demais asserções desse passo não rodaram nesta execução, mas elas são as mesmas do Lote 2.

Observatory: site **A+ (125, 0 falhas)** e editor **A+ (110, 1 falha: SRI do Turnstile)**. Os cabeçalhos de segurança passaram em 5 rotas do site e no editor, ainda sem HSTS próprio no editor ([site](site.log) · [cli](cli.log)).

## Fluxos novos

| Ticket | Resultado | Evidência |
| --- | --- | --- |
| 24 · cores | Até 3 cores e Família combinadas por E: 4 ∩ 4 ∩ 6 → 1 Cartaz, igual à interseção dos filtros isolados. O link `?cor=1b3657,e4734b&familia=azul` aberto em outra aba devolve a mesma seleção. Remover uma cor muda o resultado e a URL, e Voltar restaura os dois estados anteriores. Etiquetas com “Remover …”, e “Adicionar cor” fica desabilitado com 3 filtros. **p95 hospedado (Pixel 5, CPU 4×):** frio 553 ms para a navegação completa, com rede real e contexto novo; quente 34,5 ms para a 3ª cor | [log](galeria-hospedada.log) · [tempos](galeria/galeria-desempenho.json) · [captura](galeria/galeria-tres-filtros.png) |
| 12 · Recortes | Os parâmetros ficam em português (`decada`, `letreiro`). Nenhum JSON é pedido antes da interação, e `gallery-facets.json` só é pedido ao abrir “Recortes”. `?q=macunaima&cor=1b3657&decada=1960&letreiro=mao` devolve a interseção das quatro buscas isoladas | [log](galeria-hospedada.log) · [captura](galeria/galeria-recortes-cor-busca.png) |
| 19 · Cartaz | No celular, uma legenda vazia dá 422, põe o foco no campo e preserva a Fonte. A troca de imagem deixa o Cartaz na fila, e o Derivado anterior continua acessível com os mesmos bytes. Uma Fonte repetida mostra o aviso com o link para o Cartaz existente. O Cartaz adicional, sem Crédito (“autoria não identificada”), ganha `/filmes/farol-de-papel-2024/<id>/` com título e descrição próprios. Ele aparece no sitemap, e os dois `/id/` respondem 301. A primeira tentativa hospedada perdeu o envio direto ao R2 por timeout; a repetição passou inteira | [01](cartaz-adicional/01-edicao-erro.png) · [02](cartaz-adicional/02-edicao-na-fila.png) · [03](cartaz-adicional/03-cartaz-adicional.png) · [04](cartaz-adicional/04-fonte-repetida.png) · [05](cartaz-adicional/05-filme-e-cartaz-principal.png) · [06](cartaz-adicional/06-cartaz-adicional-publicado.png) |
| 17 · Wikidata e TMDB | Base com 29.104 Filmes: 855 pares ANCINE+Wikidata, 1.353 só do Wikidata e 10/10 da lista de teste com sugestões. “Seja o que Deus Quiser!” aparece com a grafia do Wikidata (ANCINE + Wikidata). “A Mordida” (2019), só do Wikidata, aparece na busca, foi cadastrado com imagem sintética e publicado com `sameAs` para o QID. Com o token real, a busca mostra as sugestões do TMDB, as miniaturas carregam e a atribuição aparece. A sugestão escolhida preenche a Fonte com “TMDB (The Movie Database)” e a página de pôsteres e marca o Cartaz de teste (#38). A Publicação recusa a imagem: “A origem registrada requer revisão…” (ADR-0004). Na página Sobre, a atribuição e o logo do TMDB estão presentes | [log](base-apoio-tmdb.log) · [relatório da Base](lookup-relatorio.md) |
| 25 · buscadores | As 19 páginas do sitemap têm título e descrição únicos, um `h1` e canonical. O sitemap de imagens tem 16 imagens e nenhum retirado. Nenhum `ImageObject` tem `license` nem `acquireLicensePage`, e o `sameAs` do Wikidata aparece em A Mordida. **Validador do schema.org:** respondeu com o captcha do Google (HTTP 302/405/429), inclusive no navegador. A conferência local pelo vocabulário oficial deu 0 erros em Filme (`VisualArtwork`, `ImageObject`, `Movie`, `Person`), designer (`ProfilePage`, `Organization`) e Coleção (`CollectionPage`). A galeria não tem JSON-LD quando nenhuma imagem tem crédito. **Lighthouse 13.6.0 no celular** (SEO · acessibilidade · desempenho): galeria 69 · 100 · 79; Filme, designer e Coleção 61 · 100 · 100. Em todas, a indexabilidade falha, como esperado no Pré-lançamento | [log](descoberta-hospedada.log) · [Lighthouse](lighthouse.log) · [galeria](lighthouse-galeria.json) · [Filme](lighthouse-filme.json) · [designer](lighthouse-designer.json) · [Coleção](lighthouse-colecao.json) |
| 18 · Dataset | O pacote foi gerado do export do ambiente. Duas montagens deram bytes iguais. Frictionless 5.18.1 válido, `SHA256SUMS` conferido, CC0 com crédito à ANCINE. Com 2 Cartazes de teste publicados, o pacote ficou só com os 14 reais e sem o retirado. Fontes sintéticas: a query foi removida, a URL com token e o link do Drive ficaram sem URL, e a coleção particular virou “Coleção particular”. O JSON-LD Dataset fica desligado até a release (`config/site.json`). Nenhuma release nem depósito no Zenodo | [log](dataset-teste.log) · [descritor](dataset-teste/datapackage.json) · [qualidade](dataset-teste/quality-report.md) |
| 15 · URLs e lançamento | Ver abaixo | [log](lancamento.log) · [etapa 1](lancamento-etapa1.log) · [reversão](reversao.log) · [dry-run](launch-dry-run.log) · [launch](launch.log) |

## URLs e lançamento

O `definitiveOrigin` recusa `*.workers.dev` (o roteiro confirma a recusa). Por isso o `launch --confirm` usou a origem fictícia `https://cartazes-lote3.example` no `site_url` do ambiente, por decisão da coordenação.

- **Pré-lançamento:** o título corrigido mantém a URL. A troca de slug publica o slug novo, e o antigo dá 404 (o Pré-lançamento hospedado não serve o histórico). `/filmes/x` responde 301 para `/filmes/x/`.
- **Preparação:** Filme Sintético 03 e 04 foram marcados como teste com `test-flag --apply`. Foram criados o “Agente Sintético de Teste”, exclusivo do 03, e a “Coleção Sintética de Teste”, publicada. As quatro páginas respondiam 200.
- **Dry-run:** o inventário lista os 4 Cartazes de teste (incluindo as duas Reproduções tmdb), 18 Derivados, o Agente e a Coleção, e não grava `launch_state`.
- **`launch --confirm`:** o D1 ficou sem Cartazes, Coleções ou Agente de teste, com `launch_state` limpo e concluído. O export tem os 14 Cartazes reais e a origem do lançamento, e os Derivados de teste sumiram do R2 (uma leitura transitória da API foi repetida e deu 404). O build passou a ter `robots.txt` com `Allow` e nenhum `noindex`. **Enquanto o lançamento valia, o workers.dev só respondia 301 para a origem fictícia** em `/`, `/robots.txt`, `/sitemap.xml` e nas páginas de teste. Ele nunca serviu página indexável.
- **Depois do lançamento:** a troca de slug responde 301 para o slug novo, a fusão (05 → 06) responde 301 para o Filme que ficou e a forma sem barra final responde 301. O gate do build recusa uma URL publicada ausente (“URLs publicadas desapareceram”).
- **Reversão:** `launch_state` foi apagado no D1, o `site_url` voltou ao workers.dev e o título foi devolvido para gerar a Publicação. `robots.txt` voltou a `Disallow: /`, `X-Robots-Tag: noindex` e a meta `noindex` voltaram, e as páginas e o Derivado de teste respondem 404.

## CPU (gate de 10 ms)

A medição completa foi feita com `cpu-editor.mjs` num ambiente descartável `cartazes-lote3-cpu`. Foram 7 rodadas, com pelo menos 5 amostras por cenário e todos os desfechos `ok`. O gate reprova nestas rotas:

| Rota | Mediana (ms) | Máximo (ms) | Amostras ≤ 10 ms |
| --- | ---: | ---: | ---: |
| POST /entrar (exceção até o Access) | 23 | 34 | 0/7 |
| POST /api/publication/images/&lt;id&gt; (imagem pronta, Matriz de 40 MP) | 11 | 16 | 3/7 |
| POST /base-de-apoio/vinculos | 3 | 13 | 6/7 |
| POST /cartazes/editar/&lt;id&gt;/&lt;token&gt; (metadados) | 4 | 12 | 6/7 |
| POST /cartazes/&lt;token&gt; (arquivo PNG 40 MP) | 5 | 12 | 5/7 |
| GET / | 4 | 11 | 12/13 |

No `wrangler tail` do roteiro, também passam do limite `GET /` (máximo de 16 ms, 2 de 36) e `POST /api/publication/complete` (11 ms, 1 de 5). **Painel (`exceededCpu`):** pela API GraphQL `workersInvocationsAdaptive`, o editor teve 947 requisições entre 00:00 e 02:00 UTC, todas com status `success`. Nenhuma teve `exceededResources` e nenhuma deu erro. A CPU teve P50 de 1,6 ms, P99 de 26,3 ms e máximo de 53,1 ms ([consulta](exceededcpu-editor.json)). O site teve 1.935 requisições, com máximo de 6,8 ms.

[Medição](cpu/cpu-editor-medicao.log) · [amostras](cpu/amostras.json) · [tail do roteiro](cpu-editor.log) · [tail dos fluxos](cpu-fluxos.log)

## Achados

- **CLS de 0,50 na galeria no celular** (Lighthouse e `PerformanceObserver`). A causa é o formulário de busca, que nasce `hidden` e aparece quando o script assume (`site/src/lib/gallery-client.ts`, `form.hidden = false`), empurrando a lista. Sem JavaScript, o CLS é 0. A correção mexe em UX e CSP: reservar o espaço do formulário ou mostrá-lo com `<noscript>` para esconder.
- **Lighthouse `robots-txt` nas páginas de Filme, designer e Coleção:** a CSP `connect-src` dessas páginas bloqueia o fetch que o Lighthouse faz do `robots.txt`. É artefato da ferramenta, porque o arquivo responde normalmente.
- **Validador do schema.org** inacessível para automação (captcha do Google). A validação manual entra no ensaio e na lista de lançamento.
- **Reversão de lançamento:** sem mudança na fila, a CLI não exporta. A reversão precisa de uma edição real para republicar. Isso só afeta o ensaio, porque a reversão não é um fluxo do produto.
