# URL amigável congelada + link permanente por `public_id`

Cada página tem uma URL amigável (`/filmes/macunaima-1969/`) e um link permanente (`/id/<public_id>/`), com 7 caracteres aleatórios em base32 Crockford. Nenhuma URL usa identificador externo (CPB, QID, ID do TMDB) nem o ID interno do banco, para que nenhuma mudança fora do projeto quebre links.

No Pré-lançamento, slugs e `public_id` podem mudar sem gerar redirecionamentos. O comando `cartazes launch` limpa os dados de teste e congela os slugs das páginas que entram no lançamento. Para páginas novas, o slug congela na primeira publicação. Correções de título preservam o slug, e mudanças deliberadas geram um 301 do endereço antigo para o novo.

A partir do lançamento público, o `public_id` é fixo e nunca é reutilizado. O link permanente responde 301 para a URL amigável atual. Uma URL publicada continua acessível, inclusive após fusão ou retirada, por redirecionamento ou pela página de retirada conforme o caso.

## Consequences

- O `_redirects` do Cloudflare aceita só 2.000 regras estáticas, então `/id/*` é atendido por código do Worker (`run_worker_first`), e o `_redirects` fica para slugs antigos e fusões.
