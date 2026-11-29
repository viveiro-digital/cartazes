# Matriz permanente no Mac e no HD externo

A franquia gratuita de 10 GB-mês do R2 pode ser ultrapassada só pelas Matrizes do piloto. Pela decisão de 29/11, o Mac e o HD externo são as cópias permanentes. O HD fica guardado em outro endereço e costuma estar desmontado. Enquanto ele estiver fora ou desatualizado, o R2 privado mantém as entradas de upload e de link como segunda cópia e elas ocupam parte da franquia. O R2 público guarda os Derivados.

A Publicação grava a Matriz byte a byte e relê o arquivo. O Worker valida a entrada e os Derivados antes de registrar a Reprodução pronta. A Publicação e a limpeza em lote só removem uma entrada do R2 depois de conferir o SHA-256 e sincronizar as duas cópias, no Mac e no HD, numa rodada em que o HD esteja montado. Enquanto o HD não tiver uma cópia íntegra, a CLI relata o motivo da retenção. A limpeza pode ser retomada se a Publicação ou a resposta do R2 falhar. Um pedido explícito de exclusão permanente na Retirada segue o inventário próprio para apagar as cópias e eventuais entradas pendentes.

A recuperação usa o Mac ou o HD e roda `cartazes derivatives --all` com a receita e as versões registradas, preservando as URLs conforme o ADR-0005. O operador confirma a cópia externa e atualiza seu marcador. O backup avisa quando essa confirmação passa de 30 dias e o fixity identifica divergências nas duas cópias.
