// The light on a mapped planet: the law of reflection, the rings and the integral that keeps the magnitude.
import { describe, expect, it } from 'vitest';
import { spotLongitude } from '../src/astro/redSpot.ts';
import { instant } from '../src/astro/time.ts';
import { cross, DEG, dot, norm, scale, sub, unit, type Vec3 } from '../src/astro/vec.ts';
import { PLANET_MAPS, SATURN_RINGS } from '../src/physics/planetMapData.ts';
import {
  mapGainInto,
  reflected,
  RING_FLOATS,
  RING_PHASE,
  RING_TEXELS,
  ringLight,
  ringSurge,
  ringSumsInto,
  ringTableInto,
  tinted,
  type Channels,
  type Lit,
  type Pattern,
  type RingProfile,
} from '../src/physics/planetSurface.ts';
import { planetLevels } from '../src/render/planetMap.ts';
import { seeingLeft } from '../src/render/state.ts';

describe('the law of reflection', () => {
  it('is Minnaert’s with the Sun behind the observer, Lambert’s at k = 1 and Lommel and Seeliger’s at ½', () => {
    for (const mu of [0.05, 0.3, 0.9])
      for (const k of [0.5, 0.7, 1]) expect(reflected(mu, mu, k)).toBeCloseTo(mu ** (2 * k - 1), 12);
    expect(reflected(0.4, 0.7, 1)).toBeCloseTo(0.4, 12);
    expect(reflected(0.4, 0.7, 0.5)).toBeCloseTo((2 * 0.4) / (0.4 + 0.7), 12);
  });
  it('is that of each channel where it was fitted, and keeps the colour from there to the limb', () => {
    const channel = (mu: number, k: number) => reflected(mu, mu, 0.7) * tinted(mu, mu, k, 0.7);
    for (const mu of [0.25, 0.6, 1]) expect(channel(mu, 0.9)).toBeCloseTo(reflected(mu, mu, 0.9), 12);
    expect(channel(0.02, 0.9) / channel(0.02, 0.7)).toBeCloseTo(channel(0.25, 0.9) / channel(0.25, 0.7), 12);
  });
  it('gives as much light both ways, and none at night', () => {
    for (const k of [0.5, 0.8, 1]) expect(reflected(0.2, 0.9, k) / 0.2).toBeCloseTo(reflected(0.9, 0.2, k) / 0.9, 12);
    expect(reflected(-0.1, 0.5, 0.8)).toBe(0);
  });
});

const even: Pattern = { width: 8, height: 4, data: new Float32Array(8 * 4 * 4).fill(1) };
const patch: Pattern = {
  width: 64,
  height: 32,
  data: Float32Array.from({ length: 64 * 32 * 4 }, (_, i) => {
    const x = (i >> 2) % 64,
      y = Math.floor((i >> 2) / 64);
    return (
      1 + 0.4 * Math.sin((2 * Math.PI * 3 * (x + 0.5)) / 64) * Math.sin((Math.PI * (y + 0.5)) / 32) + 0.1 * (i % 4)
    );
  }),
};
const lit = (phase: number, tilt: number, flat: number): Lit => {
  const eye: Vec3 = [-Math.cos(tilt), 0, -Math.sin(tilt)],
    aside = unit(cross(eye, [0.2, 0.3, 1]));
  return { eye, sun: unit(sub(scale(aside, Math.sin(phase)), scale(eye, Math.cos(phase)))), flat };
};

/** The light of a mapped planet, ray by ray, over the sky in squared equatorial radii: another way to the same integral. */
function rays({ eye, sun, flat }: Lit, law: Channels, value: (p: Vec3, c: number) => number, n: number) {
  const right = unit(cross(eye, [0, 0, 1])),
    up = cross(right, eye),
    out = [0, 0, 0, 0];
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const x = (2 * (i + 0.5)) / n - 1,
        y = (2 * (j + 0.5)) / n - 1,
        o: Vec3 = [0, 1, 2].map((k) => x * right[k]! + y * up[k]!) as Vec3;
      const s = (v: Vec3): Vec3 => [v[0], v[1], v[2] / flat],
        so = s(o),
        sd = s(eye),
        a = dot(sd, sd),
        b = dot(so, sd),
        c = dot(so, so) - 1,
        d = b * b - a * c;
      if (d <= 0) continue;
      const t = (-b - Math.sqrt(d)) / a,
        p: Vec3 = [0, 1, 2].map((k) => o[k]! + t * eye[k]!) as Vec3,
        normal = unit([p[0], p[1], p[2] / (flat * flat)]);
      const sunward = dot(normal, sun),
        eyeward = -dot(normal, eye);
      for (let c = 0; c < 4; c++)
        out[c]! += value(s(p), c) * reflected(sunward, eyeward, law[1]) * tinted(sunward, eyeward, law[c]!, law[1]);
    }
  return out.map((v) => (v * 4) / (n * n));
}

describe('the integral over a mapped disc', () => {
  const law: Channels = [1, 0.8, 0.65, 0.5];
  it.each([
    [0, 0, 1],
    [0.2, 0.3, 0.935],
    [1.5, -0.4, 0.9],
    [2.6, 0.1, 1],
  ])('at phase %f, tilt %f, flattening %f is that of rays', (phase, tilt, flat) => {
    const l = lit(phase, tilt, flat),
      gain = mapGainInto(new Float64Array(8), l, law, even),
      total = rays(l, law, () => 1, 700);
    for (let c = 0; c < 4; c++) expect(Math.abs(gain[c]! * total[c]! - 1)).toBeLessThan(phase > 2 ? 5e-3 : 1e-3);
  });
  it('counts the pattern', () => {
    const l = lit(0.4, 0.3, 0.94),
      { width, height, data } = patch;
    const at = (p: Vec3, c: number) => {
      const x = Math.floor(((Math.atan2(p[1], p[0]) / (2 * Math.PI) + 1) % 1) * width),
        y = Math.min(height - 1, Math.floor((0.5 - Math.asin(p[2]) / Math.PI) * height));
      return data[4 * (y * width + x) + c]!;
    };
    const gain = mapGainInto(new Float64Array(8), l, law, patch),
      total = rays(l, law, at, 500);
    for (let c = 0; c < 4; c++) expect(gain[c]! * total[c]!).toBeCloseTo(1, 2);
  });
});

describe('the rings', () => {
  it('return more light the deeper they are, up to that of an endless layer, and as much both ways', () => {
    expect(ringLight(0, 0.4, 0.4)).toBeCloseTo(0, 12);
    expect(ringLight(100, 0.4, 0.4)).toBeCloseTo(0.125, 6);
    expect(ringLight(1, 0.4, 0.4)).toBeLessThan(ringLight(2, 0.4, 0.4));
    expect(ringLight(0.7, 0.2, 0.5) / 0.2).toBeCloseTo(ringLight(0.7, 0.5, 0.2) / 0.5, 12);
  });
  it('are dark from behind where they are deep, and lit where they are thin', () => {
    expect(ringLight(5, -0.4, 0.4)).toBeLessThan(1e-4);
    expect(ringLight(0.1, -0.4, 0.4)).toBeGreaterThan(0.01);
    // Equal angles are no special case.
    expect(ringLight(0.5, -0.4, 0.4)).toBeCloseTo(ringLight(0.5, -0.4001, 0.4), 4);
  });
  it('surge toward the opposition, from the phase of the images that they were measured on', () => {
    expect(SATURN_RINGS.phase).toBeCloseTo(RING_PHASE, 1);
    expect(ringSurge(RING_PHASE)).toBeCloseTo(1, 12);
    expect(ringSurge(0.05)).toBeGreaterThan(1.1);
    expect(ringSurge(5)).toBeLessThan(1);
  });

  const profile: RingProfile = {
    inner: 1.2,
    outer: 2.2,
    depth: new Float32Array(16).fill(0.8),
    albedo: new Float32Array(16).fill(2),
  };
  it('let through what their depth says', () => {
    const table = ringTableInto(new Float32Array(RING_TEXELS * RING_FLOATS), profile, 0.3, -0.45, RING_PHASE);
    expect(table[4]).toBeCloseTo(Math.exp(-0.8 / 0.45), 5);
    expect(table[5]).toBeCloseTo(Math.exp(-0.8 / 0.3), 5);
    // Seen from the side that the Sun does not light.
    expect(table[1]).toBeCloseTo(2 * ringLight(0.8, -0.3, 0.45), 5);
  });
  it('are summed so that a difference is a mean, and beyond their edges is nothing', () => {
    const table = Float32Array.from({ length: RING_TEXELS * RING_FLOATS }, (_, i) => ((i * 0.6180339887) % 1) * 0.9),
      sums = ringSumsInto(new Float32Array(8 * (RING_TEXELS + 1)), table, profile),
      width = (profile.outer - profile.inner) / RING_TEXELS;
    for (const [from, to] of [
      [0, RING_TEXELS],
      [700, 701],
      [31, 1500],
    ] as const)
      for (let c = 0; c < RING_FLOATS + 1; c++) {
        const value = (i: number) => table[RING_FLOATS * i + c]!,
          both = (i: number) => table[RING_FLOATS * i + 4]! * table[RING_FLOATS * i + 5]!;
        let mean = 0;
        for (let i = from; i < to; i++) mean += (c < RING_FLOATS ? value(i) : both(i)) / (to - from);
        const at = (i: number) => sums[(c < 4 ? c : 4 * (RING_TEXELS + 1) + c - 4) + 4 * i]!,
          got = (at(to) - at(from)) / (width * (to - from));
        expect(c < 4 ? got : 1 - got).toBeCloseTo(mean, 3);
      }
  });
  it('take their light out of the same magnitude', () => {
    const l = lit(0.05, 0.4, 0.9),
      law: Channels = [0.8, 0.8, 0.8, 0.8],
      albedo: Channels = [0.5, 0.5, 0.35, 0.4];
    const table = ringTableInto(new Float32Array(RING_TEXELS * RING_FLOATS), profile, l.sun[2], -l.eye[2], 0.05 / DEG);
    const gain = mapGainInto(new Float64Array(8), l, law, even, { profile, table, albedo });
    // Everything along rays: the globe behind the rings and in their shadow, the rings beside, before and behind it.
    const { eye, sun, flat } = l,
      right = unit(cross(eye, [0, 0, 1])),
      up = cross(right, eye),
      n = 900,
      wide = 2.25;
    const column = (p: Vec3, c: number) => {
      const r = Math.hypot(p[0], p[1]);
      return r < 1.2 || r >= 2.2 ? (c < 4 ? 0 : 1) : table[RING_FLOATS * Math.floor((r - 1.2) * RING_TEXELS) + c]!;
    };
    const s = (v: Vec3): Vec3 => [v[0], v[1], v[2] / flat];
    const hit = (o: Vec3, d: Vec3) => {
      const so = s(o),
        sd = s(d),
        a = dot(sd, sd),
        b = dot(so, sd),
        q = b * b - a * (dot(so, so) - 1);
      return q <= 0 ? undefined : (-b - Math.sqrt(q)) / a;
    };
    let sum = 0;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const x = wide * ((2 * (i + 0.5)) / n - 1),
          y = wide * ((2 * (j + 0.5)) / n - 1),
          o: Vec3 = [0, 1, 2].map((k) => x * right[k]! + y * up[k]!) as Vec3;
        const t = hit(o, eye),
          u = -o[2] / eye[2],
          ring: Vec3 = [o[0] + u * eye[0], o[1] + u * eye[1], 0];
        if (t !== undefined) {
          const p: Vec3 = [0, 1, 2].map((k) => o[k]! + t * eye[k]!) as Vec3,
            normal = unit([p[0], p[1], p[2] / (flat * flat)]),
            f = -p[2] / sun[2];
          let light = gain[1]! * reflected(dot(normal, sun), -dot(normal, eye), law[1]);
          if (u < t) light *= column(ring, 4);
          if (f > 0) light *= column([p[0] + f * sun[0], p[1] + f * sun[1], 0], 5);
          sum += light;
        }
        const shade = hit(ring, sun);
        if ((t === undefined || u < t) && !(shade !== undefined && shade > 0)) sum += gain[5]! * column(ring, 1);
      }
    expect((sum * (2 * wide) ** 2) / (n * n)).toBeCloseTo(1, 2);
  });
});

describe('a map as the faces of a cube', () => {
  it('keeps what stands at a place, whatever the latitudes of the image', () => {
    const width = 360,
      height = 180,
      rgba = new Uint8Array(4 * width * height).fill(255);
    // The north is bright in red, the longitudes from 0° to 90° in green.
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) rgba.set([y < 90 ? 255 : 0, x < 90 ? 255 : 0, 128], 4 * (y * width + x));
    const { levels, pattern } = planetLevels(rgba, width, height, { face: 32, stretch: 1.07, scotopic: [0, 0.5, 0.5] });
    expect(levels).toHaveLength(6 * 6);
    const face = (layer: number, x: number, y: number) => [
      ...levels.find((l) => l.layer === layer)!.data.subarray(4 * (32 * y + x), 4 * (32 * y + x) + 3),
    ];
    // +X: s grows toward −Y, t down. Its middle is 0° E on the equator, the west to the right.
    expect(face(0, 4, 4).slice(0, 2)).toEqual([255, 255]);
    expect(face(0, 27, 27).slice(0, 2)).toEqual([0, 0]);
    // The poles.
    expect(face(4, 16, 16)[0]).toBe(255);
    expect(face(5, 16, 16)[0]).toBe(0);
    expect(pattern.data[0]).toBeCloseTo(1, 5);
    expect(pattern.data[4 * 96 * 47]).toBeCloseTo(0, 5);
    expect(pattern.data[3]).toBeCloseTo(0.5 + 0.5 * 0.2159, 2);
  });
});

it('the Great Red Spot of the map stands where the observers of Jupiter had it on that day', () => {
  const { taken, spot } = PLANET_MAPS.jupiter!;
  const known = spotLongitude(instant(Date.parse(taken + 'T11:30:00Z')).tdbSec / 86400);
  expect(Math.abs((((known - spot!) / DEG + 540) % 360) - 180)).toBeLessThan(1);
});

it('every map is known to its law, its colours and its author', () => {
  for (const map of Object.values(PLANET_MAPS)) {
    for (const k of map.law) expect(k).toBeGreaterThan(0.45);
    for (const k of map.law) expect(k).toBeLessThan(1.05);
    expect(map.credit).toBeTruthy();
    expect(norm([...map.scotopic] as Vec3)).toBeGreaterThan(0.1);
  }
});

it('a telescope takes over from the eye under a degree, unless the air was asked for', () => {
  expect(seeingLeft({ adaptive: true }, 1.5 * DEG)).toBe(1);
  expect(seeingLeft({ adaptive: true }, 1 * DEG)).toBeCloseTo(1, 12);
  // Jupiter over a third of a screen: the blur is gone.
  expect(seeingLeft({ adaptive: true }, 0.03 * DEG)).toBeLessThan(1e-5);
  // However deep the view, the blur is no wider than about a pixel of a screen of 2000.
  for (let f = 1; f > 1e-4; f *= 0.9)
    expect((2 * seeingLeft({ adaptive: true }, f * DEG)) / ((f * 3600) / 2000)).toBeLessThan(1.2);
  expect(seeingLeft({}, 0.03 * DEG)).toBe(1);
});
