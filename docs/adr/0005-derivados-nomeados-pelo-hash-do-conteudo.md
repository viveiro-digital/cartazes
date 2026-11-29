# Derivados nomeados pelo hash do próprio conteúdo

Cada Derivado é gravado em `p/<sha256 dos bytes do Derivado>/<largura>.<avif|jpg>`, ou em `p/<sha256>/share.jpg` no caso da imagem de compartilhamento. O nome não usa o hash da Matriz.

O Worker pede revalidação do cache dos Derivados (`Cache-Control: public, no-cache`) a cada uso para que uma Retirada passe a responder 404. O hash do conteúdo garante que uma URL nunca muda de bytes. O Worker de publicação também confere o hash do objeto antes de aceitá-lo. Respostas que já foram armazenadas sob a política anterior de cache `immutable` por um ano podem continuar disponíveis no cache do navegador até expirar. A homologação deve conferir o cache da Cloudflare e purgar respostas antigas onde couber.

Cada Derivado registra no manifesto a receita que o gerou: largura, formato, `kind`, qualidade e as versões do sharp e da libvips (`recipe`). O sharp fica fixado em versão exata no `cli/package.json`.

## Consequences

- **Restaurar com as mesmas URLs.** `cartazes derivatives --all` só reproduz as mesmas URLs com a mesma receita e as mesmas versões do sharp e da libvips. Se as versões instaladas diferem das registradas, o comando recusa aquela Reprodução, diz quais versões são necessárias e segue para as outras. Nesse caso, use a versão original ou recupere os objetos da cópia de segurança.
- **Trocar de versão ou de receita.** Gera URLs novas numa nova Publicação. As antigas não são sobrescritas e continuam servíveis enquanto alguma página arquivada ou link externo puder apontar para elas, como nas imagens substituídas (spec 7.4).
- **Ticket 08 (calibração).** Novos tamanhos ou qualidade geram referências novas em vez de sobrescrever Derivados existentes. Regerar com os valores finais e a mesma receita mantém as URLs.
- **Ticket 16 (backup e fixity).** A recuperação do zero reproduz as mesmas URLs de imagem quando roda com as versões registradas no manifesto. Por isso o backup deve guardar também os Derivados publicados, ou ao menos manter disponível a versão do sharp usada. Atualizar o sharp é uma decisão explícita, registrada no repositório.
- **Manifestos legados da issue 03.** `p/<sha256-12 da Matriz>/960.jpg` continuam aceitos e servidos. A restauração deles exige SHA-256, tamanho e dimensões registrados.

## Considered Options

- **Hash da Matriz + largura + formato (spec 7.1):** a URL não dependeria do codificador. Foi descartado porque uma recalibração gravaria bytes novos numa URL imutável já em cache, contrariando o próprio ticket 08.
- **Hash da Matriz + parâmetros da receita no caminho:** evita sobrescrever quando a qualidade muda, mas não quando a versão do codificador muda. Também não permite conferir os bytes pelo nome.
