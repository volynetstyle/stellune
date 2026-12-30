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
import type { Atmosphere } from '../src/render/atmosphere.ts';
import type { Pipelines } from '../src/render/pipelines.ts';
import { centrePixelAngle, projection } from '../src/render/projection.ts';
import { SkyMap, TILE_COUNT, visibleTiles } from '../src/render/sky.ts';
import { QUARTER_GROUPS, QUARTERS, shareInto, SLICES } from '../src/render/skyTable.ts';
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

/** The sky map on a device that only counts what it is asked for: quarters of slices, quarters mixed, groups of texels. */
function skyMap() {
  const count = { slices: 0, mix: 0, map: 0 };
  let asked = '';
  let pipeline: { label: keyof typeof count };
  const pass = {
    setPipeline: (p: typeof pipeline) => (pipeline = p),
    setBindGroup() {},
    end() {},
    dispatchWorkgroups: (x: number, y: number) => {
      if (pipeline.label !== 'map') expect(x).toBe(QUARTER_GROUPS);
      count[pipeline.label] += pipeline.label === 'map' ? x : y;
    },
  };
  const encoder = { beginComputePass: () => pass } as unknown as GPUCommandEncoder;
  const device = {
    createTexture: () => ({ createView: () => ({}) }),
    createBuffer: () => ({}),
    createBindGroup: () => ({}),
    queue: {
      writeBuffer(_: unknown, __: unknown, data: unknown, ___?: number, size = 0) {
        if (data instanceof ArrayBuffer)
          asked = Array.from({ length: size / 32 }, (_, i) => new Uint32Array(data)[8 * i]! / (33 * 256)).join(' ');
      },
    },
  } as unknown as GPUDevice;
  const map = new SkyMap(device, {
    fillSlice: { label: 'slices' },
    mixSkies: { label: 'mix' },
    skyMap: { label: 'map' },
  } as unknown as Pipelines);
  const atmosphere = {
    version: 1,
    aerosolG: 0.7,
    group: {},
    state: { maxBending: 0.01 },
    sights: () => ({ sight: new Float32Array(), night: { rows: new Float32Array() } }),
  };
  const look = (elevation: number) => {
    const view = { fov: 1.3, azimuth: 4.8, elevation };
    const camera = { ...projection(view, 1170, 2532), pixelAngle: centrePixelAngle(view.fov, 2532), margin: 20 };
    map.setVisible(camera);
    return visibleTiles(camera, new Uint32Array(TILE_COUNT));
  };
  const l = createLighting(),
    albedo = { width: 1, height: 1, luminance: new Float32Array([1]) };
  const frame = (utcMs: number, uncovered = false) => {
    count.slices = count.mix = count.map = 0;
    const sky = observeSky(ephemeris, site, utcMs);
    updateLighting(l, sky, albedo);
    const { version } = map;
    const up = sky.sun.direction[2] > 0;
    map.update(encoder, atmosphere as unknown as Atmosphere, l, up, false, uncovered);
    const told = `${asked}; Sun ${(Math.asin(sky.sun.direction[2]) / DEG).toFixed(2)}, Moon ${(Math.asin(l.moonlight[2]) / DEG).toFixed(2)}`;
    asked = '';
    return { ...count, told, relit: map.version !== version, sun: [...sky.sun.direction] as [number, number, number] };
  };
  return { frame, look, map, atmosphere };
}

describe('the sky map', () => {
  it('has the light of every frame of fast time, and makes a sky of the table only once', () => {
    const { frame, look, map } = skyMap(),
      tiles = look(0.3);
    let t = sunset;
    const first = frame(t);
    expect(first).toMatchObject({ relit: true, map: tiles + 32 });
    let made = first.slices;
    for (let i = 0; i < 400; i++) {
      const f = frame((t += 60_000));
      expect(f.map === 0 || f.map === tiles + 32).toBe(true);
      expect(f.mix === 0 || f.mix === first.mix).toBe(true);
      // The next slices are there when the Sun comes to them.
      if (i > 40 && i < 50) console.log(i, f.told);
      if (i > 5) expect(f.slices, `frame ${i}: ${f.told}`).toBeLessThanOrEqual(4);
      made += f.slices;
    }
    for (let i = 0; i < 300; i++) made += frame(t).slices;
    expect(map.table.whole).toBe(true);
    expect(made).toBe(SLICES.length * QUARTERS);
    expect(frame(t)).toMatchObject({ relit: false, slices: 0, mix: 0, map: 0 });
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
    const { frame, look, atmosphere } = skyMap();
    look(1.2);
    expect(frame(sunset)).toMatchObject({ mix: 2 });
    look(-1.2);
    expect(frame(sunset, true)).toMatchObject({ mix: 4, relit: false });
    expect(frame(sunset)).toMatchObject({ mix: 0, map: 0 });
    atmosphere.version++;
    expect(frame(sunset)).toMatchObject({ mix: 4, relit: true });
  });
});

describe('the skies between slices', () => {
  const share = { slices: new Uint32Array(4), shares: new Float32Array(4) };
  // What a slice holds of a sky of this light, and what comes out between them.
  const scale = (height: number) => 10 ** (0.42 * Math.max(0, -3 - height)) / 8;
  const mixed = (light: (height: number) => number, at: number) => {
    shareInto(share, at * DEG);
    return share.shares.reduce((sum, v, k) => {
      const height = SLICES[share.slices[k]!]!;
      return sum + v * light(height) * scale(height);
    }, 0);
  };
  it('are those of the cubic through four of them', () => {
    const light = (h: number) => 5 + 0.1 * h - 0.02 * h ** 2 + 0.0004 * h ** 3;
    for (let h = -22.9; h <= 90; h += 0.37) expect(mixed(light, h) / light(h)).toBeCloseTo(1, 4);
  });
  it('follow a twilight that falls a thousandfold in six degrees', () => {
    const light = (h: number) => 10 ** (0.5 * h);
    // Where the slices are 1° apart, little of the light of the sky is the Sun's.
    for (let h = -22.9; h < 0; h += 0.13) expect(Math.abs(mixed(light, h) / light(h) - 1), `${h}`).toBeLessThan(0.05);
    for (let h = -19.5; h < 0; h += 0.13) expect(Math.abs(mixed(light, h) / light(h) - 1), `${h}`).toBeLessThan(0.003);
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
