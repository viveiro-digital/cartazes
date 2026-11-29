import { getPalette } from 'colorthief';
import { oklab, oklch } from 'culori';
import sharp from 'sharp';
import type { ColorFamily, ReproductionColor } from '@cartazes/publication';
import limits from '../../config/color.json' with { type: 'json' };

// Thresholds approved on the ten test posters (cli/MEASUREMENTS.md). Still provisional: the
// per-poster check of color families, and the hue boundaries, which were not compared.
function family(l: number, c: number, h: number): ColorFamily {
  if (l < limits.blackLightness) return 'black';
  if (c < limits.neutralChroma) return l > limits.whiteLightness ? 'white' : 'gray';
  if (h < 45 || h >= 355) return 'red';
  if (h < 85) return l < .63 ? 'brown' : 'orange';
  if (h < 110) return 'yellow';
  if (h < 190) return 'green';
  if (h < 275) return 'blue';
  return h < 325 ? 'purple' : 'pink';
}

const round = (value: number) => Math.round(value * 1e6) / 1e6;

/** Returns an empty palette when no swatch covers the sample; the caller rejects it. */
export async function measureColor(sample: Buffer) {
  const swatches = await getPalette(sample, { colorCount: 6, quality: 1, ignoreWhite: false }) ?? [];
  const palette = swatches.map(swatch => {
    const hex = swatch.hex();
    const { l, a, b } = oklab(hex)!;
    // Floating-point error puts pure white slightly above L = 1, outside the editor contract.
    const oklabValue = [Math.min(1, Math.max(0, l)), a, b].map(round) as [number, number, number];
    return { hex, proportion: swatch.proportion, oklab: oklabValue };
  }).filter(swatch => swatch.proportion > 0).sort((a, b) => b.proportion - a.proportion);
  const effective = palette.filter(swatch => swatch.proportion >= limits.minimumProportion);
  const hues = effective.map(swatch => oklch(swatch.hex)!);
  const color_families = [...new Set(hues.map(({ l, c, h }) => family(l, c, h ?? 0)))];
  const chromaticFamilies = color_families.filter(value => !['black', 'white', 'gray'].includes(value));
  const hue_order = hues.find(({ c }) => c >= limits.neutralChroma)?.h ?? null;

  const pixels = await sharp(sample).removeAlpha().toColourspace('srgb').raw().toBuffer();
  const count = pixels.length / 3;
  let red = 0, green = 0, blue = 0;
  let lightness = 0, squaredLightness = 0, chroma = 0, warmth = 0;
  for (let i = 0; i < pixels.length; i += 3) {
    const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
    red += r;
    green += g;
    blue += b;
    const lab = oklab({ mode: 'rgb', r: r / 255, g: g / 255, b: b / 255 })!;
    lightness += lab.l;
    squaredLightness += lab.l ** 2;
    chroma += Math.hypot(lab.a, lab.b);
    // Project chroma onto a provisional warm (orange) to cool (blue) axis.
    warmth += .5 * lab.a + .866 * lab.b;
  }
  const meanL = lightness / count;
  const deviation = Math.sqrt(Math.max(0, squaredLightness / count - meanL ** 2));
  const meanC = chroma / count;
  const meanWarmth = warmth / count;
  const color: ReproductionColor = {
    palette, color_families, hue_order,
    color_count: effective.length >= 4 ? '4+' : Math.max(1, effective.length) as 1 | 2 | 3,
    chromatic_mode: chromaticFamilies.length === 0 ? 'black_and_white'
      : chromaticFamilies.length === 1 ? 'monochromatic'
      : chromaticFamilies.length === 2 ? 'duotone' : 'polychromatic',
    temperature: meanWarmth > .025 ? 'warm' : meanWarmth < -.025 ? 'cool' : 'neutral',
    lightness: meanL < .4 ? 'dark' : meanL > .72 ? 'light' : 'medium',
    contrast: deviation < .1 ? 'low' : deviation > .24 ? 'high' : 'medium',
    saturation: meanC < .035 ? 'desaturated' : meanC > .14 ? 'saturated' : 'moderate',
  };
  return { color, background: { r: red / count, g: green / count, b: blue / count } };
}
