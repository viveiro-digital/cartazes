# Validação local do ticket 13

Código validado em `76fdd80a4fd529082e5708bb6112ce9c3a8c440d`, com Node 24.22.3, Chromium do Playwright e Workers, D1 e R2 locais. O editor usa as chaves de teste do Turnstile. Todos os dados são sintéticos.

| Captura | Asserção |
| --- | --- |
| 01 | O envio sem Cartazes mostra erro, recebe foco e preserva o título e o texto. |
| 02 | Em tela de 390 px, a tecla Enter em Subir muda a ordem. |
| 03 | O editor confirma o envio para a próxima Publicação. |
| 04 | A CLI publica uma página com a ordem escolhida, imagens carregadas, canonical, meta description, sitemap e link permanente com 301. |
| 05 | A página do Cartaz exibe o vínculo com a Coleção. |
| 06 e 07 | O export SQLite deixa de listar os Cartazes retirados. A página e o link permanente continuam funcionando com um Cartaz e depois sem nenhum. A Coleção vazia fica fora do sitemap e tem `noindex`. |
| 08 | Reenviar um formulário de criação com o mesmo token e título diferente devolve 409 e mantém o texto para copiar. |

Execute `validar.mjs` a partir da raiz de uma worktree de teste sem export existente, após `pnpm install --frozen-lockfile`. Aponte `PLAYWRIGHT_MODULE` para uma instalação de Playwright com Chromium e `EVIDENCE_DIR` para o diretório de saída. O script verifica as portas 8820–8823 com `lsof`, cria um estado local em diretório temporário e encerra os Workers que iniciou. A CLI gera os arquivos sintéticos em `data/`.

O teste usa a interface do editor para cadastrar os Cartazes e marcar a Coleção. Como a interface de Retirada pertence ao ticket 14, o roteiro aplica `withdrawn_at` no D1 de teste e roda de novo a CLI. A homologação do lote hospedado segue com a coordenação.

O roteiro confirma a assinatura “Seleção da curadoria do Acervo” e a ausência de nome pessoal no HTML e de autoria pessoal no JSON-LD. O Wranger local usa SQLite 3.54.1 e a consulta de verificação confirmou a ordem no `json_group_array`.
