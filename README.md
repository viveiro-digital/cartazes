# Ticket 23 · validação local da rodada 1

Código `d547ce684a07d756a67695e500822ca7a7033ae2`. O roteiro usa registros e imagens sintéticos, Chrome via Playwright e D1/R2 locais do Wrangler com estado isolado nas portas 8820–8823. O login e a confirmação da Retirada usam Enter no viewport de celular.

- `01-entrada-preservada-apos-disco-cheio.png` registra o Editor após escrita parcial e erro ENOSPC injetados. O roteiro confirma que o R2 preservou os bytes e que a CLI não deixou um arquivo final parcial.
- `05-publicado-com-segunda-copia-no-r2.png` registra o Cartaz publicado com a fila editorial vazia, enquanto o roteiro ainda lê o upload pelo R2 privado. O DELETE fica bloqueado com o HD desmontado, sem o arquivo ou com o arquivo divergente. Após a cópia íntegra no HD, uma perda de rede antes do DELETE mantém a entrada. O próximo `publish` conclui a limpeza.
- O teste `cli/test/master-publication.test.ts` usa D1 e R2 emulados pelo Wrangler e executa a CLI contra o Worker pelo HTTP local. Cobre também a segunda cópia no R2 para links, com origem HTTPS sintética injetada, recuperação de upload pelo backup e continuidade após HTTP 409.
- O terminal registra `cleanup-masters --dry-run` e a limpeza efetiva de um objeto legado. Os testes automatizados também cobrem ausência ou divergência das cópias no Mac, no HD e no R2.
- `02-filme-publicado.png` mostra o Filme com seu Derivado servido. O roteiro restaura primeiro a Matriz do HD, apaga os sete Derivados sintéticos do R2 local, verifica HTTP 404 e executa `derivatives --all`. Os objetos voltam com as mesmas URLs, SHA-256 e ETags.
- O `fixity` confere o upload antes da Publicação e as cópias do Mac e do HD após a limpeza do R2. O marcador de 31 dias aciona o aviso de `backup`.
- `03-hd-desmontado.png` e `04-exclusao-concluida.png` mostram a Retirada antes e depois da remontagem. O roteiro cobre tanto o Cartaz com Matriz apenas no Mac e no HD quanto um Cartaz que ainda tinha um upload pendente no R2. Ele confirma no bucket local que essa entrada fica durante a interrupção e desaparece no fim.

## Reproduzir

1. No checkout do SHA acima, use o Node da `.node-version` e rode `pnpm install --frozen-lockfile`.
2. Siga `editor/README.md` para criar as variáveis sintéticas do editor e acrescente `PUBLICATION_TOKEN=synthetic-publication-token-for-ticket23`. Use as chaves públicas de teste do Turnstile.
3. Defina `TICKET23_ROOT` como um caminho absoluto para uma pasta nova sob `.scratch/`. Use `pnpm --filter @cartazes/editor exec wrangler d1 migrations apply DB --local --persist-to "$TICKET23_ROOT/state"` e inicie o Editor com `wrangler dev --local --ip 127.0.0.1 --port 8820 --inspector-port 8822 --persist-to "$TICKET23_ROOT/state"` no mesmo pacote. Confira com `lsof` que 8820, 8821, 8822 e 8823 estão livres antes de iniciar.
4. A partir da raiz do checkout, rode `node /caminho/da/evidencia/browser.mjs` com `PLAYWRIGHT_MODULE` apontando para o playwright-core local. O Chrome padrão é o de `/Applications` e pode ser trocado com `CHROME_BINARY`. O script inicia e encerra o site e gera capturas e exports sintéticos.

`resultado.log` contém a execução. A homologação hospedada do lote fica para o coordenador.

