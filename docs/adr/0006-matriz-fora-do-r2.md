# Matriz permanente no Mac e no HD externo

A franquia gratuita de 10 GB-mês do R2 pode ser ultrapassada só pelas Matrizes do piloto. A partir da decisão de 29/11, o R2 privado recebe as entradas de upload. O R2 público guarda os Derivados. O Mac e o HD externo são as cópias permanentes, com o HD guardado em outro endereço para substituir a cópia fora de casa na nuvem.

A Publicação grava a Matriz byte a byte e confere o SHA-256 no Mac. O Worker valida a entrada e os Derivados antes de registrar a Reprodução pronta. A CLI confere novamente o arquivo local antes da limpeza. A limpeza pode ser retomada se a publicação ou a resposta do R2 falhar. O comando de transição confere as duas cópias antes de remover um objeto legado. A Retirada que pede exclusão permanente continua removendo as cópias e eventuais entradas pendentes conforme o inventário.

A recuperação usa o Mac ou o HD e roda `cartazes derivatives --all` com a receita e as versões registradas, preservando as URLs conforme o ADR-0005. O operador confirma a cópia externa e atualiza seu marcador. O backup avisa quando essa confirmação passa de 30 dias e o fixity identifica divergências nas duas cópias.
