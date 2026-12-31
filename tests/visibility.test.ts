import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { angle, cross, DEG, dot, unit, type Mat3, type Vec3 } from '../src/astro/vec.ts';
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
import { StarSurvey, TileOrder } from '../src/astro/survey.ts';
import { Course } from '../src/render/course.ts';
import { EMERGE, LEVEL_CONES, PATIENT, POOL, SHARES, StarTiles, type Ahead } from '../src/render/starTiles.ts';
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
  const survey = await StarSurvey.open(readAsset, Infinity);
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
      for (let i = 0; i < group >>> 24; i++) dispatched[(group & 0x3ffff) + i]!++;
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
      [
        {
          catalogue: 'gaia',
          count: 1,
          source: 'fixture',
          license: '',
          levels: [{ order: 0, minV: 0, maxV: 1, count: 1, tiles: [[0, 0, 1, 0.01, sum, '']] }],
        },
      ],
      verified(load),
    );
    const device = { createBuffer: () => ({}), queue: { writeBuffer: () => {} } } as unknown as GPUDevice;
    const tiles = new StarTiles(device, survey);
    const select = (visible: boolean) =>
      tiles.select(identity, visible ? survey.centre[0]! : [0, 0, -1], 0.1, -1, undefined, undefined, undefined, 0.05);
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

  it('lets a tile come out by and by that the view had to do without, and one that was here with it', async () => {
    const { select, tiles, survey } = pool(async () => new ArrayBuffer(36));
    tiles.smooth = true;
    expect(select(true)).toBe(true);
    expect([tiles.count, tiles.easing, tiles.pending]).toEqual([0, false, 1]);
    await vi.waitFor(() => expect(survey.records[0]).toBeDefined());
    const shares: number[] = [];
    do {
      expect(select(true)).toBe(true);
      const [share] = tiles.drawnShare;
      // What the points have is what the sky behind them lacks.
      expect(share).toBeCloseTo(tiles.count ? ((tiles.groups[0]! >>> 18) & 63) / SHARES : 0, 12);
      shares.push(share!);
    } while (tiles.easing);
    expect(Math.abs(shares.length - EMERGE / 0.05)).toBeLessThan(1.5);
    expect(shares).toEqual([...shares].sort((a, b) => a - b));
    expect([shares[0]! < 0.02, shares.at(-1)]).toEqual([true, 1]);
    expect(select(true)).toBe(false);
  });
});

describe('a sky that opens', () => {
  const identity: Mat3 = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    look: Vec3 = [0, 1, 0],
    [, , , third, fourth] = LEVEL_CONES as [number, number, number, number, number];
  async function sky(load = true) {
    (globalThis as { GPUBufferUsage?: unknown }).GPUBufferUsage ??= { STORAGE: 0x80, COPY_DST: 0x8 };
    const survey = await StarSurvey.open(readAsset, Infinity);
    if (load) await Promise.all(survey.tiles.map((t) => survey.fetch(t)));
    const device = { createBuffer: () => ({}), queue: { writeBuffer: () => {} } } as unknown as GPUDevice,
      tiles = new StarTiles(device, survey);
    tiles.smooth = true;
    /** Frames of a twentieth of a second. */
    const frames = (cone: number, n: number, ahead?: Ahead) =>
      Array.from({ length: n }, () => {
        tiles.select(identity, look, cone, -1, undefined, undefined, ahead, 0.05);
        return [...tiles.drawnShare];
      });
    return { survey, tiles, frames };
  }

  it('hands the light of a level to its stars and takes it back, a little in every frame', async () => {
    const { tiles, frames } = await sky();
    frames(1.02 * third, 20);
    expect([tiles.easing, tiles.drawnShare[3]]).toEqual([false, 0]);
    const inward = frames(0.98 * third, 20).map((share) => share[3]!);
    expect(inward.at(-1)).toBe(1);
    const outward = frames(1.02 * third, 20).map((share) => share[3]!);
    expect([outward.at(-1), tiles.easing]).toEqual([0, false]);
    for (const [from, way] of [
      [0, inward],
      [1, outward],
    ] as const)
      way.forEach((share, i) => expect(Math.abs(share - (way[i - 1] ?? from))).toBeLessThan(0.13));
    // Half way in the view turns back: it goes on from there.
    const half = frames(0.98 * third, 7).at(-1)![3]!;
    expect(half).toBeGreaterThan(0.3);
    expect(Math.abs(frames(1.02 * third, 1)[0]![3]! - half)).toBeLessThan(0.13);
    // The brighter levels have been there all the while.
    expect([...tiles.drawnShare.slice(0, 3)]).toEqual([1, 1, 1]);
  });

  it('has given back the light of a level when the view grows too wide for it', async () => {
    const { frames } = await sky(),
      cone = 0.9 * third,
      ahead = (opens: number): Ahead => ({ forward: look, cone: opens * cone, opens });
    expect(frames(cone, 20).at(-1)).toEqual([1, 1, 1, 1, 0, 0]);
    expect(frames(1.01 * cone, 1, ahead(1.05))[0]![3]).toBe(1);
    expect(frames(1.02 * cone, 20, ahead(1.2)).at(-1)).toEqual([1, 1, 1, 0, 0, 0]);
    // It stops short of that, and the level comes again.
    expect(frames(1.02 * cone, 20).at(-1)).toEqual([1, 1, 1, 1, 0, 0]);
    // The brighter ones have no such end.
    expect(frames(2, 20, { forward: look, cone: 3, opens: 4 }).at(-1)).toEqual([1, 1, 1, 0, 0, 0]);
  });

  it('waits with a level until nothing of it is missing, and shows no tile by itself', async () => {
    const { survey, tiles, frames } = await sky(false),
      cone = 0.98 * fourth;
    frames(cone, 1);
    await vi.waitFor(() => {
      frames(cone, 1);
      expect(tiles.pending).toBe(0);
    }, 10_000);
    const shows = () => tiles.drawnShare[4],
      last = survey.levels[4]!.tiles.findLast((tile) => survey.records[tile])!,
      records = survey.records[last];
    frames(1.5 * fourth, 20);
    // All are here but one, which was let go meanwhile.
    expect(shows()).toBe(0);
    survey.records[last] = undefined;
    vi.spyOn(survey, 'fetch').mockReturnValue(new Promise(() => {}));
    frames(cone, 20);
    expect([shows(), tiles.pending]).toEqual([0, 1]);
    // It does not wait for ever.
    const later = performance.now() + PATIENT,
      clock = vi.spyOn(performance, 'now').mockReturnValue(later);
    const without = frames(cone, 20).at(-1)![4]!;
    clock.mockRestore();
    expect([without > 0.5, without < 1]).toEqual([true, true]);
    // The last one comes out by itself then.
    survey.records[last] = records;
    survey.revision++;
    const after = frames(cone, 20).map((share) => share[4]!);
    expect([after[0]! - without < 0.02, after.at(-1), tiles.pending]).toEqual([true, 1, 0]);
  });

  it('asks for what the view will need before it is there', async () => {
    const { survey, tiles, frames } = await sky(false);
    const asked = vi.spyOn(survey, 'fetch'),
      cone = 1.5 * fourth;
    frames(cone, 1);
    await vi.waitFor(() => {
      frames(cone, 1);
      expect(tiles.pending).toBe(0);
    }, 10_000);
    frames(cone, 20);
    const faint = () => asked.mock.calls.filter(([tile]) => survey.level[tile] === 4).length;
    expect(faint()).toBe(0);
    // The view closes in.
    frames(0.99 * cone, 1, { forward: look, cone: 0.3 * cone, opens: 1 });
    expect(faint()).toBeGreaterThan(0);
    // Nobody waits for it: the picture is complete.
    expect([tiles.pending, tiles.drawnShare[3], tiles.drawnShare[4]]).toEqual([0, 1, 0]);
  });

  it('knows where a view goes that closes in on a place beside its middle', () => {
    const course = new Course(),
      star = unit([0.1, 1, 0.05]),
      rate = -1.5;
    let field = 0.3,
      forward: Vec3 = [0, 1, 0];
    const step = (dt: number) => {
      const f = Math.exp(rate * dt);
      field *= f;
      forward = unit([0, 1, 2].map((i) => star[i]! + (forward[i]! - star[i]!) * f) as Vec3);
    };
    expect(course.update(forward, field, 1 / 60)).toBe(false);
    for (let i = 0; i < 40; i++) {
      step(1 / 60);
      course.update(forward, field, 1 / 60);
    }
    const { zoom } = course,
      there = [...course.forward] as Vec3,
      then = field * zoom;
    expect(zoom).toBeLessThan(0.3);
    expect(course.closes).toBe(true);
    expect(angle(course.goal, star)).toBeLessThan(0.01 * field);
    while (field > then) step(1 / 600);
    expect(angle(there, forward)).toBeLessThan(0.05 * field);
    expect(course.opens(1)).toBe(1);
    // It stops, and then it leaps.
    let moves = true;
    for (let i = 0; i < 60; i++) moves = course.update(forward, field, 1 / 60);
    expect([moves, course.leapt]).toEqual([false, false]);
    // One that turns closes in on nothing.
    for (let i = 0; i < 20; i++) course.update((forward = unit([forward[0] + 0.01, forward[1], 0])), field, 1 / 60);
    expect(course.closes).toBe(false);
    expect([course.update([0, 0, 1], field, 1 / 60), course.leapt]).toEqual([false, true]);
    // One notch of the wheel is no long way out.
    const open = (rate: number, frames: number) => {
      let most = 1;
      for (let i = 0; i < frames; i++) {
        course.update([0, 0, 1], (field *= Math.exp(rate / 60)), 1 / 60);
        most = Math.max(most, course.opens(0.7));
      }
      return most;
    };
    expect(open(1.5, 6)).toBeLessThan(1.17);
    open(0, 60);
    expect(course.opens(0.7)).toBe(1);
    // It opens on and on.
    open(0.5, 240);
    expect(course.opens(2)).toBeCloseTo(Math.E, 1);
    expect(course.zoom).toBeCloseTo(Math.exp(0.5 * 1.2), 1);
  });
});
