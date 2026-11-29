# Acervo de cartazes do cinema brasileiro

Acervo visual de cartazes de filmes brasileiros, curado pela Giu, que destaca a arte da peça e quem a fez. O código usa os termos em inglês indicados entre parênteses; a interface e o conteúdo usam os termos em português.

## Bases

**Acervo** (`archive`):
O conjunto de Cartazes que a Giu curou. O build do site lê o Acervo exclusivamente pelo export `archive.sqlite`.
_Evitar_: banco, catálogo, base do site

**Base de apoio** (`lookup`):
Lista de Filmes e sugestões de imagem vindas de fontes externas, montada só para facilitar o cadastro. Não é o Acervo e nunca o altera.
_Evitar_: base de cadastro, base de filmes

**Dataset aberto**:
A publicação pública dos dados do projeto: uma camada de Filmes (ANCINE e Wikidata) e uma camada de Cartazes com Metadados de design.
_Evitar_: base aberta (quando houver ambiguidade com a Base de apoio)

## Obras e peças

**Filme** (`Film`):
Obra cinematográfica não seriada, de ficção, documentário ou animação, que tem o Brasil entre os países de origem, inclusive em coprodução minoritária, de qualquer duração. Filme estrangeiro só rodado no Brasil não é Filme do Acervo.
_Evitar_: obra, título

**Cartaz** (`Poster`):
Uma peça gráfica impressa de um Filme. Tamanhos diferentes da mesma peça são o mesmo Cartaz; mudar a arte ou o texto impresso (por exemplo, num relançamento com louros novos) faz outro Cartaz.
_Evitar_: pôster, arte, imagem

**Cartaz principal** (`is_primary`):
O Cartaz que representa o Filme na galeria. Cada Filme tem no máximo um.

**Reprodução** (`Reproduction`):
Um registro digital de um Cartaz: uma foto, uma digitalização ou um arquivo recebido. Um Cartaz pode ter várias; uma delas é a exibida.
_Evitar_: imagem (para a entidade), foto, scan

**Matriz** (`master`):
O arquivo de uma Reprodução tal como chegou, guardado sem nenhuma alteração.
_Evitar_: original, arquivo-fonte

**Derivado** (`derivative`):
Versão de uma Matriz gerada para a web. É sempre reproduzível a partir da Matriz com a mesma receita (tamanho, formato, qualidade e versões do codificador). O nome vem do hash do próprio conteúdo, por isso uma URL de Derivado nunca muda de bytes (ADR-0005).
_Evitar_: miniatura, versão otimizada

## Pessoas e fontes

**Agente** (`Agent`):
Pessoa ou estúdio que criou um Cartaz (design, ilustração, fotografia, direção de arte, gráfica). Tem um nome de exibição e variantes de grafia. A direção do Filme não é Agente.
_Evitar_: autor, artista, designer (como nome da entidade)

**Crédito** (`Credit`):
A atribuição de um papel num Cartaz, com o nome exatamente como a fonte o registra. O vínculo com um Agente é opcional.
_Evitar_: autoria, assinatura

**Fonte** (`Source`):
Onde um Cartaz ou uma Reprodução foi encontrado ou atestado: um acervo institucional, uma loja, uma base de filmes, uma coleção particular, a imprensa.
_Evitar_: referência, origem

**Declaração de direitos** (`rights_statement`):
A situação de direito autoral de um Cartaz, escolhida de uma lista padrão de acervos.
_Evitar_: licença (o projeto não licencia as imagens)

## Curadoria

**Metadados de design**:
Os dados que descrevem a peça como objeto visual: cores, tipografia do título, técnica, composição e elementos impressos. Alguns são calculados da Reprodução exibida; os demais são preenchidos ou revisados pela Giu.
_Evitar_: tags, atributos

**Paleta** (`palette`):
As cores dominantes da Reprodução exibida, com a proporção de cada uma.

**Família de cor** (`color_families`):
Um nome de cor amplo, como vermelho ou azul, usado para navegar. A Paleta pode render várias Famílias de cor, e a Giu pode corrigir a lista.
_Evitar_: categoria de cor

**Recorte** (`facet`):
Um eixo visual pelo qual a galeria pode ser filtrada, como Família de cor, técnica ou década. O filtro é o controle na tela; o Recorte é o eixo.
_Evitar_: tag, categoria

**Coleção** (`Collection`):
Uma seleção ordenada de Cartazes feita pela Giu, com título e texto próprios, assinada como escolha curatorial.
_Evitar_: lista, exposição, playlist

## Estados e endereços

**Publicado** (`editorial_status = published`):
Estado editorial de um Cartaz que a Giu marcou para o site. Na próxima Publicação, um Cartaz marcado e sem retirada aparece no site se a Reprodução exibida estiver pronta (`image_status = ready`).

**Retirado**:
Um Cartaz que sai da galeria, do sitemap e do Dataset aberto. O registro é preservado, os Derivados públicos são apagados e a página continua acessível com o aviso de retirada, sem imagem e com `noindex`. A Matriz fica em privado, salvo pedido explícito de apagar.
_Evitar_: apagado, excluído

**Publicação**:
Uma rodada do comando local que processa o que a Giu marcou e atualiza o site.
_Evitar_: deploy, sync

**Link permanente** (`public_id`):
Endereço curto de cada página que leva à URL amigável atual. A partir do lançamento público, o `public_id` de cada página é fixo e nunca é reutilizado.
_Evitar_: ID, permalink

**Pré-lançamento**:
O período antes da abertura pública, em que endereços, dados e Cartazes de teste ainda podem mudar sem deixar redirecionamentos.
