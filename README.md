# PR #19 · evidência da primeira rodada de revisão

Ensaio local com Chrome e Playwright, D1, R2 e Workers do Wrangler em estado isolado. O roteiro segue a mesma preparação da [validação original](https://github.com/viveiro-digital/cartazes/tree/ca268ae318681c58d23016b0ff314d81301f0bca). Para executar a revisão, aplique também a migração 0009 e use o roteiro desta pasta.

- `05-confirmacao-obrigatoria.png` mostra a recusa de excluir sem marcar a segunda caixa. O pedido e o motivo ainda podem ser revisados.
- `06-exclusao-cancelada.png` mostra o Cartaz ainda marcado para Retirada, com a exclusão da Matriz cancelada. Após a Publicação, a Matriz segue no R2 privado e no Mac.
- `07-pedido-exclusao-mobile.png` mostra o pedido independente devidamente confirmado. Após desmontar o HD sintético, a CLI confirma a Retirada e conserva apenas a limpeza privada pendente.
- `08-limpeza-pendente.png` mostra o estado no editor. Com o HD ainda desmontado, a edição de direitos de outro Cartaz é confirmada e servida no site, e a fila pública fica vazia.
- `09-limpeza-concluida.png` mostra a data efetiva da exclusão. O roteiro verifica as cópias no R2, Mac e HD e a conclusão sem outra alteração editorial.
- O roteiro também confere que o aviso usa a data da Publicação mesmo com um pedido de teste anterior, que o ETag antigo recebe HTTP 200 com um validador novo após a Retirada, e que o export SQLite expõe CNE e a URI oficial.

O arquivo `resultado.log` registra a execução local. `browser.mjs` pode ser executado a partir da raiz do checkout da PR com o Node da `.node-version`. Use `TICKET14_ROOT` com a pasta `.scratch` que contém o estado novo do Wrangler e `PLAYWRIGHT_MODULE` com o caminho do Playwright instalado fora do checkout.
