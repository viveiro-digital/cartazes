# Evidência local do ticket 18

Foram usados insumos sintéticos na validação do Acervo, sem acesso de escrita
a GitHub Releases, Zenodo ou Cloudflare.

| Critério | Evidência |
| --- | --- |
| Repetição byte a byte | `validar-pacote.sh` monta duas vezes, compara todos os arquivos, extrai o ZIP e confere o SHA-256 de cada arquivo. |
| Frictionless, CC0 e ANCINE | Frictionless 5.18.1 validou os oito recursos do pacote. O esquema oficial Data Package v2 também passou no ensaio dos insumos reais. O teste confere a licença e o crédito. |
| Exclusões e proveniência | `etl/test/build-dataset.test.ts` verifica rascunho, teste, retirada, Reprodução pendente, procedência TMDB e marcadores de operação. O mesmo teste verifica ID do TMDB publicado pelo Wikidata, Crédito, Fonte, Paleta e direitos. |
| Planilha | [Numbers](numbers.png) abriu `films.csv` diretamente e mostrou `B0000000000012` e `Canção de Açúcar`. A importação no Excel fica para um ambiente com o aplicativo. |
| Qualidade e histórico | O teste confere década, fusão, candidato inconclusivo, direção mascarada, data futura e registro novo após alteração de checksum, com o snapshot anterior preservado. |
| Site | `validar-site.mjs` verifica ausência de link e JSON-LD no pré-lançamento e valida o JSON-LD, o destino e o foco por Tab quando a URL HTTPS está configurada. Capturas de desktop e celular nesta pasta. |

## Rodada 1

- Fontes sintéticas no site e no pacote cobrem nome e identificador particulares,
  armazenamento compartilhado e endereço assinado. As capturas `*-fontes.png`
  mostram a ficha no desktop e no celular com um único link público.
- O build com `dataset.enabled: true` e URL vazia falhou com a mensagem que aponta
  para `dataset.releaseUrl` em `config/site.json`. Com URLs sintéticas, o
  navegador confirmou o link de download, `creator` e `distribution`.
- A comparação do ZIP passou mesmo com mtime e permissões de entrada diferentes.
- A instrução do Excel pt-BR consta no README e no dicionário gerados.
  A importação no Excel segue como conferência humana. O LibreOffice
  headless não estava instalado neste Mac.

A verificação com os CSVs ANCINE locais e uma resposta real do Wikidata
em 29/11/2026 usou um export sintético vazio. Gerou 29.104 Filmes,
27.751 CPBs e 3.121 QIDs avaliados, com 855 fusões, 1.353 exclusivos
Wikidata e 913 candidatos sem fusão. Os arquivos gerados ficaram locais.
A preparação da edição pública ainda depende do export definitivo e da
aprovação do lançamento, da revisão de procedência e da validação do DOI.
