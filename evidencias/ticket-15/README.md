# Ensaio local do ticket 15

O roteiro usa Wrangler local nas portas 8830 e 8831, um D1/R2 descartável e Cartazes sintéticos. O domínio reservado `acervo.example` serve como valor de configuração no teste. A CLI efetiva de lançamento e o deploy remoto ficaram fora do ensaio.

```sh
export PATH=~/.nvm/versions/node/v24.22.3/bin:$PATH
export PLAYWRIGHT_CORE=/caminho/para/node_modules/playwright-core
export CHROME='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
node evidencias/ticket-15/validar.mjs
```

Nas rodadas de revisão, a CLI confirmou também a simulação padrão de lançamento, a impressão do SHA-256 do inventário e a alteração de classificação com `test-flag`, com simulação por padrão e gravação só com `--apply`.

O roteiro exige as duas portas livres e uma worktree sem export existente. Ele usa teclado para abrir o Filme, confirma o título corrigido na mesma URL, valida 301 por HTTP e abre o Link permanente do Filme fundido no celular depois de verificar um 404. Em um estado sintético de lançamento, confirma a ausência dos itens de teste, a indexação e o `lastmod`. Registra os caminhos, publica outra troca de slug pela CLI local e remove artificialmente os Cartazes do SQLite para verificar o erro esperado do build.

As capturas 01 e 02 mostram o endereço antes e depois da correção do título. As capturas 03 e 04 mostram o erro e a recuperação pelo Link permanente no celular. A captura 05 mostra o build sintético indexável. O log resume as asserções executadas.
