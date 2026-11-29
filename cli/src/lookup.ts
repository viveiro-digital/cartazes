
import { readFile, stat } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { maxLookupBytes, validateLookupRecords } from '@cartazes/lookup';
import { sha256 } from './image.ts';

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

  if ((await stat(path)).size > maxLookupBytes) throw new Error('Arquivo da Base de apoio acima do limite.');
  const compressed = await readFile(path);
  const bytes = gunzipSync(compressed, { maxOutputLength: maxLookupBytes });
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const records: unknown = JSON.parse(text);
  validateLookupRecords(records);
  if (JSON.stringify(records) !== text || Buffer.byteLength(text) !== bytes.length) {
    throw new Error('Use o gzip gerado pelo ETL da Base de apoio.');
  }

  const version = sha256(bytes);
  const response = await fetch(`${origin}/api/lookup/${version}`, {
    method: 'PUT', body: new Uint8Array(compressed), redirect: 'error', signal: AbortSignal.timeout(60_000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`O editor recusou a Base de apoio (HTTP ${response.status}).`);
  console.log(`Base de apoio ativa: ${version} · ${records.length} filmes.`);
}
