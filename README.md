# Homologação hospedada do Lote 1 (tickets 04, 05, 06, 11, 16, 20)

- **Código:** `main` em `55ba47f`, clonada num checkout descartável. O editor hospedado roda `55ba47f` + a correção da [#17](https://github.com/viveiro-digital/cartazes/pull/17) (ver Falhas). O roteiro está na [#18](https://github.com/viveiro-digital/cartazes/pull/18).
- **Ambiente** (fica no ar para a calibração do 08): Workers `cartazes-lote1-editor` e `cartazes-lote1-site` (workers.dev), D1 `cartazes-lote1-editor` (migrações 0001–0006), R2 `cartazes-lote1-masters` (privado, CORS só para PUT do editor, expiração de 1 dia em `staging/`), `cartazes-lote1-derivatives` e `cartazes-lote1-lookup`. O token S3 é limitado ao bucket de Matrizes e expira em 29/12/2026. Turnstile com as chaves oficiais de teste.
- **Limpeza prévia:** D1, buckets (esvaziados) e Workers `cartazes-pr9-homolog-*` e `cartazes-pr10-homolog-*` apagados. Uma nova listagem não encontrou nenhum deles.
- **Dados:** 14 Cartazes sintéticos. Macunaíma (1969) por upload de JPEG com EXIF e GPS falsos, Pixote (1980) por link e 12 de preenchimento. Base de apoio real da ANCINE (27.751 filmes), com saída idêntica em duas montagens.

## Resultados

| Passo | Resultado | Evidência |
| --- | --- | --- |
| Login | POST `/entrar` 303 com Turnstile de teste | [01](01-editor-vazio.png) |
| `macunaima` | Macunaíma (1969, 108 min) em 1º, acima do documentário de 2020 | [02](02-busca-macunaima.png) |
| `pixote` / `pixotte a lei do mais fraco` | Pixote, a Lei do Mais Fraco em 1º; o erro de digitação ainda acha o filme | [03](03-busca-pixote-erro.png) |
| `CIDADE; CAMPO` × `cidade campo` | Mesma lista (Cidade, Campo) | [04](04-busca-cidade-campo.png) |
| Cadastro com upload | PUT direto no R2 200 com CORS da origem; direção em grafia de exibição | [05](05-cadastro-upload.png) |
| Cadastro com link | Salvo sem PUT | [06](06-cadastro-link.png) |
| Já no acervo | "Macunaíma — já no acervo" abre a ficha com CPB `B0300003200000` | [07](07-ficha-existente.png) |
| Design "Outro + nota" | Nota listada em `/notas-de-design`; a página pública mostra só o valor do vocabulário | [09](09-notas-de-design.png) · [11](11-filme.png) |
| Publicação `cartazes` | `status`/`--dry-run` com 14 aguardando; 14 prontas, 0 erros, deploy do site, commit e push do export no bare de teste | [dry-run](dry-run.log) · [publish](publish.log) |
| Galeria paginada | 12 + 2 Cartazes, sem script | [p1](10-galeria-1.png) · [p2](10-galeria-2.png) · [celular](13-galeria-celular.png) |
| Página do Filme | AVIF escolhido pelo Chrome com JPEG no srcset; Paleta de 6 cores; design; sem rolagem horizontal no celular | [11](11-filme.png) · [12](12-filme-celular.png) |
| Derivados | 10 variantes `image/avif`/`image/jpeg`, `Cache-Control: public, max-age=31536000, immutable`, ETag, sem EXIF/GPS | [site](site.log) |
| OG e JSON-LD | `og:image` share.jpg 1200×630 com HTTP 200; canonical = og:url; VisualArtwork/Movie | [site](site.log) |
| Sitemap, `/id/`, HTTP | 14 Filmes no sitemap, sem `/id/`; 14 × 301 de `/id/` com `noindex`; `http://` → 301 `https://` | [site](site.log) |
| `noindex` e robots | Cabeçalho em páginas, 404, redirects e Derivados; `robots.txt` com `Disallow: /`; meta robots | [site](site.log) |
| Cabeçalhos de segurança | Site: CSP `default-src 'none'`, HSTS, XFO DENY, nosniff, Referrer e Permissions-Policy em 5 rotas. Editor: CSP com `frame-ancestors 'none'`, nosniff, `no-store`, sem HSTS próprio | [site](site.log) |
| MDN HTTP Observatory | Site **A+** (125, 0 falhas); editor **A+** (110, 1 falha: SRI no script externo do Turnstile, que não admite SRI) | [site](observatory-cartazes-lote1-site.bibliotecadezines.workers.dev.json) · [editor](observatory-cartazes-lote1-editor.bibliotecadezines.workers.dev.json) |
| Matriz privada | Site 404, API do editor sem token 401, S3 anônimo recusado, r2.dev desligado e sem domínio nos 3 buckets | [cli](cli.log) |
| CPB literal | `B0300003200000` igual no CSV da ANCINE, na Base, no SQLite, no dump e no CSV do export | [cli](cli.log) |
| Matriz intacta | SHA-256 do nome confere; EXIF preservado na Matriz e ausente nos Derivados | [cli](cli.log) |
| `derivatives --all` | 130 Derivados restaurados; 130 URLs e ETags iguais antes e depois | [antes](etags-antes.txt) · [depois](etags-depois.txt) |
| `backup` | Matriz removida do Mac baixada de volta do R2 com SHA-256 conferido; export gravado | [backup](backup.log) |
| `fixity` | 14 Matrizes locais + 10 sorteadas no R2, 0 divergências (saída 0); Matriz alterada → saída 1 | [fixity](fixity.log) · [alterada](fixity-alterada.log) · [relatório](relatorio-fixity.md) |
| `lookup diff` | Relatório gerado; snapshot do Acervo, snapshots da Base e export inalterados | [diff](lookup-diff.log) |
| CPU do Worker (`wrangler tail`) | Envio da Base (1,3 MB gzip): **167 ms**; PUT de 16 MiB descomprimidos (12,5 MB gzip): **327 ms**, HTTP 204 em 4,5 s; reenvio idempotente: 66 ms. Login: 58 ms. Demais rotas ≤ 12 ms. Todos `ok` | [cpu](cpu-editor.log) · [16 MiB](lookup-16mib.log) |

## Falhas e observações

1. **Busca na Base de apoio quebrada no editor hospedado (corrigida na [#17](https://github.com/viveiro-digital/cartazes/pull/17)).** Com upload direto configurado, `envio.js` e `busca.js` declaravam `form`/`submit`/`status` no escopo global, e o `busca.js` falhava com `Identifier 'status' has already been declared`. Localmente, sem S3, só um dos scripts carrega. A correção isola cada script em bloco e tem um teste de regressão. Foi implantada no `cartazes-lote1-editor` antes do ensaio acima.
2. **CPU acima do limite do plano Free.** A conta não tem Workers Paid, e o Free limita a CPU a 10 ms por requisição. O envio da Base (167–327 ms) e o login PBKDF2 (58 ms) passaram com `outcome: ok`, mas ficam fora do limite documentado. É uma decisão de plano para o lançamento (ticket 15), não de código.
3. **Editor sem HSTS próprio.** O workers.dev já está na lista de pré-carga HSTS e o Observatory não penaliza. A única falha do editor no Observatory é SRI no script do Turnstile. Em domínio próprio, vale enviar o cabeçalho.
4. **Paleta com cor de 0 %.** `#6e4c53 · 0%` aparece arredondada na página de Macunaíma. Fica para a calibração do 08.
