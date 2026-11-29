# Acervo de cartazes do cinema brasileiro

Este workspace reúne o site público, o editor e as ferramentas locais do Acervo. O [glossário](GLOSSARY.md) e os [ADRs](docs/adr/) registram as decisões do projeto.

## Desenvolvimento

Use Node.js na versão de [`.node-version`](.node-version) e pnpm na versão indicada por `packageManager` em [`package.json`](package.json). Da raiz:

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
```

Ao resolver ou atualizar dependências do registro, o pnpm exige sete dias desde a publicação da versão. A instalação congelada reproduz as versões do lockfile revisado na raiz. O pnpm autoriza scripts de compilação de dependências somente para `sharp`, `esbuild` e `workerd`. Cada pacote é privado e usa módulos ES.

| Diretório | Pacote | Responsabilidade |
| --- | --- | --- |
| `site/` | `@cartazes/site` | Site estático em Astro |
| `editor/` | `@cartazes/editor` | Worker do editor, formulário e migrações D1 |
| `cli/` | `@cartazes/cli` | Processamento de imagens e Publicação local |
| `etl/` | `@cartazes/etl` | Preparação do Dataset aberto |
| `packages/normalize/` | `@cartazes/normalize` | Normalização compartilhada de títulos |

Editor e ETL já declaram `@cartazes/normalize` como dependência `workspace:*`. Importe `normalizeTitle` pelo nome do pacote. O editor pode declarar as próprias dependências em `editor/package.json` ou via `pnpm --filter @cartazes/editor add`. Coloque testes de Node em arquivos `*.test.ts` dentro do pacote. O TypeScript da raiz verifica todos os pacotes. A configuração do Cloudflare e as migrações do editor pertencem a `editor/`.

O workflow do repositório roda testes e tipos. O GitHub gerencia o CodeQL pelo setup padrão após a ativação administrativa.

## Dados e licenças

O código usa [MIT](LICENSE). O Dataset aberto produzido pelo projeto usa [CC0 1.0](LICENSE-DATA), com crédito à Agência Nacional do Cinema (ANCINE) pelos dados de origem. Os termos das fontes e os direitos das reproduções de Cartazes seguem o [ADR de dados e imagens](docs/adr/0004-tmdb-e-licenca-do-dataset.md).

Os arquivos de origem da ANCINE ficam locais. O manifesto [`etl/sources/ancine.sha256`](etl/sources/ancine.sha256) registra os três CSVs baixados e o ZIP que inclui a série por ano. Para verificar os downloads, execute a partir da pasta local que contém os quatro arquivos:

```sh
shasum -a 256 -c /caminho/para/cartazes/etl/sources/ancine.sha256
```

A [política de segurança](SECURITY.md) descreve como relatar problemas. O [guia de configuração do GitHub](docs/github-security.md) lista as etapas administrativas.

## Atribuição do TMDB

<a href="https://www.themoviedb.org/"><img src="editor/brand/tmdb.svg" alt="The Movie Database (TMDB)" width="77" height="10"></a>

This product uses the TMDB API but is not endorsed or certified by TMDB.

O SVG é a variante oficial [Alt short (blue)](https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg), publicada na [página de logos e atribuição](https://www.themoviedb.org/about/logos-attribution). O TMDB detém os direitos da marca. O uso do logo neste projeto segue os [termos da API](https://www.themoviedb.org/api-terms-of-use) e as [orientações da marca](https://developer.themoviedb.org/docs/faq).
