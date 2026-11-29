import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeTitle } from "@cartazes/normalize";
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

test("casos da spec: Macunaíma, Pixote, Dona Flor e Cidade; Campo", () => {
  // Títulos, anos, tipos e CPBs como saem da Base de apoio montada com a ANCINE de novembro de 2026.
  const record = (cpb: string, title: string, year: number, work_type: string) =>
    ({ key: "ancine:" + cpb, title, title_normalized: normalizeTitle(title), year, work_type });
  const records = [
    record("B2000230300000", "Macunaíma", 2020, "documentary"),
    record("B2500000000001", "Aventuras de Makunáima", 2025, "fiction"),
    record("B0300003200000", "Macunaíma", 1969, "fiction"),
    record("B0800820100000", "Pixote In Memoriam", 2006, "documentary"),
    record("B1001279300000", "Pixote 30 Anos Depois...", 2010, "documentary"),
    record("B0900994100000", "Pixote, a Lei do Mais Fraco", 1980, "fiction"),
    record("B9600000000001", "Quem Matou Pixote ?", 1996, "fiction"),
    record("B1700477300000", "Dona Flor e Seus Dois Maridos", 2017, "fiction"),
    record("B0500326500000", "Dona Flor e Seus Dois Maridos", 1976, "fiction"),
    record("B2600178400000", "Filmando Dona Flor", 1976, "documentary"),
    record("B2400000000001", "Cidade, Campo", 2024, "fiction"),
  ];
  const search = (query: string) => rankLookup(records, normalizeTitle(query), query.trim()).map(row => row.key);

  const macunaima = search("macunaima");
  assert.equal(macunaima[0], "ancine:B0300003200000");
  assert.ok(macunaima.indexOf("ancine:B0300003200000") < macunaima.indexOf("ancine:B2000230300000"));
  assert.deepEqual(search("MACUNAÍMA"), macunaima);
  for (const query of ["pixote", "pixtoe", "pxote", "pixotr"]) {
    assert.ok(search(query).slice(0, 3).includes("ancine:B0900994100000"), query);
  }
  assert.deepEqual(search("CIDADE; CAMPO"), ["ancine:B2400000000001"]);
  assert.deepEqual(search("cidade campo"), search("CIDADE; CAMPO"));
  // Homônimos aparecem todos, para a Giu escolher pelo ano; nada é escolhido sozinho.
  assert.deepEqual(search("dona flor"),
    ["ancine:B0500326500000", "ancine:B1700477300000", "ancine:B2600178400000"]);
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
