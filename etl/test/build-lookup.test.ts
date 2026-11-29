import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { normalizeTitle } from '@cartazes/normalize';

const cli = fileURLToPath(new URL('../src/build-lookup.ts', import.meta.url));
const archive = 'obras-nao-pub-brasileiras-csv.zip';

function fixture(t: TestContext, works: string) {
  const directory = mkdtempSync(join(tmpdir(), 'cartazes-lookup-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const worksFile = 'obras-nao-pub-brasileiras-2026.csv';
  writeFileSync(join(directory, worksFile),
    '\uFEFFTITULO_ORIGINAL;CPB;TIPO_OBRA;ORGANIZACAO_TEMPORAL;ANO_PRODUCAO_INICIAL;DURACAO_TOTAL_MINUTOS\r\n' + works);
  execFileSync('zip', ['-q', archive, worksFile], { cwd: directory });
  writeFileSync(join(directory, 'diretores-de-obras-nao-publicitarias-brasileiras.csv'),
    'DIRETOR;PAIS_DIRETOR;TITULO_ORIGINAL;CPB\nANA DA SILVA;BRASIL;OUTRO TÍTULO;B000123456789\n'
    + '***********;BRASIL;OUTRO TÍTULO;B000123456789\nBIA LUZ;BRASIL;OUTRO TÍTULO;B000123456789\n'
    + 'JOAQUIM PEDRO DE ANDRADE;BRASIL;MACUNAÍMA;B0300003200000\n');
  writeFileSync(join(directory, 'paises-de-origem-das-obras-nao-publicitarias-brasileiras.csv'),
    'PAIS_ORIGEM;TITULO_ORIGINAL;CPB\nARGENTINA;OUTRO TÍTULO;B000123456789\nBRASIL;OUTRO TÍTULO;B000123456789\n'
    + 'BRASIL;SÉRIE;SERIE\nBRASIL;CLIP;CLIP\nFRANCA;ESTRANGEIRO;FORA\n'
    + 'BRASIL;DOC;B0001234567892\nBRASIL;ANIMAÇÃO;B0001234567891\nBRASIL;INVÁLIDO;B123\n'
    + 'BRASIL;MACUNAÍMA;B0300003200000\nBRASIL;DOCTV III;B0700000000001\n');
  return directory;
}

test('a CLI monta a Base de apoio com coproduções, CPB literal e resultados reproduzíveis', (t) => {
  const directory = fixture(t,
    'SÉRIE;SERIE;FICÇÃO;SERIADA;2026;30\r\nCLIP;CLIP;VÍDEOMUSICAL;NÃO SERIADA;2026;3\r\n'
    + 'ESTRANGEIRO;FORA;FICÇÃO;NÃO SERIADA;2026;90\r\nSEM ORIGEM;SEM;FICÇÃO;NÃO SERIADA;2026;90\r\n'
    + 'DOC;B0001234567892;DOCUMENTÁRIO;NÃO SERIADA;;\r\nANIMAÇÃO;B0001234567891;ANIMAÇÃO;NÃO SERIADA;205;0,3\r\n'
    + '"CIDADE; ""CAMPO""";B000123456789;FICÇÃO;NÃO SERIADA;2024;3,5\r\n'
    + 'MACUNAÍMA;B0300003200000;FICÇÃO;NÃO SERIADA;1969;108\r\n'
    + 'DOCTV III  - EU VI A II GUERRA;B0700000000001;DOCUMENTÁRIO;NÃO SERIADA;2007;52\r\n');

  const build = () => execFileSync(process.execPath, [cli, directory]);
  const output = build();
  assert.deepEqual(build(), output);
  const records = JSON.parse(gunzipSync(output).toString('utf8'));
  assert.deepEqual(records.map((record: { key: string; work_type: string }) => [record.key, record.work_type]),
    [['ancine:B000123456789', 'fiction'], ['ancine:B0001234567891', 'animation'], ['ancine:B0001234567892', 'documentary'],
      ['ancine:B0300003200000', 'fiction'], ['ancine:B0700000000001', 'documentary']]);
  assert.deepEqual(records[0], {
    key: 'ancine:B000123456789',
    title: 'Cidade; "Campo"',
    title_normalized: normalizeTitle('cidade campo'),
    title_source: 'ancine',
    year: 2024,
    directors: ['ANA DA SILVA', 'BIA LUZ'],
    countries: ['AR', 'BR'],
    work_type: 'fiction',
    runtime_min: 4,
    ids: { ancine: 'B000123456789' },
    poster_suggestions: [],
  });
  assert.equal(normalizeTitle('CIDADE; CAMPO'), 'cidade campo');
  assert.equal(records[1].year, null);
  assert.equal(records[2].year, null);
  assert.equal(records[2].runtime_min, null);
  assert.equal(records[1].runtime_min, 1);
  // O CPB segue literal, com letra e zeros, e o título sai da caixa alta.
  assert.deepEqual([records[3].ids.ancine, records[3].key, records[3].title, records[3].year, records[3].runtime_min],
    ['B0300003200000', 'ancine:B0300003200000', 'Macunaíma', 1969, 108]);
  assert.ok(gunzipSync(output).toString('utf8').includes('"ids":{"ancine":"B0300003200000"}'));
  assert.equal(records[4].title, 'Doctv III - Eu Vi a II Guerra');
});

test('a CLI recusa CPB fora do contrato antes de escrever o gzip', (t) => {
  const directory = fixture(t, 'INVÁLIDO;B123;FICÇÃO;NÃO SERIADA;2026;3\r\n');
  const result = spawnSync(process.execPath, [cli, directory], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /ids\.ancine/);
});
