import { createHash } from 'node:crypto';
import { existsSync, linkSync, readFileSync, readdirSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { validateLookupRecords } from '@cartazes/lookup';
import { designFields } from '@cartazes/publication/design';
import metadata from '../../config/dataset.json' with { type: 'json' };
import { csvRows, readAncine } from './ancine.ts';
import { readConfirmations, readPublishedArchive } from './dataset-archive.ts';
import { mergeWikidata, readWikidata } from './wikidata.ts';

const baseline = Object.fromEntries(readFileSync(new URL('../sources/ancine.sha256', import.meta.url), 'utf8')
  .trim().split('\n').map(line => line.split(/\s+/).reverse()));
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
const order = (a: string, b: string) => a < b ? -1 : Number(a > b);
const releaseCsv = 'lancamentos-comerciais-por-distribuidoras.csv';
const archiveUrl = 'https://github.com/viveiro-digital/cartazes';
const spreadsheetImport = 'No Excel pt-BR, use **Dados > De Texto/CSV**. Selecione UTF-8 (65001), delimitador vírgula e tipo Texto para a coluna CPB. Os CSVs usam UTF-8 com BOM.';

function snapshot(date: string, ancine: string, wiki: string, archive: string, confirmed?: string) {
  const input = (source: string, file: string, path: string) => ({ source, file, sha256: sha256(readFileSync(path)) });
  return {
    date,
    inputs: [
      ...Object.keys(baseline).sort().map(file => input('ANCINE', file, join(ancine, file))),
      input('Wikidata', 'wikidata.json', wiki),
      input('Acervo publicado', 'archive.sqlite', archive),
      ...(confirmed ? [input('Conferência na peça', 'confirmed.json', confirmed)] : []),
    ],
  };
}

function recordSnapshot(history: string, current: ReturnType<typeof snapshot>) {
  const contents = json(current);
  const filename = sha256(contents) + '.json';
  mkdirSync(history, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(history, '.snapshot-'));
  try {
    writeFileSync(join(staging, filename), contents, { mode: 0o600 });
    linkSync(join(staging, filename), join(history, filename));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    if (readFileSync(join(history, filename), 'utf8') !== contents) throw new Error('Histórico de snapshots inconsistente.');
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

type DataValue = string | number | null | object;
type DataRow = Record<string, DataValue>;
type FieldType = 'string' | 'integer' | 'object' | 'array' | 'date';
const field = (name: string, description: string, type: FieldType = 'string') => ({ name, type, description });
const filmKey = field('film_key', 'Chave do Filme no Dataset.');
const publicId = field('public_id', 'Link permanente no Acervo.');
const cpb = field('cpb', 'CPB literal da ANCINE, com prefixo B e zeros.');
const qid = field('qid', 'Item do Filme no Wikidata.');
const position = field('position', 'Ordem na fonte, a partir de 1.', 'integer');
const year = field('year', 'Ano do registro descrito.', 'integer');
const tables = {
  films: [filmKey, publicId, cpb, qid, field('tmdb_id', 'ID TMDB publicado pelo Wikidata (P4947).'),
    field('title', 'Título de exibição.'), field('title_source', 'Origem da grafia: ancine, wikidata ou archive.'), year,
    field('work_type', 'Ficção, documentário ou animação.'), field('runtime_min', 'Duração em minutos inteiros.', 'integer')],
  posters: [publicId, filmKey, field('film_public_id', 'Link permanente do Filme.'), cpb, qid,
    field('is_primary', '1 para o Cartaz principal, 0 para um Cartaz adicional.', 'integer'),
    field('designation', 'Designação da peça.'), field('territory', 'Território de circulação.'), year,
    field('official_evidence', 'Evidência de que é uma peça oficial.'), field('printing', 'Informação de impressão.'),
    field('caption', 'Legenda curatorial.'), field('alt_text', 'Descrição visual.'),
    field('rights_statement', 'Código da Declaração de direitos.'), field('rights_statement_uri', 'URI da Declaração de direitos.'),
    field('rights_holder', 'Titular dos direitos conforme registro.'),
    field('design', 'Metadados de design manuais no vocabulário público.', 'object'),
    field('color', 'Paleta, proporções, coordenadas perceptuais e demais Metadados de design calculados.', 'object'),
    field('physical_dimensions_cm', 'Dimensões físicas em centímetros.', 'object'),
    field('reproduction_credit', 'Crédito da Reprodução exibida.'),
    field('credits', 'Créditos com papel, grafia, certeza, Fonte de atribuição e Agente quando identificado.', 'array'),
    field('sources', 'Fontes do Cartaz e da Reprodução exibida, com escopo, tipo, nome, URL, identificador, usos e data de acesso.', 'array')],
  directors: [filmKey, position, field('name', 'Nome de direção conforme a fonte.')],
  countries: [filmKey, position, field('country', 'País de origem em ISO 3166-1 alfa-2.')],
  releases: [filmKey, field('release_date', 'Data de lançamento comercial na série da ANCINE.', 'date'),
    field('distributor', 'Razão social da distribuidora informada pela ANCINE.')],
};

function cell(value: DataValue | undefined) {
  const text = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  // Evita avaliação de fórmulas em planilhas sem alterar os valores no JSONL ou no SQLite.
  return '"' + (/^(?:\s*[=+\-@]|[\t\r\n])/.test(text) ? "'" + text : text).replaceAll('"', '""') + '"';
}

function writePackage(dir: string, rows: Record<keyof typeof tables, DataRow[]>, films: DataRow[], report: string,
                      sources: ReturnType<typeof snapshot>) {
  const write = (file: string, contents: string) => writeFileSync(join(dir, file), contents);
  const resources = [];
  const dictionary = ['# Dicionário de dados', '', spreadsheetImport, '',
    'O CSV e o SQLite guardam objetos e listas como JSON em texto. Células vazias indicam valores ausentes.',
    'Um JSONL sem registros fica vazio e pode ser conferido pelo SHA256SUMS. O descritor lista JSONL quando há registros.'];
  const db = new DatabaseSync(join(dir, 'films.sqlite'));
  try {
    db.exec('BEGIN');
    for (const [name, fields] of Object.entries(tables) as [keyof typeof tables, typeof tables.films][]) {
      const names = fields.map(f => f.name);
      const primaryKey = name === 'films' ? ['film_key'] : name === 'posters' ? ['public_id'] : names.slice(0, name === 'releases' ? 3 : 2);
      const foreignKeys = name === 'films' ? [] : [{ fields: ['film_key'], reference: { resource: 'films', fields: ['film_key'] } }];
      const csv = [
        names.join(','),
        ...rows[name].map(row => names.map(column => cell(row[column])).join(',')),
      ].join('\r\n');
      write(name + '.csv', '\uFEFF' + csv + '\r\n');
      const schema = {
        fields: fields.map(f => primaryKey.includes(f.name) ? { ...f, constraints: { required: true } } : f),
        primaryKey, ...(foreignKeys.length ? { foreignKeys } : {}),
      };
      resources.push({ name, path: name + '.csv', format: 'csv', type: 'table', encoding: 'utf-8-sig', schema });
      dictionary.push('', '## ' + name, '', '| Campo | Tipo | Descrição |', '| --- | --- | --- |',
        ...fields.map(f => `| \`${f.name}\` | ${f.type} | ${f.description} |`));
      const columns = fields.map(f => f.name + (f.type === 'integer' ? ' INTEGER' : ' TEXT'));
      db.exec(`CREATE TABLE ${name} (${columns.join(', ')}, PRIMARY KEY (${primaryKey.join(', ')})
        ${name === 'films' ? '' : ', FOREIGN KEY (film_key) REFERENCES films (film_key)'}) STRICT`);
      const insert = db.prepare(`INSERT INTO ${name} VALUES (${names.map(() => '?').join(', ')})`);
      for (const row of rows[name]) insert.run(...names.map(column => {
        const value = row[column];
        return value == null ? null : typeof value === 'object' ? JSON.stringify(value) : value;
      }));
    }
    db.exec(`CREATE INDEX films_title ON films (title COLLATE NOCASE);
      CREATE INDEX films_cpb ON films (cpb); CREATE INDEX films_qid ON films (qid);
      CREATE INDEX posters_film ON posters (film_key); COMMIT;`);
  } finally {
    db.close();
  }
  const jsonl = (records: DataRow[]) => records.map(row => JSON.stringify(row) + '\n').join('');
  // Frictionless tenta inferir cabeçalhos no JSONL e falha em um stream sem registros.
  const jsonlResource = (name: string, records: DataRow[]) => records.length ? [
    { name: name + '-jsonl', path: name + '.jsonl', mediatype: 'application/x-ndjson', format: 'jsonl' },
  ] : [];
  write('films.jsonl', jsonl(films));
  write('posters.jsonl', jsonl(rows.posters));
  write('datapackage.json', json({
    $schema: 'https://datapackage.org/profiles/2.0/datapackage.json',
    name: 'acervo-de-cartazes', title: metadata.title, description: metadata.description,
    licenses: [{ name: 'CC0-1.0', title: 'CC0 1.0 Universal', path: metadata.license }],
    sources: [
      { title: metadata.ancineCredit, path: 'https://www.gov.br/ancine/pt-br/acesso-a-informacao/dados-abertos' },
      { title: 'Wikidata', path: 'https://www.wikidata.org/' },
      { title: 'Acervo de cartazes', path: archiveUrl },
    ],
    resources: [...resources,
      ...jsonlResource('films', films), ...jsonlResource('posters', rows.posters),
      { name: 'films-sqlite', path: 'films.sqlite', format: 'sqlite', mediatype: 'application/vnd.sqlite3' },
    ],
  }));
  dictionary.push('', '## Metadados de design manuais', '', ...designFields.map(f => `- \`${f.key}\` — ${f.label}`), '',
    'No JSONL de Filmes, `directors` e `countries` são listas em ordem de origem e `releases` contém as datas e distribuidoras.');
  write('data-dictionary.md', dictionary.join('\n') + '\n');
  write('quality-report.md', report);
  write('snapshot.json', json(sources));
  write('README.md', `# ${metadata.title}\n\n${metadata.description}\n\nLicença dos metadados: [CC0 1.0](${metadata.license}). Fonte dos dados ANCINE: ${metadata.ancineCredit}.\n\n${spreadsheetImport} O CPB traz o prefixo B da fonte. As células com prefixo de fórmula recebem um apóstrofo de proteção.\n\nConsulte o dicionário de dados, o relatório de qualidade e os hashes dos insumos em snapshot.json.\n`);
  const checksums = readdirSync(dir).sort().map(file => `${sha256(readFileSync(join(dir, file)))}  ${file}\n`);
  write('SHA256SUMS', checksums.join(''));
}

async function build() {
  const { positionals: [ancine, wiki, archive, destination, ...extra], values } = parseArgs({
    allowPositionals: true, options: { date: { type: 'string' }, history: { type: 'string' }, confirmed: { type: 'string' } },
  });
  const date = values.date ?? '';
  if (!ancine || !wiki || wiki === 'live' || !archive || !destination || extra.length || !values.history ||
      !/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    throw new Error('Uso: pnpm --filter @cartazes/etl dataset:build <diretório ANCINE> <Wikidata.json> <archive.sqlite> <saída nova> --date AAAA-MM-DD --history <diretório privado> [--confirmed <JSON de conferências>]');
  }
  const current = snapshot(date, ancine, wiki, archive, values.confirmed);
  const history = resolve(values.history);
  const out = resolve(destination);
  if (history === out || history.startsWith(out + '/')) throw new Error('Mantenha o histórico fora do pacote.');
  if (existsSync(out)) throw new Error('Escolha um diretório de saída novo.');
  const priorSnapshots = existsSync(history) ? readdirSync(history) : [];
  const previous = new Map<string, Set<string>>();
  for (const file of priorSnapshots) {
    if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
    const entry = JSON.parse(readFileSync(join(history, file), 'utf8')) as typeof current;
    for (const input of entry.inputs) {
      const hashes = previous.get(input.source + ':' + input.file) ?? new Set<string>();
      hashes.add(input.sha256);
      previous.set(input.source + ':' + input.file, hashes);
    }
  }
  for (const entry of current.inputs) {
    const hashes = previous.get(entry.source + ':' + entry.file) ?? new Set<string>();
    if (entry.source === 'ANCINE') hashes.add(baseline[entry.file]);
    if (hashes.size && !hashes.has(entry.sha256)) {
      console.error(`Aviso: novo snapshot de ${entry.source}/${entry.file} em ${date}: ${[...hashes].sort().join(', ')} → ${entry.sha256}`);
    }
  }
  const ancineRows = readAncine(ancine);
  const wikiRows = await readWikidata(wiki);
  const merged = mergeWikidata(ancineRows, wikiRows);
  validateLookupRecords(merged.records);
  const confirmed = readConfirmations(values.confirmed ? JSON.parse(readFileSync(values.confirmed, 'utf8')) : []);
  const curated = readPublishedArchive(archive, merged.records, confirmed);
  const directors: DataRow[] = [];
  const countries: DataRow[] = [];
  const releases = new Map<string, { release_date: string; distributor: string }[]>();
  const anomalies = merged.unmatched.map(row => `Cruzamento inconclusivo: ${row.ids.wikidata}.`);
  const byCpb = new Map(merged.records.filter(row => row.ids.ancine).map(row => [row.ids.ancine, row.key]));
  const releaseRows = csvRows(readFileSync(join(ancine, releaseCsv)), releaseCsv,
    ['CPB_ROE', 'DATA_LANCAMENTO_OBRA', 'RAZAO_SOCIAL_DISTRIBUIDORA']);
  const seen = new Set<string>();
  for (const [index, row] of releaseRows.entries()) {
    const key = byCpb.get(row.CPB_ROE);
    if (!key) continue;
    const parts = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(row.DATA_LANCAMENTO_OBRA.trim());
    const day = parts ? `${parts[3]}-${parts[2]}-${parts[1]}` : '';
    if (!day || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day || day > date) {
      anomalies.push(`Lançamento futuro ou com data inválida para ${row.CPB_ROE} (linha ${index + 2}).`);
      continue;
    }
    if (day < '2009-01-01') continue;
    const distributor = row.RAZAO_SOCIAL_DISTRIBUIDORA.trim();
    if (!distributor) {
      anomalies.push(`Distribuidora ausente para ${row.CPB_ROE} em ${day}.`);
      continue;
    }
    const release = { release_date: day, distributor };
    const identity = JSON.stringify([key, release]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    const list = releases.get(key) ?? [];
    list.push(release);
    releases.set(key, list);
  }
  const films = [
    ...merged.records.map(row => ({
      film_key: row.key, public_id: curated.linked.get(row.key) ?? null,
      cpb: row.ids.ancine ?? null, qid: row.ids.wikidata ?? null, tmdb_id: row.ids.tmdb ?? null,
      title: row.title, title_source: row.title_source, year: row.year, work_type: row.work_type, runtime_min: row.runtime_min,
      directors: row.directors, countries: row.countries,
    })),
    ...curated.curated.map(row => ({
      ...row, cpb: null, qid: null, tmdb_id: null, title_source: 'archive',
      work_type: null, runtime_min: null, countries: [],
    })),
  ].sort((a, b) => order(a.film_key, b.film_key)).map(row => ({
    ...row, releases: (releases.get(row.film_key) ?? []).sort((a, b) =>
      order(a.release_date, b.release_date) || order(a.distributor, b.distributor)),
  }));
  const counts = new Map<string, number>();
  for (const film of films) {
    const decade = film.year === null || film.year > Number(date.slice(0, 4)) ? 'Indeterminada' : String(Math.floor(film.year / 10) * 10);
    counts.set(decade, (counts.get(decade) ?? 0) + 1);
    if (decade === 'Indeterminada') anomalies.push(`Ano ausente ou futuro: ${film.film_key}.`);
    if (!film.directors.length) anomalies.push(`Direção ausente ou mascarada: ${film.film_key}.`);
    film.directors.forEach((name, index) => directors.push({ film_key: film.film_key, position: index + 1, name }));
    film.countries.forEach((country, index) => countries.push({ film_key: film.film_key, position: index + 1, country }));
  }
  const report = [
    '# Relatório de qualidade', '',
    `- ${films.length} Filmes e ${curated.posters.length} Cartazes.`,
    `- ${ancineRows.length} CPBs, ${wikiRows.length} QIDs avaliados e ${curated.curated.length} Filmes confirmados na peça.`,
    `- ANCINE ↔ Wikidata: ${merged.matched} fusões, ${merged.exclusive} exclusivos Wikidata e ${merged.ambiguous} candidatos sem fusão.`,
    `- ${curated.excluded.length} Cartazes excluídos pela procedência.`, '',
    '## Filmes por década', '',
    ...[...counts].sort(([a], [b]) => order(a, b)).map(([decade, count]) => `- ${decade}: ${count}`), '',
    '## Anomalias', '', ...(anomalies.length ? anomalies.map(item => '- ' + item) : ['Nenhuma detectada.']), '',
  ].join('\n');
  if (json(current) !== json(snapshot(date, ancine, wiki, archive, values.confirmed))) throw new Error('Um insumo mudou durante a leitura.');
  recordSnapshot(history, current);
  mkdirSync(dirname(out), { recursive: true });
  const staged = mkdtempSync(join(dirname(out), '.dataset-'));
  try {
    writePackage(staged, { films, posters: curated.posters, directors, countries,
      releases: films.flatMap(f => f.releases.map(r => ({ film_key: f.film_key, ...r }))) }, films, report, current);
    renameSync(staged, out);
  } finally {
    rmSync(staged, { recursive: true, force: true });
  }
}

try {
  await build();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
