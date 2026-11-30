#!/usr/bin/env bash
# Fluxos que entraram a partir do Lote 3, no ambiente já publicado pelo roteiro.sh. Roda dentro do roteiro
# ou sozinho com as mesmas variáveis e OUT=<pasta>.
#   19 · edição, troca de imagem, Fonte repetida e Cartaz adicional sem Crédito (cartaz-adicional.mjs)
#   17 · Base de apoio com Wikidata e TMDB real, sugestões, Fonte como fallback e Publicação bloqueada
#        (base-apoio-tmdb.mjs). Só com TMDB=1: usa o token do Keychain `cartazes-tmdb` ou TMDB_READ_ACCESS_TOKEN.
#   24, 12 · várias cores, Família, Recortes e p95 hospedado (galeria-hospedada.mjs)
#   25 · títulos, descrições, sitemap de imagens, JSON-LD, validador do schema.org (SCHEMA_VALIDATOR=1)
#        e Lighthouse no celular para as quatro páginas-tipo (LIGHTHOUSE=1)
#   18 · Dataset aberto do export (dataset.sh). Só com WIKIDATA_JSON e FRICTIONLESS definidos.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
checkout=$(cd "$here/../.." && pwd)
: "${HOMOLOG_DIR:?}" "${EDITOR_URL:?}" "${SITE_URL:?}" "${HOMOLOG_EMAIL:?}" "${ANCINE_DIR:?}" "${OUT:?}"
export CARTAZES_CONFIG=$HOMOLOG_DIR/cli.toml
export CARTAZES_PUBLICATION_TOKEN; CARTAZES_PUBLICATION_TOKEN=$(cat "$HOMOLOG_DIR/secrets/publication-token")
archive=$checkout/data/archive.sqlite
mkdir -p "$OUT"
cli() { node "$checkout/cli/src/index.ts" "$@"; }
status=0

echo '# Edição, troca de imagem e Cartaz adicional'
EDITOR_URL=$EDITOR_URL SITE_URL=$SITE_URL OUT=$OUT/cartaz-adicional HOMOLOG_EMAIL=$HOMOLOG_EMAIL \
  HOMOLOG_PASSWORD_FILE=$HOMOLOG_DIR/secrets/password node "$here/cartaz-adicional.mjs" > "$OUT/cartaz-adicional.log" 2>&1 || status=1
grep -E '^(Passou|.*Error|.*assert)' "$OUT/cartaz-adicional.log" | head -3

if [[ ${TMDB:-0} == 1 ]]; then
  echo '# Base de apoio com Wikidata e TMDB'
  lookup=$HOMOLOG_DIR/lookup-tmdb.json.gz
  (umask 077; cli lookup build "$ANCINE_DIR" --wikidata live --tmdb-cache "$HOMOLOG_DIR/tmdb-cache" --lista-teste \
    --report-dir "$HOMOLOG_DIR/reports" > "$lookup") 2> "$OUT/lookup-tmdb-build.log" || status=1
  cp "$(ls -t "$HOMOLOG_DIR"/reports/lookup-*.md | head -1)" "$OUT/lookup-relatorio.md"
  CARTAZES_LOOKUP_TEST_ORIGIN=$EDITOR_URL CARTAZES_LOOKUP_UPLOAD_TOKEN=$(cat "$HOMOLOG_DIR/secrets/lookup-token") \
    cli lookup upload "$EDITOR_URL" "$lookup" > "$OUT/lookup-tmdb-upload.log" 2>&1 || status=1
  tail -1 "$OUT/lookup-tmdb-upload.log"
  EDITOR_URL=$EDITOR_URL SITE_URL=$SITE_URL HOMOLOG_EMAIL=$HOMOLOG_EMAIL HOMOLOG_PASSWORD_FILE=$HOMOLOG_DIR/secrets/password \
    LOOKUP_GZ=$lookup OUT=$OUT node "$here/base-apoio-tmdb.mjs" | tee "$OUT/base-apoio-tmdb.log" || status=1
fi

echo '# Galeria: várias cores, Família e Recortes'
SITE_URL=$SITE_URL OUT=$OUT/galeria ARCHIVE_SQLITE=$archive node "$here/galeria-hospedada.mjs" | tee "$OUT/galeria-hospedada.log" || status=1

echo '# Descoberta em buscadores'
SITE_URL=$SITE_URL OUT=$OUT ARCHIVE_SQLITE=$archive ARCHIVE_ANTES=$HOMOLOG_DIR/archive-antes-retirada.sqlite \
  SCHEMA_VALIDATOR=${SCHEMA_VALIDATOR:-0} node "$here/descoberta-hospedada.mjs" | tee "$OUT/descoberta-hospedada.log" || status=1
if [[ ${LIGHTHOUSE:-0} == 1 ]]; then
  sha=$(git -C "$checkout" rev-parse --short HEAD)
  while read -r name url; do
    CHROME_PATH=${CHROME:-} pnpx lighthouse@13.6.0 "$url" --only-categories=seo,accessibility,performance --quiet \
      --chrome-flags='--headless=new' --output=json --output-path="$OUT/lighthouse-$name.json" > /dev/null 2>&1 || status=1
    jq -r --arg name "$name" --arg sha "$sha" '"lighthouse \($name) · \($sha) · v\(.lighthouseVersion) · " +
      ([.categories[] | "\(.title) \(.score * 100 | round)"] | join(" · ")) +
      " · indexável: \(.audits["is-crawlable"].score == 1)"' "$OUT/lighthouse-$name.json" | tee -a "$OUT/lighthouse.log"
  done < "$OUT/paginas-tipo.txt"
fi

if [[ -n ${WIKIDATA_JSON:-} && -n ${FRICTIONLESS:-} ]]; then
  echo '# Dataset aberto'
  ARCHIVE_SQLITE=$archive ARCHIVE_ANTES=$HOMOLOG_DIR/archive-antes-retirada.sqlite OUT=$OUT/dataset \
    bash "$here/dataset.sh" | tee "$OUT/dataset.log" || status=1
fi
exit $status
