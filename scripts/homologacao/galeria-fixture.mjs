import { DatabaseSync } from 'node:sqlite';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { archiveSchema, schemaVersion } from '../../packages/publication/src/index.ts';
import { toOKLab } from '../../site/src/lib/gallery-search.ts';

const sharp = createRequire(new URL('../../cli/package.json', import.meta.url))('sharp');
const [archive, assets] = process.argv.slice(2);
if (!archive || !assets) throw new Error('Uso: node scripts/homologacao/galeria-fixture.mjs <archive.sqlite novo> <assets>');

const colors = ['#c21825', '#9d272e', '#276ba6', '#468653', '#36383c', '#ede3d7', '#bd983d'];
const palettes = await Promise.all(colors.map(async color => {
  const width = 320;
  const height = 480;
  const jpeg = await sharp({ create: { width, height, channels: 3, background: color } }).jpeg().toBuffer();
  const path = `p/${createHash('sha256').update(jpeg).digest('hex')}/320.jpg`;
  await mkdir(join(assets, path, '..'), { recursive: true });
  await writeFile(join(assets, path), jpeg);
  return { path, width, height, format: 'jpeg' };
}));
const swatch = (hex, proportion) => ({ hex, proportion, oklab: toOKLab(hex).map(value => Number(value.toFixed(6))) });
const db = new DatabaseSync(archive);
db.exec(`CREATE TABLE archive_metadata (schema_version INTEGER); INSERT INTO archive_metadata VALUES (${schemaVersion});`);
for (const [table, schema] of Object.entries(archiveSchema)) db.exec(`CREATE TABLE ${table} (${schema});`);
const film = db.prepare('INSERT INTO films (id,public_id,slug,title,title_normalized,year,directors,countries) VALUES (?,?,?,?,?,2026,?,?)');
const poster = db.prepare("INSERT INTO posters (id,film_id,is_primary,caption,alt_text,rights_statement,editorial_status) VALUES (?,?,1,?,?,'copyright_not_evaluated','published')");
const reproduction = db.prepare("INSERT INTO reproductions (id,poster_id,is_displayed,image_status,derivatives,color) VALUES (?,?,1,'ready',?,?)");
db.exec('BEGIN');
for (let number = 1; number <= 10_000; number++) {
  const id = String(number).padStart(7, '0');
  const colorIndex = number <= 3 ? number - 1 : 2 + number % 5;
  const title = ['Canção Vermelha', 'Janela Rubra', 'Detalhe Escarlate'][number - 1] ?? `Estudo sintético ${id}`;
  const director = number === 1 ? 'Tereza Mendonça' : `Direção sintética ${String(number % 997)}`;
  const red = number === 3 ? .049 : 0;
  const palette = [swatch(colors[colorIndex], red ? .651 : .65), swatch('#f0ebdf', .1), swatch('#817970', .08),
    swatch('#373837', .07), swatch('#d1ad95', .05), swatch(red ? colors[0] : '#164547', red || .05)];
  film.run(id, id, `filme-${number}`, title, id, JSON.stringify([director]), '["BR"]');
  poster.run(id, id, 'Cartaz sintético para a validação da galeria.', 'Amostra de cor do Cartaz sintético.');
  reproduction.run(id, id, JSON.stringify([palettes[colorIndex]]), JSON.stringify({
    palette, color_families: [['red'], ['red'], ['blue'], ['green'], ['black'], ['white'], ['yellow']][colorIndex],
  }));
}
db.exec('COMMIT');
db.close();
