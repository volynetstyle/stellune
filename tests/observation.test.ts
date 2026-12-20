// Synthetic witnesses exercise the reference algebra. Only the ephemeris, spectral tables and the
// explicitly named production quantities are real Stellune inputs. See spec/observation.md.
import { describe, expect, it } from 'vitest';
import { images, lensed, sourcePlane } from '../spec/lens.ts';
import { calibrated, lightCurve, type Measurement } from '../spec/measurement.ts';
import {
  bands,
  expose,
  moffatPixel,
  observe,
  scatter,
  transport,
  xyzv,
  type Camera,
  type Cell,
  type Exposure,
  type Layer,
  type Light,
  type Scene,
  type Spectrum,
} from '../spec/observation.ts';
import { tolerance } from '../spec/semantics.ts';
import { MOON_RADIUS_KM } from '../src/astro/bodies.ts';
import { observeSky } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { angle } from '../src/astro/vec.ts';
import { normalizeSpectrumToV, tiltedSolar, zodiacalPerS10 } from '../src/physics/sources.ts';
import { BAND_CENTRE_NM } from '../src/physics/spectralData.ts';
import { loadEphemeris } from './helpers.ts';
import pixels from './fixtures/moffat.json';
import { screen, depthPerMagnitude } from '../src/physics/extinction.ts';

const exact = tolerance('observation.linear');
const psf = tolerance('observation.linear', 'psf');
const geometry = tolerance('observation.linear', 'geometry');
const flat = (v: number) => bands(() => v);
const point = (x: number, v: number, y = 0) => ({ x, y, flux: flat(v) });
const source = (...emission: Light[]): Layer => ({ distance: Infinity, emission });
const camera = (width = 1, pitch = 1, height = width): Camera => ({ x: 0, y: 0, width, height, pitch });
const detector: Exposure = {
  area: 1,
  start: 0,
  end: 1,
  observer: [0, 0, 0],
  camera: camera(),
  steps: 1,
  response: bands((b) => Number(b === 6)),
};
const total = (image: Float64Array, b = 0) => image.reduce((sum, v, i) => sum + (i % 16 === b ? v : 0), 0);
function close(value: number, expected: number, limit = exact) {
  expect(Math.abs(value / expected - 1), `${value} vs ${expected}`).toBeLessThanOrEqual(limit);
}
function difference(a: Spectrum, b: Spectrum) {
  expect(a.length).toBe(b.length);
  let error = 0,
    norm = 0;
  for (let i = 0; i < a.length; i++) {
    error += Math.abs(a[i]! - b[i]!);
    norm += Math.abs(b[i]!);
  }
  expect(norm).toBeGreaterThan(0);
  return error / norm;
}
function grid(n: number, side: number, field: (x: number, y: number) => number): Cell[] {
  const d = side / n;
  return Array.from({ length: n * n }, (_, i) => {
    const x = ((i % n) + 0.5 - n / 2) * d,
      y = (Math.floor(i / n) + 0.5 - n / 2) * d;
    return { x, y, dx: d, dy: d, radiance: flat(field(x, y)) };
  });
}

describe('linear observation', () => {
  it('anchors Simpson quadrature to frozen closed-form Moffat integrals', () => {
    for (const [x, y, w, expected] of pixels) expect(Math.abs(moffatPixel(x!, y!, w!) - expected!)).toBeLessThan(1e-7);
  });

  it('distance only orders screens and displacement preserves flux and cell area', () => {
    const emission = [point(0, 2), ...grid(1, 0.1, () => 100)];
    const moved = { distance: 0, shift: () => ({ x: 0.2, y: 0 }) };
    const q = { ...camera(1, 0.11), x: 0.2 };
    for (const distance of [1, 100, Infinity]) {
      const layers = [{ distance, emission }, moved];
      close(total(observe(layers, q)), 3);
      expect(transport(layers)[1]).toEqual({ ...emission[1], x: 0.2 });
    }
  });

  it('converts the radial visual extinction to selective optical depth', () => {
    expect(screen.av).toHaveLength(16);
    expect(screen.av[0]).toBe(30);
    expect(screen.av.at(-1)).toBe(0);
    for (let i = 1; i < 16; i++) {
      expect(screen.av[i]).toBeLessThan(screen.av[i - 1]!);
      expect(depthPerMagnitude[i]).toBeLessThan(depthPerMagnitude[i - 1]!);
    }
    close(Math.exp(-depthPerMagnitude[6]!), 10 ** -0.4, 0.025);
  });

  it('O01 integrates one photon and scales area, time and throughput independently', () => {
    // E = hc/λ, quoted as a mean per nm in a 25 nm band.
    const beam: Scene = () => [source(point(0, (6.62607015e-34 * 299792458) / 542.5e-9 / 25))];
    close(expose(beam, detector)[0]!, 1);
    close(expose(beam, { ...detector, area: 3, end: 2, response: bands((b) => (b === 6 ? 0.25 : 0)) })[0]!, 1.5);
    close(expose(beam, { ...detector, response: bands((b) => Number(b === 12)) })[0]!, 692.5 / 542.5);
    expect(expose(beam, { ...detector, response: flat(0) })[0]).toBe(0);
  });

  it('checks the Stellune magnitude scale and zodiacal normalization before tone mapping', () => {
    for (const slope of [-2, 0, 2]) {
      const y = xyzv(normalizeSpectrumToV(tiltedSolar(slope), 0))[1]!;
      close(y, 683 * 106.8564 * 3.631e-11, 1e-5);
      close(xyzv(normalizeSpectrumToV(tiltedSolar(slope), 5))[1]!, y / 100);
      close(xyzv(zodiacalPerS10)[1]! * (Math.PI / 180) ** 2, y / 1e4, 0.001);
    }
  });

  it('O01 conserves Moffat flux under subpixel shifts and loses half outside the detector', () => {
    const q = { ...camera(35, 0.01), fwhm: 2 };
    for (const x of [0, 0.0025, 0.005, 0.01]) close(total(observe([source(point(x, 2))], q)), 2, psf);
    close(total(observe([source(point(0.175, 2))], q)), 1, psf);
    expect(Math.abs(moffatPixel(0, 0, 2) - (2 * (Math.cbrt(2) - 1)) / Math.PI)).toBeGreaterThan(0.01);
  });

  it('O02 resolves a binary with the same component fluxes and no extra light', () => {
    const binary = source(point(-0.004, 1), point(0.004, 2));
    for (const pitch of [0.01, 0.001]) {
      const frame = observe([binary], camera(11, pitch));
      close(total(frame), 3);
      expect(frame.filter((v) => v > 0).length / 16).toBe(pitch === 0.01 ? 1 : 2);
    }
  });

  it('O03 preserves a calibrated field across a non-aligned 256-tile split and new pixel grids', () => {
    const field = grid(16, 0.16, (x, y) => 4 + x - y);
    const whole = grid(1, 0.16, () => 4);
    for (const n of [7, 16, 29]) {
      const q = camera(n, 0.16 / n);
      const a = observe([source(...field)], q);
      const subdivided = field.flatMap((p) =>
        [-1, 1].map((sign) => ({ ...p, x: p.x + (sign * p.dx) / 4, dx: p.dx / 2 })),
      );
      expect(difference(observe([source(...subdivided.reverse())], q), a)).toBeLessThan(exact);
      close(total(a), 4 * 0.16 ** 2);
      const uniform = observe([source(...field.map((p) => ({ ...p, radiance: flat(4) })))], q);
      expect(difference(uniform, observe([source(...whole)], q))).toBeLessThan(exact);
      for (const pixel of uniform) close(pixel / q.pitch ** 2, 4);
    }
  });

  it('O04 transmits only the background, including its diffuse part, with wavelength-dependent depth', () => {
    const behind = source(point(0, 2), ...grid(1, 1, () => 3));
    const dust: Layer = { distance: 2, depth: () => bands((b) => Math.log(2) * (16 - b)) };
    const near = { distance: 1, emission: [point(0, 1)] };
    const a = observe([near, behind, dust], camera());
    const wrong = observe([behind, { ...dust, distance: 0.5 }, near], camera());
    for (let b = 0; b < 16; b++) close(a[b]!, 1 + 5 / 2 ** (16 - b));
    expect(difference(wrong, a)).toBeGreaterThan(0.5);
    expect(difference(observe([behind, near], camera()), a)).toBeGreaterThan(1);
  });

  it('O05 preserves 100,000 contributions and bounds replacing a compact cluster by a cell after PSF', () => {
    const cluster = Array.from({ length: 100_000 }, (_, i) => point(((i % 100) - 49.5) * 1e-6, 1e-5));
    close(total(observe([{ distance: 1, emission: cluster }], camera())), 1);
    // A symmetric subset suffices for the much costlier pixel-by-pixel comparison.
    const subset = Array.from({ length: 10 }, (_, i) => point((i - 4.5) * 1e-5, 0.1));
    const field = grid(1, 0.0001, () => 1e8);
    const q = { ...camera(11, 0.01), fwhm: 2 };
    expect(difference(observe([source(...subset)], q), observe([source(...field)], q))).toBeLessThan(psf);
    const fine = { ...q, pitch: 0.00001 };
    expect(difference(observe([source(...subset)], fine), observe([source(...field)], fine))).toBeGreaterThan(0.1);
  });

  it('O06 integrates even sub-frame flashes across negative epochs and 2 or 200 partitions', () => {
    const pulse = lightCurve(
      [
        [0, 0],
        [0.001, 33],
        [0.002, 0],
        [0.033, 0],
      ],
      true,
    );
    const scene: Scene = (t) => [source(point(0, pulse(t)))];
    const q = { ...detector, start: -0.0004, end: 0.3296 };
    const steady = expose(() => [source(point(0, 1))], q)[0]!;
    for (const steps of [1, 2, 200]) close(expose(scene, { ...q, steps })[0]!, steady);
    close(pulse({ start: -0.001, end: 0.001 }), 8.25);
    expect(pulse({ start: 0.01, end: 0.02 })).toBe(0);
  });

  it('O07 uses absolute epochs for a nonperiodic transient and refuses extrapolation', () => {
    const transient = lightCurve([
      [0, 0],
      [1, 10],
      [3, 2],
    ]);
    close(transient({ start: 0, end: 3 }), 17 / 3);
    close(transient({ start: 2, end: 3 }), 4);
    close(transient({ start: 0, end: 1 }), 5);
    expect(() => transient({ start: 3, end: 4 })).toThrow(/epochs/);
  });
});

describe('transport and geometry', () => {
  it('O08 produces four distinct images from one variable emitter with absolute gains and delays', () => {
    const paths = images(0, 0.2);
    expect(paths).toHaveLength(4);
    expect(new Set(paths.map((p) => [p.x, p.y].join()))).toHaveLength(4);
    const beams = lensed(paths, 0.01, 2, { start: 3, end: 4 }, (t) => flat(t.start));
    for (const [i, p] of paths.entries()) {
      const beta = sourcePlane(p, 0.2);
      expect(Math.hypot(beta.x, beta.y)).toBeLessThan(exact);
      const axis = p.y === 0 ? 0.8 : 1.2;
      close(Math.hypot(p.x, p.y), 1 / axis);
      close(p.gain, 1 / (0.4 * axis));
      const delay = p.y === 0 ? 0 : 1 / 0.8 - 1 / 1.2;
      close(beams[i]!.flux[0]!, (3 - delay) / (0.4 * axis));
    }
    const host = grid(1, 0.1, () => 10);
    const frame = observe([source(...beams, ...host)], camera());
    close(frame[0]!, 0.1 + 6 / 0.32 + (2 * (3 - 1 / 0.8 + 1 / 1.2)) / 0.48);
    expect(() => images(0, 0)).toThrow(/finite source/);
  });

  it('O09/O17 compares a moving lunar mask with circle overlap at two sites during the 2024 eclipse', async () => {
    const ep = loadEphemeris();
    await ep.prepare(instant(Date.UTC(2024, 3, 8)).tdbSec);
    for (const [minute, latitude, longitude] of [
      [42, 32.78, -96.8],
      [10, 32.78, -96.8],
      [42, 40.71, -74],
    ] as const) {
      const { moon, sun } = observeSky(ep, { latitude, longitude, height: 0 }, Date.UTC(2024, 3, 8, 18, minute));
      const d = angle(moon.direction, sun.direction),
        r = sun.angularRadius,
        m = moon.angularRadius;
      close(Math.sin(m), MOON_RADIUS_KM / moon.distanceKm);
      expect(moon.illuminatedFraction).toBeLessThan(0.00001);
      const disc = grid(128, 2 * r, (x, y) => Number(Math.hypot(x, y) <= r));
      const mask: Layer = {
        distance: moon.distanceKm,
        depth: (p) => flat(Math.hypot(p.x - d, p.y) <= m ? Infinity : 0),
      };
      const visible = total(observe([source(...disc), mask], camera())) / (Math.PI * r ** 2);
      if (minute === 42 && latitude === 32.78) {
        expect(d + r).toBeLessThan(m);
        expect(visible).toBe(0);
      } else {
        const segment = (a: number, b: number) => {
          const t = Math.acos((d ** 2 + a ** 2 - b ** 2) / (2 * a * d));
          return a ** 2 * (t - Math.sin(2 * t) / 2);
        };
        close(visible, 1 - (segment(r, m) + segment(m, r)) / (Math.PI * r ** 2), geometry);
      }
    }
  });

  it('O10 distinguishes a translucent ring in front of a surface from one behind it', () => {
    const ring: Layer = { distance: 2, depth: () => flat(Math.log(2)), emission: [point(0, 1)] };
    const disc: Layer = { distance: 3, depth: () => flat(Infinity), emission: [point(0, 4)] };
    const sky = source(point(0, 10));
    close(observe([sky, ring, disc], camera())[0]!, 3);
    close(observe([sky, ring, { ...disc, distance: 1 }], camera())[0]!, 4);
  });

  it('O11 carries a scattering tail with a moving nucleus and reverses it with illumination', () => {
    const comet = (x: number, sun: number) => {
      const dust = grid(3, 0.3, () => 0).map((p) => ({
        ...p,
        radiance: scatter([point(sun, 2)], (light) => flat(p.x * light.x < 0 ? 1 : 0)),
      }));
      return observe(
        [source(point(0, 1), ...dust), { distance: 1, shift: (p) => ({ x: p.x + x, y: p.y }) }],
        camera(5, 0.1, 3),
      );
    };
    close(comet(0, 1)[16]!, 0.02);
    close(comet(0.1, -1)[4 * 16]!, 0.02);
    close(comet(0.1, -1)[(5 + 3) * 16]!, 1);
    close(total(comet(0.1, -1)), 1.06);
  });

  it('O12 changes projected position and Lambert brightness with observer and epoch', () => {
    const scene: Scene = ({ start, end }, [x]) => {
      const t = (start + end) / 2;
      const flux = scatter([point(t, Math.PI)], (p) => flat(Math.max(0, Math.cos(p.x)) / Math.PI));
      return [source({ x: 0.1 * (t - x), y: 0, flux })];
    };
    const q = { ...detector, camera: camera(7, 0.1, 1), start: -0.5, end: 0.5 };
    const base = expose(scene, q);
    close(expose(scene, { ...q, start: 0.5, end: 1.5 })[4]!, base[3]! * Math.cos(1));
    close(expose(scene, { ...q, observer: [1, 0, 0] })[2]!, base[3]!);
    expect(expose(scene, { ...q, start: 1.5, end: 2.5 })[5]).toBe(0);
  });

  it('O13 integrates a streak by residence time and rejects a single frame sample', () => {
    const moving: Scene = ({ start, end }) => [source(point(0.5 * (start + end - 1), 1))];
    const q = { ...detector, camera: camera(5, 0.2, 1) };
    const trail = expose(moving, { ...q, steps: 100 });
    for (const v of trail) close(v, expose(moving, q)[2]! / 5);
    expect(difference(expose(moving, q), trail)).toBeGreaterThan(1);
  });

  it('O14 integrates the scattering kernel against both parts of the incoming light', () => {
    const incoming = [point(0, 2), ...grid(1, 1, () => 1)];
    const at = (theta: number) =>
      scatter(incoming, (p) => flat((3 * (1 + Math.cos(p.x - theta) ** 2)) / (16 * Math.PI)));
    close(at(0)[0]!, 9 / (8 * Math.PI));
    close(at(Math.PI / 2)[0]!, at(0)[0]! / 2);
  });

  it('O15 crosses the longitude cut without a seam or counting resolved stars twice', () => {
    const q = { ...camera(4, 0.01, 1), x: Math.PI };
    const background = { x: -Math.PI, y: 0, dx: 0.04, dy: 0.01, radiance: flat(1) };
    const star = point(-Math.PI + 0.005, 0.0001);
    const split = observe([source(background, star)], q);
    close(total(split), 0.0005);
    close(split[0]!, split[48]!);
    close(split[32]!, 0.0002);
    const baked = { ...background, radiance: flat(1.25) };
    expect(difference(observe([source(baked, star)], q), split)).toBeGreaterThan(0.19);
  });

  it('O16/O18 bends external light and attenuates local emission only through the lower column', () => {
    const layers: Layer[] = [
      source(point(0, 8), ...grid(1, 0.01, () => 80_000)),
      { distance: 2, shift: (p) => ({ x: p.x + 0.01, y: p.y }), depth: () => flat(Math.log(4)) },
      { distance: 1, emission: [point(0, 6)] },
      { distance: 0, depth: () => flat(Math.log(2)) },
    ];
    const image = observe(layers, camera(3, 0.01, 1));
    close(image[16]!, 3);
    close(image[32]!, 2);
    expect(difference(observe(layers.slice(0, 3), camera(3, 0.01, 1)), image)).toBeGreaterThan(0.9);
  });
});

describe('holdouts using the same observation operators', () => {
  it('M31 combines a foreground, dust, resolved stars and extended emission at every scale', () => {
    const back = source(point(-0.015, 2), point(0.015, 3), ...grid(8, 0.08, () => 100));
    const dust: Layer = { distance: 2, depth: (p) => flat(p.x > 0 ? Math.log(4) : 0) };
    const front = { distance: 1, emission: [point(0.015, 1)] };
    for (const n of [1, 7, 32]) {
      const q = camera(n, 0.08 / n);
      const actual = observe([back, dust, front], q);
      const stars = observe([source(point(-0.015, 2), point(0.015, 1.75))], q);
      const diffuse = observe([source(...grid(2, 0.08, (x) => (x < 0 ? 100 : 25)))], q);
      close(total(actual), 4.15);
      expect(
        difference(
          actual,
          stars.map((v, i) => v + diffuse[i]!),
        ),
      ).toBeLessThan(exact);
    }
  });

  it('Crab adds steady nebular counts to a variable point even with seeing', () => {
    const pulse = lightCurve(
      [
        [0, 0],
        [0.003, 2],
        [0.033, 0],
      ],
      true,
    );
    const field = grid(4, 0.004, () => 2e4);
    const q = { ...detector, camera: { ...camera(7, 0.001), fwhm: 2 }, end: 0.033 };
    const combined = expose((t) => [source(...field, point(0, pulse(t)))], q);
    const steady = expose(() => [source(...field)], q);
    const star = expose(() => [source(point(0, 1))], q);
    expect(
      difference(
        combined,
        steady.map((v, i) => v + star[i]!),
      ),
    ).toBeLessThan(exact);
  });

  it('an Einstein ring preserves surface brightness and magnifies flux by its area', () => {
    const radius = 0.01,
      size = 0.25;
    const field = grid(160, 3 * radius, (x, y) => {
      const beta = sourcePlane({ x: x / radius, y: y / radius }, 0);
      return Math.hypot(beta.x, beta.y) < size ? 3 : 0;
    });
    const q = camera(160, (3 * radius) / 160);
    const ring = observe([source(...field)], q);
    close(total(ring), 3 * Math.PI * radius ** 2 * 4 * size, geometry);
    close(ring.reduce((max, v) => Math.max(max, v), 0) / q.pitch ** 2, 3);
    expect(ring[16 * (80 * 160 + 80)]).toBe(0);
  });

  it('a double quasar has two images with the SIS flux ratio and the same source plane', () => {
    const paths = images(0.4, 0);
    expect(paths).toHaveLength(2);
    for (const path of paths) close(sourcePlane(path, 0).x, 0.4);
    const pair = lensed(paths, 0.01, 1, { start: 0, end: 1 }, () => flat(4));
    close(pair[1]!.flux[0]! / pair[0]!.flux[0]!, 1.4 / 0.6);
    close(total(observe([source(...pair)], camera())), 20);
  });

  it.each([0, 0.2])('transit or luminous eclipsing binary with foreground flux %s', (flux) => {
    const star = grid(128, 0.1, (x, y) => (Math.hypot(x, y) < 0.05 ? 1 / (Math.PI * 0.05 ** 2) : 0));
    const transit: Scene = ({ start, end }) => {
      const x = (0.1 * (start + end)) / 2;
      return [
        source(...star),
        {
          distance: 1,
          depth: (p) => flat(Math.hypot(p.x - x, p.y) < 0.025 ? Infinity : 0),
          emission: [point(x, flux)],
        },
      ];
    };
    const at = (t: number) => expose(transit, { ...detector, start: t - 0.001, end: t + 0.001 })[0]!;
    close(at(0) / at(1), (0.75 + flux) / (1 + flux), geometry);
  });

  it('accepts calibrated measurements and rejects missing coverage, Hα-only and M87* radio input', () => {
    const m: Measurement = {
      source: 'synthetic continuum',
      epoch: 'J2000',
      frame: 'local equal-area',
      unit: 'W m^-2 sr^-1 nm^-1',
      sourceFwhmRad: 0.001,
      bandCentresNm: BAND_CENTRE_NM,
      bandWidthNm: 25,
      cells: grid(1, 0.1, () => 3).map((p) => ({ ...p, covered: true, sigma: flat(0.1) })),
    };
    close(total(observe([source(...calibrated(m))], camera())), 0.03);
    for (const change of [
      { bandCentresNm: [656.3] },
      { bandCentresNm: [1.3e6] },
      { bandWidthNm: 5 },
      { unit: 'Jy/beam' },
      { source: '' },
      { sourceFwhmRad: NaN },
      { frame: 'unknown' },
      { cells: [{ ...m.cells[0]!, covered: false }] },
      { cells: [{ ...m.cells[0]!, sigma: flat(-1) }] },
    ])
      expect(() => calibrated({ ...m, ...change })).toThrow();
  });
});

// Remove one operation from a fixed experiment. The reference vector follows directly from
// interval mean 2, attenuation 1/2, reflected flux π × (1/π) and a unit cell of radiance 3.
it('rejects each single omission against the same analytic detector samples', () => {
  const q = { ...detector, camera: camera(3, 0.1, 1) };
  const curve = lightCurve([
    [0, 0],
    [0.5, 4],
    [1, 0],
  ]);
  const count = (542.5e-9 * 25) / (6.62607015e-34 * 299792458);
  const expected = [count, 0.03 * count, count];
  const experiment = (omit?: string) =>
    expose(
      (t) => [
        { distance: 3, emission: omit === 'atom' ? [] : [point(0, omit === 'time' ? 4 : curve(t))] },
        {
          distance: 2,
          depth: omit === 'depth' ? undefined : () => flat(Math.log(2)),
          shift: omit === 'shift' ? undefined : (p) => ({ x: p.x - 0.1, y: p.y }),
        },
        { distance: 1, emission: omit === 'cell' ? [] : grid(1, 0.1, () => 3) },
        {
          distance: 0,
          emission:
            omit === 'scatter' ? [] : [{ x: 0.1, y: 0, flux: scatter([point(0, Math.PI)], () => flat(1 / Math.PI)) }],
        },
      ],
      q,
    );
  expect(difference(experiment(), expected)).toBeLessThan(exact);
  for (const op of ['atom', 'cell', 'shift', 'depth', 'scatter', 'time'])
    expect(difference(experiment(op), expected), op).toBeGreaterThan(0.01);
});

it('fails closed on invalid physical inputs and ambiguous screen order', () => {
  for (const value of [-1, NaN, Infinity]) expect(() => observe([source(point(0, value))], camera())).toThrow();
  expect(() => transport([source(point(0, 1)), { distance: 1, depth: () => flat(-1) }])).toThrow();
  expect(() => transport([source(point(0, 1)), source(point(0, 2))])).toThrow();
  expect(() => expose(() => [], { ...detector, response: flat(1.01) })).toThrow();
  expect(() => expose(() => [], { ...detector, end: 0 })).toThrow();
  expect(() => observe([source({ x: 0, y: 0, flux: [1, 2, 3] })], camera())).toThrow();
  expect(() => observe([], camera(0))).toThrow();
});
