import type { ColorFamily } from './index.ts';
import limits from '../../../config/color.json' with { type: 'json' };

// Thresholds approved on the ten test posters (cli/MEASUREMENTS.md). Still provisional: the
// per-poster check of color families, and the hue boundaries, which were not compared.
export function classifyColorFamily(l: number, c: number, h: number): ColorFamily {
  if (l < limits.blackLightness) return 'black';
  if (c < limits.neutralChroma) return l > limits.whiteLightness ? 'white' : 'gray';
  if (h < 45 || h >= 355) return 'red';
  if (h < 85) return l < .63 ? 'brown' : 'orange';
  if (h < 110) return 'yellow';
  if (h < 190) return 'green';
  if (h < 275) return 'blue';
  return h < 325 ? 'purple' : 'pink';
}
