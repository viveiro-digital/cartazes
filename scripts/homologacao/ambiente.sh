#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077

die() { echo "$*" >&2; exit 1; }
private() {
  if [[ -z $(find "$2" -prune -perm "$1") ]]; then chmod "$1" "$2"; fi
}
destroy=false
if [[ ${1:-} == --destroy ]]; then
  destroy=true
  shift
fi
[[ $# == 1 ]] || die 'Uso: ambiente.sh [--destroy] <prefixo>'
prefix=$1
[[ $prefix =~ ^[a-z0-9]+(-[a-z0-9]+)*$ && ${#prefix} -le 51 &&
   $prefix =~ -(lote[0-9]*|homolog)(-|$) ]] || die 'Informe um prefixo de homologação com -lote ou -homolog.'
: "${HOMOLOG_DIR:?}" "${CLOUDFLARE_ACCOUNT_ID:?}" "${CLOUDFLARE_API_TOKEN:?}"
account=$CLOUDFLARE_ACCOUNT_ID
[[ $account =~ ^[a-f0-9]{32}$ ]] || die 'CLOUDFLARE_ACCOUNT_ID inválido.'
checkout=$(cd "$(dirname "$0")/../.." && pwd -P)
mkdir -p "$HOMOLOG_DIR"
dir=$(cd "$HOMOLOG_DIR" && pwd -P)
case "$dir/" in "$checkout/"*) die 'HOMOLOG_DIR deve ficar fora do checkout.';; esac

lock=$dir/.ambiente-lock
mkdir "$lock" 2>/dev/null || die 'Já existe uma execução de ambiente.sh neste diretório.'
trap 'rm -rf -- "$lock"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

identity="$account $prefix $checkout"
if [[ -f $dir/ambiente-id ]]; then
  [[ $(cat "$dir/ambiente-id") == "$identity" ]] || die 'HOMOLOG_DIR pertence a outro ambiente ou checkout.'
elif [[ $(ls -A "$dir") != .ambiente-lock ]]; then
  die 'Use um HOMOLOG_DIR vazio ou já inicializado para este ambiente.'
elif ! $destroy; then
  printf '%s\n' "$identity" > "$dir/ambiente-id"
fi
private 700 "$dir"

base=https://api.cloudflare.com/client/v4/accounts/$account
editor=$prefix-editor
site=$prefix-site
masters=$prefix-masters
buckets=("$masters" "$prefix-derivatives" "$prefix-lookup")
remote=homolog-$prefix
export WRANGLER_SEND_METRICS=false

# Os códigos de erro bastam para diagnosticar a API sem registrar respostas com credenciais.
api() {
  local method=$1 path=$2 code
  shift 2
  code=$(curl -sS --max-time 60 -o "$lock/api.json" -w '%{http_code}' -X "$method" \
    -H @- -H 'Content-Type: application/json' "$@" "$base/$path" \
    <<< "Authorization: Bearer $CLOUDFLARE_API_TOKEN") || return
  if [[ $method == GET && $code == 404 ]]; then
    echo null
  elif [[ $code == 204 ]]; then
    echo null
  elif [[ $code == 2* ]] && jq -e '.success == true' "$lock/api.json" >/dev/null; then
    jq -c '.result' "$lock/api.json"
  else
    echo "Cloudflare: $method $path HTTP $code ($(jq -rc '[.errors[]?.code]' "$lock/api.json" 2>/dev/null))" >&2
    return 1
  fi
}

workers=$(api GET workers/scripts)
db=$(api GET "d1/database?name=$editor" | jq -r --arg name "$editor" '.[] | select(.name == $name) | .uuid')
[[ -z $db || $db =~ ^[a-f0-9-]{36}$ ]] || die 'Identificador D1 inesperado.'
r2_token_name=$masters-s3
r2_resource=com.cloudflare.edge.r2.bucket.${account}_default_${masters}

if $destroy; then
  for worker in "$site" "$editor"; do
    if jq -e --arg name "$worker" 'any(.[]; .id == $name)' <<< "$workers" >/dev/null; then
      api DELETE "workers/scripts/$worker" >/dev/null
      echo "Removido Worker $worker"
    fi
  done
  if [[ -n $db ]]; then
    api DELETE "d1/database/$db" >/dev/null
    echo "Removido D1 $editor"
  fi
  if [[ -f $dir/secrets/s3.json ]]; then
    token_id=$(jq -er '.id | select(test("^[a-f0-9]{32}$"))' "$dir/secrets/s3.json")
    token=$(api GET "tokens/$token_id")
    if [[ $token != null ]]; then
      jq -e --arg name "$r2_token_name" --arg resource "$r2_resource" '
        .name == $name and ([.policies[].resources] == [{($resource):"*"}])
      ' <<< "$token" >/dev/null ||
        die 'O identificador local aponta para outro token.'
      api DELETE "tokens/$token_id" >/dev/null
      echo "Revogado token R2 $r2_token_name"
    fi
  else
    # Montagens antigas ou sem s3.json: revoga só o token com o nome e o bucket exatos deste prefixo.
    page=1
    while :; do
      tokens=$(api GET "tokens?per_page=50&page=$page")
      while IFS= read -r token_id; do
        [[ $token_id =~ ^[a-f0-9]{32}$ ]] || continue
        api DELETE "tokens/$token_id" >/dev/null
        echo "Revogado token R2 $r2_token_name"
      done < <(jq -r --arg name "$r2_token_name" --arg resource "$r2_resource" '
        .[] | select(.name == $name and ([.policies[].resources] == [{($resource):"*"}])) | .id' <<< "$tokens")
      [[ $(jq 'length' <<< "$tokens") == 50 ]] || break
      page=$((page + 1))
    done
  fi
  for bucket in "${buckets[@]}"; do
    path=r2/buckets/$bucket
    bucket_info=$(api GET "$path")
    [[ $bucket_info != null ]] || continue
    while :; do
      # Apagar a primeira página a cada iteração evita usar um cursor de objetos já excluídos.
      objects=$(api GET "$path/objects?limit=100" | jq -r 'if type=="array" then . else error("Lista R2 inválida") end | .[] | .key | split("/") | map(@uri) | join("/")')
      [[ -n $objects ]] || break
      while IFS= read -r key; do
        # Estes segmentos podem ser normalizados por servidores no caminho da API.
        case "/$key/" in */./*|*/../*) die "Chave com segmento ambíguo em $bucket.";; esac
        api DELETE "$path/objects/$key" --path-as-is >/dev/null
      done <<< "$objects"
    done
    api DELETE "$path" >/dev/null
    echo "Removido R2 $bucket"
  done
  if [[ -f $dir/ambiente-id ]]; then
    if [[ $(git -C "$checkout" remote get-url "$remote" 2>/dev/null) == "$dir/export.git" ]]; then
      git -C "$checkout" remote remove "$remote"
    fi
    rm -rf -- "$dir/secrets" "$dir/export.git" "$dir/masters"
    rm -f -- "$dir/"{ambiente-id,editor.sha256,cli.toml,editor.json,site.json}
  fi
  exit 0
fi

branch=$(git -C "$checkout" symbolic-ref --short HEAD) || die 'Use um checkout descartável com uma branch ativa.'
subdomain=$(api GET workers/subdomain | jq -er '.subdomain | select(length > 0)')
editor_url=https://$editor.$subdomain.workers.dev
site_url=https://$site.$subdomain.workers.dev
email=${HOMOLOG_EMAIL:-$prefix@example.test}
mkdir -p "$dir/secrets" "$dir/masters"
private 700 "$dir/secrets"

save() {
  cat > "$lock/file"
  if ! cmp -s "$lock/file" "$1"; then mv "$lock/file" "$1"; fi
  private 600 "$1"
}

for name in password publication-token lookup-token session-secret; do
  if [[ ! -s $dir/secrets/$name ]]; then
    node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))' | save "$dir/secrets/$name"
  else
    private 600 "$dir/secrets/$name"
  fi
done

if [[ -z $db ]]; then
  db=$(api POST d1/database --data "$(jq -nc --arg name "$editor" '{name:$name}')" | jq -er '.uuid')
  echo "Criado D1 $editor"
fi
for bucket in "${buckets[@]}"; do
  path=r2/buckets/$bucket
  bucket_info=$(api GET "$path")
  if [[ $bucket_info == null ]]; then
    payload=$(jq -nc --arg name "$bucket" '{name:$name}')
    if api POST r2/buckets --data "$payload" >/dev/null; then
      echo "Criado R2 $bucket"
    else
      jq -e 'any(.errors[]?; .code == 10073)' "$lock/api.json" >/dev/null ||
        die "Não foi possível criar $bucket."
      bucket_info=$(api GET "$path")
      if [[ $bucket_info == null ]]; then
        # O R2 reserva o nome por um minuto após excluir um bucket.
        echo "Aguardando a liberação do nome de $bucket"
        sleep 60
        api POST r2/buckets --data "$payload" >/dev/null
        echo "Criado R2 $bucket"
      fi
    fi
  fi
  domains=$(api GET "$path/domains/custom")
  [[ $(jq -er '.domains | length' <<< "$domains") == 0 ]] || die "$bucket tem domínios públicos personalizados."
  managed=$(api GET "$path/domains/managed" | jq -r '.enabled')
  case "$managed" in
    true) api PUT "$path/domains/managed" --data '{"enabled":false}' >/dev/null ;;
    false) ;;
    *) die "Não foi possível conferir r2.dev de $bucket." ;;
  esac
done

cors=$(jq -ncS --arg origin "$editor_url" '{rules:[{allowed:{origins:[$origin],methods:["PUT"],headers:["Content-Type","X-Amz-Checksum-Sha256"]},maxAgeSeconds:600}]}')
lifecycle='{"rules":[{"conditions":{"prefix":"staging/"},"deleteObjectsTransition":{"condition":{"maxAge":86400,"type":"Age"}},"enabled":true,"id":"expire-staging"}]}'
for policy in cors lifecycle; do
  path=r2/buckets/$masters/$policy
  current=$(api GET "$path" | jq -cS .)
  if [[ $current != "${!policy}" ]]; then
    api PUT "$path" --data "${!policy}" >/dev/null
    echo "Configurado $policy de $masters"
  fi
done

if [[ ! -s $dir/secrets/s3.json ]]; then
  group=$(api GET tokens/permission_groups | jq -er '.[] | select(.name == "Workers R2 Storage Bucket Item Write") | .id')
  token_policy=$(jq -nc --arg name "$r2_token_name" --arg group "$group" \
    --arg resource "$r2_resource" \
    '{name:$name, policies:[{effect:"allow", permission_groups:[{id:$group}], resources:{($resource):"*"}}]}')
  api POST tokens --data "$token_policy" | node -e '
    const {id,value} = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    const secret = require("node:crypto").createHash("sha256").update(value).digest("hex");
    console.log(JSON.stringify({id,secret}));
  ' | save "$dir/secrets/s3.json"
  echo "Criado token R2 $r2_token_name"
fi
private 600 "$dir/secrets/s3.json"

jq --arg name "$editor" --arg account "$account" --arg repo "$checkout" \
  --arg prefix "$prefix" --arg db "$db" --arg email "$email" '
  del(."$schema") | .name=$name | .account_id=$account | .workers_dev=true |
  .observability.enabled=true | .main=($repo+"/editor/"+.main) |
  (if .assets.directory then .assets.directory=($repo+"/editor/"+.assets.directory) else . end) |
  .d1_databases[0] += {database_name:$name,database_id:$db,migrations_dir:($repo+"/editor/migrations")} |
  .r2_buckets |= map(.bucket_name=($prefix+"-"+(.binding | ascii_downcase))) |
  .vars={TURNSTILE_SITE_KEY:"1x00000000000000000000AA",LOOKUP_WRITE_ENV:"test",EDITOR_EMAIL:$email,
    R2_S3_ENDPOINT:("https://"+$account+".r2.cloudflarestorage.com"),R2_S3_BUCKET:($prefix+"-masters")}
' "$checkout/editor/wrangler.jsonc" | save "$dir/editor.json"

jq --arg name "$site" --arg account "$account" --arg repo "$checkout" --arg prefix "$prefix" '
  del(."$schema") | .name=$name | .account_id=$account | .workers_dev=true |
  .main=($repo+"/site/"+.main) | .assets.directory=($repo+"/site/dist") |
  .r2_buckets[0].bucket_name=($prefix+"-derivatives")
' "$checkout/site/wrangler.jsonc" | save "$dir/site.json"

wrangler() { pnpm --dir "$checkout/editor" exec wrangler "$@" --config "$dir/editor.json"; }
wrangler d1 migrations apply DB --remote

fingerprint=$(
  {
    cat "$dir/editor.json"
    cd "$checkout"
    git ls-files -z -- editor packages pnpm-lock.yaml | xargs -0 shasum -a 256
    cd "$dir/secrets"
    shasum -a 256 password publication-token lookup-token session-secret s3.json
  } | shasum -a 256 | cut -d ' ' -f 1
)
if [[ $(cat "$dir/editor.sha256" 2>/dev/null || true) != "$fingerprint" ]] ||
   ! jq -e --arg name "$editor" 'any(.[]; .id == $name)' <<< "$workers" >/dev/null; then
  node --input-type=module - "$dir/secrets" "$checkout" > "$lock/secrets.json" <<'NODE'
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const [, , dir, checkout] = process.argv;
const { passwordHash, toHex } = await import(pathToFileURL(checkout + '/editor/src/auth.ts'));
const read = name => readFileSync(dir + '/' + name, 'utf8').trim();
const salt = Uint8Array.from(randomBytes(16));
const s3 = JSON.parse(read('s3.json'));
console.log(JSON.stringify({
  EDITOR_PASSWORD_HASH: toHex(salt) + '.' + toHex(await passwordHash(read('password'), salt)),
  SESSION_SECRET: read('session-secret'),
  TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  PUBLICATION_TOKEN: read('publication-token'),
  LOOKUP_UPLOAD_TOKEN: read('lookup-token'),
  R2_S3_ACCESS_KEY_ID: s3.id,
  R2_S3_SECRET_ACCESS_KEY: s3.secret,
}));
NODE
  wrangler deploy --secrets-file "$lock/secrets.json"
  printf '%s\n' "$fingerprint" | save "$dir/editor.sha256"
fi

cd "$checkout"
if [[ ! -d $dir/export.git ]]; then
  git init --bare -q "$dir/export.git"
fi
if ! git remote get-url "$remote" >/dev/null 2>&1; then
  git remote add "$remote" "$dir/export.git"
fi
[[ $(git remote get-url "$remote") == "$dir/export.git" &&
   $(git remote get-url --push --all "$remote") == "$dir/export.git" ]] || die "Remoto $remote aponta para outro repositório."
if ! git --git-dir="$dir/export.git" show-ref --verify --quiet "refs/heads/$branch"; then
  git push "$remote" "HEAD:refs/heads/$branch"
  git --git-dir="$dir/export.git" symbolic-ref HEAD "refs/heads/$branch"
fi

jq -nr --arg repo "$checkout" --arg editor "$editor_url" --arg site "$site_url" \
  --arg branch "$branch" --arg remote "$remote" '
  "repo = \($repo | @json)\nmasters = \"masters\"\nexternal_masters = \"hd/masters\"\nexternal_backup_marker = \"hd/ultima-copia\"\neditor_url = \($editor | @json)\nsite_url = \($site | @json)\nsite_wrangler_config = \"site.json\"\ngit_branch = \($branch | @json)\ngit_remote = \($remote | @json)"
' | save "$dir/cli.toml"
printf 'Ambiente %s pronto\nEDITOR_URL=%s\nSITE_URL=%s\nHOMOLOG_EMAIL=%s\n' "$prefix" "$editor_url" "$site_url" "$email"
