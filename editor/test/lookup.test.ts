import assert from "node:assert/strict";
import { test } from "node:test";
import { rankLookup } from "../src/lookup-search.ts";

test("ranking põe o título exato primeiro e tolera um erro no início do título", () => {
  const record = (title_normalized: string, year: number, work_type = "fiction") =>
    ({ key: title_normalized + year, title: title_normalized, title_normalized, year, work_type });
  const records = [
    record("macunaima", 2020, "documentary"),
    record("o retorno de macunaima", 1980),
    record("macunaima", 1969),
    record("pixote a lei do mais fraco", 1980),
    record("quem matou pixote", 1996),
  ];
  assert.deepEqual(rankLookup(records, "macunaima").map(row => row.year), [1969, 2020, 1980]);
  assert.equal(rankLookup(records, "pixote")[0]?.year, 1980);
  assert.equal(rankLookup(records, "pix toe").length, 0);
  assert.equal(rankLookup(records, "pixtoe")[0]?.year, 1980);
  const short = [record("x", 2000), record("xingu", 2010), record("rei do mar", 1990), record("rio", 2020)];
  assert.deepEqual(rankLookup(short, "x").map(row => row.title_normalized), ["x"]);
  assert.deepEqual(rankLookup(short, "rie").map(row => row.title_normalized), ["rei do mar", "rio"]);
  assert.deepEqual(rankLookup(short, "ri"), [short[3]]);
  assert.deepEqual(rankLookup(short, "od").map(row => row.title_normalized), ["rei do mar"]);
});

test('títulos de pontuação exigem correspondência literal completa', () => {
  const records = [
    { key: '1', title: '...', title_normalized: '', year: 2000, work_type: 'fiction' },
    { key: '2', title: '…', title_normalized: '', year: 2001, work_type: 'fiction' },
    { key: '3', title: 'Olá!', title_normalized: 'ola', year: 2002, work_type: 'fiction' },
  ];
  assert.deepEqual(rankLookup(records, '', '...'), [records[0]]);
  assert.deepEqual(rankLookup(records, '', '…'), [records[1]]);
  assert.deepEqual(rankLookup(records, '', '.'), []);
  assert.deepEqual(rankLookup(records, '', '!'), []);
  assert.deepEqual(rankLookup(records, ''), []);
});
