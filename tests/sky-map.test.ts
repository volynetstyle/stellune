import { beforeAll, expect, it } from 'vitest';
import { observeSky } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { angle, type Vec3 } from '../src/astro/vec.ts';
import { centrePixelAngle, projection } from '../src/render/projection.ts';
import { ahead, skyBands, SkyMap, TILE_COUNT, visibleTiles } from '../src/render/sky.ts';
import type { Pipelines } from '../src/render/pipelines.ts';
import { createLighting, updateLighting } from '../src/render/state.ts';
import { loadEphemeris } from './helpers.ts';

const site = { latitude: 50.4501, longitude: 30.5234, height: 179 };
const sunset = Date.UTC(2026, 7, 28, 16, 0);
const ephemeris = loadEphemeris();
beforeAll(async () => {
  await ephemeris.prepare(instant(sunset).tdbSec);
  const gpu = globalThis as Record<string, unknown>;
  for (const usage of ['GPUTextureUsage', 'GPUBufferUsage']) gpu[usage] ??= {};
  gpu.GPUBuffer ??= class {};
});

/** The sky map on a device that only counts the groups of 8 × 8 texels it is asked for. */
function skyMap() {
  let groups = 0;
  const pass = {
    setPipeline() {},
    setBindGroup() {},
    end() {},
    dispatchWorkgroups: (n: number) => {
      groups += n;
    },
  };
  const encoder = { beginComputePass: () => pass } as unknown as GPUCommandEncoder;
  const device = {
    createTexture: () => ({ createView: () => ({}) }),
    createBuffer: () => ({}),
    createBindGroup: () => ({}),
    queue: { writeBuffer() {} },
  } as unknown as GPUDevice;
  const map = new SkyMap(device, { skyMap: { label: 'sky map' } } as unknown as Pipelines);
  const view = { fov: 1.3, azimuth: 4.8, elevation: 0.3 };
  const camera = { ...projection(view, 1170, 2532), pixelAngle: centrePixelAngle(view.fov, 2532), margin: 20 };
  map.setVisible(camera);
  const l = createLighting(),
    albedo = { width: 1, height: 1, luminance: new Float32Array([1]) };
  const frame = (utcMs: number, reset = false) => {
    groups = 0;
    const sky = observeSky(ephemeris, site, utcMs);
    updateLighting(l, sky, albedo);
    const { version } = map;
    map.update(encoder, {} as GPUBindGroup, l, sky.sun.direction[2] > 0, false, false, reset);
    const { sun, moon } = map.live.snapshot;
    return {
      groups,
      swapped: map.version !== version,
      off: Math.max(angle(sun, l.sun.direction) / 1.5e-4, angle(moon, l.moon.direction) / 1e-3),
    };
  };
  return { frame, tiles: visibleTiles(camera, new Uint32Array(TILE_COUNT)) };
}

it('follows fast time closely with an equal part of a map in each frame', () => {
  // Seconds of the sky in a frame: 1 h/s at 60 and at 30 frames a second, 10 min/s, 1 min/s.
  for (const [step, bands] of [
    [60, 3],
    [120, 2],
    [10, 8],
    [1, 8],
  ] as const) {
    const { frame, tiles } = skyMap();
    let t = sunset;
    const frames = Array.from({ length: 200 }, () => frame((t += step * 1000))).slice(40);
    for (const f of frames) {
      expect(f.off, `${step} s: ${f.off} steps off`).toBeLessThan(31);
      expect(f.groups, `${step} s`).toBeLessThanOrEqual(Math.ceil(tiles / bands) + 32);
    }
    expect(frames.some((f) => f.swapped)).toBe(true);
  }
});

it('comes to rest on the right sky without building a whole map in a frame', () => {
  for (const moving of [7, 8, 9, 10]) {
    const { frame, tiles } = skyMap();
    let t = sunset;
    frame(t);
    for (let i = 0; i < moving; i++) frame((t += 60_000));
    const rest = Array.from({ length: 12 }, () => frame(t));
    for (const f of rest) {
      expect(f.off).toBeLessThan(61);
      expect(f.groups).toBeLessThanOrEqual(Math.ceil(tiles / 2) + 32);
    }
    expect(rest.at(-1)!.off).toBeLessThanOrEqual(1);
    expect(rest.at(-1)!.groups).toBe(0);
  }
});

it('builds the map at once after a jump or for an eye that starts anew', () => {
  const { frame, tiles } = skyMap();
  expect(frame(sunset)).toMatchObject({ off: 0, groups: tiles + 32 });
  expect(frame(sunset + 3_600_000)).toMatchObject({ off: 0, groups: tiles + 32 });
  expect(frame(sunset + 3_601_000 + 30_000, true)).toMatchObject({ off: 0, groups: tiles + 32 });
});

it('expects a source where its daily circle takes it', () => {
  const at = (a: number): Vec3 => [Math.cos(a) * 0.9, Math.sin(a) * 0.9, Math.sqrt(1 - 0.81)];
  const step = 30 * 1.5e-4,
    lead = 3;
  expect(angle(ahead([0, 0, 0], at(-step), at(0), lead), at(lead * step))).toBeLessThan(1.5e-4);
  expect([0, 1, 29, 60, 1000].map(skyBands)).toEqual([8, 8, 3, 2, 1]);
});
