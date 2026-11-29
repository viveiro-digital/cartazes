import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const [assets, ...pairs] = process.argv.slice(2);
const types = { json: 'application/json', html: 'text/html', js: 'text/javascript', css: 'text/css', jpg: 'image/jpeg', avif: 'image/avif' };
for (let pair = 0; pair < pairs.length; pair += 2) {
  const [port, dist] = pairs.slice(pair, pair + 2);
  const compressed = new Map(await Promise.all((await readdir(dist)).filter(path => /^gallery-.*\.json$/.test(path)).map(async path =>
    [path, gzipSync(await readFile(join(dist, path)))]
  )));
  createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const path = url.pathname.slice(1) + (url.pathname.endsWith('/') ? 'index.html' : '');
    if (path.includes('..') || !types[path.split('.').at(-1)]) {
      response.writeHead(404).end();
      return;
    }
    try {
      const gzip = request.headers['accept-encoding']?.includes('gzip') && compressed.get(path);
      const data = gzip || await readFile(join(path.startsWith('p/') ? assets : dist, path));
      response.setHeader('Content-Type', types[path.split('.').at(-1)]);
      response.setHeader('Content-Length', data.length);
      response.setHeader('Cache-Control', 'no-store');
      if (gzip) response.setHeader('Content-Encoding', 'gzip');
      response.end(data);
    } catch {
      response.writeHead(404).end();
    }
  }).listen(Number(port), '127.0.0.1');
}
