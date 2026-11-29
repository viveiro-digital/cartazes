# Revisão do ticket 11: validação local

Commit 5f0c6c9. Node 24.22.3, Wrangler local (D1 e R2 novos, portas 8810/8811; a primeira rodada foi descartada porque outro worker gravou Cartazes no mesmo estado e esta foi refeita do zero), Chromium via Playwright, CLI em modo local sobre um clone descartável.

1. Login no editor com conta sintética. Cadastro por arquivo de "O Farol Sintético" com Letreiramento, Classe tipográfica, Elemento focal, Frase de chamada = Presente, Censura = Ausente e Técnica = Outro + nota. Cadastro de "A Maré Sem Design" com todos os campos de design vazios (00, 01). O D1 tinha só esses 2 Cartazes durante todo o roteiro.
2. `/notas-de-design` lista a nota da Técnica (02).
3. `cartazes` publicou as duas imagens. O SQLite, o dump e o CSV trazem o design sem `technique` (Outro) e sem `manual_notes`; o Cartaz sem design sai como `{}`. O dump reconstrói o banco com `sqlite3`.
4. A página do Filme mostra os rótulos preenchidos e omite Outro (04, 375 px). A página do Filme sem design não tem a seção (05).
5. A Luma resolve a nota trocando Técnica para Gravura. A lista fica vazia (06), o D1 guarda o design sem `manual_notes` residual, e a nova Publicação mostra "Gravura" na página.
