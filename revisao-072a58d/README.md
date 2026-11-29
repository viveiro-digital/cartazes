# Evidência local · PR #10 · código em 072a58d

Dados sintéticos. Editor e site no Wrangler local (D1/R2 em modo local, persistência num diretório temporário). Publicação feita pela CLI em modo local.

1. No editor, um cartaz foi cadastrado com um JPEG 1800×2700 com EXIF de celular (Make/Model e GPS) e outro com um PNG de 45 MP (9000×5000).
2. `cartazes` → `Publicação concluída · 1 imagem pronta · 1 com erro · 0 para tentar novamente.`
   - O PNG gigante foi recusado com a mensagem "O arquivo não é uma imagem JPEG, PNG, TIFF ou WebP válida de até 40 megapixels.", que aparece na fila do editor.
   - 12 Derivados: JPEG e AVIF em 320, 480, 640, 960 e 1440 px, ampliação JPEG em 1800 e `share.jpg` em 1200×630.
   - Respostas HTTP: `Cache-Control: public, max-age=31536000, immutable`. Os Derivados não têm EXIF e têm perfil ICC, e as dimensões são as declaradas. Ver `http-derivados.txt`.
3. Página do Filme:
   - `<picture>` com AVIF e JPEG em `srcset`, `width=1440 height=2160` e `fetchpriority=high`.
   - `currentSrc` vale `1440.avif` no desktop e `480.avif` com 390 px de largura.
   - `og:image` aponta para `share.jpg`.
   - Paleta e Famílias de cor aparecem na página.
4. No editor, as Famílias foram corrigidas (Laranja trocado por Amarelo). A Publicação seguinte manteve `["red","yellow","blue","white"]` e `design_reviewed: 1` no SQLite, e a página mostra "Vermelho, Amarelo, Azul, Branco".
5. `cartazes derivatives --all` → `12 Derivados restaurados.`, saída 0. As URLs do manifesto e os ETags dos 12 objetos ficaram idênticos antes e depois.

Capturas:
- `05-filme-desktop.png` e `05-filme-celular.png`: a página do Filme.
- `05-editor-antes-do-ajuste-css.png`: o defeito de layout das caixas, corrigido no commit 072a58d.
- `05-editor-cores-desktop.png` e `05-editor-cores-celular.png`: o formulário de correção depois do ajuste.
