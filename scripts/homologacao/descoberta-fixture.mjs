// Acrescenta os casos de descoberta a um export sintético novo de galeria-fixture.mjs.
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';

const [archive] = process.argv.slice(2);
assert.ok(archive, 'Passe o caminho do export sintético.');
const db = new DatabaseSync(archive);
try {
  db.exec(`
    BEGIN;
    UPDATE films SET title = 'A Canção IV', title_normalized = 'a cancao iv', alt_titles = '["O Caminho 4","Cantiga antiga"]' WHERE id = '0000001';
    UPDATE posters SET rights_statement = 'InC', rights_holder = 'Detentora sintética' WHERE id = '0000001';
    UPDATE reproductions SET reproduction_credit = 'Arquivo sintético' WHERE poster_id IN ('0000001', '0000002');
    INSERT INTO agents VALUES ('agente', '00aaaaa', 'estudio-sintetico', 'Estúdio Sintético', '[]', 'studio', '[]');
    INSERT INTO credits VALUES ('credito', '0000001', 'agente', 'Estúdio Sintético', 'design', 'Ficha sintética', 'recorded');
    INSERT INTO collections VALUES ('colecao', '00bbbbb', 'amostras-curadas', 'Amostras curadas', 'Seleção de amostras sintéticas.', '["0000001","0000002"]');
    CREATE TABLE withdrawal_notices (public_id TEXT, kind TEXT, slug TEXT, at TEXT);
    INSERT INTO withdrawal_notices VALUES ('0000003', 'poster', 'filme-3', '2026-11-29');
    UPDATE posters SET editorial_status = 'withdrawn' WHERE id = '0000003';
    DELETE FROM reproductions WHERE poster_id > '0000014';
    DELETE FROM posters WHERE id > '0000014';
    DELETE FROM films WHERE id > '0000014';
    COMMIT;
  `);
  const removed = db.prepare("SELECT derivatives FROM reproductions WHERE poster_id = '0000003'").get();
  console.log(JSON.parse(removed.derivatives).findLast(derivative => derivative.format === 'jpeg').path);
} finally {
  db.close();
}
