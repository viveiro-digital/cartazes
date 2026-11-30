import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { archiveDump, exportArchive } from '../src/export.ts';

test('the dump reconstructs SQLite and a multiline caption changes one physical line', () => {
  const tables = { films: [{ id: '01', title: 'Filme', runtime_min: 108 }], posters: [{ id: '02', caption: "D'água\nUma legenda", updated_at: "2026-11-29T12:00:00.000Z" }],
    reproductions: [], sources: [], collections: [], agents: [], credits: [], external_ids: [{
      film_id: '01', source: 'ancine', external_id: 'B0300003200000', snapshot: '{"title":"Filme"}',
    }] };
  const dump = archiveDump(tables);
  const db = new DatabaseSync(':memory:');
  db.exec(dump);
  assert.equal(db.prepare('SELECT caption FROM posters').get()?.caption, "D'água\nUma legenda");
  assert.equal(db.prepare('SELECT updated_at FROM posters').get()?.updated_at, '2026-11-29T12:00:00.000Z');
  assert.equal(db.prepare('SELECT schema_version FROM archive_metadata').get()?.schema_version, 7);
  assert.equal(db.prepare('SELECT external_id FROM external_ids').get()?.external_id, 'B0300003200000');
  assert.equal(db.prepare('SELECT runtime_min FROM films').get()?.runtime_min, 108);
  tables.posters[0].caption = 'Nova legenda';
  const revised = archiveDump(tables).split('\n');
  assert.equal(dump.split('\n').filter((line, index) => line !== revised[index]).length, 1);
  db.close();
});

test('o export grava o CPB literal no SQLite e no CSV', async t => {
  const repo = mkdtempSync(join(tmpdir(), 'cartazes-export-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const archive = {
    films: [{ id: '01', public_id: 'abc1234', title: 'Macunaíma', year: 1969 }],
    posters: [{ id: '02', film_id: '01', caption: 'Legenda', rights_statement: 'copyright_not_evaluated' }],
    reproductions: [], sources: [],
    collections: [], agents: [], credits: [], external_ids: [{ id: '03', film_id: '01', source: 'ancine', external_id: 'B0300003200000', snapshot: '{}' }],
  };
  await exportArchive(repo, archive, archiveDump(archive));

  const db = new DatabaseSync(join(repo, 'data', 'archive.sqlite'), { readOnly: true });
  assert.equal(db.prepare('SELECT external_id FROM external_ids').get()?.external_id, 'B0300003200000');
  const rights = db.prepare('SELECT rights_statement, rights_statement_uri FROM posters').get();
  assert.equal(rights?.rights_statement, 'CNE');
  assert.equal(rights?.rights_statement_uri, 'http://rightsstatements.org/vocab/CNE/1.0/');
  db.close();
  const [header, row] = readFileSync(join(repo, 'data', 'archive.csv'), 'utf8').split('\n');
  assert.equal(header.split(',').at(-1), '"ancine_cpb"');
  assert.match(row, /"CNE","http:\/\/rightsstatements.org\/vocab\/CNE\/1.0\/"/);
  assert.doesNotMatch(row, /copyright_not_evaluated/);
  assert.equal(row.split(',').at(-1), '"B0300003200000"');
});
