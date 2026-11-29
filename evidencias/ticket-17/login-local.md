# Diagnóstico do login local

Playwright enviou o formulário com o widget oficial de teste do Turnstile.
Cada tentativa usou um contexto de navegador novo. As duas versões foram
servidas por Wrangler a partir dos respectivos SHAs, com as migrações
aplicadas em diretórios de estado inicialmente vazios.

| Editor | Configuração | POST /entrar | Cookie emitido |
| --- | --- | --- | --- |
| `add2c896` (main), porta 8828 | Chaves oficiais de teste | 303, 303 | Sim |
| `40587f3` (PR #34), porta 8829 | Chaves oficiais de teste | 303, 303 | Sim |
| `40587f3` (ensaio anterior), porta 8826 | Chave de teste truncada na inicialização local | 401, 401 | Não |

O processo da porta 8826 recebeu uma chave secreta de teste com 32
caracteres. A chave oficial para validação bem-sucedida tem 35. Em uma
consulta de controle, o Siteverify devolveu HTTP 400 com
`invalid-input-secret` para a chave truncada e HTTP 200 com `success: true`
para a oficial, com o mesmo token fictício. `editor/src/auth.ts:54` retorna
`false` diante do HTTP 400, e `editor/src/session.ts:34–35` devolve 401
antes de gravar a sessão. O limite de tentativas devolve 429.

O [roteiro completo](validar.mjs) passou no SHA `40587f3`, porta 8829, após
a comparação do login. As capturas refletem esse ensaio. A correção foi na
configuração de execução local. Use o par publicado pela Cloudflare.
[Chaves oficiais para teste do Turnstile](https://developers.cloudflare.com/turnstile/troubleshooting/testing/).
