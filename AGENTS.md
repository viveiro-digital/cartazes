# Acervo de Cartazes

- **Tickets e retomada:** leia `.scratch/acervo-cartazes/orquestracao.md` antes de implementar, revisar ou sincronizar PRs. Os tickets ficam em `.scratch/acervo-cartazes/issues/`. Essa pasta é um link para `cartazes/` no repositório privado `viveiro-digital/docs` e não entra neste repositório. Para montar o link em outro computador, siga `novo-mac.md` nessa pasta.
- **Domínio:** leia `GLOSSARY.md` e os ADRs relevantes antes de mexer em termos, estados, persistência ou publicação. Use `docs/agents/domain.md` para a revisão.
- **Interface provisória:** mantenha o site Astro e o editor Worker em preto e branco, com fonte do sistema. Cores de Cartazes e Paletas são conteúdo. Valide a conclusão das tarefas da Giu, incluindo teclado, celular, erro e recuperação, com capturas sintéticas. O coordenador executa o teste de ponta a ponta hospedado por lote de PRs mescladas e registra as evidências nas PRs do lote.
- **Ambiente:** Node da `.node-version` e `pnpm install --frozen-lockfile`. Conflito no `pnpm-lock.yaml` se resolve regenerando o arquivo, nunca à mão.
