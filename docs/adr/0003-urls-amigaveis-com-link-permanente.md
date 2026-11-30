# URL amigável congelada + link permanente por `public_id`

Cada página tem uma URL amigável (`/filmes/macunaima-1969/`) e um link permanente (`/id/<public_id>/`), com 7 caracteres aleatórios em base32 Crockford. Nenhuma URL usa identificador externo (CPB, QID, ID do TMDB) nem o ID interno do banco, para que nenhuma mudança fora do projeto quebre links.

No Pré-lançamento, slugs e `public_id` podem mudar sem gerar redirecionamentos. O comando `cartazes launch` limpa os dados de teste e congela os slugs das páginas que entram no lançamento. Para páginas novas, o slug congela na primeira publicação. Correções de título preservam o slug, e mudanças deliberadas geram um 301 do endereço antigo para o novo.

A partir do lançamento público, o `public_id` é fixo e nunca é reutilizado. O link permanente responde 301 para a URL amigável atual. Uma URL publicada continua acessível, inclusive após fusão ou retirada, por redirecionamento ou pela página de retirada conforme o caso.

## Consequences

- O `_redirects` do Cloudflare aceita só 2.000 regras estáticas, então `/id/*` é atendido por código do Worker (`run_worker_first`), e o `_redirects` fica para slugs antigos e fusões.

## Execução no Worker do site

O Worker do site usa `run_worker_first: true`. Ele resolve em um único 301 a
origem canônica, Links permanentes, slugs anteriores e a barra final. Isso
também mantém os cabeçalhos de segurança e o controle de acesso aos Derivados
num único ponto. O build de Pré-lançamento gera `_headers` com
`X-Robots-Tag: noindex` para os assets. O mapa de Links permanentes continua
fora do limite de regras de `_redirects`, e o build mantém nesse arquivo o
histórico de slugs e fusões.

A paginação da galeria depende da quantidade de Cartazes. As páginas
`/pagina/N/` ficam fora do registro permanente. Quando uma página some, o
Worker redireciona seu caminho para a galeria.
