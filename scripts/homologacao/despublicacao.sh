#!/usr/bin/env bash
# Despublica e republica a Coleção da curadoria e confere que uma Coleção nunca publicada não deixa rastro.
# Roda dentro do roteiro.sh, depois de curadoria.mjs colecao, ou sozinho no mesmo ambiente.
# Variáveis: HOMOLOG_DIR, EDITOR_URL, SITE_URL, HOMOLOG_EMAIL, OUT, PLAYWRIGHT_CORE e CHROME.
# CARTAZES_CONFIG e CARTAZES_PUBLICATION_TOKEN são lidos de HOMOLOG_DIR quando ausentes.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
: "${HOMOLOG_DIR:?}" "${EDITOR_URL:?}" "${SITE_URL:?}" "${HOMOLOG_EMAIL:?}" "${OUT:?}"
checkout=$(cd "$here/../.." && pwd)
out=$OUT
mkdir -p "$out"
export CARTAZES_CONFIG=${CARTAZES_CONFIG:-$HOMOLOG_DIR/cli.toml}
export CARTAZES_PUBLICATION_TOKEN=${CARTAZES_PUBLICATION_TOKEN:-$(cat "$HOMOLOG_DIR/secrets/publication-token")}
cli() { node "$checkout/cli/src/index.ts" "$@"; }
status=0

cp "$checkout/data/archive.sqlite" "$HOMOLOG_DIR/archive-antes-despublicar.sqlite"
EDITOR_URL=$EDITOR_URL HOMOLOG_EMAIL=$HOMOLOG_EMAIL HOMOLOG_PASSWORD_FILE=$HOMOLOG_DIR/secrets/password \
  OUT=$out node "$here/curadoria.mjs" despublicar | tee "$out/curadoria-despublicar.log" || status=1
days=$(date -u +%F)
cli > "$out/publish-despublicar.log" 2>&1 || status=1
days=$days,$(date -u +%F)
tail -1 "$out/publish-despublicar.log"
never_id=$(pnpm --silent --dir "$checkout/editor" exec wrangler d1 execute DB --remote --json --config "$HOMOLOG_DIR/editor.json" \
  --command "SELECT public_id FROM collections WHERE title = 'Coleção Sintética Nunca Publicada'" 2> /dev/null |
  jq -r '.[0].results[0].public_id // empty')
[ -n "$never_id" ] || echo 'Aviso · public_id da Coleção nunca publicada indisponível no D1; /id/ não conferido'
SITE_URL=$SITE_URL ARCHIVE_SQLITE=$checkout/data/archive.sqlite EXPORT_DIR=$checkout/data \
  ARCHIVE_ANTES=$HOMOLOG_DIR/archive-antes-despublicar.sqlite DIAS_PUBLICACAO=$days NUNCA_PUBLICADA_ID=$never_id \
  OUT=$out node "$here/publicado.mjs" despublicada | tee "$out/publicado-despublicada.log" || status=1
EDITOR_URL=$EDITOR_URL HOMOLOG_EMAIL=$HOMOLOG_EMAIL HOMOLOG_PASSWORD_FILE=$HOMOLOG_DIR/secrets/password \
  OUT=$out node "$here/curadoria.mjs" republicar | tee "$out/curadoria-republicar.log" || status=1
cli > "$out/publish-republicar.log" 2>&1 || status=1
tail -1 "$out/publish-republicar.log"
SITE_URL=$SITE_URL ARCHIVE_SQLITE=$checkout/data/archive.sqlite EXPORT_DIR=$checkout/data \
  ARCHIVE_ANTES=$HOMOLOG_DIR/archive-antes-despublicar.sqlite NUNCA_PUBLICADA_ID=$never_id \
  OUT=$out node "$here/publicado.mjs" republicada | tee "$out/publicado-republicada.log" || status=1
exit $status
