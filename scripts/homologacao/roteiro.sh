#!/usr/bin/env bash
# Homologação hospedada de um lote: roda do cadastro no editor até a manutenção das Matrizes.
# Leia README.md nesta pasta antes. Todas as entradas vêm do ambiente; nada aqui guarda segredos.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
: "${HOMOLOG_DIR:?pasta privada do ambiente (secrets/, cli.toml, masters/)}"
: "${EDITOR_URL:?}" "${SITE_URL:?}" "${HOMOLOG_EMAIL:?}" "${LINK_IMAGE_URL:?}" "${ANCINE_DIR:?}"
: "${CLOUDFLARE_ACCOUNT_ID:?}" "${CLOUDFLARE_API_TOKEN:?}" "${BUCKET_PREFIX:?}" "${EDITOR_WORKER:?}"
checkout=$(cd "$here/../.." && pwd)
out=${OUT:-$HOMOLOG_DIR/out}
fixtures=$HOMOLOG_DIR/fixtures
export CARTAZES_CONFIG=$HOMOLOG_DIR/cli.toml
export CARTAZES_PUBLICATION_TOKEN; CARTAZES_PUBLICATION_TOKEN=$(cat "$HOMOLOG_DIR/secrets/publication-token")
lookup_token=$(cat "$HOMOLOG_DIR/secrets/lookup-token")
mkdir -p "$out"
cli() { node "$checkout/cli/src/index.ts" "$@"; }
status=0

echo '# Base de apoio: duas montagens iguais'
pnpm --silent --filter @cartazes/etl lookup:build "$ANCINE_DIR" > "$HOMOLOG_DIR/lookup.json.gz"
pnpm --silent --filter @cartazes/etl lookup:build "$ANCINE_DIR" > "$HOMOLOG_DIR/lookup-2.json.gz"
cmp "$HOMOLOG_DIR/lookup.json.gz" "$HOMOLOG_DIR/lookup-2.json.gz" && echo 'ok   montagem determinística' || status=1

echo '# wrangler tail do editor (CPU por requisição)'
pnpm --filter @cartazes/editor exec wrangler tail "$EDITOR_WORKER" --format json > "$HOMOLOG_DIR/tail-editor.jsonl" 2> /dev/null &
tail_pid=$!
trap 'kill $tail_pid 2>/dev/null' EXIT
sleep 10

echo '# Envio da Base e PUT de 16 MiB no limite'
CARTAZES_LOOKUP_TEST_ORIGIN=$EDITOR_URL CARTAZES_LOOKUP_UPLOAD_TOKEN=$lookup_token \
  cli lookup upload "$EDITOR_URL" "$HOMOLOG_DIR/lookup.json.gz" | tee "$out/lookup-upload.log" || status=1
limit_gzip=$HOMOLOG_DIR/lookup-16mib.json.gz
limit_json=$HOMOLOG_DIR/lookup-16mib.json
version=$(node "$here/lookup-16mib.mjs" "$limit_gzip" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0)).version)')
gzip -dc "$limit_gzip" > "$limit_json"
gzip_hash=$(shasum -a 256 "$limit_gzip" | cut -d ' ' -f 1)
curl -fsS -o /dev/null -w 'PUT registros 16 MiB HTTP %{http_code} em %{time_total}s\n' -X PUT \
  -H "Authorization: Bearer $lookup_token" -H 'Content-Type: application/octet-stream' \
  --data-binary "@$limit_json" "$EDITOR_URL/api/lookup/$version/records" | tee "$out/lookup-16mib.log" || status=1
curl -fsS -o /dev/null -w 'PUT gzip HTTP %{http_code} em %{time_total}s\n' -X PUT \
  -H "Authorization: Bearer $lookup_token" -H "X-Gzip-SHA256: $gzip_hash" -H 'Content-Type: application/octet-stream' \
  --data-binary "@$limit_gzip" "$EDITOR_URL/api/lookup/$version" | tee -a "$out/lookup-16mib.log" || status=1
# Reativa a Base real; reenviar os mesmos bytes é idempotente.
CARTAZES_LOOKUP_TEST_ORIGIN=$EDITOR_URL CARTAZES_LOOKUP_UPLOAD_TOKEN=$lookup_token \
  cli lookup upload "$EDITOR_URL" "$HOMOLOG_DIR/lookup.json.gz" >> "$out/lookup-16mib.log" || status=1

echo '# Editor no navegador'
node "$here/fixtures.mjs" "$fixtures" "${FILLERS:-12}"
EDITOR_URL=$EDITOR_URL HOMOLOG_PASSWORD_FILE=$HOMOLOG_DIR/secrets/password FIXTURES=$fixtures OUT=$out \
  node "$here/editor.mjs" | tee "$out/editor.log" || status=1

echo '# Publicação'
cli status > "$out/status-antes.log" 2>&1
cli publish --dry-run > "$out/dry-run.log" 2>&1
cli > "$out/publish.log" 2>&1 || status=1
tail -1 "$out/publish.log"
cli status > "$out/status-depois.log" 2>&1

echo '# Site publicado e HTTP'
film_slug=$(sqlite3 "$checkout/data/archive.sqlite" "SELECT slug FROM films WHERE title = 'Macunaíma'")
expected=$(sqlite3 "$checkout/data/archive.sqlite" 'SELECT count(*) FROM films')
SITE_URL=$SITE_URL EDITOR_URL=$EDITOR_URL OUT=$out ARCHIVE_SQLITE=$checkout/data/archive.sqlite \
  FILM_SLUG=$film_slug DESIGN_LABEL='Letreiramento desenhado à mão' EXPECTED_FILMS=$expected \
  MASTERS_S3_ENDPOINT=https://$CLOUDFLARE_ACCOUNT_ID.r2.cloudflarestorage.com MASTERS_BUCKET=$BUCKET_PREFIX-masters \
  node "$here/site.mjs" | tee "$out/site.log" || status=1

echo '# CLI de manutenção'
CHECKOUT=$checkout SITE_URL=$SITE_URL EDITOR_URL=$EDITOR_URL MASTERS=$HOMOLOG_DIR/masters \
  LOOKUP_GZ=$HOMOLOG_DIR/lookup.json.gz OUT=$out CPB=B0300003200000 FILM_TITLE='Macunaíma' \
  ANCINE_DIR=$ANCINE_DIR BUCKET_PREFIX=$BUCKET_PREFIX OBSERVATORY=${OBSERVATORY:-0} \
  bash "$here/cli.sh" || status=1

kill $tail_pid 2>/dev/null
node "$here/cpu.mjs" "$HOMOLOG_DIR/tail-editor.jsonl" "$HOMOLOG_DIR/editor.json" > "$out/cpu-editor.log" || status=1
head -4 "$out/cpu-editor.log"
exit $status
