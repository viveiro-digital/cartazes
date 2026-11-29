import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const directory = resolve(process.argv[2]);
const { sign } = await import(pathToFileURL(resolve('editor/src/auth.ts')));
const sharp = (await import(pathToFileURL(resolve('cli/node_modules/sharp/dist/index.cjs')))).default;
const session = crypto.randomUUID();
const secret = 'synthetic-session-for-ticket06-local-only';
execFileSync('pnpm', ['--filter', '@cartazes/editor', 'exec', 'wrangler', 'd1', 'execute', 'DB', '--local',
  '--persist-to', join(directory, 'state'), '--command',
  `INSERT INTO editor_sessions VALUES ('${session}', ${Math.floor(Date.now() / 1000) + 3600})`], { stdio: 'ignore' });

const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.context().addCookies([{ name: '__Host-cartazes_session', domain: 'localhost', path: '/',
    value: await sign(secret, 'session', session, 3600), secure: true, httpOnly: true, sameSite: 'Strict' }]);
  for (let number = 1; number <= 15; number++) {
    const title = `Filme sintético ${String(number).padStart(2, '0')}`;
    await page.goto('http://localhost:8840/');
    for (const [name, value] of Object.entries({
      title, year: '2026', directors: 'Helena Costa', image_source_name: 'Reprodução sintética',
      source_name: 'Coleção de teste', caption: `Composição geométrica de teste ${number}.\nCartaz inteiro.`,
      alt_text: 'Círculo laranja sobre fundo azul com o número do Cartaz.',
    })) await page.locator(`[name=${name}]`).fill(value);
    if (number === 15) {
      await page.locator('[name=image_url]').fill('https://example.invalid/cartaz.png');
    } else {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="620" height="880">
        <rect width="620" height="880" fill="hsl(${200 + number * 9},46%,23%)"/>
        <circle cx="310" cy="420" r="210" fill="#f6ae56"/>
        <text x="310" y="465" text-anchor="middle" font-size="135" font-family="sans-serif">${number}</text>
        <text x="310" y="780" text-anchor="middle" font-size="38" font-family="sans-serif" fill="white">CARTAZ SINTÉTICO</text>
        </svg>`;
      const path = join(directory, 'cartaz.png');
      await writeFile(path, await sharp(Buffer.from(svg)).png().toBuffer());
      await page.locator('[name=image_file]').setInputFiles(path);
    }
    if (number === 13) {
      await page.getByText('Metadados de design (opcional)', { exact: true }).click();
      await page.locator('#title_lettering').selectOption('mao');
    }
    await page.getByRole('button', { name: 'Marcar para publicar' }).click();
    await page.waitForURL('**/?salvo=1');
  }
  assert.match(await page.locator('main').innerText(), /Filme sintético 15/);
  console.log('15 Cartazes sintéticos marcados para publicar pelo formulário.');
} finally {
  await browser.close();
}
