import { modeOklab, modeOklch, modeRgb, useMode } from 'culori/fn';
import { classifyColorFamily } from '@cartazes/publication/color';

useMode(modeRgb);
export const oklab = useMode(modeOklab);
const oklch = useMode(modeOklch);

export function hexColorFamily(hex: string) {
  const color = oklch(hex);
  return color && classifyColorFamily(color.l, color.c, color.h ?? 0);
}
