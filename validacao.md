# Validação de ponta a ponta do ticket 11

Commit 38e6e17356ad9c5268d6ded723e5da110ab41f28. Node 24.22.3, pnpm 10.34.9, Wrangler local e Google Chrome. D1 e R2 novos, com dois Cartazes sintéticos.

1. Executei instalação congelada, tipos, suíte Node e migrações D1 em diretório novo.
2. No editor do Wrangler, cadastrei por arquivo um Cartaz com design e outro com campos vazios, e editei as opções pelo formulário. Usei uma sessão sintética para preparar o ambiente local.
3. Executei cartazes e abri as páginas resultantes no Chrome por HTTP, com JavaScript desligado. Conferi imagem carregada, metadados preenchidos e ausência da seção no Cartaz com design vazio.
4. No editor, conferi seleção nativa por teclado, largura de 320 px e edição simultânea em duas abas. O POST desatualizado retornou 409 e manteve a nota digitada. A aba atual manteve a primeira alteração.
5. Rodei sqlite3 sobre o dump para reconstruir o banco e conferi que a nota privada e a chave manual_notes ficaram fora dos exports.

O teste foi local e independente da validação do implementador. A CI do mesmo commit passou.
