# O R2 valida os bytes dos envios ao editor

A montagem, a descompactação e a validação dos registros da Base de apoio são feitas pela CLI. Ela envia os registros com o SHA-256 da versão e depois o gzip com seu próprio SHA-256. O R2 valida cada stream, e o Worker só aponta `current` para a versão depois de gravar os dois objetos. O token de envio autoriza a CLI a atestar que o gzip representa aqueles mesmos registros.

O navegador calcula o SHA-256 do conteúdo antes de pedir a URL de upload. A URL vincula o cabeçalho de checksum, e o R2 verifica o arquivo em staging. Para salvar o Cartaz, o Worker lê somente o prefixo e copia o stream associado ao ETag verificado para a entrada da Reprodução. Isso preserva uma entrada independente da URL temporária. A Publicação confere os checksums nativos no R2, e a CLI continua conferindo a Matriz ao gravar e manter suas cópias.

Matrizes e Derivados enviados pela CLI passam por verificação de formato no prefixo e por verificação de integridade no R2. O hash no nome de objetos atuais é obrigatório. A CLI informa o hash completo de Derivados com caminho legado. Para um objeto antigo sem checksum nativo, o Worker pede ao R2 que valide o stream em um objeto temporário removido ao fim, preservando o ETag do objeto original.

Implante a CLI e o Worker da mesma revisão. O contrato de envio da Base tem dois PUTs agora. A leitura das versões já gravadas permanece disponível durante a mudança.
