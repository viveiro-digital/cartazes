// Uso: HOMOLOG_DIR=<ambiente montado pelo ambiente.sh> CLOUDFLARE_API_TOKEN=… node scripts/homologacao/cpu-editor.mjs
// Execute em um ambiente descartável vazio, cartazes-cpu-* ou <lote>-cpu. O tail bruto fica em memória.
import { cpuGate } from './cpu-gate.mjs';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { prepareImage, sha256 } from '../../cli/src/image.ts';

// Local: CPU_EDITOR_URL=http://127.0.0.1:PORT CPU_EDITOR_PID=<workerd> HOMOLOG_DIR=<fixtures> node ...
const local = process.env.CPU_EDITOR_URL;
const dir = process.env.HOMOLOG_DIR;
assert.ok(dir && (local || process.env.CLOUDFLARE_API_TOKEN), 'Defina HOMOLOG_DIR e o ambiente de medição.');
const read = name => readFileSync(join(dir, name), 'utf8').trim();
const config = local ? { vars: { EDITOR_EMAIL: 'homologacao@example.test' } } : JSON.parse(read('editor.json'));
const origin = local || read('cli.toml').match(/^editor_url = "(https:\/\/[^"]+)"$/m)?.[1];
if (local) {
  assert.equal(new URL(origin).hostname, '127.0.0.1');
  assert.match(process.env.CPU_EDITOR_PID ?? '', /^\d+$/);
} else {
  // Ambiente descartável só para a medição.
  assert.match(config.name, /^cartazes-(cpu-[a-z0-9-]+|lote[0-9]+-cpu)-editor$/);
  assert.match(origin ?? '', new RegExp(`^https://${config.name}\\.[a-z0-9-]+\\.workers\\.dev$`));
  assert.equal(config.vars.LOOKUP_WRITE_ENV, 'test');
  assert.equal(config.vars.TURNSTILE_SITE_KEY, '1x00000000000000000000AA');
  assert.equal(config.vars.R2_S3_BUCKET, config.name.replace(/-editor$/, '-masters'));
}

const sharp = createRequire(new URL('../../cli/package.json', import.meta.url))('sharp');
const wrangler = fileURLToPath(new URL('../../editor/node_modules/.bin/wrangler', import.meta.url));
let tail;
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  tail?.kill('SIGINT');
  process.exit(signal === 'SIGINT' ? 130 : 143);
});
const requests = new Map();
const samples = new Map();
const run = Date.now().toString(36);
let cookie, failure = false, round = 0, sequence = 0;
let variant = '';
async function startTail() {
  tail = spawn(wrangler, ['tail', config.name, '--config', join(dir, 'editor.json'), '--format', 'json'], {
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  tail.on('error', () => console.error('Falha ao iniciar wrangler tail.'));
  let lines = [];
  createInterface({ input: tail.stdout }).on('line', line => {
    if (line.startsWith('{')) lines = [];
    lines.push(line);
    if (line !== '}' && !(line.startsWith('{') && line.endsWith('}'))) return;
    let event;
    try { event = JSON.parse(lines.join('\n')); } catch { return; }
    lines = [];
    const url = URL.canParse(event.event?.request?.url) && new URL(event.event.request.url);
    const id = url && [url.searchParams.get('cpu'), event.event.request.headers?.['x-cartazes-cpu']]
      .find(value => requests.has(value));
    if (id && Number.isFinite(event.cpuTime)) samples.set(id, { cpu: event.cpuTime, outcome: event.outcome });
  });
  // Use uma sonda descartável para conferir que a conexão nova já entrega eventos.
  for (let attempt = 0; attempt < 15; attempt++) {
    const id = `cpu-${run}-${sequence.toString(36)}`;
    await (await request('GET', '/robots.txt')).text();
    await sleep(1000);
    requests.delete(id);
    if (samples.delete(id)) return;
  }
  assert.fail('wrangler tail sem eventos de CPU.');
}
function label(method, path) {
  return method + ' ' + path.replace(/[0-9A-HJKMNP-TV-Z]{26}\.\d{10}\.[a-f0-9]{64}/g, '<token>')
    .replace(/[0-9A-HJKMNP-TV-Z]{26}/g, '<id>').replace(/[a-f0-9]{64}/g, '<hash>')
    .replace(/\/objects\/p\/<hash>\/[^/]+/, '/objects/p/<hash>/<arquivo>')
    .replace(/\/objects\/masters\/<hash>\.[a-z]+/, '/objects/masters/<hash>.<ext>');
}
async function request(method, path, status = 200, body, headers = {}) {
  const route = label(method, path) + (variant ? ` (${variant})` : '');
  const id = `cpu-${run}-${(sequence++).toString(36)}`;
  const url = new URL(path, origin);
  url.searchParams.set('cpu', id);
  const entry = { route, round, order: sequence, status: 'erro de rede' };
  requests.set(id, entry);
  const response = await fetch(url, {
    method, body, redirect: 'manual', signal: AbortSignal.timeout(90_000),
    headers: { Origin: origin, 'X-Cartazes-CPU': id, ...(cookie ? { Cookie: cookie } : {}), ...headers },
  }).catch(() => { throw new Error(`${route} · erro de rede`); });
  entry.status = response.status;
  if (response.status !== status) await response.body?.cancel();
  assert.equal(response.status, status, route);
  return response;
}
const form = fields => new URLSearchParams(fields);
function multipart(fields) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.set(key, value);
  return body;
}
const html = async path => (await request('GET', path)).text();
function capture(text, pattern) {
  const value = text.match(pattern)?.[1];
  assert.ok(value, `Campo ausente no formulário: ${pattern}`);
  return value;
}
const token = text => capture(text, /name="token" value="([^"]+)"/);
const save = async (path, body) => (await request('POST', path, 303, body)).headers.get('location');
const edit = async (path, fields) => save(path, form({ token: token(await html(path)), ...fields }));
const pubHeaders = { Authorization: 'Bearer ' + read('secrets/publication-token') };
const publication = (method, path, body, headers = {}) =>
  request(method, '/api/publication/' + path, 200, body, { ...pubHeaders, ...headers });
const api = async (path, data) => (await publication(data ? 'POST' : 'GET', path,
  data && JSON.stringify(data), data && { 'Content-Type': 'application/json' })).json();
async function uploadLookup(hash, gzip) {
  const headers = { Authorization: 'Bearer ' + read('secrets/lookup-token'),
    'Content-Type': 'application/octet-stream', 'X-Gzip-SHA256': sha256(gzip) };
  await request('PUT', '/api/lookup/' + hash + '/records', 204, gunzipSync(gzip), headers);
  await request('PUT', '/api/lookup/' + hash, 204, gzip, headers);
}
async function profile(name, exercise) {
  variant = name;
  try { return await exercise(); } finally { variant = ''; }
}

function lookupRecord(index) {
  const ancine = 'B' + String(index).padStart(13, '0');
  return {
    key: 'ancine:' + ancine, ids: { ancine }, title: `Filme sintético ${index}`, title_normalized: `filme sintetico ${index}`,
    title_source: 'ancine', year: 2000, directors: ['Direção Sintética'], countries: ['BR'],
    work_type: 'fiction', runtime_min: 100, poster_suggestions: [],
  };
}

async function exercise() {
  cookie = undefined;
  for (const path of ['/entrar', '/robots.txt', '/busca.js', '/envio.js']) await html(path);
  const login = await request('POST', '/entrar', 303, form({
    email: config.vars.EDITOR_EMAIL, password: read('secrets/password'), 'cf-turnstile-response': 'XXXX.DUMMY.TOKEN.XXXX',
  }));
  cookie = login.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie, 'Sessão ausente');

  await profile('16 MiB descomprimidos', () => uploadLookup(limit.version, limitGzip));
  const index = Number.parseInt(run, 36) + round;
  const record = lookupRecord(index);
  const row = JSON.stringify(record);
  const base = Buffer.from('[' + row + ',' + lookupRows + ']');
  const version = sha256(base);
  await profile('20 mil registros', () => uploadLookup(version, gzipSync(base)));
  assert.ok((await (await request('GET', '/base-de-apoio')).json()).length === 20000);

  const posterForm = async () => capture(await html('/'), /action="(\/cartazes\/[^"]+)"/);
  const fields = {
    year: '2000', directors: 'Direção Sintética', source_name: 'Homologação sintética',
    source_url: '', caption: 'Cartaz sintético', alt_text: 'Fundo laranja', image_url: '',
    title_type_class: 'other', title_type_class_note: 'Nota sintética',
  };
  const linkTitle = record.title;
  const linkForm = await posterForm();
  await profile('link com Base', () => save(linkForm, multipart({
    ...fields, title: linkTitle, image_url: `https://example.test/sintetico-${run}-${round}.png`,
    lookup_reference: `${version}:1:${Buffer.byteLength(row)}`,
  })));
  const matches = await (await request('POST', '/base-de-apoio/vinculos', 200, JSON.stringify([{
    ids: record.ids, title_normalized: record.title_normalized, year: record.year,
  }]), { 'Content-Type': 'application/json' })).json();
  assert.ok(matches[0], 'Vínculo da Base ausente');
  await html('/filmes/' + matches[0]);
  const linkPoster = linkForm.split('/').at(-1).split('.')[0];
  for (const [route, name] of [[`/cartazes/editar/${linkPoster}`, 'edição'], [`/filmes/${matches[0]}/novo-cartaz`, 'adicional']]) {
    let action = posterAction(await html(route));
    await (await request('POST', action + '/upload', 200, authorization)).json();
    if (name === 'edição') {
      await profile('metadados', () => save(action, multipart({ ...fields, caption: 'Legenda revista' })));
      action = posterAction(await html(route));
    }
    await profile(name === 'edição' ? 'troca por link' : 'cadastro por link', () => save(action, multipart({
      ...fields, image_url: `https://example.test/${name}-${run}-${round}.png`,
    })));
  }

  const path = await posterForm();
  const uploadTitle = `Cartaz com arquivo ${run} ${round}`;
  const checksum = Buffer.from(sha256(image), 'hex').toString('base64');
  const upload = await (await request('POST', path + '/upload', 200, form({ size: image.length, sha256: checksum }))).json();
  const target = new URL(upload.url);
  assert.equal(target.origin, config.vars.R2_S3_ENDPOINT);
  assert.match(target.pathname, new RegExp(`^/${config.vars.R2_S3_BUCKET}/staging/[0-9A-HJKMNP-TV-Z]{26}$`));
  const staged = await fetch(target, {
    method: 'PUT', headers: { 'Content-Type': upload.contentType, 'X-Amz-Checksum-Sha256': checksum }, body: image,
    redirect: 'error', signal: AbortSignal.timeout(90_000),
  }).catch(() => { throw new Error('PUT direto ao R2 · erro de rede'); });
  assert.equal(staged.status, 200, 'PUT direto ao R2');
  await profile('arquivo PNG 40 MP', () => save(path, multipart({
    ...fields, title: uploadTitle, upload_receipt: upload.receipt, image_source_name: 'Arquivo sintético',
  })));
  const poster = path.split('/').at(-1).split('.')[0];
  await edit('/design/' + poster, { title_type_class: 'other', title_type_class_note: 'Nota de design' });
  await html('/notas-de-design');
  await edit('/direitos/' + poster, {
    action: 'rights', rights_statement: 'CNE', rights_holder: 'Titular sintético', reproduction_credit: 'Crédito sintético',
  });

  const { pending } = await api('status');
  const reproduction = pending.find(item => item.title === uploadTitle).id;
  const link = pending.find(item => item.title === linkTitle && item.input_url === `https://example.test/sintetico-${run}-${round}.png`).id;
  await profile('erro da imagem', () => api('images/' + link, { image_status: 'error', image_error: 'Erro sintético' }));
  const inputRoute = `images/${reproduction}/input`;
  const original = await publication('GET', inputRoute);
  const input = Buffer.from(await original.arrayBuffer());
  assert.equal(sha256(input), prepared.master.sha256);
  const key = `objects/masters/${prepared.master.sha256}.${prepared.master.format}`;
  await profile('Matriz PNG 40 MP', () => publication('PUT', key, image));
  for (const { data, derivative } of prepared.derivatives) {
    await profile('Derivado', () => publication('PUT', 'objects/' + derivative.path, data));
  }
  await profile('imagem pronta com Matriz de 40 MP', () => api('images/' + reproduction, {
    image_status: 'ready', master: prepared.master, derivatives: prepared.derivatives.map(item => item.derivative),
    color: prepared.color,
  }));
  assert.ok((await api('masters')).length);
  assert.ok((await api('master-inputs')).some(item => item.id === reproduction));
  assert.ok((await api('legacy-masters')).names.length);
  const master = await publication('GET', key);
  assert.equal((await master.arrayBuffer()).byteLength, image.length);
  const proof = { 'X-Verified-Master-SHA256': prepared.master.sha256, 'If-Match': master.headers.get('ETag') };
  await publication('DELETE', key, undefined, proof);
  await publication('DELETE', inputRoute, undefined, { ...proof, 'If-Match': original.headers.get('ETag') });
  assert.ok((await api('lookup-snapshots')).length);
  await save('/cores/' + reproduction, form({ color_family: 'red' }));

  await stopTail();
  await startTail();
  await html('/colecoes');
  const collectionForm = { title: `Coleção sintética ${run} ${round}`, description: 'Texto sintético', poster, action: 'publish' };
  const collection = new URL(await edit('/colecoes/nova', collectionForm), origin).pathname;
  await edit(collection, { ...collectionForm, description: 'Texto atualizado' });
  const { ready } = await api('snapshot');
  await profile('Publicação', () => api('complete', { ready, digest: version, deployed: true }));

  await profile('Retirada', () => edit('/direitos/' + poster, {
    action: 'withdraw', withdrawal_note: 'Retirada sintética', erase_master: '1', confirm_erase: '1',
  }));
  const { ready: withdrawn, withdrawalIds, withdrawalDate } = await profile('Retirada', () => api('snapshot'));
  assert.ok(withdrawalIds.includes(poster));
  await api('withdrawals', { withdrawalIds });
  await profile('Retirada', () => api('complete', {
    ready: withdrawn, digest: sha256(version + '/retirada'), deployed: true, withdrawalIds, withdrawalDate,
  }));
  // As rotas de exclusão são as últimas da rodada e precisam de uma conexão ativa.
  await stopTail();
  await startTail();
  assert.ok((await api('master-erasures')).some(item => item.id === poster));
  assert.ok((await api('master-erasures/' + poster)).masters.length);
  await api('master-erasures/' + poster, {});
  await save('/sair', form({}));
}

async function stopTail() {
  await sleep(2000);
  tail?.kill('SIGINT');
  tail = undefined;
}

function summary() {
  if (process.env.CPU_SAMPLES_PATH) {
    writeFileSync(process.env.CPU_SAMPLES_PATH, JSON.stringify([...requests].flatMap(([id, entry]) => {
      const sample = samples.get(id);
      return sample ? [{ ...entry, ...sample }] : [];
    }), null, 2) + '\n', { mode: 0o600 });
  }
  const groups = Map.groupBy([...requests], ([, entry]) => entry.route);
  console.log('| Rota | Mediana (ms) | Máximo (ms) | Amostras/tentativas | Amostras ≤ 10 ms | HTTP | Tail |');
  console.log('| --- | ---: | ---: | ---: | ---: | --- | --- |');
  for (const [route, entries] of groups) {
    const received = entries.map(([id]) => samples.get(id)).filter(Boolean);
    const cpu = received.map(sample => sample.cpu).sort((a, b) => a - b);
    const median = cpu.length ? (cpu[Math.floor((cpu.length - 1) / 2)] + cpu[Math.floor(cpu.length / 2)]) / 2 : '—';
    const statuses = [...new Set(entries.map(([, entry]) => entry.status))].join(', ');
    const outcomes = [...new Set(received.map(sample => sample.outcome))].join(', ');
    console.log(`| ${route.replaceAll('<', '&lt;')} | ${median} | ${cpu.at(-1) ?? '—'} | ${cpu.length}/${entries.length} | ${cpu.filter(value => value <= 10).length}/${cpu.length} | ${statuses} | ${outcomes || '—'} |`);
    if (!cpuGate(route, cpu.at(-1), config.vars)) failure = true;
    if (cpu.length < 5 || received.some(sample => sample.outcome !== 'ok')) failure = true;
  }
}

const posterAction = text => capture(text, /id="poster-form"[^>]+action="([^"]+)"/);
const authorization = form({ size: 1024, sha256: Buffer.alloc(32).toString('base64') });

async function exerciseLocal() {
  const login = await request('POST', '/entrar', 303, form({
    email: config.vars.EDITOR_EMAIL, password: read('secrets/password'), 'cf-turnstile-response': 'XXXX.DUMMY.TOKEN.XXXX',
  }));
  cookie = login.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  const fields = { title: `Filme de CPU ${run}`, year: '2000', directors: 'Direção sintética',
    source_name: 'Fonte sintética', source_url: '', caption: 'Cartaz sintético', alt_text: 'Fundo uniforme', image_url: '' };
  const create = posterAction(await html('/'));
  const originalUrl = `https://example.test/${run}/principal.jpg`;
  await save(create, multipart({ ...fields, image_url: originalUrl }));
  const poster = create.split('/').at(-1).split('.')[0];
  const film = capture(await html('/'), /href="(\/filmes\/[0-9A-HJKMNP-TV-Z]{26})">Abrir ficha de/);
  const editRoute = `/cartazes/editar/${poster}`;
  const { pending } = await api('status');
  const reproduction = pending.find(item => item.input_url === originalUrl).id;
  const addRoute = film + '/novo-cartaz';
  const cpuTime = () => {
    const parts = execFileSync('ps', ['-o', 'time=', '-p', process.env.CPU_EDITOR_PID], { encoding: 'utf8' }).trim().split(':');
    assert.match(parts.at(-1), /^\d+\.\d+$/);
    return parts.reduce((seconds, part) => seconds * 60 + Number(part), 0) * 1000;
  };
  console.log('CPU do processo Workerd local, com bindings locais · 5 lotes aquecidos de 20 requisições por rota.');
  console.log('| Rota | Mediana (ms/req) | Maior média de lote (ms/req) | Folga até 10 ms |');
  console.log('| --- | ---: | ---: | ---: |');
  for (const [method, route, kind] of [
    ['GET', '/', ''], ['GET', film, ''], ['GET', editRoute, ''], ['GET', addRoute, ''],
    ['POST', editRoute, 'autorização'], ['POST', addRoute, 'autorização'],
    ['POST', editRoute, 'metadados'], ['POST', editRoute, 'troca por link'], ['POST', addRoute, 'cadastro por link'],
    ['POST', '/', 'cadastro principal'], ['POST', addRoute, 'Fonte repetida'],
    ['GET', '/api/publication/status', ''], ['GET', '/api/publication/snapshot', ''],
    ['GET', '/api/publication/master-inputs', ''], ['GET', `/api/publication/images/${reproduction}/input`, 'entrada por link'],
  ]) {
    const averages = [];
    for (let batch = 0; batch < 6; batch++) {
      const actions = method === 'POST' && kind !== 'autorização'
        ? await Promise.all(Array.from({ length: 20 }, async () => posterAction(await html(route))))
        : [];
      const upload = kind === 'autorização' ? posterAction(await html(route)) + '/upload' : '';
      const before = cpuTime();
      for (let index = 0; index < 20; index++) {
        if (upload) await (await request('POST', upload, 200, authorization)).text();
        else if (kind === 'Fonte repetida') await (await request('POST', actions[index], 409, multipart({ ...fields, image_url: originalUrl }))).text();
        else if (actions.length) await save(actions[index], multipart({
          ...fields, image_url: kind === 'metadados' ? '' : `https://example.test/${run}/${sequence}.jpg`,
        }));
        else if (kind === 'entrada por link') await (await request('GET', route, 404, undefined, pubHeaders)).text();
        else if (route.startsWith('/api/publication/')) await api(route.split('/').at(-1));
        else await html(route);
      }
      if (batch) averages.push((cpuTime() - before) / 20);
    }
    averages.sort((a, b) => a - b);
    const path = method === 'POST' ? (route === '/' ? '/cartazes' : route) + '/<token>' + (kind === 'autorização' ? '/upload' : '') : route;
    const longest = averages.at(-1);
    console.log(`| ${label(method, path).replaceAll('<', '&lt;')}${kind ? ` (${kind})` : ''} | ${averages[2].toFixed(2)} | ${longest.toFixed(2)} | ${(10 - longest).toFixed(2)} |`);
  }
}

// exercise() lê estes valores; eles ficam no módulo, fora do bloco da medição hospedada.
let limit, limitGzip, image, prepared, lookupRows;
if (local) await exerciseLocal();
else {
  lookupRows = Array.from({ length: 19999 }, (_, index) => JSON.stringify(lookupRecord(index))).join(',');
  try {
    const limitFile = join(dir, `cpu-lookup-${run}.json.gz`);
    limit = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('./lookup-16mib.mjs', import.meta.url)), limitFile], { encoding: 'utf8' }));
    limitGzip = readFileSync(limitFile);
    unlinkSync(limitFile);
    const complete = () => {
      const groups = Map.groupBy(requests.values(), entry => entry.route);
      const captured = Map.groupBy(samples.keys(), id => requests.get(id).route);
      return groups.size > 0 && [...groups.keys()].every(route => (captured.get(route)?.length ?? 0) >= 5);
    };
    for (round = 1; round <= 10; round++) {
      try {
        const patch = await sharp(randomBytes(1024 * 2450 * 3), {
          raw: { width: 1024, height: 2450, channels: 3 },
        }).png().toBuffer();
        image = await sharp({ create: { width: 5000, height: 8000, channels: 3, background: '#e66019' } })
          .composite([{ input: patch, top: 0, left: 0 }]).png().toBuffer();
        assert.ok(image.length > 8 * 1024 * 1024 && image.length < 10 * 1024 * 1024, 'Fixture de 40 MP entre 8 e 10 MiB');
        prepared = await prepareImage(image);
        // Sessões longas do tail podem parar de entregar eventos durante o ensaio.
        await startTail();
        await exercise();
      } catch (error) {
        failure = true;
        console.error(`Rodada ${round}: ${error instanceof assert.AssertionError ? error.message.split('\n')[0] : 'falha no fluxo sintético'}`);
      } finally {
        await stopTail();
      }
      if (round >= 5 && complete()) break;
    }
    summary();
  } finally {
    tail?.kill('SIGINT');
  }
  if (failure) process.exitCode = 1;
}
