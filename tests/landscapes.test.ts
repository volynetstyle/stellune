import { landscapeHides } from '../src/render/landscape.ts';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { opaqueBelow } from '../tools/landscape/output.mts';
import { LANDSCAPES, landscapeFor, landscapeNamed } from '../src/app/places/landscapes.ts';

const root = new URL('../public/data/landscapes/', import.meta.url);

describe('landscape by region', () => {
  it.each([
    ['Kyiv', 50.4501, 30.5234, 'grandbarachois'],
    ['Greenwich', 51.4769, 0, 'grandbarachois'],
    ['Boston', 42.36, -71.06, 'grandbarachois'],
    ['Wellington', -41.29, 174.78, 'grandbarachois'],
    ['Teide', 28.3006, -16.5106, 'rogland'],
    ['Atacama', -24.6272, -70.4042, 'rogland'],
    ['Alice Springs', -23.7, 133.88, 'rogland'],
    ['Tucson', 32.22, -110.97, 'rogland'],
    ['Tromsø', 69.6492, 18.9553, 'snowfield'],
    ['Concordia', -75.1, 123.33, 'snowfield'],
    ['Quito', -0.1807, -78.4678, 'field'],
    ['Sydney', -33.8688, 151.2093, 'field'],
  ])('%s', (_, lat, lon, id) => expect(landscapeFor(lat, lon)).toBe(id));

  it('reads ?land= and ignores anything else', () => {
    expect(landscapeNamed('Rogland ')).toBe('rogland');
    expect(landscapeNamed('auto')).toBeUndefined();
    expect(landscapeNamed(null)).toBeUndefined();
  });
});

describe.each(LANDSCAPES)('%s files', (id) => {
  const meta = JSON.parse(readFileSync(new URL(`${id}.json`, root), 'utf8')) as {
    id: string;
    width: number;
    height: number;
    top: number;
    horizon: number[];
    opaque: number[];
    source: { title: string; author: string; license: string };
  };

  it('agree on their geometry', () => {
    expect(meta.id).toBe(id);
    expect(meta.height % 256).toBe(0);
    // Equal-angle rows down to the nadir: the band is the last `height` rows of a W × W/2 sphere.
    expect(meta.top).toBeCloseTo(90 - ((meta.width / 2 - meta.height) * 360) / meta.width, 9);
    expect(meta.width % meta.horizon.length).toBe(0);
    expect(Math.max(...meta.horizon)).toBeLessThan(meta.top);
    expect(statSync(new URL(`${id}.avif`, root)).size).toBeGreaterThan(0);
  });

  it('know below which elevation the ground covers everything', async () => {
    const { data, info } = await sharp(fileURLToPath(new URL(`${id}.avif`, root)))
      .extractChannel(3)
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(opaqueBelow(data, info.width, info.height, meta.top)).toEqual(meta.opaque);
    // Every texel that touches or lies below it.
    const bins = meta.opaque.length,
      perBin = info.width / bins,
      step = (meta.top + 90) / info.height;
    let open = 0;
    for (let y = 0; y < info.height; y++)
      for (let x = 0; x < info.width; x++)
        if (data[y * info.width + x] !== 255 && meta.top - (y + 1) * step < meta.opaque[Math.floor(x / perBin)]!)
          open++;
    expect(open).toBe(0);
  }, 30_000);

  it('say whose they are', () => {
    expect(meta.source.title && meta.source.author && meta.source.license).toBeTruthy();
    expect(['CC0', 'public domain', 'MIT']).toContain(meta.source.license);
  });
});

it('tests the horizon clockwise from north on both sides of the azimuth seam', () => {
  const l = { bins: 4, elevations: new Float32Array([0.1, -0.2, 0.3, -0.4]) };
  expect(landscapeHides(l, [0, 1, 0])).toBe(true);
  expect(landscapeHides(l, [-1e-9, 1, 0])).toBe(false);
  expect(landscapeHides(l, [1, 0, 0])).toBe(false);
  expect(landscapeHides(l, [0, -1, 0])).toBe(true);
  expect(landscapeHides(l, [0, 0, 1])).toBe(false);
});
