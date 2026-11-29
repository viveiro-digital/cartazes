
import { readFile, stat } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { cacheAge, lookupSnapshot, maxLookupBytes, validateLookupRecords } from '@cartazes/lookup';
import { loadConfig } from './config.ts';
import { sha256 } from './image.ts';

type LookupSnapshot = { film_id: string; title: string; source: string; external_id: string; snapshot: string };
const sourceFields = [
  ['title', 'Título'], ['year', 'Ano'], ['directors', 'Direção'], ['countries', 'Países'],
  ['work_type', 'Tipo'], ['runtime_min', 'Duração (min)'],
] as const;

async function readLookupFile(path: string) {
  if ((await stat(path)).size > maxLookupBytes) throw new Error('Arquivo da Base de apoio acima do limite.');
  const compressed = await readFile(path);
  const bytes = gunzipSync(compressed, { maxOutputLength: maxLookupBytes });
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const records: unknown = JSON.parse(text);
  validateLookupRecords(records);
  if (JSON.stringify(records) !== text || Buffer.byteLength(text) !== bytes.length) {
    throw new Error('Use o gzip gerado pelo ETL da Base de apoio.');
  }
  return { compressed, bytes, records, version: sha256(bytes) };
}

export async function diffLookup(args: string[]) {
  if (args.length !== 1) throw new Error('Uso: cartazes lookup diff <lookup.json.gz>');
  const { records, version } = await readLookupFile(args[0]);
  const { origin, token } = await loadConfig();
  const response = await fetch(`${origin}/api/publication/lookup-snapshots`, {
    redirect: 'error', signal: AbortSignal.timeout(60_000),
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`O editor recusou a consulta dos snapshots (HTTP ${response.status}).`);
  }
  const links = await response.json() as LookupSnapshot[];
  const current = new Map(records.flatMap(record => (['ancine', 'wikidata'] as const).flatMap(source => {
    const id = record.ids[source];
    return id ? [[source + ':' + id, record] as const] : [];
  })));
  const lines: string[] = [];
  for (const link of links) {
    const key = `${link.source}:${link.external_id}`;
    const before = lookupSnapshot.parse(JSON.parse(link.snapshot));
    if ((link.source !== 'ancine' && link.source !== 'wikidata') || before.ids[link.source] !== link.external_id) throw new Error(`Snapshot com vínculo divergente (${key}).`);
    const after = current.get(key);
    const prefix = `${JSON.stringify(link.title)} (${link.film_id}) · ${key}`;
    if (!after) {
      lines.push(`${prefix} · Registro: ${JSON.stringify(before.title)} → ausente na Base de apoio`);
      continue;
    }
    if (link.source === 'ancine' && before.ids.wikidata !== after.ids.wikidata) {
      lines.push(`${prefix} · Wikidata: ${before.ids.wikidata ?? 'ausente'} → ${after.ids.wikidata ?? 'ausente'}`);
    }
    // Um registro misto tem dois vínculos e um snapshot. Compare campos uma vez se ainda estiverem unidos.
    if (link.source === 'wikidata' && before.ids.ancine && current.get('ancine:' + before.ids.ancine) === after) continue;
    for (const [field, label] of sourceFields) {
      const previous = JSON.stringify(before[field]);
      const next = JSON.stringify(after[field]);
      if (previous !== next) lines.push(`${prefix} · ${label}: ${previous} → ${next}`);
    }
  }
  console.log(`Base de apoio: ${version}\n${lines.length ? lines.join('\n') : 'Nenhuma diferença nos snapshots.'}`);
}

export async function uploadLookup(args: string[]) {
  const [operation, destination, path] = args;
  if (operation !== 'upload' || args.length !== 3) {
    throw new Error('Uso: cartazes lookup upload <origem do editor de teste> <lookup.json.gz>');
  }

  const url = URL.parse(destination);
  const local = url?.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!url || (!local && url.protocol !== 'https:') || url.pathname !== '/' ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('Informe uma origem HTTPS ou HTTP local para o editor.');
  }
  const origin = url.origin;
  if (process.env.CARTAZES_LOOKUP_TEST_ORIGIN !== origin) {
    throw new Error('Configure CARTAZES_LOOKUP_TEST_ORIGIN com a origem do editor de teste.');
  }
  const token = process.env.CARTAZES_LOOKUP_UPLOAD_TOKEN;
  if (!token || token.length < 32 || !/^[\x21-\x7e]+$/.test(token)) {
    throw new Error('Configure CARTAZES_LOOKUP_UPLOAD_TOKEN.');
  }

  const { compressed, bytes, records, version } = await readLookupFile(path);
  const gzipHash = sha256(compressed);
  const fetched = records.flatMap(row => row.tmdb_fetched_at ?? []).sort()[0];
  if (fetched && cacheAge(fetched) !== 'fresh') throw new Error('Renove o cache do TMDB antes de enviar a Base de apoio.');
  for (const [suffix, data] of [['/records', bytes], ['', compressed]] as const) {
    const response = await fetch(`${origin}/api/lookup/${version}${suffix}`, {
      method: 'PUT', body: new Uint8Array(data), redirect: 'error', signal: AbortSignal.timeout(60_000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'X-Gzip-SHA256': gzipHash,
        ...(fetched ? { 'X-Lookup-TMDB-Fetched-At': fetched } : {}) },
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error(`O editor recusou a Base de apoio (HTTP ${response.status}).`);
  }
  console.log(`Base de apoio ativa: ${version} · ${records.length} filmes.`);
}
