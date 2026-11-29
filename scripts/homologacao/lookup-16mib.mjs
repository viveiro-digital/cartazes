// Uso: node scripts/homologacao/lookup-16mib.mjs <saída.json.gz>
// Imprime o JSON {json, gzip, version}; o roteiro envia primeiro os registros e depois o gzip.
// Gera um array JSON sintético com exatamente 16 MiB descomprimidos e alta entropia.
import { randomBytes, createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
const target = 16 * 1024 * 1024;
const parts = ['['];
let size = 1, i = 0;
while (true) {
  const rec = JSON.stringify({ key: 'sintetico:' + String(i).padStart(8, '0'), pad: randomBytes(3000).toString('base64') });
  const add = (i ? 1 : 0) + rec.length;
  if (size + add + 1 + 200 > target) break;
  parts.push((i ? ',' : '') + rec); size += add; i++;
}
let body = parts.join('');
const fill = target - Buffer.byteLength(body) - 1 - (i ? 1 : 0) - JSON.stringify({ key: 'z', pad: '' }).length;
body += (i ? ',' : '') + JSON.stringify({ key: 'z', pad: 'x'.repeat(fill) }) + ']';
const buf = Buffer.from(body);
if (buf.length !== target) throw new Error('tamanho ' + buf.length);
const gz = gzipSync(buf, { level: 1 });
writeFileSync(process.argv[2], gz);
console.log(JSON.stringify({ json: buf.length, gzip: gz.length, version: createHash('sha256').update(buf).digest('hex') }));
