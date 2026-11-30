#!/usr/bin/env bash
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
cd "$repo"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

node --input-type=module -e 'import { datasetFixture } from "./etl/test/fixtures/dataset.ts"; datasetFixture(process.argv[1]);' "$work"
for output in a b; do
  pnpm --silent --filter @cartazes/etl dataset:build "$work/ancine" "$work/wiki.json" \
    "$work/archive.sqlite" "$work/$output" --date 2026-11-29 --history "$work/history" \
    --confirmed "$work/confirmed.json"
done
diff -r "$work/a" "$work/b"
printf 'Montagens idênticas byte a byte.\n'
"${FRICTIONLESS:-frictionless}" validate "$work/a/datapackage.json"
touch -t 202411290900 "$work/b/films.csv"
chmod 600 "$work/b/films.csv"
python3 etl/zip-dataset.py "$work/a" "$work/sintetico.zip"
python3 etl/zip-dataset.py "$work/b" "$work/repetido.zip"
cmp "$work/sintetico.zip" "$work/repetido.zip"
unzip -q "$work/sintetico.zip" -d "$work/extracted"
(cd "$work/extracted" && shasum -a 256 -c SHA256SUMS)
diff -r "$work/a" "$work/extracted"
printf 'ZIP validado após extração.\n'
