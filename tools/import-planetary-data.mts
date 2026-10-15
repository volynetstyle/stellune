import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { sha256, writeFileEnsured } from './lib/project.ts';
import {
  decodeNumericRaster,
  physicalField,
  resizeRaster,
} from '../src/adapters/planetary/raster.ts';
import type { RasterField } from '../src/science/planetary/types.ts';

const args = process.argv.slice(2),
  recipeFile = args[0];
if (!recipeFile)
  throw new Error('Usage: pnpm planetary:import <recipe.json>. See docs/planetary-rendering.md.');
const recipe = JSON.parse(await readFile(recipeFile, 'utf8')) as {
  input: string;
  output: string;
  format: 'fits' | 'tiff' | 'raw';
  metadata: Omit<RasterField, 'width' | 'height' | 'channels' | 'values'>;
  raw?: Parameters<typeof decodeNumericRaster>[2];
  scale?: number;
  offset?: number;
  resolution?: readonly [number, number];
};
if (!recipe.input || !recipe.output || !recipe.metadata)
  throw new Error('Recipe requires input, output and explicit physical metadata.');
const file = await readFile(resolve(dirname(recipeFile), recipe.input)),
  buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
let raster = decodeNumericRaster(buffer, recipe.format, recipe.raw);
if (recipe.resolution) raster = resizeRaster(raster, ...recipe.resolution);
const field = physicalField(
  raster,
  {
    ...recipe.metadata,
    provenance: {
      ...recipe.metadata.provenance,
      sha256: sha256(file),
      assumptions: [
        ...recipe.metadata.provenance.assumptions,
        `Input SHA-256: ${sha256(file)}`,
        ...(recipe.resolution
          ? [
              `Area resampled to ${recipe.resolution.join('x')}; original data are retained externally.`,
            ]
          : []),
      ],
    },
  },
  recipe.scale,
  recipe.offset,
);
const output = resolve(dirname(recipeFile), recipe.output);
await writeFileEnsured(output, JSON.stringify([field]));
console.log(
  `Wrote ${field.semantic} [${field.unit}], ${field.width}x${field.height}x${field.channels}: ${output}`,
);
