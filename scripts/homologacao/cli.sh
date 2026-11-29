#!/usr/bin/env bash
# Passos de CLI e HTTP da homologação depois da Publicação.
# Variáveis: CHECKOUT (repositório usado pela CLI), CARTAZES_CONFIG, CARTAZES_PUBLICATION_TOKEN,
# SITE_URL, EDITOR_URL, MASTERS (diretório de Matrizes da configuração), LOOKUP_GZ,
# OUT, CPB (CPB literal esperado), FILM_TITLE, ANCINE_DIR (CSVs originais, opcional),
# CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN e BUCKET_PREFIX (para conferir o r2.dev),
# OBSERVATORY=1 para enviar o host do site ao MDN HTTP Observatory.
set -uo pipefail
: "${CHECKOUT:?}" "${CARTAZES_CONFIG:?}" "${CARTAZES_PUBLICATION_TOKEN:?}" "${SITE_URL:?}" "${EDITOR_URL:?}"
: "${MASTERS:?}" "${LOOKUP_GZ:?}" "${OUT:?}" "${CPB:?}" "${FILM_TITLE:?}"
cli() { node "$CHECKOUT/cli/src/index.ts" "$@"; }
sqlite="$CHECKOUT/data/archive.sqlite"
failures=0
pass() { echo "ok   $1${2:+ · $2}" | tee -a "$OUT/cli.log"; }
fail() { echo "FAIL $1${2:+ · $2}" | tee -a "$OUT/cli.log"; failures=$((failures + 1)); }
: > "$OUT/cli.log"

# CPB literal no CSV da ANCINE, na Base de apoio, no Acervo e no export.
places=()
if [ -n "${ANCINE_DIR:-}" ]; then
  # grep -q fecha o pipe cedo; o bloco evita que o SIGPIPE do unzip conte como falha.
  { unzip -p "$ANCINE_DIR"/obras-nao-pub-brasileiras-csv.zip; true; } | LC_ALL=C grep -a -q ";$CPB;" && places+=(CSV)
fi
{ gunzip -c "$LOOKUP_GZ"; true; } | grep -q "\"ancine\":\"$CPB\"" && places+=(Base)
[ "$(sqlite3 "$sqlite" "SELECT e.external_id FROM external_ids e JOIN films f ON f.id = e.film_id WHERE f.title = '$FILM_TITLE' AND e.source = 'ancine'")" = "$CPB" ] && places+=(SQLite)
grep -q "'$CPB'" "$CHECKOUT/data/archive.sql" && places+=(dump)
grep -q ",\"$CPB\"\$" "$CHECKOUT/data/archive.csv" && places+=(CSV-export)
if [ "${#places[@]}" -ge $(( ${ANCINE_DIR:+1} + 4 )) ]; then pass "CPB literal $CPB" "${places[*]}"; else fail "CPB literal $CPB" "${places[*]:-nenhum}"; fi

# Matriz intacta (EXIF/GPS preservados) e Derivados sem EXIF.
master=$(sqlite3 "$sqlite" "SELECT json_extract(r.master, '$.sha256') || '.' || json_extract(r.master, '$.format') FROM reproductions r JOIN posters p ON p.id = r.poster_id JOIN films f ON f.id = p.film_id WHERE f.title = '$FILM_TITLE'")
if [ -f "$MASTERS/$master" ] && [ "$(shasum -a 256 "$MASTERS/$master" | cut -d' ' -f1).${master##*.}" = "$master" ] &&
   LC_ALL=C grep -a -q 'Exif' "$MASTERS/$master"; then
  pass "Matriz intacta com EXIF" "${master:0:12}…"
else
  fail "Matriz intacta com EXIF" "$master"
fi

# derivatives --all mantém URLs e ETags.
etags() {
  sqlite3 "$sqlite" "SELECT value FROM reproductions, json_each(reproductions.derivatives)" |
    node -e 'for (const line of require("fs").readFileSync(0, "utf8").trim().split("\n")) console.log(JSON.parse(line).path)' |
    SITE_URL="$SITE_URL" xargs -P 16 -I '{}' bash -o pipefail -c '
      etag=$(curl -fsSI --max-time 30 "$SITE_URL/$1" | tr -d "\r" | awk -F": " "tolower(\$1)==\"etag\"{print \$2}") || exit 1
      [ -n "$etag" ] || exit 1
      printf "%s %s\n" "$1" "$etag"
    ' _ '{}' | LC_ALL=C sort
}
if ! etags > "$OUT/etags-antes.txt" || [ ! -s "$OUT/etags-antes.txt" ]; then
  fail "derivatives --all" "falha ao consultar os ETags iniciais"
fi
if cli derivatives --all > "$OUT/derivatives.log" 2>&1; then
  if etags > "$OUT/etags-depois.txt" && cmp -s "$OUT/etags-antes.txt" "$OUT/etags-depois.txt"; then
    pass "derivatives --all" "$(head -1 "$OUT/derivatives.log"); $(wc -l < "$OUT/etags-antes.txt" | tr -d ' ') URLs e ETags iguais"
  else
    fail "derivatives --all" "URLs ou ETags mudaram"
  fi
else
  fail "derivatives --all" "$(tail -1 "$OUT/derivatives.log")"
fi

# Sem o HD configurado, nenhuma Matriz sai do R2, nem na Publicação nem na limpeza.
publication() { curl -fsS --max-time 60 -H @- "$EDITOR_URL/api/publication/$1" <<< "Authorization: Bearer $CARTAZES_PUBLICATION_TOKEN"; }
r2_count() {
  [ -n "${CLOUDFLARE_API_TOKEN:-}" ] && [ -n "${BUCKET_PREFIX:-}" ] || { echo '?'; return; }
  curl -fsS --max-time 60 -H @- \
    "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/r2/buckets/$BUCKET_PREFIX-masters/objects?prefix=$1&per_page=1000" \
    <<< "Authorization: Bearer $CLOUDFLARE_API_TOKEN" | jq -er 'if .result_info.is_truncated then error("lista truncada") else .result | length end'
}
r2_inventory() {
  local inputs legacy
  inputs=$(publication master-inputs | jq -er '[.[] | select(.master != null)] | length') || return 1
  legacy=$(publication legacy-masters | jq -er '.names | length') || return 1
  printf 'entradas=%s matrizes=%s uploads/=%s masters/=%s\n' "$inputs" "$legacy" "$(r2_count uploads/)" "$(r2_count masters/)"
}
r2_before=$(r2_inventory)
cli cleanup-masters > "$OUT/cleanup-sem-hd.log" 2>&1
code=$?
r2_after=$(r2_inventory)
if [ -n "$r2_before" ] && [ "${r2_before#entradas=0 }" = "$r2_before" ] && [ "$r2_before" = "$r2_after" ] &&
   grep -q 'preservad' "$OUT/publish.log" "$OUT/cleanup-sem-hd.log"; then
  pass "Matrizes no R2 sem o HD" "$r2_after; limpeza saiu com $code"
else
  fail "Matrizes no R2 sem o HD" "antes $r2_before; depois $r2_after; saída $code"
fi

# A recuperação e o fixity usam apenas um volume APFS descartável.
config_dir=$(dirname "$CARTAZES_CONFIG")
scratch=$(mktemp -d "$config_dir/hd-sintetico.XXXXXX") || exit 1
hd="/Volumes/cartazes-homolog-${scratch##*.}"
mounted=0
trap 'if [ "$mounted" = 0 ] || hdiutil detach "$hd" > /dev/null; then rm -rf -- "$scratch"; fi' EXIT
if [ -e "$hd" ] || [ ! -f "$config_dir/editor.json" ] ||
   ! hdiutil create -size 512m -fs APFS -volname "${hd##*/}" "$scratch/hd.dmg" > "$OUT/hd.log" 2>&1 ||
   ! hdiutil attach "$scratch/hd.dmg" -mountpoint "$hd" -nobrowse >> "$OUT/hd.log" 2>&1; then
  fail "volume APFS sintético" "confira $OUT/hd.log e a configuração do Editor"
  exit 1
fi
mounted=1
uuid=$(diskutil info -plist "$hd" | plutil -extract VolumeUUID raw -o - -) || exit 1
maintenance_config=$(mktemp "$config_dir/cli-hd.XXXXXX") || exit 1
trap 'rm -f -- "$maintenance_config"; if hdiutil detach "$hd" > /dev/null; then rm -rf -- "$scratch"; fi' EXIT
{
  sed -E '/^(external_masters|external_volume_uuid|external_backup_marker|editor_wrangler_config)[[:space:]]*=/d' "$CARTAZES_CONFIG"
  printf '\nexternal_masters = "%s/masters"\nexternal_backup_marker = "%s/ultima-copia"\nexternal_volume_uuid = "%s"\neditor_wrangler_config = "editor.json"\n' "$hd" "$hd" "$uuid"
} > "$maintenance_config" || exit 1
export CARTAZES_CONFIG=$maintenance_config
mkdir -p "$hd/masters" || exit 1
for path in "$MASTERS"/*; do
  [ -f "$path" ] || continue
  cp "$path" "$hd/masters/" || exit 1
done
victim=$master
mv "$MASTERS/$victim" "$OUT/.victim" || exit 1
if cli backup > "$OUT/backup.log" 2>&1 && [ -f "$MASTERS/$victim" ] &&
   [ -s "$hd/ultima-copia" ] && [ -s "$hd/editor.sql" ] &&
   [ "$(shasum -a 256 "$MASTERS/$victim" | cut -d" " -f1)" = "${victim%.*}" ]; then
  pass "backup a partir do HD" "$(tail -1 "$OUT/backup.log")"
else
  fail "backup a partir do HD" "$(tail -2 "$OUT/backup.log" | tr "\n" " ")"
  mv "$OUT/.victim" "$MASTERS/$victim"
fi
rm -f "$OUT/.victim"

# fixity limpo sai com 0; uma Matriz local alterada sai com 1 e aponta a cópia do HD.
if cli fixity > "$OUT/fixity.log" 2>&1; then
  pass "fixity" "$(tail -1 "$OUT/fixity.log")"
else
  fail "fixity" "$(tail -2 "$OUT/fixity.log" | tr '\n' ' ')"
fi
cp "$MASTERS/$victim" "$OUT/.original"
printf 'x' >> "$MASTERS/$victim"
cli fixity > "$OUT/fixity-alterada.log" 2>&1
code=$?
mv "$OUT/.original" "$MASTERS/$victim"
if [ "$code" = 1 ] && grep -q "Cópia boa: HD externo" "$OUT/fixity-alterada.log"; then pass "fixity detecta Matriz alterada" "saída 1"; else fail "fixity detecta Matriz alterada" "saída $code"; fi
cp "$CHECKOUT"/data/reports/fixity-*.md "$OUT/" 2>/dev/null

# Com o HD configurado e o backup conferido, a limpeza tira as Matrizes do R2.
if [ -s "$hd/ultima-copia" ] && cli cleanup-masters > "$OUT/cleanup-com-hd.log" 2>&1 &&
   r2_final=$(r2_inventory) && [ "$r2_final" = 'entradas=0 matrizes=0 uploads/=0 masters/=0' ]; then
  pass "Matrizes fora do R2 com o HD" "antes $r2_after; depois $r2_final"
else
  fail "Matrizes fora do R2 com o HD" "depois ${r2_final:-?}; $(tail -2 "$OUT/cleanup-com-hd.log" | tr '\n' ' ')"
fi
if cli fixity > "$OUT/fixity-final.log" 2>&1; then pass "fixity após a limpeza" "$(tail -1 "$OUT/fixity-final.log")"; else fail "fixity após a limpeza" "$(tail -2 "$OUT/fixity-final.log" | tr '\n' ' ')"; fi

# lookup diff não altera o Acervo nem a Base ativa.
before_status=$(curl -s -H "Authorization: Bearer $CARTAZES_PUBLICATION_TOKEN" "$EDITOR_URL/api/publication/snapshot" | shasum -a 256)
before_lookup=$(curl -s -o /dev/null -D - -H "Authorization: Bearer $CARTAZES_PUBLICATION_TOKEN" "$EDITOR_URL/api/publication/lookup-snapshots" | tr -d '\r' | grep -i '^content-length')
if cli lookup diff "$LOOKUP_GZ" > "$OUT/lookup-diff.log" 2>&1; then
  after_status=$(curl -s -H "Authorization: Bearer $CARTAZES_PUBLICATION_TOKEN" "$EDITOR_URL/api/publication/snapshot" | shasum -a 256)
  after_lookup=$(curl -s -o /dev/null -D - -H "Authorization: Bearer $CARTAZES_PUBLICATION_TOKEN" "$EDITOR_URL/api/publication/lookup-snapshots" | tr -d '\r' | grep -i '^content-length')
  if [ "$before_status" = "$after_status" ] && [ "$before_lookup" = "$after_lookup" ] && git -C "$CHECKOUT" diff --quiet -- data; then
    pass "lookup diff sem efeitos" "$(head -1 "$OUT/lookup-diff.log")"
  else
    fail "lookup diff sem efeitos" "snapshot ou export mudou"
  fi
else
  fail "lookup diff" "$(tail -2 "$OUT/lookup-diff.log" | tr '\n' ' ')"
fi

# Buckets sem r2.dev nem domínio público.
if [ -n "${CLOUDFLARE_API_TOKEN:-}" ] && [ -n "${BUCKET_PREFIX:-}" ]; then
  public=""
  for bucket in "$BUCKET_PREFIX"-masters "$BUCKET_PREFIX"-derivatives "$BUCKET_PREFIX"-lookup; do
    api="https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/r2/buckets/$bucket/domains"
    managed=$(curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "$api/managed" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0)).result?.enabled)')
    custom=$(curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "$api/custom" | node -e 'console.log((JSON.parse(require("fs").readFileSync(0)).result?.domains ?? []).length)')
    [ "$managed" = false ] && [ "$custom" = 0 ] || public+="$bucket "
  done
  if [ -z "$public" ]; then pass "buckets sem acesso público" "r2.dev desligado, sem domínio"; else fail "buckets sem acesso público" "$public"; fi
fi

# MDN HTTP Observatory (envia o host do site a um serviço externo).
if [ "${OBSERVATORY:-0}" = 1 ]; then
  for origin in "$SITE_URL" "$EDITOR_URL"; do
    host=${origin#https://}
    curl -s -X POST "https://observatory-api.mdn.mozilla.net/api/v2/scan?host=$host" > "$OUT/observatory-$host.json"
    grade=$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1]));console.log(j.grade ?? j.error, j.score ?? "", j.tests_failed ?? "")' "$OUT/observatory-$host.json")
    case "$grade" in A*) pass "Observatory $host" "$grade";; *) fail "Observatory $host" "$grade";; esac
  done
fi

exit $((failures > 0))
