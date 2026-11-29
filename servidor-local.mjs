import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const { siteWorker } = await import(pathToFileURL(join(root, 'site/worker.ts')));
const types = { '.html': 'text/html', '.json': 'application/json', '.js': 'text/javascript',
  '.css': 'text/css', '.avif': 'image/avif', '.jpg': 'image/jpeg' };
const env = { ASSETS: { async fetch(request) {
  const { pathname } = new URL(request.url);
  const file = pathname.endsWith('/') ? pathname + 'index.html' : pathname;
  try {
    return new Response(await readFile(join(root, 'site/dist', file)), { headers: { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' } });
  } catch {
    return new Response('Not found', { status: 404 });
  }
} } };
const worker = siteWorker({});
createServer(async (request, response) => {
  const result = await worker.fetch(new Request('http://127.0.0.1:8826' + request.url, { method: request.method }), env);
  response.writeHead(result.status, Object.fromEntries(result.headers));
  response.end(Buffer.from(await result.arrayBuffer()));
}).listen(8826, '127.0.0.1');
