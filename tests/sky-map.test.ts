import { beforeAll, describe, expect, it } from 'vitest';
import { localEarthRadius } from '../src/astro/earth.ts';
import { observeSky } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { angle, DEG } from '../src/astro/vec.ts';
import { atmosphereProfile, CLEAR_SKY, constituentAt } from '../src/physics/atmosphere.ts';
import { rayMap, REFRACTION_MAP_BELOW, REFRACTION_MAP_SAMPLES, refractionTable } from '../src/physics/refraction.ts';
import { relightInto, SUNLIT } from '../src/physics/relight.ts';
import { nightSky, rowElevation, SIGHT_FLOATS, SIGHT_ROWS, SIGHT_STEPS, sightTable } from '../src/physics/sight.ts';
import { AIR_REFRACTIVITY, BAND_CENTRE_NM, SOLAR_IRRADIANCE } from '../src/physics/spectralData.ts';
import type { Atmosphere, Sights } from '../src/render/atmosphere.ts';
import type { Pipelines } from '../src/render/pipelines.ts';
import { centrePixelAngle, projection } from '../src/render/projection.ts';
import { SkyMap, TILE_COUNT, visibleTiles } from '../src/render/sky.ts';
import {
  EVERYWHERE,
  PIECE_GROUPS,
  PIECES,
  QUARTER_GROUPS,
  shareInto,
  SkyTable,
  SLICES,
  STAND_IN,
} from '../src/render/skyTable.ts';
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

/** The sky map on a device that only counts what it is asked for: pieces of slices, quarters mixed, groups of texels. */
function skyMap() {
  const count = { slices: 0, mix: 0, map: 0 };
  let pipeline: { label: keyof typeof count };
  const pass = {
    setPipeline: (p: typeof pipeline) => (pipeline = p),
    setBindGroup() {},
    end() {},
    dispatchWorkgroups: (x: number, y: number) => {
      if (pipeline.label !== 'map') expect(x).toBe(pipeline.label === 'mix' ? QUARTER_GROUPS : PIECE_GROUPS);
      count[pipeline.label] += pipeline.label === 'map' ? x : y;
    },
  };
  const encoder = { beginComputePass: () => pass, finish: () => ({}) } as unknown as GPUCommandEncoder;
  const device = {
    createTexture: () => ({ createView: () => ({}) }),
    createBuffer: () => ({}),
    createBindGroup: () => ({}),
    createCommandEncoder: () => encoder,
    queue: { writeBuffer() {}, submit() {} },
  } as unknown as GPUDevice;
  const programs = {
    fillSlice: { label: 'slices' },
    mixSkies: { label: 'mix' },
    skyMap: { label: 'map' },
  } as unknown as Pipelines;
  const map = new SkyMap(device, programs);
  const sights = { sight: new Float32Array(), night: { rows: new Float32Array() } } as unknown as Sights;
  let table = new SkyTable(device, programs, {} as GPUBindGroup, sights);
  const atmosphere = { aerosolG: 0.7, state: { maxBending: 0.01 }, skies: () => table };
  /** Another place or weather. */
  const renew = () => {
    table = new SkyTable(device, programs, {} as GPUBindGroup, sights);
    map.renew();
  };
  const look = (elevation: number) => {
    const view = { fov: 1.3, azimuth: 4.8, elevation };
    const camera = { ...projection(view, 1170, 2532), pixelAngle: centrePixelAngle(view.fov, 2532), margin: 20 };
    map.setVisible(camera);
    return visibleTiles(camera, new Uint32Array(TILE_COUNT));
  };
  const l = createLighting(),
    albedo = { width: 1, height: 1, luminance: new Float32Array([1]) };
  const frame = (utcMs: number, uncovered = false, spare = Infinity) => {
    count.slices = count.mix = count.map = 0;
    const sky = observeSky(ephemeris, site, utcMs);
    updateLighting(l, sky, albedo);
    const { version } = map;
    const up = sky.sun.direction[2] > 0;
    map.update(encoder, atmosphere as unknown as Atmosphere, l, up, false, uncovered, undefined, spare);
    return { ...count, relit: map.version !== version, sun: [...sky.sun.direction] as [number, number, number] };
  };
  return { frame, look, map, renew };
}

describe('the sky map', () => {
  it('has the light of every frame of fast time, and makes a sky of the table only once', () => {
    const { frame, look, map } = skyMap(),
      tiles = look(0.3);
    let t = sunset;
    const first = frame(t);
    expect(first).toMatchObject({ relit: true, map: tiles + 32 });
    let made = first.slices + map.ahead(12);
    for (let i = 0; i < 400; i++) {
      const f = frame((t += 60_000));
      expect(f.map === 0 || f.map === tiles + 32).toBe(true);
      expect(f.mix === 0 || f.mix === first.mix).toBe(true);
      // The next slice is there when the Sun or the Moon comes to it.
      if (i > 5) expect(f.slices, `frame ${i}`).toBe(0);
      made += f.slices + map.ahead(12);
    }
    expect(map.table!.whole).toBe(true);
    expect(map.unfinished).toBe(false);
    expect(map.ahead(12)).toBe(0);
    expect(made).toBe(SLICES.length * PIECES);
    expect(frame(t)).toMatchObject({ relit: false, slices: 0, mix: 0, map: 0 });
  });

  it('never makes more in a frame than there is time for, once there is a sky for every height', () => {
    const { frame, look, map } = skyMap();
    look(0.3);
    frame(sunset);
    // Those around the source, and every second one: a small part of all.
    let first = 0;
    for (let n; (n = map.ahead(50, EVERYWHERE));) first += n;
    expect(first).toBeLessThan(0.65 * SLICES.length * PIECES);
    // The hand throws the time about, and nothing more is made ahead meanwhile.
    for (let i = 1; i < 60; i++) {
      const f = frame(sunset + i * 7.3 * 3_600_000, false, 3);
      expect(f.relit).toBe(true);
      expect(f.slices, `jump ${i}`).toBeLessThanOrEqual(3);
    }
    // It comes to rest: the sky is that of the very slices as soon as they are there, and stays.
    const rest = sunset + 14 * 3_600_000;
    let frames = 0;
    while (frame(rest, false, 3).relit) {
      map.ahead(9);
      expect(++frames).toBeLessThan(12);
    }
    expect(frames).toBeGreaterThan(1);
    expect(frame(rest, false, 3)).toMatchObject({ relit: false, slices: 0, mix: 0, map: 0 });
  });

  it('makes in the frame itself what nothing can stand in for', () => {
    const { frame, look } = skyMap();
    look(0.3);
    expect(frame(sunset, false, 3).slices).toBeGreaterThan(3);
  });

  it('is lit anew when the Sun has moved by 0.003°, and not where it adds nothing', () => {
    const { frame, look } = skyMap();
    look(0.3);
    let last = frame(sunset);
    for (let s = 0; s < 60; s += 0.25) {
      const f = frame(sunset + s * 1000);
      expect(angle(f.sun, last.sun)).toBeLessThan(6.5e-5);
      if (f.relit) last = f;
    }
    // Deep in a night without the Moon.
    const night = Date.UTC(2026, 9, 10, 22, 0),
      dark = skyMap();
    dark.look(0.3);
    dark.frame(night);
    const sky = observeSky(ephemeris, site, night);
    for (const { direction } of [sky.sun, sky.moon]) expect(Math.asin(direction[2]) / DEG).toBeLessThan(-24);
    expect(dark.frame(night + 60_000).relit).toBe(false);
  });

  it('makes the lower part of the skies when the view comes to it, and all again in other air', () => {
    const { frame, look, map, renew } = skyMap();
    look(1.2);
    expect(frame(sunset)).toMatchObject({ mix: 2 });
    look(-1.2);
    expect(frame(sunset, true)).toMatchObject({ mix: 4, relit: false });
    expect(frame(sunset)).toMatchObject({ mix: 0, map: 0 });
    const made = map.table!;
    renew();
    expect(frame(sunset)).toMatchObject({ mix: 4, relit: true });
    expect(map.table).not.toBe(made);
    // A lost frame may have taken some of the skies with it.
    map.forget();
    map.invalidate();
    expect(frame(sunset).slices).toBeGreaterThan(0);
  });
});

describe('the skies between slices', () => {
  const share = { slices: new Uint32Array(4), shares: new Float32Array(4) };
  // The slices hold the fourth roots of the light. What comes out between them is raised again.
  const mixed = (light: (height: number) => number, at: number, step = 1) => {
    shareInto(share, at * DEG, undefined, step);
    return share.shares.reduce((sum, v, k) => sum + v * light(SLICES[share.slices[k]!]!) ** 0.25, 0) ** 4;
  };
  it('are those of the cubic through the roots of four of them', () => {
    const light = (h: number) => (5 + 0.1 * h - 0.002 * h ** 2 + 0.00002 * h ** 3) ** 4;
    for (let h = -22.9; h <= 90; h += 0.37)
      for (const step of [1, STAND_IN]) expect(mixed(light, h, step) / light(h)).toBeCloseTo(1, 3);
  });
  it('follow a twilight that falls a thousandfold in six degrees', () => {
    const light = (h: number) => 10 ** (0.5 * h),
      off = (h: number, step?: number) => Math.abs(mixed(light, h, step) / light(h) - 1);
    // Where the slices are 2° apart, little of the light of the sky is the Sun's.
    for (let h = -22.9; h < 0; h += 0.13) expect(off(h), `${h}`).toBeLessThan(0.03);
    for (let h = -16; h < 0; h += 0.13) expect(off(h), `${h}`).toBeLessThan(0.002);
    for (let h = -16; h < 0; h += 0.13) expect(off(h, STAND_IN), `${h}`).toBeLessThan(0.02);
  });
  it('fade into the night', () => {
    expect(shareInto(share, -24.1 * DEG)).toBe(false);
    expect([...share.shares]).toEqual([0, 0, 0, 0]);
    expect(mixed(() => 1, -23.5)).toBeCloseTo(0.5, 4);
  });
});

describe('the sky of the Moon from that of the Sun', () => {
  const seen = (spectrum: readonly number[], source: readonly number[]) =>
    SUNLIT.map((w) => w.reduce((sum, v, b) => sum + ((v * source[b]!) / SOLAR_IRRADIANCE[b]!) * spectrum[b]!, 0));
  const relit = (spectrum: readonly number[], source: readonly number[]) => {
    const m = new Float64Array(16),
      sun = seen(spectrum, SOLAR_IRRADIANCE);
    relightInto(m, 0, source);
    return [0, 1, 2, 3].map((k) => sun.reduce((sum, v, j) => sum + m[4 * j + k]! * v, 0));
  };
  const blue = BAND_CENTRE_NM.map((nm) => (nm / 550) ** -4.1),
    red = BAND_CENTRE_NM.map((nm) => (nm / 550) ** -1.3 * Math.exp(-3 * (nm / 550) ** -4.1));
  it('is exact for a source of the same spectrum', () => {
    const dim = SOLAR_IRRADIANCE.map((v) => 0.97 * v);
    for (const spectrum of [blue, red])
      relit(spectrum, dim).forEach((v, k) =>
        expect(v / (0.97 * seen(spectrum, SOLAR_IRRADIANCE)[k]!)).toBeCloseTo(1, 9),
      );
  });
  it('is within 1 % for the Moon, and for the Moon in the shadow of the Earth', () => {
    const moon = SOLAR_IRRADIANCE.map((v, b) => 2e-6 * v * (BAND_CENTRE_NM[b]! / 550) ** 0.6),
      copper = moon.map((v, b) => v * Math.exp(-4 * (BAND_CENTRE_NM[b]! / 550) ** -3));
    for (const source of [moon, copper])
      for (const spectrum of [blue, red]) {
        const want = seen(spectrum, source),
          got = relit(spectrum, source);
        for (const k of [1, 3]) expect(Math.abs(got[k]! / want[k]! - 1)).toBeLessThan(0.01);
      }
  });
});

describe('the lines of sight', () => {
  const profile = atmosphereProfile(CLEAR_SKY),
    radius = localEarthRadius(45),
    step = (row: number, i: number) => (row * (SIGHT_STEPS + 1) + i) * SIGHT_FLOATS;

  /** A ray followed step by step, by dh = cos p dl, da = sin p / r dl, dp = −sin p (1/r + n′/n) dl. */
  function follow(eye: number, elevation: number) {
    const N = AIR_REFRACTIVITY[6]!,
      columns = [0, 0, 0];
    let h = eye,
      a = 0,
      p = Math.PI / 2 - elevation;
    const change = (h: number, p: number) => {
      const low = Math.max(0, h - 0.01),
        slope = (constituentAt(profile, h + 0.01, 0) - constituentAt(profile, low, 0)) / (h + 0.01 - low),
        n = 1 + N * constituentAt(profile, h, 0);
      return [Math.cos(p), Math.sin(p) / (radius + h), -Math.sin(p) * (1 / (radius + h) + (N * slope) / n)] as const;
    };
    for (let l = 0; h > 0 && h < profile.topKm;) {
      let dl = 0.01 + 0.002 * l;
      const fall = Math.cos(p);
      // Up to the end, and not past it.
      if (h + fall * dl <= 0) dl = -h / fall + 1e-9;
      if (h + fall * dl >= profile.topKm) dl = (profile.topKm - h) / fall + 1e-9;
      const [h1, a1, p1] = change(h, p),
        [h2, a2, p2] = change(h + 0.5 * dl * h1, p + 0.5 * dl * p1);
      for (let c = 0; c < 3; c++) columns[c]! += dl * constituentAt(profile, h + 0.5 * dl * h1, c);
      h += dl * h2;
      a += dl * a2;
      p += dl * p2;
      l += dl;
      void a1;
    }
    return { columns, a, ground: h <= 0 };
  }

  it('meet what rays do that are followed step by step', () => {
    const elevations = [89, 40, 10, 2, 0.3, 0.02, -0.02, -0.3, -1.5, -2.05, -2.3, -3, -30].map((e) => e * DEG);
    for (const eye of [0.0017, 4.2]) {
      const table = sightTable(profile, radius, eye, { elevations });
      elevations.forEach((elevation, row) => {
        const ray = follow(eye, elevation),
          name = `${(elevation / DEG).toFixed(2)}° from ${eye} km`,
          end = step(row, SIGHT_STEPS);
        expect(table[end] === 1, name).toBe(ray.ground);
        if (ray.ground) expect(Math.abs(Math.atan2(table[end + 1]!, table[end + 2]!) - ray.a), name).toBeLessThan(2e-5);
        for (let c = 0; c < 3; c++) {
          let sum = 0;
          for (let i = 0; i < SIGHT_STEPS; i++) sum += table[step(row, i) + 4 + c]!;
          expect(Math.abs(sum - ray.columns[c]!), `${name}, constituent ${c}`).toBeLessThan(
            3e-3 * ray.columns[c]! + 1e-6,
          );
        }
      });
    }
  });

  it('meet as much as the rays that the refraction is computed from', () => {
    const table = sightTable(profile, radius, 0.0017),
      rays = rayMap(refractionTable(CLEAR_SKY, radius, 0.0017, profile));
    for (let row = 0; row < SIGHT_ROWS / 2; row += 9) {
      const x =
        ((Math.sqrt(Math.sin(rowElevation(row))) + REFRACTION_MAP_BELOW) / (1 + REFRACTION_MAP_BELOW)) *
        (REFRACTION_MAP_SAMPLES - 1);
      for (let c = 0; c < 3; c++) {
        const i = Math.min(Math.floor(x), REFRACTION_MAP_SAMPLES - 2),
          want = rays[4 * i + c]! + (rays[4 * (i + 1) + c]! - rays[4 * i + c]!) * (x - i);
        let sum = 0;
        for (let k = 0; k < SIGHT_STEPS; k++) sum += table[step(row, k) + 4 + c]!;
        expect(Math.abs(sum / want - 1), `row ${row}, constituent ${c}`).toBeLessThan(0.01);
      }
    }
  });

  it('see a night of a natural sky, brighter towards the horizon, and the ground under it', () => {
    const start = performance.now(),
      sight = sightTable(profile, radius, 0.0017),
      { rows, ground } = nightSky(sight, CLEAR_SKY);
    console.log(`lines of sight and the night: ${(performance.now() - start).toFixed(0)} ms`);
    const luminance = (elevation: number) => {
      let best = 0;
      for (let row = 0; row < SIGHT_ROWS; row++)
        if (Math.abs(rowElevation(row) - elevation) < Math.abs(rowElevation(best) - elevation)) best = row;
      return rows[4 * best + 1]!;
    };
    expect(luminance(Math.PI / 2)).toBeGreaterThan(5e-5);
    expect(luminance(Math.PI / 2)).toBeLessThan(3e-4);
    expect(luminance(15 * DEG)).toBeGreaterThan(1.5 * luminance(Math.PI / 2));
    expect(luminance(-20 * DEG)).toBeGreaterThan(0);
    expect(luminance(-20 * DEG)).toBeLessThan(0.3 * luminance(Math.PI / 2));
    expect(ground.every((v) => v > 0 && v < 1e-7)).toBe(true);
  });
});
