import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'csv-parse/sync';
import { datasetFixture } from './fixtures/dataset.ts';

test('o Dataset aberto é reproduzível, preserva CPB e publica só os dados elegíveis', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dataset-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { ancine, wiki, archive, confirmed, cpb } = datasetFixture(dir);
  const history = join(dir, 'history');
  const cli = fileURLToPath(new URL('../src/build-dataset.ts', import.meta.url));
  const run = (out: string, confirm = true) => spawnSync(process.execPath,
    [cli, ancine, wiki, archive, join(dir, out), '--date', '2026-11-29', '--history', history,
      ...(confirm ? ['--confirmed', confirmed] : [])], { encoding: 'utf8' });
  const denied = run('denied', false);
  assert.equal(denied.status, 1);
  assert.match(denied.stderr, /Confirme título, ano e direção/);
  for (const out of ['a', 'b']) {
    const result = run(out);
    assert.equal(result.status, 0, result.stderr);
    if (out === 'a') assert.match(result.stderr, /Aviso: novo snapshot de ANCINE/);
  }
  assert.equal(run('a').status, 1);
  const files = readdirSync(join(dir, 'a')).sort();
  assert.deepEqual(files, readdirSync(join(dir, 'b')).sort());
  for (const file of files) {
    const bytes = readFileSync(join(dir, 'a', file));
    assert.deepEqual(bytes, readFileSync(join(dir, 'b', file)), file);
    assert.doesNotMatch(bytes.toString(), /TMDB_API_PAYLOAD|DIRETOR_API|DRAFT_MARKER|TEST_MARKER|PENDING_MARKER|WITHDRAWN_MARKER|RESTRICTED_MARKER|MATRIZ_PRIVADA|DERIVADO_PRIVADO|NOTA_PRIVADA|URL_PRIVADA|7654321|CNPJ_PRIVADO|NOME_PRIVADO|DRIVE_PRIVADO|DROPBOX_PRIVADO|PATH_PRIVADO|IDENTIFICADOR_PRIVADO|SEGREDO/);
  }
  const read = (file: string) => readFileSync(join(dir, 'a', file), 'utf8');
  assert.equal(read('films.csv').charCodeAt(0), 0xfeff);
  const films = parse<Record<string, string>>(read('films.csv'), { bom: true, columns: true });
  assert.deepEqual([films[0].cpb, films[0].title, films[0].qid, films[0].tmdb_id],
    [cpb, 'Canção de Açúcar', 'Q12', '4321']);
  const posters = read('posters.jsonl').trim().split('\n').map(line => JSON.parse(line));
  const filmsJson = read('films.jsonl').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(filmsJson[0].countries, ['PT', 'BR']);
  assert.deepEqual(filmsJson[0].releases, [{ release_date: '2009-05-01', distributor: 'Distribuição Açúcar' }]);
  assert.equal(posters.length, 3);
  const poster = posters.find(row => row.public_id === '00000ab');
  assert.equal(poster.credits[0].name_as_recorded, 'Ateliê Azul');
  assert.equal(poster.sources.find((source: { name: string }) => source.name === 'Acervo Sintético').url, 'https://example.org/arquivo');
  assert.deepEqual(poster.sources.find((source: { name: string }) => source.name === 'Coleção particular'), {
    scope: 'poster', kind: 'personal_collection', name: 'Coleção particular',
    url: null, identifier: null, uses: [], accessed_at: null,
  });
  assert.equal(poster.rights_statement, 'CNE');
  assert.equal(poster.color.palette[0].proportion, 1);
  assert.equal('design_reviewed' in poster.color, false);
  const descriptor = JSON.parse(read('datapackage.json'));
  assert.equal(descriptor.licenses[0].name, 'CC0-1.0');
  assert.match(descriptor.sources[0].title, /ANCINE/);
  assert.match(read('quality-report.md'), /1 fusões[^\n]+1 candidatos sem fusão/);
  assert.match(read('quality-report.md'), /Cruzamento inconclusivo: Q13/);
  assert.match(read('quality-report.md'), /2000: 1/);
  assert.match(read('quality-report.md'), /Lançamento futuro/);
  assert.match(read('quality-report.md'), /Direção ausente ou mascarada/);
  assert.match(read('data-dictionary.md'), /rights_statement_uri/);
  for (const doc of ['README.md', 'data-dictionary.md']) assert.match(read(doc), /Dados > De Texto\/CSV.*delimitador vírgula/);
  const db = new DatabaseSync(join(dir, 'a', 'films.sqlite'), { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(db.prepare('SELECT distributor FROM releases').get()?.distributor, 'Distribuição Açúcar');
    assert.equal(db.prepare('SELECT title FROM films WHERE cpb = ?').get(cpb)?.title, 'Canção de Açúcar');
  } finally {
    db.close();
  }
  const [first] = readdirSync(history);
  const manifest = readFileSync(join(history, first), 'utf8');
  appendFileSync(join(ancine, 'diretores-de-obras-nao-publicitarias-brasileiras.csv'), cpb + ';BIA LUZ\n');
  const changed = run('changed');
  assert.equal(changed.status, 0, changed.stderr);
  assert.match(changed.stderr, /Aviso: novo snapshot de ANCINE\/diretores.*→/);
  assert.equal(readdirSync(history).length, 2);
  assert.equal(readFileSync(join(history, first), 'utf8'), manifest);

  const input = new DatabaseSync(archive);
  try {
    input.exec("UPDATE films SET title = 'Título alterado' WHERE public_id = '00000cd'");
    assert.match(run('outdated').stderr, /A conferência na peça diverge/);
    input.exec('DELETE FROM posters');
    const empty = run('empty', false);
    assert.equal(empty.status, 0, empty.stderr);
    assert.equal(readFileSync(join(dir, 'empty', 'posters.jsonl'), 'utf8'), '');
    const emptyDescriptor = JSON.parse(readFileSync(join(dir, 'empty', 'datapackage.json'), 'utf8'));
    assert.ok(!emptyDescriptor.resources.some((resource: { name: string }) => resource.name === 'posters-jsonl'));
    input.exec('UPDATE archive_metadata SET schema_version = 3');
    assert.match(run('legacy').stderr, /Versão incompatível.*schema_version/);
  } finally {
    input.close();
  }
});
