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
