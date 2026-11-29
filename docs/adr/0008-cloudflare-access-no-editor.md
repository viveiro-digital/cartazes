# Preparar Cloudflare Access para a autenticação do editor

A Cloudflare documenta Access no hostname `workers.dev` por Worker. Na conta de homologação, o token disponível retornou HTTP 403 para as APIs de Access. A ativação de Zero Trust e o provisionamento da aplicação ficam com a responsável pela conta no ticket 15. [Cloudflare Access para Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)

Ao configurar `ACCESS_ISSUER` e `ACCESS_AUD`, o editor confere assinatura RS256, emissor, audiência e validade do JWT em `Cf-Access-Jwt-Assertion`. A aplicação no Access deve restringir os destinatários do código por e-mail. As APIs da CLI mantêm autorização por bearer própria e precisam de uma política de serviço ou de uma configuração separada no Access. O segredo de assinatura dos formulários continua necessário.

A configuração fica desligada por padrão e o login por senha e Turnstile continua disponível enquanto o ensaio real estiver pendente. O custo observado do PBKDF2 continua sujeito ao gate de 10 ms. A ativação depende de verificar o fluxo de código por e-mail, a CLI, a saída e a CPU no ambiente descartável.
