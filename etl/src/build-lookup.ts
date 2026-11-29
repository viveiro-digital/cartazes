import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { maxLookupBytes, validateLookupRecords } from '@cartazes/lookup';
import { normalizeTitle } from '@cartazes/normalize';
import { parse } from 'csv-parse/sync';
import { countryCodes } from './ancine-countries.ts';

const workTypes = new Map([
  ['FICÇÃO', 'fiction'],
  ['DOCUMENTÁRIO', 'documentary'],
  ['ANIMAÇÃO', 'animation'],
]);
const lowercaseWords = new Set(['a', 'as', 'o', 'os', 'da', 'das', 'de', 'do', 'dos', 'e', 'em', 'na', 'nas', 'no', 'nos']);

// Numerais romanos de duas letras ou mais, exceto "vi", que é também verbo.
const romanNumeral = /^(?!vi$)x{0,3}(?:ix|iv|v?i{0,3})$/;

function displayTitle(title: string) {
  const spaced = title.replace(/\s+/g, ' ');
  if (spaced !== spaced.toUpperCase()) return spaced;
  let firstWord = true;
  return spaced.toLowerCase().replace(/[\p{L}\p{M}]+/gu, (word: string) => {
    const capitalize = firstWord || !lowercaseWords.has(word);
    firstWord = false;
    if (word.length > 1 && romanNumeral.test(word)) return word.toUpperCase();
    return capitalize ? word[0].toUpperCase() + word.slice(1) : word;
  });
}

function csvRows(data: Buffer, filename: string, required: string[]): Record<string, string>[] {
  let hasHeader = false;
  const rows: Record<string, string>[] = parse(data, {
    bom: true,
    delimiter: ';',
    skip_empty_lines: true,
    columns(header: string[]) {
      hasHeader = true;
      for (const field of required) {
        if (!header.includes(field)) throw new Error(`${filename}: coluna ${field} ausente`);
      }
      return header;
    },
  });
  if (!hasHeader) throw new Error(`${filename}: cabeçalho ausente`);
  return rows;
}

function indexByCpb(rows: Record<string, string>[], field: string) {
  const index = new Map<string, Set<string>>();
  for (const row of rows) {
    const value = row[field].trim();
    if (!value || /^\*+$/.test(value)) continue;
    const values = index.get(row.CPB) ?? new Set<string>();
    values.add(value);
    index.set(row.CPB, values);
  }
  return index;
}

function runtimeMinutes(value: string, cpb: string) {
  const text = value.trim();
  if (!text) return null;
  const number = Number(text.replace(',', '.'));
  if (!/^\d+(?:[,.]\d+)?$/.test(text) || !Number.isFinite(number)) {
    throw new Error(`${cpb}: duração inválida (${text})`);
  }
  // Minutos inteiros: arredonda ao mais próximo, e uma duração positiva nunca vira zero.
  return number > 0 ? Math.max(1, Math.round(number)) : 0;
}

function buildLookup(directory: string) {
  const directorsFile = resolve(directory, 'diretores-de-obras-nao-publicitarias-brasileiras.csv');
  const countriesFile = resolve(directory, 'paises-de-origem-das-obras-nao-publicitarias-brasileiras.csv');
  const directors = indexByCpb(csvRows(readFileSync(directorsFile), directorsFile, ['CPB', 'DIRETOR']), 'DIRETOR');
  const origins = indexByCpb(csvRows(readFileSync(countriesFile), countriesFile, ['CPB', 'PAIS_ORIGEM']), 'PAIS_ORIGEM');
  const archive = resolve(directory, 'obras-nao-pub-brasileiras-csv.zip');
  const members = execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8' })
    .split(/\r?\n/)
    .filter((name) => /^obras-nao-pub-brasileiras-\d{4}\.csv$/.test(name));
  if (members.length === 0) throw new Error(`${archive}: nenhum CSV anual de obras`);

  const records = [];
  const seen = new Set<string>();
  for (const member of members) {
    const data = execFileSync('unzip', ['-p', archive, member], { maxBuffer: 32 * 1024 * 1024 });
    const rows = csvRows(data, member, [
      'CPB', 'TITULO_ORIGINAL', 'TIPO_OBRA', 'ORGANIZACAO_TEMPORAL',
      'ANO_PRODUCAO_INICIAL', 'DURACAO_TOTAL_MINUTOS',
    ]);
    for (const row of rows) {
      const cpb = row.CPB;
      const workType = workTypes.get(row.TIPO_OBRA);
      const countries = origins.get(cpb);
      if (!workType || row.ORGANIZACAO_TEMPORAL !== 'NÃO SERIADA' || !countries?.has('BRASIL')) continue;
      if (!cpb.trim() || seen.has(cpb)) throw new Error(`${member}: CPB vazio ou duplicado (${cpb})`);
      seen.add(cpb);

      const title = displayTitle(row.TITULO_ORIGINAL.trim());
      if (!title) throw new Error(`${member}: título vazio (${cpb})`);
      const year = row.ANO_PRODUCAO_INICIAL.trim();
      records.push({
        key: `ancine:${cpb}`,
        title,
        title_normalized: normalizeTitle(title),
        title_source: 'ancine',
        year: /^[1-9]\d{3}$/.test(year) ? Number(year) : null,
        directors: [...(directors.get(cpb) ?? [])],
        countries: [...countries].map((name) => {
          const code = countryCodes.get(name);
          if (!code) throw new Error(`${cpb}: país ANCINE sem código ISO (${name})`);
          return code;
        }),
        work_type: workType,
        runtime_min: runtimeMinutes(row.DURACAO_TOTAL_MINUTOS, cpb),
        ids: { ancine: cpb },
        poster_suggestions: [],
      });
    }
  }
  return records.sort((a, b) => a.key < b.key ? -1 : Number(a.key > b.key));
}

const [directory, ...rest] = process.argv.slice(2);
if (!directory || rest.length) {
  console.error('Uso: pnpm --silent --filter @cartazes/etl lookup:build <diretório ANCINE> > lookup-ancine.json.gz');
  process.exitCode = 1;
} else {
  try {
    const records = buildLookup(directory);
    validateLookupRecords(records);
    const json = Buffer.from(JSON.stringify(records));
    if (json.length > maxLookupBytes) throw new Error('Base de apoio acima do limite.');
    process.stdout.write(gzipSync(json));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
