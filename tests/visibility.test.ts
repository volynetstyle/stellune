import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { cross, DEG, dot, unit, type Mat3, type Vec3 } from '../src/astro/vec.ts';
import {
  capBounds,
  centrePixelAngle,
  joinBounds,
  projection,
  projectionK,
  unproject,
  viewBasis,
} from '../src/render/projection.ts';
import { spriteMargin } from '../src/render/points.ts';
import { behindGround, SKY_SIZE, SkyCoverage, TILE_COUNT, visibleTiles } from '../src/render/sky.ts';
import { StarSurvey, TileOrder, type SurveyManifest } from '../src/astro/survey.ts';
import { LEVEL_CONES, POOL, StarTiles } from '../src/render/starTiles.ts';
import { verified } from '../src/asset.ts';
import { readAsset } from './helpers.ts';

describe('sky tile coverage', () => {
  it('contains every bilinear tap including the seam, poles and point margin', () => {
    const tiles = new Uint32Array(TILE_COUNT);
    const [w, h] = SKY_SIZE;
    for (const [width, height] of [
      [390, 844],
      [1920, 1080],
      [844, 390],
    ] as const) {
      for (const degrees of [0.2, 10, 60, 75, 120, 150]) {
        for (const elevation of [-90, -5, 0, 40, 90]) {
          const view = { fov: degrees * DEG, azimuth: 359 * DEG, elevation: elevation * DEG };
          const pixelAngle = centrePixelAngle(view.fov, height);
          const margin = spriteMargin(width, height, pixelAngle, 2, 0.0002);
          const n = visibleTiles(
            {
              ...viewBasis(view),
              width,
              height,
              k: projectionK(view.fov),
              pixelAngle,
              margin,
            },
            tiles,
          );
          const visible = new Set(tiles.subarray(0, n));
          if (degrees <= 10 && !elevation) expect(n).toBeLessThan(TILE_COUNT / 10);
          for (let i = 0; i <= 32; i++)
            for (let j = 0; j <= 20; j++) {
              const d = unproject(
                (i / 32) * (width + 2 * margin) - margin,
                (j / 20) * (height + 2 * margin) - margin,
                view,
                width,
                height,
              );
              const x = Math.floor((Math.atan2(d[0], d[1]) * w) / (2 * Math.PI) - 0.5);
              const s = Math.sign(d[2]) * Math.sqrt((Math.asin(Math.min(1, Math.abs(d[2]))) * 2) / Math.PI);
              const y = Math.floor(((1 - s) * h) / 2 - 0.5);
              for (const u of [x, x + 1])
                for (const v of [y, y + 1]) {
                  const tile =
                    Math.floor(((u + w) % w) / 8) + (w / 8) * Math.floor(Math.max(0, Math.min(h - 1, v)) / 8);
                  if (!visible.has(tile)) throw new Error(`Missing tile ${tile} for ${degrees}° at ${elevation}°`);
                }
            }
        }
      }
    }
  });

  describe('behind the ground', () => {
    const bins = 512,
      opaque = new Float32Array(bins),
      north = -0.01,
      top = 20 * DEG,
      texture = { height: 2560 };
    const [w, h] = SKY_SIZE,
      ground = { opaque, north, top, texture };
    /** The row of the map that points.wgsl reads for an elevation, and the first of the two that scene.wgsl mixes. */
    const rowAt = (e: number) => ((1 - Math.sign(e) * Math.sqrt((2 * Math.abs(e)) / Math.PI)) * h) / 2;

    it('is no tile that a star above the horizon can stand before', () => {
      opaque.fill(top);
      for (const horizon of [0.001, 0, -0.0005, -0.01, -0.04]) {
        let hidden = 0;
        for (let id = 0; id < TILE_COUNT; id++)
          if (behindGround(id, ground, 1e-3, Math.sin(horizon))) {
            hidden++;
            expect(8 * Math.floor(id / 64)).toBeGreaterThan(Math.floor(rowAt(horizon)));
          }
        expect(hidden).toBeGreaterThan(TILE_COUNT / 4);
      }
    });

    it('is no tile that a pixel reads which the sampler gives anything of an opening', () => {
      let random = 1;
      const next = () => (random = (random * 16807) % 2147483647) / 2147483647;
      const hidden = new Uint8Array(TILE_COUNT),
        texel = (top + Math.PI / 2) / texture.height;
      for (let trial = 0; trial < 60; trial++) {
        // One opening, anywhere under the horizon, in ground that is whole elsewhere.
        const bin = Math.floor(next() * bins),
          at = -Math.asin(next() * 0.99) - 0.02,
          pixel = 10 ** (-4.5 + 2.5 * next());
        opaque.fill(top);
        opaque[bin] = at;
        for (let id = 0; id < TILE_COUNT; id++) hidden[id] = behindGround(id, ground, pixel, 0) ? 1 : 0;
        expect(hidden.some((v) => v)).toBe(true);
        for (let k = 0; k < 400; k++) {
          // A pixel whose footprint (half of its longer side, and 1.5 texels of a level twice as coarse) holds the opening.
          const e = Math.max(-Math.PI / 2, Math.min(-1e-3, at + (2 * next() - 1) * 8 * pixel));
          const side = pixel / Math.max(Math.cos(e), 1e-6),
            reach = 0.5 * side + 1.5 * Math.max(texel, 2 * side);
          const azimuth = north + ((bin + next()) / bins) * 2 * Math.PI + (2 * next() - 1) * Math.min(Math.PI, reach);
          if (e + reach < at) continue;
          const x = Math.floor((azimuth / (2 * Math.PI)) * w - 0.5),
            y = Math.floor(rowAt(e) - 0.5);
          for (const u of [x, x + 1])
            for (const v of [y, y + 1]) {
              const tile = Math.floor((((u % w) + w) % w) / 8) + 64 * Math.floor(Math.max(0, Math.min(h - 1, v)) / 8);
              if (hidden[tile])
                throw new Error(
                  `Tile ${tile} is read ${((e - at) / DEG).toFixed(3)}° from an opening at ${(at / DEG).toFixed(1)}°, pixel ${pixel}`,
                );
            }
        }
      }
    });

    it('is nothing where nothing is known of the ground', () => {
      const none = { ...ground, opaque: new Float32Array(0) };
      for (let id = 0; id < TILE_COUNT; id++) expect(behindGround(id, none, 1e-3, 0)).toBe(false);
    });
  });

  it('bounds every pixel that a cap reaches, and drops caps well outside the image', () => {
    const out = new Int32Array(4);
    for (const [width, height] of [
      [390, 844],
      [1920, 1080],
    ] as const)
      for (const degrees of [0.05, 10, 60, 90, 120, 180]) {
        const view = { fov: degrees * DEG, azimuth: 359 * DEG, elevation: 40 * DEG };
        const camera = { ...projection(view, width, height), pixelAngle: centrePixelAngle(view.fov, height) };
        for (const radius of [0.0001, 0.005, 0.3])
          for (let i = 0; i <= 16; i++)
            for (let j = 0; j <= 16; j++) {
              // A cap centred its whole radius away from a pixel, in eight directions, still touches it.
              const px = (i / 16) * width,
                py = (j / 16) * height,
                d = unproject(px, py, view, width, height);
              const a = unit(cross(d, Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])),
                b = cross(d, a);
              for (let k = 0; k < 8; k++) {
                const s = Math.sin(0.999 * radius),
                  c = Math.cos(0.999 * radius),
                  u = Math.cos((k * Math.PI) / 4),
                  v = Math.sin((k * Math.PI) / 4);
                const centre = d.map((x, n) => c * x + s * (u * a[n]! + v * b[n]!)) as Vec3;
                const seen = capBounds(out, 0, camera, centre, radius),
                  [x, y, w, h] = out as unknown as [number, number, number, number];
                if (
                  !seen ||
                  px < x ||
                  px > x + w ||
                  py < y ||
                  py > y + h ||
                  x < 0 ||
                  y < 0 ||
                  x + w > width ||
                  y + h > height
                )
                  throw new Error(`Lost ${px}, ${py} of a cap of ${radius} in ${degrees}°: ${seen} ${out}`);
              }
            }
        expect(capBounds(out, 0, camera, camera.forward.map((x) => -x) as Vec3, 0.005)).toBe(false);
      }
    const view = { fov: 60 * DEG, azimuth: 0, elevation: 0 };
    const tall = { ...projection(view, 390, 844), pixelAngle: centrePixelAngle(60 * DEG, 844) };
    // 25° beside the axis of a narrow picture whose corner is 33° away.
    expect(capBounds(out, 0, tall, [Math.sin(25 * DEG), Math.cos(25 * DEG), 0], 0.005)).toBe(false);
    // In the middle the square is the cap's own, with a pixel around it.
    expect(capBounds(out, 0, tall, [0, 1, 0], 0.01)).toBe(true);
    expect(out[2]!).toBeLessThanOrEqual(2 * Math.ceil(0.01 / tall.pixelAngle) + 4);
    // Every direction more than its radius outside a narrow view is dropped, also next to the edge of the projection.
    const narrow = { ...projection({ ...view, fov: 8 * DEG }, 390, 844), pixelAngle: centrePixelAngle(8 * DEG, 844) };
    for (let degrees = 6; degrees <= 180; degrees += 0.25)
      expect(capBounds(out, 0, narrow, [Math.sin(degrees * DEG), Math.cos(degrees * DEG), 0], 0.02)).toBe(false);
  });

  it('joins rectangles only where that draws no more pixels, loses none, and puts the largest first', () => {
    let seed = 1;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const area = (b: Int32Array, i: number) => b[4 * i + 2]! * b[4 * i + 3]!;
    for (let run = 0; run < 500; run++) {
      const n = random(9),
        bounds = new Int32Array(32);
      for (let i = 0; i < n; i++) bounds.set([random(60), random(60), 1 + random(40), 1 + random(40)], 4 * i);
      const before = bounds.slice();
      const left = joinBounds(bounds, n);
      let old = 0,
        now = 0;
      for (let i = 0; i < n; i++) {
        old += area(before, i);
        const [x, y, w, h] = before.subarray(4 * i) as unknown as [number, number, number, number];
        const held = Array.from({ length: left }, (_, j) => bounds.subarray(4 * j)).some(
          (b) => x >= b[0]! && y >= b[1]! && x + w <= b[0]! + b[2]! && y + h <= b[1]! + b[3]!,
        );
        expect(held).toBe(true);
      }
      for (let j = 0; j < left; j++) {
        now += area(bounds, j);
        expect(area(bounds, j)).toBeLessThanOrEqual(area(bounds, 0));
      }
      expect(now).toBeLessThanOrEqual(old);
    }
  });

  it('fills new directions once per instant and keeps the same hemisphere meter when panning', () => {
    const cache = new SkyCoverage();
    const tiles = new Uint32Array([10, 18, 20, 25]);
    expect(cache.collect(tiles, 4, 2)).toBe(2 + 32);
    expect(cache.collect(tiles, 4)).toBe(2);
    expect(cache.collect(tiles, 4)).toBe(0);
    tiles[0] = 40;
    expect(cache.collect(tiles, 4)).toBe(1);
    expect(cache.work[0]).toBe(40);
    cache.reset();
    expect(cache.collect(tiles, 4)).toBe(4 + 32);
  });
});

it('star groups cover every visible star of the drawn levels exactly once, even after a small cached rotation', async () => {
  const sky = (path: string) => {
    const b = readFileSync(new URL('../public/data/sky/' + path, import.meta.url));
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  };
  const survey = new StarSurvey(
    JSON.parse(new TextDecoder().decode(sky('stars.json'))) as SurveyManifest,
    readAsset,
    Infinity,
  );
  await Promise.all(survey.tiles.map((t) => survey.fetch(t)));
  (globalThis as { GPUBufferUsage?: unknown }).GPUBufferUsage ??= { STORAGE: 0x80, COPY_DST: 0x8 };
  const device = { createBuffer: () => ({}), queue: { writeBuffer: () => {} } } as unknown as GPUDevice;
  const tiles = new StarTiles(device, survey);
  const identity: Mat3 = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (const cone of [0.02, 0.15, 0.4, 1.9, Math.PI]) {
    expect(tiles.select(identity, [0, 1, 0], cone, -0.02)).toBe(true);
    const look: Vec3 = [Math.sin(0.009), Math.cos(0.009), 0];
    expect(tiles.select(identity, look, cone, -0.02)).toBe(false);
    expect(tiles.pending).toBe(0);
    // Pool slots dispatched, and the star each drawn slot holds.
    const dispatched = new Uint8Array(POOL);
    for (const group of tiles.groups.subarray(0, tiles.count))
      for (let i = 0; i < group >>> 24; i++) dispatched[(group & 0xffffff) + i]!++;
    const drawn = new Uint8Array(survey.count);
    let lanes = 0;
    tiles.visit((_, __, id) => {
      drawn[id]!++;
      lanes++;
    });
    expect(dispatched.reduce((n, x) => n + x, 0)).toBe(lanes);
    expect(dispatched.every((x) => x <= 1)).toBe(true);
    if (cone < 1) expect(tiles.count).toBeLessThan(tiles.groups.length / 4);
    survey.levels.forEach((level, k) => {
      const active = cone <= LEVEL_CONES[k]!;
      for (const tile of level.tiles)
        for (let row = 0; row < survey.size[tile]!; row++) {
          const id = survey.first[tile]! + row,
            r = survey.records[tile]!,
            d: Vec3 = [r[row * 9]!, r[row * 9 + 1]!, r[row * 9 + 2]!];
          const visible = active && d[2] >= -0.02 && dot(d, look) >= Math.cos(cone);
          if (visible && r[row * 9 + 7]! < tiles.brightest) throw new Error(`Unsafe radiance bound for star ${id}`);
          if (drawn[id]! > 1 || (visible && !drawn[id]))
            throw new Error(`Bad coverage of star ${id} in ${cone} rad cone`);
          if (!active && drawn[id]) throw new Error(`Star ${id} of a level not drawn at ${cone} rad`);
        }
    });
  }
});

it('keeps tile recency through retouches, removal while walking, and reuse of tile zero', () => {
  const order = new TileOrder(8);
  const reference = new Set<number>();
  for (let i = 0; i < 150; i++) {
    const tile = (i * 13 + (i >> 1)) % 8;
    order.touch(tile);
    reference.delete(tile);
    reference.add(tile);
    expect([...order]).toEqual([...reference]);
    if (i % 11 === 0) {
      for (const t of order) if (t % 2 === 0) order.remove(t);
      for (const t of reference) if (t % 2 === 0) reference.delete(t);
      expect([...order]).toEqual([...reference]);
    }
  }
});

describe('tile requests across changes of view', () => {
  const identity: Mat3 = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  function pool(load: (path: string, signal?: AbortSignal) => Promise<ArrayBuffer>) {
    (globalThis as { GPUBufferUsage?: unknown }).GPUBufferUsage ??= { STORAGE: 0x80, COPY_DST: 0x8 };
    const sum = createHash('sha256').update(new Uint8Array(36)).digest('hex').slice(0, 16);
    const survey = new StarSurvey(
      {
        count: 1,
        source: 'fixture',
        levels: [{ order: 0, minV: 0, maxV: 1, count: 1, tiles: [[0, 0, 1, 0.01, sum, '']] }],
      },
      verified(load),
    );
    const device = { createBuffer: () => ({}), queue: { writeBuffer: () => {} } } as unknown as GPUDevice;
    const tiles = new StarTiles(device, survey);
    const select = (visible: boolean) => tiles.select(identity, visible ? survey.centre[0]! : [0, 0, -1], 0.1, -1);
    return { tiles, select, survey };
  }

  it('keeps a new request cancellable when an earlier request for tile zero settles late', async () => {
    const signals: AbortSignal[] = [];
    const { select } = pool((_, signal) => new Promise(() => signals.push(signal!)));
    select(true);
    select(false);
    select(true);
    await Promise.resolve();
    select(false);
    expect(signals.map((s) => s.aborted)).toEqual([true, true]);
  });

  it('retries a failed tile on a stationary view after the backoff', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(10);
    try {
      let attempts = 0;
      const { select, tiles, survey } = pool(async () => {
        if (++attempts === 1) throw Error('offline');
        return new ArrayBuffer(36);
      });
      select(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      select(true);
      expect(attempts).toBe(1);
      now.mockReturnValue(30011);
      expect(select(true)).toBe(true);
      await vi.waitFor(() => expect(survey.records[0]).toBeDefined());
      select(true);
      expect(attempts).toBe(2);
      expect(tiles.pending).toBe(0);
      expect(tiles.count).toBe(1);
      expect(survey.pins[0]).toBe(1);
    } finally {
      now.mockRestore();
    }
  });

  it('tells of a tile that the view had to do without, once, and holds it back while told to', async () => {
    const { select, tiles, survey } = pool(async () => new ArrayBuffer(36));
    tiles.hold = true;
    // The first view is chosen all the same.
    expect(select(true)).toBe(true);
    expect([tiles.count, tiles.arrived]).toEqual([0, false]);
    await vi.waitFor(() => expect(survey.records[0]).toBeDefined());
    expect(select(true)).toBe(false);
    expect([tiles.count, tiles.arrived]).toEqual([0, false]);
    tiles.hold = false;
    expect(select(true)).toBe(true);
    expect([tiles.count, tiles.arrived]).toEqual([1, true]);
    expect(select(true)).toBe(false);
    expect(tiles.arrived).toBe(false);
    // It is there when the view comes back to it.
    select(false);
    expect(select(true)).toBe(true);
    expect([tiles.count, tiles.arrived]).toEqual([1, false]);
  });

  it('has nothing to tell of a tile that came while the view was elsewhere', async () => {
    const asked: ((bytes: ArrayBuffer) => void)[] = [];
    const { select, tiles, survey } = pool(() => new Promise((resolve) => asked.push(resolve)));
    select(true);
    // Somebody else has asked for it as well: a label, a search.
    void survey.fetch(0);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    select(false);
    asked[0]!(new ArrayBuffer(36));
    await vi.waitFor(() => expect(survey.records[0]).toBeDefined());
    select(false);
    expect(select(true)).toBe(true);
    expect([tiles.count, tiles.arrived]).toEqual([1, false]);
  });
});
