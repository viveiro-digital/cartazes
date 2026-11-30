#!/bin/bash
set -euo pipefail
export PATH=~/.nvm/versions/node/v24.22.3/bin:$PATH
export CHROME_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
for sample in 2 3; do
  for variant in before after; do
    port=8820
    [[ $variant == after ]] && port=8821
    for entry in filtered-home filtered-pag2; do
      case $entry in
        home) path=/ ;;
        pag2) path=/pagina/2/ ;;
        filtered-home) path='/?familia=vermelho&decada=2020' ;;
        filtered-pag2) path='/pagina/2/?familia=vermelho&decada=2020' ;;
      esac
      out="/tmp/ac27/facet-$variant-$entry-$sample"
      /tmp/ac27/tools/node_modules/.bin/lighthouse "http://127.0.0.1:$port$path" --port=8824 --quiet --chrome-flags='--headless' --only-categories=performance --output=json --output-path="$out.json" >"$out.log" 2>&1
      jq -c '{url:.finalDisplayedUrl,cls:.audits["cumulative-layout-shift"].numericValue,lcp:.audits["largest-contentful-paint"].numericValue,error:.runtimeError}' "$out.json"
    done
  done
done
