import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { maxLookupBytes, validateLookupRecords } from '@cartazes/lookup';
import { normalizeTitle } from '@cartazes/normalize';
import { mergeWikidata, readWikidata } from './wikidata.ts';
import { tmdbCache } from './tmdb.ts';
import { readAncine } from './ancine.ts';


try {
  const { positionals: [directory, ...extra], values } = parseArgs({ allowPositionals: true, options: {
    wikidata: { type: 'string' },
    'tmdb-cache': { type: 'string' },
    'lista-teste': { type: 'boolean' },
    'report-dir': { type: 'string', default: 'data/reports' },
  } });
  if (!directory || extra.length || values['lista-teste'] && !values['tmdb-cache']) {
    throw new Error('Uso: cartazes lookup build <diretório ANCINE> [--wikidata live|arquivo.json] [--tmdb-cache diretório] [--lista-teste] [--report-dir diretório]');
  }
  const ancine = readAncine(directory);
  const wiki = values.wikidata ? await readWikidata(values.wikidata) : [];
  const merged = mergeWikidata(ancine, wiki);
  const records = merged.records;
  const manifest = readFileSync(new URL('../../docs/cartazes-de-teste.md', import.meta.url), 'utf8');
  const examples = [...manifest.matchAll(/^\| (.+?) \((\d{4})\) \| ([^|]+)/gm)];
  const checks = examples.map(([, title, year, text]) => {
    const record = records.find(row => row.ids.wikidata && text.includes(row.ids.wikidata) ||
      row.ids.ancine && text.includes(row.ids.ancine)) ??
      records.find(row => row.title_normalized === normalizeTitle(title) && row.year === Number(year));
    return { title, record };
  });
  if (values['tmdb-cache']) {
    const enrich = await tmdbCache(values['tmdb-cache']);
    const selected = new Set(checks.map(item => item.record?.key));
    for (const [index, record] of records.entries()) {
      if (!values['lista-teste'] || selected.has(record.key)) records[index] = await enrich(record);
    }
  }
  records.sort((a, b) => a.key < b.key ? -1 : Number(a.key > b.key));
  validateLookupRecords(records);
  const json = Buffer.from(JSON.stringify(records));
  if (json.length > maxLookupBytes) throw new Error('Base de apoio acima do limite.');
  if (values.wikidata || values['tmdb-cache']) {
    const byKey = new Map(records.map(record => [record.key, record]));
    const date = new Date().toISOString().slice(0, 10);
    const suggestions = records.filter(record => record.poster_suggestions.length).length;
    const report = [
      `# Base de apoio · ${date}`, '',
      `- ${records.length} Filmes, com ${ancine.length} CPBs e ${wiki.length} QIDs avaliados.`,
      `- Wikidata: ${merged.matched} pares, ${merged.exclusive} exclusivos por título e ano e ${merged.ambiguous} casos sem fusão.`,
      `- Sugestões TMDB: ${suggestions} Filmes (${values['lista-teste'] ? 'só a lista de teste consultada' : values['tmdb-cache'] ? 'Base inteira consultada' : 'TMDB não consultado'}).`, '',
      `## Lista de teste · ${checks.filter(item => item.record).length}/${checks.length} na Base`, '',
      '| Filme | Na Base | Sugestões TMDB |', '| --- | --- | --- |',
      ...checks.map(({ title, record }) => `| ${title} | ${record ? 'Sim' : 'Ausente'} | ${record && values['tmdb-cache'] ? byKey.get(record.key)!.poster_suggestions.length : '—'} |`), '',
    ].join('\n');
    const dir = resolve(values['report-dir']);
    await mkdir(dir, { recursive: true });
    await writeFile(resolve(dir, `lookup-${date}.md`), report);
  }
  process.stdout.write(gzipSync(json));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
