import { DatabaseSync } from 'node:sqlite';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { archiveSchema, schemaVersion } from '../../packages/publication/src/index.ts';
import { toOKLab } from '../../site/src/lib/gallery-search.ts';

const sharp = createRequire(new URL('../../cli/package.json', import.meta.url))('sharp');
const [archive, assets, size = '10000', scenario] = process.argv.slice(2);
const count = Number(size);
if (!archive || !assets || !Number.isInteger(count) || count < 100) {
  throw new Error('Uso: node scripts/homologacao/galeria-fixture.mjs <archive.sqlite novo> <assets> [quantidade ≥ 100] [varias-cores]');
}

const colors = ['#c21825', '#9d272e', '#276ba6', '#468653', '#36383c', '#ede3d7', '#bd983d'];
const widths = [320, 640, 960];
const formats = ['avif', 'jpeg'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const images = await Promise.all(colors.map(color => Promise.all(widths.flatMap(width => formats.map(format => {
  const quality = format === 'avif' ? 50 : 85;
  return sharp({ create: { width, height: width * 1.5, channels: 3, background: color } })
    .toFormat(format, { quality }).toBuffer();
})))));
const swatch = (hex, proportion) => ({ hex, proportion, oklab: toOKLab(hex).map(value => Number(value.toFixed(6))) });

const db = new DatabaseSync(archive);
db.exec(`CREATE TABLE archive_metadata (schema_version INTEGER); INSERT INTO archive_metadata VALUES (${schemaVersion});`);
for (const [table, schema] of Object.entries(archiveSchema)) db.exec(`CREATE TABLE ${table} (${schema});`);
const film = db.prepare('INSERT INTO films (id,public_id,slug,title,title_normalized,year,directors,countries) VALUES (?,?,?,?,?,2026,?,?)');
const poster = db.prepare("INSERT INTO posters (id,film_id,is_primary,caption,alt_text,rights_statement,editorial_status) VALUES (?,?,1,?,?,'copyright_not_evaluated','published')");
const reproduction = db.prepare("INSERT INTO reproductions (id,poster_id,is_displayed,image_status,derivatives,color) VALUES (?,?,1,'ready',?,?)");

const descriptors = 'papel sombra horizonte paisagem cidade montanha estrada praia rio campo janela círculo figura retrato ruído traço gravura recorte tipografia texto título vermelho amarelo azul violeta dourado margem centro borda camada volume origem forma fundo primeiro cartaz plano floresta memória viagem pessoas desenhos mapas moldura'.split(' ');
let seed = 42;
function random(max) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return Math.floor(seed / 2 ** 32 * max);
}
const words = length => Array.from({ length }, () => descriptors[random(descriptors.length)]).join(' ');
const varyingHex = color => '#' + color.slice(1).match(/../g).map(channel =>
  Math.min(255, Math.max(0, parseInt(channel, 16) + random(17) - 8)).toString(16).padStart(2, '0')).join('');

db.exec('BEGIN');
for (let number = 1; number <= count; number++) {
  const id = String(number).padStart(7, '0');
  const colorIndex = number <= 3 ? number - 1 : 2 + number % 5;
  const title = ['Canção Vermelha', 'Janela Rubra', 'Detalhe Escarlate', 'Pixote de Teste'][number - 1] ?? `Estudo sintético ${words(3)} ${id}`;
  const director = number === 1 ? 'Tereza Mendonça' : `Direção ${words(2)} ${number % 997}`;
  const caption = `Cartaz sintético ${number}. ${words(13)}.`;
  const alt = `Amostra de cor do Cartaz sintético. ${words(19)}.`;
  const palette = [swatch(number === 4 ? '#000000' : colors[colorIndex], number === 3 ? .651 : .65),
    swatch(varyingHex('#f0ebdf'), .1), swatch(varyingHex('#817970'), .08),
    swatch(varyingHex('#373837'), .07), swatch(varyingHex('#d1ad95'), .05),
    swatch(number === 3 ? colors[0] : varyingHex('#164547'), number === 3 ? .049 : .05)];
  const families = [number === 4 ? 'black' : ['red', 'red', 'blue', 'green', 'black', 'white', 'yellow'][colorIndex]];
  if (scenario === 'varias-cores' && number <= 2) {
    palette[0] = swatch('#e63b2e', number === 1 ? .65 : .7);
    palette[3] = swatch('#1f1f1f', number === 1 ? .07 : .049);
    palette[5].proportion = number === 1 ? .05 : .021;
    if (number === 1) families.push('black');
  }
  const derivatives = [];
  for (const [index, width] of widths.entries()) {
    for (const [formatIndex, format] of formats.entries()) {
      // A trailing, ignorable AVIF "free" box (or JPEG trailer) distinguishes the byte streams.
      const trailer = Buffer.alloc(12);
      trailer.writeUInt32BE(trailer.length, 0);
      trailer.write('free', 4);
      trailer.writeUInt32BE(number, 8);
      const bytes = Buffer.concat([images[colorIndex][index * formats.length + formatIndex], trailer]);
      const path = `p/${sha(bytes)}/${width}.${format === 'jpeg' ? 'jpg' : format}`;
      derivatives.push({ path, width, height: width * 1.5, format });
      // Only the first 100 Cartazes need image files in the local browser preview.
      if (number <= 100) {
        await mkdir(dirname(join(assets, path)), { recursive: true });
        await writeFile(join(assets, path), bytes);
      }
    }
  }
  film.run(id, id, `filme-${number}`, title, id, JSON.stringify([director]), '["BR"]');
  poster.run(id, id, caption, alt);
  reproduction.run(id, id, JSON.stringify(derivatives), JSON.stringify({
    palette, color_families: families,
  }));
}
db.exec('COMMIT');
db.close();
