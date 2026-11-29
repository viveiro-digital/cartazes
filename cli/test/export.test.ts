import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { archiveDump } from '../src/export.ts';

test('the dump reconstructs SQLite and a multiline caption changes one physical line', () => {
  const tables = { films: [{ id: '01', title: 'Filme' }], posters: [{ id: '02', caption: "D'água\nUma legenda" }], reproductions: [], sources: [] };
  const dump = archiveDump(tables);
  const db = new DatabaseSync(':memory:');
  db.exec(dump);
  assert.equal(db.prepare('SELECT caption FROM posters').get()?.caption, "D'água\nUma legenda");
  assert.equal(db.prepare('SELECT schema_version FROM archive_metadata').get()?.schema_version, 1);
  tables.posters[0].caption = 'Nova legenda';
  const revised = archiveDump(tables).split('\n');
  assert.equal(dump.split('\n').filter((line, index) => line !== revised[index]).length, 1);
  db.close();
});
