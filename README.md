# Homologação hospedada do Lote 2 (tickets 08, 09, 10, 13, 14, 22, 23, 26 · PRs #21, #23, #25)

- **Código:** `main` em `2ebd6bf` (inclui a #29, ticket 21), clonada num checkout descartável. O roteiro é o da `main` com as mudanças da [PR do roteiro](https://github.com/viveiro-digital/cartazes/tree/lumamontes/acervo-lote2/scripts/homologacao). Antes, a `main` em `64fe06f` passou pelo roteiro original inteiro. A única falha foi a asserção desatualizada de `immutable` nos Derivados (ver Falhas).
- **Ambiente que fica no ar para o ensaio da Giu e da Luma:** Workers `cartazes-lote2-editor` e `cartazes-lote2-site` (workers.dev), D1 `cartazes-lote2-editor`, R2 `cartazes-lote2-masters`, `-derivatives` e `-lookup`, e token S3 `cartazes-lote2-masters-s3` restrito ao bucket de Matrizes. Turnstile usa as chaves oficiais de teste.
- **Recursos temporários removidos:** a primeira montagem de `cartazes-lote2-*` (64fe06f) e duas montagens de `cartazes-lote2-cpu-*`, usadas na medição de CPU. Todas foram desmontadas com `ambiente.sh --destroy`, incluindo a revogação do token. O `cartazes-lote1-*` foi removido com `ambiente.sh --destroy cartazes-lote1` (Workers, D1 e 3 buckets). Os arquivos locais do lote 1 ficaram fora do alcance do script, que não achou o `ambiente-id`. O token S3 do lote 1 não aparece na conta.
- **Dados:** são 14 Cartazes sintéticos. Macunaíma veio por upload com EXIF e GPS falsos, Pixote por link e os outros 12 são de preenchimento. A Base de apoio é a da ANCINE (27.751 filmes). Os Créditos, a Coleção e o Agente “Estúdio Sintético Homologação” também são sintéticos.

## Resultados (`roteiro.log` em `2ebd6bf`)

| Fluxo | Resultado | Evidência |
| --- | --- | --- |
| Roteiro do Lote 1 (editor, Publicação, site, HTTP) | Todos os passos `ok`. Derivados com `Cache-Control: public, no-cache` (ADR-0005) | [editor](editor.log) · [site](site.log) · [publish](publish.log) |
| Coleções | Criada com quatro Cartazes. Macunaíma foi movida do 4º ao 1º lugar pelo teclado e marcada para publicar. A página respeita a ordem e assina “Seleção da curadoria do Acervo”. O JSON-LD `CollectionPage` não tem autor nem `Person`. Nenhum dos 7 nomes de pessoas do Acervo aparece na página, que também não tem e-mail. `/id/` responde 301, a Coleção está no sitemap e em `/colecoes/`, e a ficha do Filme tem o vínculo | [22](22-colecao-ordem.png) · [23](23-colecoes.png) · [30](30-colecao.png) · [31](31-colecao-celular.png) |
| Direitos | InC-EDU, detentor e crédito da Reprodução aparecem antes da imagem, com o link RightsStatements, “Pedir correção ou retirada” → `/sobre/` (com o contato) e o código no CSV | [21](21-direitos.png) · [32](32-filme-direitos-creditos.png) |
| Retirada | Sem a segunda caixa, a exclusão da Matriz responde 422 e preserva o motivo. Com ela, a exclusão é solicitada. O cancelamento devolve o Cartaz ao estado retirado sem exclusão, e a Matriz continua na API e no Mac. Depois da Publicação, a página mostra o aviso com HTTP 200, `noindex` (cabeçalho e meta) e nenhuma imagem, e `/id/` responde 301. Os 9 Derivados exclusivos respondem 404. O Cartaz sai das páginas estáticas da galeria, dos dois JSON, da busca, da Coleção (3 restantes), do sitemap, do CSV e do dump. `withdrawal_notices` guarda só id, tipo, slug e data, e o motivo fica fora do export | [24](24-retirada-sem-confirmacao.png) · [25](25-retirada-exclusao-solicitada.png) · [26](26-retirada-exclusao-cancelada.png) · [40](40-aviso-retirada.png) · [41](41-busca-sem-retirado.png) · [42](42-colecao-sem-retirado.png) |
| Galeria | No Pixel 5, nenhum JSON é pedido em 3 s sem interação. A primeira busca pede `gallery-index.json` uma única vez. A busca acha `macuna` por prefixo, `macunaina` e `pixotte` com erro de digitação, e `sintetico homologacao` pelo Crédito. A cor `#041f40` fica entre 0,08 e 0,10 do azul de Macunaíma: com o corte 0,10, o resultado é igual ao calculado pela biblioteca do site, e com 0,08 Macunaíma ficaria de fora. A URL fica `?cor=041f40&familia=azul`, o recarregamento mantém o estado e o canonical aponta para a raiz. O formato antigo responde 308 | [35](35-galeria-prefixo.png) · [36](36-galeria-busca-credito.png) · [37](37-galeria-cor-corte.png) · [38](38-galeria-familia.png) |
| Créditos e designer | Macunaíma mostra a grafia registrada e o link para `/design/estudio-sintetico-homologacao/`. A página tem canonical, JSON-LD `Organization` com `alternateName` e um único Filme, e `/id/` responde 301. O sitemap tem só esse Agente. Pixote (só gráfica) e Filme Sintético 01 (sem Créditos) mostram “autoria não identificada” e não têm link de Agente | [20](20-credito-agente.png) · [33](33-pagina-agente.png) · [34](34-autoria-nao-identificada.png) |
| Paleta e receita A | 14 Reproduções e 130 Derivados. As larguras seguem `responsiveWidths` da Matriz, o zoom `zoomWidth` e o share é 1200×630. AVIF 50 e JPEG 85. A Paleta tem até 6 cores, somando 1. A página exibe exatamente as amostras positivas, nenhuma com 0 %, e 6 aparecem como “menos de 0,1%”. `derivatives --all`: 121 URLs e ETags iguais | [publicado](publicado-colecao.log) · [antes](etags-antes.txt) · [depois](etags-depois.txt) |
| Matriz fora do R2 | Sem o HD (sem UUID), as Publicações e o `cleanup-masters` mantêm 13 entradas e 1 Matriz no R2 (`uploads/`=13, `masters/`=1). Com a imagem APFS do `hdiutil`, o UUID configurado e o `backup` conferido, o `cleanup-masters` deixa o R2 com 0/0. Depois, o `fixity` confere 14 Matrizes no Mac e no HD, com 0 divergências. A imagem é desmontada e apagada ao sair | [cli](cli.log) · [sem HD](cleanup-sem-hd.log) · [com HD](cleanup-com-hd.log) · [backup](backup.log) · [fixity](fixity-final.log) |
| Cabeçalhos e Observatory | O site tem CSP `default-src 'none'`, HSTS, XFO, nosniff, Referrer e Permissions-Policy em 5 rotas. O editor tem CSP com `frame-ancestors 'none'`, `no-store` e `noindex`. Observatory: site **A+ (125, 0 falhas)**; editor **A+ (110, 1 falha: SRI no script do Turnstile)** | [site](site.log) · [Observatory site](observatory-cartazes-lote2-site.bibliotecadezines.workers.dev.json) · [Observatory editor](observatory-cartazes-lote2-editor.bibliotecadezines.workers.dev.json) |
| CPU | O gate reprova. Ver abaixo | [medição](cpu/cpu-editor-medicao.log) · [amostras](cpu/amostras.json) · [tail do roteiro](cpu-editor.log) |

## Rodada 2 · Despublicação de Coleção (`main` em `89f3999`)

O `cartazes-lote2` foi atualizado para `89f3999`, que inclui a #29 e a #30, e só o trecho novo `despublicacao.sh` foi executado.

| Passo | Resultado | Evidência |
| --- | --- | --- |
| Despublicar | A Coleção publicada foi marcada para despublicar. Uma Coleção de teste foi criada e despublicada antes de qualquer Publicação | [50](despublicacao/50-colecao-despublicar.png) · [51](despublicacao/51-colecoes-despublicadas.png) |
| Após a Publicação | A Coleção sai de `/colecoes/`, do sitemap, das fichas de Macunaíma e Pixote e da tabela `collections` do export. A página e o `/id/` (301) mostram “Coleção despublicada” com HTTP 200 e `noindex`. A data do aviso é a da Publicação, igual em `withdrawal_notices` e no `<time>` | [52](despublicacao/52-colecao-aviso.png) · [log](despublicacao/publicado-despublicada.log) |
| Nunca publicada | Fica fora do export (inclusive dos avisos) e do CSV e do dump. `/colecoes/<slug>/` e `/id/<public_id>/` respondem 404, e a Coleção não aparece na listagem nem no sitemap | [log](despublicacao/publicado-despublicada.log) |
| Republicar | A listagem, o sitemap, as fichas, o export, a página com a ordem e a assinatura e o `/id/` voltam, e o aviso sai do export | [53](despublicacao/53-colecao-republicar.png) · [54](despublicacao/54-colecao-republicada.png) · [log](despublicacao/publicado-republicada.log) |

O clique e a Publicação aconteceram no mesmo dia, então o ensaio não distingue a data da Publicação da data do clique. Essa diferença está coberta nos testes da #29.

## CPU (gate de 10 ms)

A medição completa foi feita com `cpu-editor.mjs` num ambiente descartável `cartazes-lote2-cpu`, na `main` em `2ebd6bf`. Foram 7 rodadas, com pelo menos 5 amostras em cada um dos 52 cenários, todos com desfecho `ok`. Rotas acima do limite:

| Rota | Mediana (ms) | Máximo (ms) | Amostras ≤ 10 ms |
| --- | ---: | ---: | ---: |
| POST /entrar (exceção conhecida: PBKDF2 sem Access) | 25 | 40 | 0/7 |
| POST /api/publication/images/&lt;id> (imagem pronta com Matriz de 40 MP) | 12 | 16 | 2/7 |
| POST /cartazes/&lt;token> (link com Base) | 8 | 13 | 5/7 |

Todas as outras rotas ficaram ≤ 10 ms em todas as amostras. O `wrangler tail` do roteiro, com Cartazes pequenos, também passou do limite em `POST /cartazes/<token>` (mediana 5, máximo 12, 13/14 dentro), `GET /api/publication/snapshot` (4, 12, 5/6) e `POST /api/publication/images/<id>` (6, 11, 11/12). Uma medição anterior em `64fe06f` deu 15/31 ms em `images` e 8/12 ms no link com Base. É o mesmo diagnóstico da #27.

## Falhas e observações

1. **CPU acima de 10 ms** em duas rotas de escrita, além do login. A correção é grande, então segue como relatório: verificação em lotes ou comprovantes vinculados no `images/<id>` e referência à Base resolvida na seleção, conforme a #27. `GET /api/publication/snapshot` passou de 10 ms uma vez no tail do roteiro, mas não na medição dedicada.
2. **Asserção desatualizada no roteiro:** o `site.mjs` esperava `immutable` nos Derivados, e a ADR-0005 (ticket 14) passou para `public, no-cache`. Corrigido na PR do roteiro. Não há defeito no produto.
3. O editor continua sem HSTS próprio (workers.dev está na pré-carga). O Turnstile não admite SRI.
4. A legenda das fixtures ainda diz “homologação do Lote 1” (texto de `editor.mjs`), sem efeito no ensaio.
