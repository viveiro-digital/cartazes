// Gera Cartazes sintéticos para a homologação: um JPEG com EXIF e GPS falsos,
// um PNG para o cadastro por link e Cartazes de preenchimento para paginar a galeria.
// Uso: node scripts/homologacao/fixtures.mjs <diretório de saída> [quantidade de preenchimento]
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const require = createRequire(new URL('../../cli/package.json', import.meta.url));
const sharp = require('sharp');
const [out, fillers = '12'] = process.argv.slice(2);
if (!out) throw new Error('Uso: fixtures.mjs <saída> [quantidade]');
await mkdir(out, { recursive: true });

function poster(width, height, background, shapes) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="${background}"/>${shapes}</svg>`;
  return sharp(Buffer.from(svg));
}

// Coordenadas fictícias no Atlântico: o teste só confere que não saem nos Derivados.
await poster(1200, 1800, '#1d3557', `<circle cx="600" cy="700" r="380" fill="#e76f51"/>
  <rect x="120" y="1300" width="960" height="180" fill="#f1faee"/>`)
  .withExif({
    IFD0: { Artist: 'Homologacao sintetica', Copyright: 'Fixture sintetica', ImageDescription: 'Cartaz sintetico com GPS' },
    IFD3: { GPSLatitudeRef: 'S', GPSLatitude: '10/1 30/1 0/1', GPSLongitudeRef: 'W', GPSLongitude: '20/1 15/1 0/1' },
  })
  .jpeg({ quality: 90 }).toFile(join(out, 'upload-exif-gps.jpg'));

await poster(1000, 1500, '#264653', `<polygon points="500,150 900,1350 100,1350" fill="#e9c46a"/>`)
  .png().toFile(join(out, 'link.png'));

const colors = ['#ef476f', '#ffd166', '#06d6a0', '#118ab2', '#073b4c', '#8338ec', '#3a86ff', '#fb5607',
  '#ff006e', '#2a9d8f', '#e63946', '#a8dadc', '#6d597a', '#b56576', '#355070', '#eaac8b'];
for (let index = 0; index < Number(fillers); index++) {
  const color = colors[index % colors.length];
  await poster(900, 1350, '#f8f9fa', `<rect x="90" y="90" width="720" height="900" fill="${color}"/>
    <rect x="90" y="1080" width="${200 + index * 30}" height="120" fill="#212529"/>`)
    .jpeg({ quality: 85 }).toFile(join(out, `preenchimento-${String(index + 1).padStart(2, '0')}.jpg`));
}
await writeFile(join(out, 'LEIA.txt'), 'Imagens sintéticas geradas por scripts/homologacao/fixtures.mjs.\n');
console.log(`Fixtures em ${out}: upload-exif-gps.jpg, link.png e ${fillers} de preenchimento.`);
