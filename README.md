# Ticket 14 · validação local

Ensaio feito no código da PR #19, com três registros sintéticos. Chrome via Playwright, editor e site via Wrangler local, D1 e R2 isolados nas portas 8820–8823. Login com o widget e as chaves de teste oficiais do Turnstile. A CLI construiu o site e os exports, e o site local foi reiniciado para carregar o build da Retirada.

- `01-editor-recuperacao.png` mostra erro de token expirado no celular. O script verifica que a resposta é 403, que os dados sobrevivem e que o reenvio via Enter salva.
- `02-direitos-desktop.png` e `03-direitos-mobile.png` mostram os direitos e o link de contato acima da imagem. O script confirma as 12 opções, o padrão CNE, o link oficial da opção selecionada e o `mailto` lido da configuração do site.
- `04-aviso-sem-imagem.png` mostra a página HTTP 200 no destino do Link permanente. O script confirma data, `noindex`, ausência de imagem, OG e JSON-LD, e exclusão da galeria, do sitemap e do CSV.
- `05-pedido-exclusao-mobile.png` mostra o pedido de apagar a Matriz. A primeira execução com HD indisponível remove os Derivados, preserva a Matriz e mantém a operação na fila. Após remontar o HD sintético, a CLI remove as cópias no Mac, HD e R2 local. O Derivado histórico exclusivo preparado como fixture responde 404, as imagens compartilhadas respondem 200 e a Matriz sem pedido de exclusão segue privada.
- O script procura uma sentinela da nota privada no HTML e nos três exports. O SQLite contém as duas projeções mínimas e um único Cartaz ativo. O teste de integração cobre a filtragem em Coleções.

## Reproduzir

1. Use o checkout da PR e o Node da `.node-version`. Rode `pnpm install --frozen-lockfile`.
2. Siga `editor/README.md` para criar as variáveis sintéticas e acrescente `PUBLICATION_TOKEN=synthetic-publication-token-for-ticket14`. Aplique todas as migrações locais com `--persist-to "$PWD/.scratch/ticket14/state"`. Inicie o editor com `--port 8820 --inspector-port 8822` nesse estado. Confira as quatro portas com `lsof` antes de começar.
3. Instale `playwright-core` fora do checkout e aponte `PLAYWRIGHT_MODULE` para o seu módulo local. O caminho padrão de Chrome é o do macOS e pode ser trocado por `CHROME_BINARY`.
4. A partir da raiz do checkout, execute `node /caminho/da/evidencia/browser.mjs`. O roteiro usa o estado e a pasta `.scratch/ticket14`, aceita `TICKET14_ROOT` para um estado novo e inicia o Worker do site na porta 8821. O checkout deve estar livre para a Publicação gerar `data/archive.*` e `site/dist` com dados sintéticos.

`resultado.log` registra a execução bem-sucedida.
