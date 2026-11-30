#!/usr/bin/env bash
# Dataset aberto (18) a partir do export do ambiente: duas montagens iguais, Frictionless, checksums,
# nenhum Cartaz de teste ou retirado e Fontes filtradas. Não publica release nem Zenodo.
# Uso: ARCHIVE_SQLITE=… ANCINE_DIR=… WIKIDATA_JSON=<resultado da consulta sources/wikidata.rq> OUT=…
#      FRICTIONLESS=<executável frictionless 5.18.1> [ARCHIVE_ANTES=<export antes da Retirada>] bash dataset.sh
# Os Filmes sintéticos sem CPB nem QID recebem uma conferência gerada do próprio export, só para o ensaio.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
checkout=$(cd "$here/../.." && pwd)
: "${ARCHIVE_SQLITE:?}" "${ANCINE_DIR:?}" "${WIKIDATA_JSON:?}" "${OUT:?}" "${FRICTIONLESS:?}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$OUT"
status=0
pass() { echo "ok   $*"; }
fail() { echo "FAIL $*"; status=1; }

sqlite3 -json "$ARCHIVE_SQLITE" "SELECT f.public_id, f.title, f.year, json(f.directors) AS directors FROM films f
  WHERE f.title IS NOT NULL AND NOT EXISTS (SELECT 1 FROM external_ids e WHERE e.film_id = f.id AND e.source IN ('ancine', 'wikidata'))" |
  node -e 'const rows = JSON.parse(require("fs").readFileSync(0, "utf8") || "[]");
    console.log(JSON.stringify(rows.map(row => ({ ...row, directors: JSON.parse(row.directors) }))))' > "$work/confirmed.json"
# Fontes sintéticas que o filtro público deve limpar: query com token, link do Drive e coleção particular.
cp "$ARCHIVE_SQLITE" "$work/archive.sqlite"
poster=$(sqlite3 "$work/archive.sqlite" 'SELECT id FROM posters WHERE is_test = 0 ORDER BY id LIMIT 1')
sqlite3 "$work/archive.sqlite" "INSERT INTO sources (id, poster_id, kind, name, url, uses, accessed_at, provenance) VALUES
  ('fonte-sintetica-query', '$poster', 'other', 'Fonte sintética com query', 'https://example.test/peca-sintetica?pagina=2', '[\"identification\"]', '2026-11-30', 'manual'),
  ('fonte-sintetica-token', '$poster', 'other', 'Fonte sintética com token', 'https://example.test/assinada?token=abc123', '[\"identification\"]', '2026-11-30', 'manual'),
  ('fonte-sintetica-drive', '$poster', 'other', 'Pasta sintética compartilhada', 'https://drive.google.com/file/d/sintetico/view', '[\"identification\"]', '2026-11-30', 'manual'),
  ('fonte-sintetica-particular', '$poster', 'personal_collection', 'Coleção de Pessoa Sintética', 'https://example.test/pessoa', '[\"identification\"]', '2026-11-30', 'manual')"
ARCHIVE_SQLITE=$work/archive.sqlite
date=$(date +%F)
for run in 1 2; do
  pnpm --silent --dir "$checkout" --filter @cartazes/etl dataset:build "$ANCINE_DIR" "$WIKIDATA_JSON" "$ARCHIVE_SQLITE" \
    "$work/pacote-$run" --date "$date" --history "$work/historico" --confirmed "$work/confirmed.json" > "$work/build-$run.log" 2>&1 ||
    { fail "montagem $run"; tail -5 "$work/build-$run.log"; exit 1; }
done
pkg=$work/pacote-1
diff -r "$pkg" "$work/pacote-2" > /dev/null && pass 'duas montagens byte a byte iguais' || fail 'montagens diferentes'
"$FRICTIONLESS" validate "$pkg/datapackage.json" > "$OUT/frictionless.log" 2>&1 &&
  pass "Frictionless $("$FRICTIONLESS" --version) válido" || { fail 'Frictionless'; tail -20 "$OUT/frictionless.log"; }
(cd "$pkg" && shasum -a 256 -c SHA256SUMS > /dev/null) && pass 'SHA256SUMS confere' || fail 'SHA256SUMS'
jq -e '.licenses[0].name == "CC0-1.0" and (tostring | test("ANCINE"))' "$pkg/datapackage.json" > /dev/null &&
  pass 'CC0 com crédito à ANCINE' || fail 'licença ou crédito à ANCINE'

# Cartazes no pacote: nenhum de teste, nenhum retirado, nenhum ausente da Publicação.
node --input-type=module - "$pkg" "$ARCHIVE_SQLITE" "${ARCHIVE_ANTES:-}" <<'NODE' || status=1
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const [pkg, archive, before] = process.argv.slice(2);
const files = readdirSync(pkg);
const jsonl = name => readFileSync(`${pkg}/${name}`, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
if (!files.includes('posters.jsonl')) { console.log(`FAIL posters.jsonl ausente: ${files.join(', ')}`); process.exit(1); }
const posters = jsonl('posters.jsonl');
const db = new DatabaseSync(archive, { readOnly: true });
const publicId = 'coalesce(p.public_id, f.public_id)';
const select = where => `SELECT ${publicId} AS id FROM posters p JOIN films f ON f.id = p.film_id ${where}`;
const tests = new Set(db.prepare(select('WHERE p.is_test = 1')).all().map(row => row.id));
const real = db.prepare(select('WHERE p.is_test = 0')).all().length;
const current = new Set(db.prepare(select('')).all().map(row => row.id));
let withdrawn = new Set();
if (before) {
  const old = new DatabaseSync(before, { readOnly: true });
  withdrawn = new Set(old.prepare(select('')).all().map(row => row.id).filter(id => !current.has(id)));
}
const ids = posters.map(row => row.public_id ?? row.film_public_id);
let failed = false;
const check = (ok, message) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`); failed ||= !ok; };
check(!ids.some(id => tests.has(id)), `nenhum Cartaz de teste (${tests.size} de teste no export, ${posters.length} no pacote, ${real} reais)`);
check(!ids.some(id => withdrawn.has(id)), `nenhum Cartaz retirado (${withdrawn.size} retirado(s) antes)`);
check(posters.length === real, `pacote com os ${real} Cartazes reais do export`);
const sources = posters.flatMap(row => row.sources ?? []);
const bad = sources.filter(row => JSON.stringify(row).toLowerCase().includes('tmdb') ||
  [row.url].flat().filter(Boolean).some(url => /[?#]|drive\.google|dropbox|wetransfer|1drv\.ms|share/i.test(url)));
const names = sources.map(row => row.name);
check(!bad.length && names.includes('Coleção particular') && !names.includes('Coleção de Pessoa Sintética') &&
  sources.some(row => row.url === 'https://example.test/peca-sintetica') &&
  !sources.some(row => /drive\.google|assinada/.test(row.url ?? '')),
  `Fontes filtradas: ${sources.length} Fonte(s); query removida, URL com token e Drive sem URL, coleção particular anonimizada, nenhuma do TMDB`);
process.exit(failed ? 1 : 0);
NODE
cp "$pkg/datapackage.json" "$OUT/datapackage.json"
cp "$pkg"/quality-report.md "$OUT/" 2>/dev/null || true
ls "$pkg" > "$OUT/dataset-arquivos.txt"
exit $status
