# URL amigável congelada + link permanente por `public_id`

Cada página tem duas URLs: a amigável (`/filmes/macunaima-1969/`), cujo slug congela no lançamento, e a permanente (`/id/<public_id>/`), com 7 caracteres aleatórios em base32 Crockford, que sempre responde 301 para a amigável atual. Nenhuma URL usa identificador externo (CPB, QID, ID do TMDB) nem o ID interno do banco, para que nenhuma mudança fora do projeto quebre links. Por regra de preservação, uma URL publicada nunca volta 404: ela redireciona ou mostra uma página de retirada.

## Consequences

- O `_redirects` do Cloudflare aceita só 2.000 regras estáticas, então `/id/*` é atendido por código do Worker (`run_worker_first`), e o `_redirects` fica para slugs antigos e fusões.
- No Pré-lançamento, slugs e `public_id` podem mudar sem redirecionamento. O comando `cartazes launch` limpa os dados de teste e passa a aplicar as regras de permanência.
