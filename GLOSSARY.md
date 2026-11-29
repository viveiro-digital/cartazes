# Acervo de cartazes do cinema brasileiro

Acervo visual de cartazes de filmes brasileiros, curado pela Giu, que destaca a arte da peça e quem a fez. O código usa os termos em inglês indicados entre parênteses; a interface e o conteúdo usam os termos em português.

## Bases

**Acervo** (`archive`):
O conjunto de Cartazes que a Giu curou. É a única base que o site lê.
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
Versão de uma Matriz gerada para a web. É sempre reproduzível a partir da Matriz.
_Evitar_: miniatura, versão otimizada

## Pessoas e fontes

**Agente** (`Agent`):
Pessoa ou estúdio que criou um Cartaz (design, ilustração, fotografia, direção de arte, gráfica). Tem um nome de exibição e variantes de grafia. A direção do Filme não é Agente.
_Evitar_: autor, artista, designer (como nome da entidade)

**Crédito** (`Credit`):
A atribuição de um papel a um Agente num Cartaz, com o nome exatamente como a fonte o registra.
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

**Família de cor** (`color_family`):
Um nome de cor amplo (vermelho, azul, preto e branco…) atribuído a partir da Paleta, usado para navegar.
_Evitar_: categoria de cor

**Recorte** (`facet`):
Um eixo visual pelo qual a galeria pode ser filtrada, como Família de cor, técnica ou década. O filtro é o controle na tela; o Recorte é o eixo.
_Evitar_: tag, categoria

**Coleção** (`Collection`):
Uma seleção ordenada de Cartazes feita pela Giu, com título e texto próprios, assinada como escolha curatorial.
_Evitar_: lista, exposição, playlist

## Estados e endereços

**Publicado**:
Um Cartaz que a Giu marcou para o site e cuja Reprodução exibida já está pronta. Só então ele aparece no site.

**Retirado**:
Um Cartaz removido do Acervo a pedido ou por decisão curatorial. A página dele continua existindo, sem imagem e com o aviso de retirada.
_Evitar_: apagado, excluído

**Publicação**:
Uma rodada do comando local que processa o que a Giu marcou e atualiza o site.
_Evitar_: deploy, sync

**Link permanente** (`public_id`):
Endereço curto de cada página que nunca muda nem é reutilizado, e sempre leva à URL amigável atual.
_Evitar_: ID, permalink

**Pré-lançamento**:
O período antes da abertura pública, em que endereços, dados e Cartazes de teste ainda podem mudar sem deixar redirecionamentos.
