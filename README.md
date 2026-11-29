# Validação local do ticket 16

Código validado em `3ef8b6e4db182633c20063efe3bd7ef45af87b45`. Node 24.22.3, Wrangler com D1 e R2 locais em diretórios temporários, Chromium e dados sintéticos.

- [resultado.txt](resultado.txt) registra o alerta do marcador com 31 dias, a alteração de um byte, a cópia boa no R2 privado local, a recuperação com `backup`, o 301 e os dez caminhos de Derivados. Cinco caminhos são da Reprodução substituída.
- [fixity-2026-11-29.md](fixity-2026-11-29.md) é o relatório gerado na execução com divergência.
- [Original no desktop](original-desktop.png), [restaurado no desktop](restaurado-desktop.png) e [restaurado no celular](restaurado-celular.png). O script confere o carregamento, a URL canônica, os srcsets, a imagem de compartilhamento e a ampliação pelo teclado.
- [validar.mjs](validar.mjs) executa a CLI da aplicação, restaura o dump privado em D1 vazio, reconstrói o site com o dump público e confere pelo HTTP as URLs e os bytes. O histórico é preservado como arquivos privados e reinserido nas chaves originais.

Para repetir, use o checkout do código validado com as dependências instaladas e passe o caminho absoluto do módulo Playwright com Chromium instalado. Execute a partir da raiz do checkout.

```sh
PLAYWRIGHT_MODULE=/caminho/node_modules/playwright/index.mjs node /caminho/validar.mjs /caminho/saida
```
