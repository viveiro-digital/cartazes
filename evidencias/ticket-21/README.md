# Ticket 21 · Validação local

Código verificado em d8910b6cc0e216698f08ac9d08e8216774c24e3d.

O ensaio usou Chrome emulado como Pixel 5, Workers locais, D1 e R2 isolados e chaves de teste do Turnstile. Cartaz, Coleções e credenciais são sintéticos.

- Uma Coleção despublicada antes da primeira Publicação retorna 404 no slug e fica fora do mapa de Links permanentes. O aviso das Coleções publicadas registra a data da Publicação. O teste automatizado usa datas distintas para o clique e a Publicação, confere a estabilidade em snapshots posteriores e repete a despublicação após republicar.
- Antes de cada Publicação, o site continua exibindo o estado anterior.
- O mesmo Link permanente responde 301 para o mesmo slug, cuja página responde 200. Durante a despublicação, ela tem aviso, noindex e nenhum Cartaz ou texto editorial.
- No estado despublicado, a URL canônica some da listagem, do sitemap, da ficha do Cartaz e da tabela pública collections. O SQLite mantém somente kind, at, slug e public_id no aviso. Ao republicar, o conteúdo e os vínculos retornam no mesmo endereço.
- A Coleção com o mesmo título recebe um slug com sufixo e outro Link permanente.
- A migração aditiva preserva registros antigos e a reserva de ambos os identificadores. Há testes automatizados para esses casos e para testCollectionIds.

## Repetição

Use o checkout do código na revisão acima, Node 24.22.3, pnpm, dependências instaladas com --frozen-lockfile e Chrome. Confira a disponibilidade das portas 8820 a 8823. Prepare um diretório de estado local vazio para D1/R2 e um dev.env com usuário giu@example.test, senha sintética (hash pela função passwordHash do editor), segredo de sessão, token de Publicação sintético e chaves oficiais de teste sempre bem-sucedido do Turnstile.

    pnpm --filter @cartazes/editor exec wrangler d1 migrations apply DB --local --persist-to "$PERSIST_TO"
    pnpm --filter @cartazes/editor exec wrangler dev --ip 127.0.0.1 --port 8820 --inspector-port 8822 --persist-to "$PERSIST_TO" --env-file /caminho/dev.env

Com o editor rodando, execute node /caminho/ensaio.mjs a partir da raiz do checkout do código. Passe PERSIST_TO (mesmo diretório D1/R2), OUT (diretório existente para capturas), PLAYWRIGHT_CORE (caminho absoluto do pacote), HOMOLOG_PASSWORD_FILE, CARTAZES_PUBLICATION_TOKEN e CARTAZES_CONFIG. No TOML, aponte repo para este checkout, masters para uma pasta sintética e editor_url e site_url para http://127.0.0.1:8820 e http://127.0.0.1:8821, respectivamente.

A remoção efetiva via cartazes launch fica para o ticket 15, junto da limpeza dos Cartazes de teste.
