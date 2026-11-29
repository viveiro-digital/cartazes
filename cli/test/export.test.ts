import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { archiveDump } from '../src/export.ts';

test('the dump reconstructs SQLite and a multiline caption changes one physical line', () => {
  const tables = { films: [{ id: '01', title: 'Filme', runtime_min: 12.5 }], posters: [{ id: '02', caption: "D'água\nUma legenda" }],
    reproductions: [], sources: [], external_ids: [{
      film_id: '01', source: 'ancine', external_id: '0000123456789', snapshot: '{"title":"Filme"}',
    }] };
  const dump = archiveDump(tables);
  const db = new DatabaseSync(':memory:');
  db.exec(dump);
  assert.equal(db.prepare('SELECT caption FROM posters').get()?.caption, "D'água\nUma legenda");
  assert.equal(db.prepare('SELECT schema_version FROM archive_metadata').get()?.schema_version, 2);
  assert.equal(db.prepare('SELECT external_id FROM external_ids').get()?.external_id, '0000123456789');
  assert.equal(db.prepare('SELECT runtime_min FROM films').get()?.runtime_min, 12.5);
  tables.posters[0].caption = 'Nova legenda';
  const revised = archiveDump(tables).split('\n');
  assert.equal(dump.split('\n').filter((line, index) => line !== revised[index]).length, 1);
  db.close();
});
