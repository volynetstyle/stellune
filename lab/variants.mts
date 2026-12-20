// Lab only: Ludwikowice's outline toward the Sun with other openings, as drawOutline draws it, cropped.
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { drawOutline, outline, type Outline } from '../tools/landscape/daylight.mts';
import { decodeRgbe } from '../tools/landscape/images.mts';

const image = decodeRgbe(readFileSync('.cache/sources/ludwikowice_farmland_8k.hdr'));
const base: Outline = {
  step: { luminance: 0.15, colour: 0.25 },
  edge: { luminance: 0.09, colour: 0.1 },
  floor: -1,
  openings: 0.8,
};
const variants: Record<string, Outline> = {
  now: base,
  'halo-8': { ...base, halo: 8 },
  'halo-16': { ...base, halo: 16 },
  'halo-16-open-0.6': { ...base, halo: 16, openings: 0.6 },
};
for (const [name, shape] of Object.entries(variants)) {
  const { coverage, mixed, opened } = outline(image, shape);
  console.log(`${name}: ${mixed} mixed, ${opened} opened`);
  await drawOutline(image, coverage, `out/${name}.png`);
  const { width = 0, height = 0 } = await sharp(`out/${name}.png`).metadata();
  // Toward the Sun, and the sunlit side away from it.
  for (const [part, from, span] of [
    ['south', 125, 135],
    ['north', 300, 120],
  ] as const) {
    const left = Math.round((width * from) / 360),
      wide = Math.round((width * span) / 360);
    const top = Math.round(height * 0.55),
      high = Math.round(height * 0.3);
    const slice = async (l: number, w: number) =>
      sharp(`out/${name}.png`).extract({ left: l, top, width: w, height: high }).toBuffer();
    const pieces =
      left + wide <= width
        ? [await slice(left, wide)]
        : [await slice(left, width - left), await slice(0, left + wide - width)];
    await sharp({ create: { width: wide, height: high, channels: 3, background: '#000' } })
      .composite(pieces.map((input, k) => ({ input, left: k ? width - left : 0, top: 0 })))
      .png()
      .toFile(`out/${name}-${part}.png`);
  }
}
