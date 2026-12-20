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
  'open-0.6': { ...base, openings: 0.6 },
  'open-0.45': { ...base, openings: 0.45 },
  'no-edge': { ...base, edge: undefined },
};
for (const [name, shape] of Object.entries(variants)) {
  const { coverage, mixed, opened } = outline(image, shape);
  console.log(`${name}: ${mixed} mixed, ${opened} opened`);
  await drawOutline(image, coverage, `out/${name}.png`);
  const { width = 0, height = 0 } = await sharp(`out/${name}.png`).metadata();
  await sharp(`out/${name}.png`)
    .extract({
      left: Math.round((width * 125) / 360),
      top: Math.round(height * 0.55),
      width: Math.round((width * 135) / 360),
      height: Math.round(height * 0.3),
    })
    .toFile(`out/${name}-south.png`);
}
