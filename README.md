# Evidência local do ticket 27

O Worker local serviu dois builds do site com os mesmos 100 Cartazes sintéticos. A base é `d934f5b` e a versão corrigida é `061450b`. Os Derivados sintéticos foram servidos como assets locais. Nenhuma medição usou o ambiente hospedado.

- `lighthouse.json` contém três rodadas pareadas por cenário, três rodadas adicionais com Recorte de década e a primeira medição da base, que reproduziu o salto original.
- `lighthouse-comandos.sh` e `lighthouse-recorte-comandos.sh` registram as chamadas com Lighthouse 13.6.0 móvel e simulação padrão.
- `navegador.txt` e os PNGs vêm de `scripts/homologacao/galeria-layout.mjs` na PR. Execute com `SITE_URL`, `OUT` e `PLAYWRIGHT_CORE` após gerar a fixture de 100 Cartazes e subir o Worker local.
- `p95/` guarda as amostras de `scripts/homologacao/galeria-cores-desempenho.mjs` em Pixel 5, CPU 4× e rede local. Os dois Workers receberam os mesmos índices de 10 mil Cartazes gerados pelos endpoints de build e a mesma coleção de Derivados sintéticos.
