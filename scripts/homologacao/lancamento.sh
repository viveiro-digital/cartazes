#!/usr/bin/env bash
# URLs e lançamento (15) num ambiente de homologação já publicado pelo roteiro. É o último passo do lote.
#   1. Pré-lançamento: título corrigido mantém a URL, troca de slug muda a URL, barra final 301.
#   2. Marca Cartazes de teste, cria Agente e Coleção de teste, publica e simula o `launch`.
#   3. `launch --confirm` com a origem fictícia LAUNCH_ORIGIN (o definitiveOrigin recusa *.workers.dev).
#      Confere D1, R2, export e build; o workers.dev só responde 301 para a origem fictícia.
#   4. Depois do lançamento: troca de slug e fusão com 301 e o gate do build.
#   5. Reverte: apaga launch_state no D1, devolve o site_url e publica; confere noindex, robots e 404 dos testes.
# Uso: as variáveis do roteiro.sh, OUT e LAUNCH_ORIGIN (padrão https://<BUCKET_PREFIX>.example).
# TEST_FILMS (padrão “Filme Sintético 03|Filme Sintético 04”), SLUG_FILM, MERGE_FROM, MERGE_INTO e TITLE_FILM
# escolhem os Filmes sintéticos. PULAR_PRE=1 retoma a partir da etapa 2. Só use num ambiente descartável:
# a reversão apaga o estado do lançamento.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
checkout=$(cd "$here/../.." && pwd)
: "${HOMOLOG_DIR:?}" "${EDITOR_URL:?}" "${SITE_URL:?}" "${OUT:?}" "${BUCKET_PREFIX:?}" "${CLOUDFLARE_ACCOUNT_ID:?}" "${CLOUDFLARE_API_TOKEN:?}"
origin=${LAUNCH_ORIGIN:-https://$BUCKET_PREFIX.example}
IFS='|' read -r -a test_films <<< "${TEST_FILMS:-Filme Sintético 03|Filme Sintético 04}"
slug_film=${SLUG_FILM:-Filme Sintético 07}
merge_from=${MERGE_FROM:-Filme Sintético 05}
merge_into=${MERGE_INTO:-Filme Sintético 06}
title_film=${TITLE_FILM:-Filme Sintético 08}
export CARTAZES_CONFIG=$HOMOLOG_DIR/cli.toml
export CARTAZES_PUBLICATION_TOKEN; CARTAZES_PUBLICATION_TOKEN=$(cat "$HOMOLOG_DIR/secrets/publication-token")
archive=$checkout/data/archive.sqlite
site=${SITE_URL%/}
mkdir -p "$OUT"
cli() { node "$checkout/cli/src/index.ts" "$@"; }
d1() { pnpm --silent --dir "$checkout/editor" exec wrangler d1 execute DB --remote --config "$HOMOLOG_DIR/editor.json" --json --command "$1" 2>/dev/null | jq -c '.[0].results'; }
r2() {
  local code attempt
  # A API do R2 às vezes responde 429 ou 5xx em sequência; só 200 e 404 são respostas.
  for attempt in 1 2 3; do
    code=$(curl -s -o /dev/null -w '%{http_code}' -H @- "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/r2/buckets/$1/objects/$2" <<< "Authorization: Bearer $CLOUDFLARE_API_TOKEN")
    [[ $code == 200 || $code == 404 ]] && break
    sleep 2
  done
  echo "$code"
}
code() { curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$site$1"; }
status=0
pass() { echo "ok   $*"; }
fail() { echo "FAIL $*"; status=1; }
expect() { [[ $2 == "$3" ]] && pass "$1 · $2" || fail "$1 · obtido “$2”, esperado “$3”"; }
film_id() { sqlite3 "$archive" "SELECT public_id FROM films WHERE title = '$1'"; }
film_slug() { sqlite3 "$archive" "SELECT slug FROM films WHERE title = '$1'"; }
publish() { cli > "$OUT/$1.log" 2>&1 || { fail "Publicação $1"; tail -5 "$OUT/$1.log"; }; }
set_site_url() { sed -i '' "s|^site_url = .*|site_url = \"$1\"|" "$CARTAZES_CONFIG"; }

# PULAR_PRE=1 retoma depois da etapa 1, que não é idempotente (renomeia e troca o slug).
if [[ ${PULAR_PRE:-0} != 1 ]]; then
echo '# Pré-lançamento: slug congelado, troca de slug e barra final'
title_id=$(film_id "$title_film")
title_slug=$(film_slug "$title_film")
cli film title "$title_id" "$title_film (título corrigido)" > "$OUT/url-titulo.log" 2>&1 || fail 'film title'
pre_id=$(film_id "$slug_film")
pre_slug=$(film_slug "$slug_film")
cli film slug "$pre_id" "$pre_slug-pre" > "$OUT/url-slug-pre.log" 2>&1 || fail 'film slug no Pré-lançamento'
publish publish-urls-pre
expect 'título corrigido mantém a URL' "$(code "/filmes/$title_slug/")" '200 '
grep -q "título corrigido" <(curl -s "$site/filmes/$title_slug/") && pass 'título corrigido na página' || fail 'título corrigido na página'
expect 'slug novo no Pré-lançamento' "$(code "/filmes/$pre_slug-pre/")" '200 '
expect 'slug antigo sem histórico no Pré-lançamento' "$(code "/filmes/$pre_slug/" | cut -d ' ' -f 1)" '404'
expect 'barra final' "$(code "/filmes/$title_slug")" "301 $site/filmes/$title_slug/"
fi

echo '# Material de teste: Cartazes, Agente e Coleção'
test_ids=()
for film in "${test_films[@]}"; do
  poster=$(cli test-flag --list | grep -F "\"$film\"" | head -1 | awk '{print $1}')
  [[ $poster =~ ^[0-9A-HJKMNP-TV-Z]{26}$ ]] || { fail "Cartaz de $film"; continue; }
  cli test-flag --set "$poster" --apply >> "$OUT/test-flag.log" 2>&1 || fail "test-flag $film"
  test_ids+=("$(film_id "$film")")
done
HOMOLOG_PASSWORD_FILE=$HOMOLOG_DIR/secrets/password node "$here/lancamento.mjs" "${test_films[@]}" | tee "$OUT/lancamento-preparar.log"
grep -q '^FAIL' "$OUT/lancamento-preparar.log" && status=1
publish publish-teste
if [[ -n ${WIKIDATA_JSON:-} && -n ${FRICTIONLESS:-} ]]; then
  echo '# Dataset com Cartazes de teste publicados'
  ARCHIVE_SQLITE=$archive ARCHIVE_ANTES=$HOMOLOG_DIR/archive-antes-retirada.sqlite OUT=$OUT/dataset-teste \
    bash "$here/dataset.sh" | tee "$OUT/dataset-teste.log" || status=1
fi
test_paths=()
for film in "${test_films[@]}"; do test_paths+=("/filmes/$(film_slug "$film")/"); done
agent_slug=$(sqlite3 "$archive" "SELECT slug FROM agents WHERE name = 'Agente Sintético de Teste'")
collection_slug=$(sqlite3 "$archive" "SELECT slug FROM collections WHERE title = 'Coleção Sintética de Teste'")
test_paths+=("/design/$agent_slug/" "/colecoes/$collection_slug/")
for path in "${test_paths[@]}"; do expect "antes do launch $path" "$(code "$path")" '200 '; done
real_before=$(sqlite3 "$archive" 'SELECT count(*) FROM posters WHERE is_test = 0')
test_before=$(sqlite3 "$archive" 'SELECT count(*) FROM posters WHERE is_test = 1')
test_derivatives=$(sqlite3 "$archive" "SELECT j.value ->> '$.path' FROM posters p JOIN reproductions r ON r.poster_id = p.id,
  json_each(r.derivatives) j WHERE p.is_test = 1" | sort -u)

echo '# launch em dry-run'
cli launch > "$OUT/launch-dry-run.log" 2>&1 || fail 'launch dry-run'
hash=$(sed -n 's/^Inventário SHA-256: //p' "$OUT/launch-dry-run.log")
for item in 'Agente Sintético de Teste' 'Coleção Sintética de Teste' "${test_films[@]}"; do
  grep -qF "$item" "$OUT/launch-dry-run.log" && pass "inventário lista $item" || fail "inventário sem $item"
done
expect 'dry-run não grava' "$(d1 'SELECT count(*) AS n FROM launch_state' | jq '.[0].n')" '0'
workers_dev=$(cli launch --confirm "$site" --inventory "$hash" 2>&1)
[[ $workers_dev == *'Confirme a origem HTTPS definitiva'* ]] && pass 'definitiveOrigin recusa *.workers.dev' || fail "workers.dev aceito: $workers_dev"

echo "# launch --confirm $origin"
set_site_url "$origin"
cli launch --confirm "$origin" --inventory "$hash" > "$OUT/launch.log" 2>&1 || { fail 'launch --confirm'; tail -8 "$OUT/launch.log"; }
expect 'D1 sem Cartazes de teste' "$(d1 'SELECT count(*) AS n FROM posters WHERE is_test = 1' | jq '.[0].n')" '0'
expect 'D1 sem Coleção de teste' "$(d1 'SELECT count(*) AS n FROM collections WHERE is_test = 1' | jq '.[0].n')" '0'
expect 'D1 sem Agente de teste' "$(d1 "SELECT count(*) AS n FROM agents WHERE name = 'Agente Sintético de Teste'" | jq '.[0].n')" '0'
expect 'D1 lançamento concluído' "$(d1 'SELECT origin, cleaned, completed FROM launch_state' | jq -c '.[0]')" "{\"origin\":\"$origin\",\"cleaned\":1,\"completed\":1}"
expect 'export sem Cartazes de teste' "$(sqlite3 "$archive" 'SELECT count(*) FROM posters WHERE is_test = 1')" '0'
expect 'export com os reais' "$(sqlite3 "$archive" 'SELECT count(*) FROM posters WHERE is_test = 0')" "$real_before"
expect 'export com a data do lançamento' "$(sqlite3 "$archive" 'SELECT origin FROM launch_state')" "$origin"
for id in "${test_ids[@]}"; do
  expect "export sem $id" "$(sqlite3 "$archive" "SELECT count(*) FROM films f JOIN posters p ON p.film_id = f.id WHERE f.public_id = '$id'")" '0'
done
removed=0
while IFS= read -r path; do
  [[ -n $path ]] || continue
  [[ $(r2 "$BUCKET_PREFIX-derivatives" "$path") == 404 ]] && removed=$((removed + 1)) || fail "Derivado de teste no R2: $path"
done <<< "$test_derivatives"
pass "R2 sem os $removed Derivados dos $test_before Cartazes de teste"
grep -q 'Allow: /' "$checkout/site/dist/robots.txt" && pass 'build lançado libera o robots.txt' || fail 'robots.txt do build'
grep -q 'name="robots"' "$checkout/site/dist/index.html" && fail 'build lançado com noindex' || pass 'build lançado sem noindex'
for path in / /robots.txt /sitemap.xml "${test_paths[@]}"; do
  read -r http location <<< "$(code "$path")"
  [[ $http == 301 && $location == "$origin"* ]] && pass "workers.dev $path → $location" || fail "workers.dev $path serviu $http $location"
done

echo '# Depois do lançamento: troca de slug, fusão e gate do build'
slug_id=$(film_id "$slug_film")
old_slug=$(film_slug "$slug_film")
from_slug=$(film_slug "$merge_from")
into_slug=$(film_slug "$merge_into")
cli film slug "$slug_id" "$old_slug-novo" > "$OUT/url-slug.log" 2>&1 || fail 'film slug'
cli film merge "$(film_id "$merge_from")" "$(film_id "$merge_into")" > "$OUT/url-fusao.log" 2>&1 || fail 'film merge'
publish publish-urls
expect '301 da troca de slug' "$(code "/filmes/$old_slug/")" "301 $origin/filmes/$old_slug-novo/"
expect '301 da fusão' "$(code "/filmes/$from_slug/")" "301 $origin/filmes/$into_slug/"
expect '301 sem barra final' "$(code "/filmes/$into_slug")" "301 $origin/filmes/$into_slug/"
gate=$(mktemp -d)
cp "$archive" "$gate/archive.sqlite"
sqlite3 "$gate/archive.sqlite" "INSERT INTO published_paths (path) VALUES ('/filmes/url-publicada-que-sumiu-1999/')"
if CARTAZES_ARCHIVE_SQLITE=$gate/archive.sqlite CARTAZES_SITE_URL=$origin ASTRO_TELEMETRY_DISABLED=1 \
   pnpm --silent --dir "$checkout" --filter @cartazes/site exec astro build --outDir "$gate/dist" > "$gate/build.log" 2>&1; then
  fail 'gate do build aceitou uma URL publicada ausente'
else
  grep -q 'URLs publicadas desapareceram: /filmes/url-publicada-que-sumiu-1999/' "$gate/build.log" &&
    pass 'gate do build recusa URL publicada ausente' || { fail 'gate do build falhou por outro motivo'; tail -5 "$gate/build.log"; }
fi
rm -rf "$gate"

echo '# Reversão: Pré-lançamento de novo'
d1 'DELETE FROM launch_state' > /dev/null
set_site_url "$site"
# Sem mudança na fila a CLI não exporta; devolver o título corrigido gera a Publicação da reversão.
cli film title "$(film_id "$title_film (título corrigido)")" "$title_film" > "$OUT/url-titulo-reversao.log" 2>&1 || fail 'film title na reversão'
publish publish-reversao
expect 'robots.txt bloqueia de novo' "$(curl -s "$site/robots.txt" | tr '\n' ' ')" 'User-agent: * Disallow: / '
expect 'X-Robots-Tag noindex de novo' "$(curl -sI "$site/" | tr -d '\r' | sed -n 's/^x-robots-tag: //Ip')" 'noindex'
grep -q '<meta name="robots" content="noindex"' <(curl -s "$site/") && pass 'meta noindex de novo' || fail 'meta noindex ausente'
for path in "${test_paths[@]}"; do expect "teste fora do site $path" "$(code "$path" | cut -d ' ' -f 1)" '404'; done
first=$(head -1 <<< "$test_derivatives")
[[ -n $first ]] && expect 'Derivado de teste fora do site' "$(code "/$first" | cut -d ' ' -f 1)" '404'
expect 'Filme que ficou na fusão continua com página' "$(code "/filmes/$into_slug/" | cut -d ' ' -f 1)" '200'
exit $status
