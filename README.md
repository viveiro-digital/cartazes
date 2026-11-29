# Evidências do ticket 06 (PR #11)

Ensaio local sobre o commit 7e5d413bc28dc323c65cb209cf73d62bc7457b83, com dados sintéticos: 15 Cartazes cadastrados pelo formulário do editor (Wrangler local, D1/R2 exclusivos), Publicação pela CLI local (14 imagens prontas, 1 link inalcançável que fica fora do site) e site servido pelo Wrangler local.

- `desktop-*.png`, `celular-*.png`: galeria (página 1 e 2), Filme, 404, foco de teclado e retorno à galeria por âncora.
- `share-filme-01.jpg`: imagem de compartilhamento (og:image) gerada para um Filme.
- `ensaio.json`: axe-core 4.11.0 sem violações em 10 combinações, nenhum script, sem rolagem horizontal, scroll preservado ao voltar, paradas de teclado e árvore de acessibilidade.
- `headers.txt`: cabeçalhos do Worker para HTTP (301) e HTTPS (200 e 404).
- `sitemap.xml`: sitemap do ensaio, sem o Cartaz sem imagem pronta.
