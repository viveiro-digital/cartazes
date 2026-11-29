// Resume o `wrangler tail --format json` por rota, sem IPs, cabeçalhos ou tokens.
// Uso: node scripts/homologacao/cpu.mjs <tail.jsonl>
import { cpuGate } from './cpu-gate.mjs';
import { readFileSync } from 'node:fs';

const vars = process.argv[3] ? JSON.parse(readFileSync(process.argv[3], 'utf8')).vars : process.env;
const text = readFileSync(process.argv[2], 'utf8');
const events = [];
let depth = 0, start = 0, quoted = false, escaped = false;
for (let index = 0; index < text.length; index++) {
  const char = text[index];
  if (quoted) {
    if (escaped) escaped = false;
    else if (char === '\\') escaped = true;
    else if (char === '"') quoted = false;
  } else if (char === '"') quoted = true;
  else if (char === '{' && !depth++) start = index;
  else if (char === '}' && !--depth) events.push(JSON.parse(text.slice(start, index + 1)));
}
const routes = {};
for (const event of events) {
  const request = event.event?.request;
  if (!request) continue;
  const path = new URL(request.url).pathname.replace(/[0-9a-f]{64}/g, '<hash>')
    .replace(/[0-9A-HJKMNP-TV-Z]{26}/g, '<id>').replace(/\/cartazes\/[^/]+/, '/cartazes/<token>');
  (routes[`${request.method} ${path}`] ??= []).push({
    cpu: event.cpuTime, wall: event.wallTime, bytes: Number(request.headers['content-length'] ?? 0), outcome: event.outcome,
  });
}
console.log(`${events.length} eventos`);
for (const [route, list] of Object.entries(routes).sort(([, a], [, b]) =>
  Math.max(...b.map(item => item.cpu)) - Math.max(...a.map(item => item.cpu)))) {
  const maximum = Math.max(...list.map(item => item.cpu));
  if (!cpuGate(route, maximum, vars)) process.exitCode = 1;
  const cpu = list.map(item => item.cpu).sort((a, b) => a - b);
  const median = (cpu[Math.floor((cpu.length - 1) / 2)] + cpu[Math.floor(cpu.length / 2)]) / 2;
  console.log(JSON.stringify({
    route, requests: list.length, cpu_median_ms: median, cpu_max_ms: maximum,
    within_limit: cpu.filter(value => value <= 10).length, over_limit: cpu.filter(value => value > 10).length,
    wall_max_ms: Math.max(...list.map(item => item.wall)), largest_body: Math.max(...list.map(item => item.bytes)),
    outcomes: [...new Set(list.map(item => item.outcome))].join('/'),
  }));
}
