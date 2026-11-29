import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { colorScore, toOKLab } from '../../site/src/lib/gallery-search.ts';

const measurements = readFileSync(new URL('../../cli/MEASUREMENTS.md', import.meta.url), 'utf8');
const posters = measurements.split('\n')
  .filter(line => line.startsWith('| ') && line.includes('| Color Thief 3.5.0 |'))
  .map(line => {
    const [, title, , palette] = line.split('|');
    return {
      title: title.trim(),
      palette: Array.from(palette.matchAll(/`(#[\da-f]{6})` (\d+,\d+)%/gi), ([, hex, percent]) => [
        ...toOKLab(hex), Number(percent.replace(',', '.')) / 100,
      ]),
    };
  });
assert.equal(posters.length, 10);

const samples = [
  ['Vermelho', '#dc382b'], ['Amarelo', '#d9b652'], ['Azul', '#329ebc'],
  ['Verde', '#536f33'], ['Preto', '#222222'], ['Branco', '#ffffff'], ['Tom de pele', '#d09c75'],
];
console.log('| Cor de teste | 0,06 | 0,08 | 0,10 |\n| --- | --- | --- | --- |');
for (const [label, hex] of samples) {
  const target = toOKLab(hex);
  const cells = [0.06, 0.08, 0.10].map(cutoff => posters
    .map(({ title, palette }) => ({ title, score: colorScore(palette, target, cutoff) }))
    .filter(({ score }) => score > 0).sort((a, b) => b.score - a.score)
    .map(({ title }) => title).join('<br>') || '—');
  console.log(`| ${label} \`${hex}\` | ${cells.join(' | ')} |`);
}
