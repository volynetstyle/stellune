// Work kept off the main thread: the starlight that is not drawn (the Milky Way) with its mip chain (about a second on a phone), the map of
// the lunar surface with its mip chain, those of the planets as cubes, a landscape's image (an ImageBitmap made with options is finished on the thread that asks for it: ~220 ms
// for 8192 × 2816 at a phone's speed), a page of Gaia's archive and what the air of a place gives (src/physics/place.ts).
// Each request is one job; the reply carries its result or an error.
import { readArchivePage } from '../astro/archivePage.ts';
import type { Site } from '../astro/earth.ts';
import type { AtmosphereSettings } from '../physics/atmosphere.ts';
import { placePhysics } from '../physics/place.ts';
import { levelLight, milkyWayLevels } from './milkyWayMap.ts';
import { moonLevels } from './moonMap.ts';
import { planetLevels, type PlanetImage } from './planetMap.ts';

export type DecodeJob =
  | { kind: 'milky way'; image: Blob; hyg: Blob; gaia: Blob }
  | { kind: 'moon'; image: Blob }
  | { kind: 'planet'; image: Blob; shape: PlanetImage }
  | { kind: 'page of Gaia'; pages: ArrayBuffer[]; rows: number; first: bigint; known: ReadonlySet<bigint> }
  | { kind: 'bitmap'; image: Blob; options: ImageBitmapOptions }
  | { kind: 'place'; site: Site; eyeHeight: number; atmosphere: AtmosphereSettings };

async function pixels(image: Blob) {
  const bitmap = await createImageBitmap(image, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const size = { width: bitmap.width, height: bitmap.height };
  const ctx = new OffscreenCanvas(size.width, size.height).getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { data: ctx.getImageData(0, 0, size.width, size.height).data, ...size };
}

async function run(job: DecodeJob): Promise<[unknown, Transferable[]]> {
  if (job.kind === 'place') {
    const p = placePhysics(job.site, job.eyeHeight, job.atmosphere);
    return [
      p,
      [
        p.table.buffer,
        p.apparent.buffer,
        p.refraction.buffer,
        p.rays.buffer,
        p.sunlight.buffer,
        p.sight.buffer,
        p.night.rows.buffer,
        p.night.ground.buffer,
      ],
    ];
  }
  if (job.kind === 'page of Gaia') {
    const page = readArchivePage(job.pages, job.rows, job.first, job.known);
    return [page, [page.records.buffer, page.sources, page.light.buffer]];
  }
  if (job.kind === 'bitmap') {
    const bitmap = await createImageBitmap(job.image, job.options);
    return [bitmap, [bitmap]];
  }
  if (job.kind === 'milky way') {
    const { data, width, height } = await pixels(job.image);
    const mips = milkyWayLevels(data, width, height),
      light = levelLight((await pixels(job.hyg)).data, (await pixels(job.gaia)).data);
    return [{ mips, light }, [light.buffer, ...mips.map((l) => l.data.buffer)]];
  }
  if (job.kind === 'planet') {
    const { data, width, height } = await pixels(job.image);
    const planet = planetLevels(data, width, height, job.shape);
    return [planet, [planet.pattern.data.buffer, ...planet.levels.map((l) => l.data.buffer)]];
  }
  const { data, width, height } = await pixels(job.image);
  const moon = moonLevels(data, width, height);
  return [moon, [moon.map.luminance.buffer, ...moon.levels.map((l) => l.data.buffer)]];
}

self.onmessage = async (event: MessageEvent<DecodeJob>) => {
  try {
    const [result, transfer] = await run(event.data);
    self.postMessage({ result }, { transfer });
  } catch (error) {
    self.postMessage({ error: String((error as Error).message ?? error) });
  }
};
