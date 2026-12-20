// The planets the renderer draws against an independent observer. The image is rebuilt in Float64 from the sky, the
// published constants, the air and the projection: a ray traced spheroid lit from its own place, through the pixel
// integral of the detector's profile, in lux per pixel for X, Y, Z and the scotopic channel. It shares with the renderer the
// definition of the profile (width, floor, reach), never its disc coordinates, its tangent rotation or its packing.
// The same file runs in a checkout of an older revision, which is how a changed image reference is judged.
//   node --experimental-transform-types checks/observer.mts [case name part]
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { SCALE_TARGETS } from '../spec/scale.ts';
import { PLANETS } from '../src/astro/bodies.ts';
import type { Sky } from '../src/astro/sky.ts';
import { cross, scale, unit, type Mat3, type Vec3 } from '../src/astro/vec.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import { projectInto, projection, type View } from '../src/render/projection.ts';
import type { Options, Place } from '../src/render/state.ts';
import { benign, launchChrome, root, startServer } from './browser.mts';
import { directBeam } from './direct-beam.ts';
import { FIXTURES } from './surface-fixtures.ts';
import { named, shard } from './shard.ts';
import { around, profile, samples, whole, type Scene } from './surface-oracle.ts';

interface Case {
  name: string;
  planet: string;
  t: string;
  lat?: number;
  lon?: number;
  /** Radius the planet should have on the target, pixels, or the field of view in degrees. */
  radius?: number;
  fov?: number;
  /** Place of the planet from the centre of the image, as a share of its half height: right, up. */
  off?: [number, number];
  seeing?: number;
  instrument?: number;
  /** A synthetic surface model put on the planet (surface-fixtures.ts). It says nothing about the body. */
  surface?: 'jupiter' | 'sun';
  /** An imaginary angular radius, radians: resolves fine detail at a field of view where float32 places the body well. */
  size?: number;
}
const T = {
  jupiter: '2026-01-14T23:00:00Z',
  venus: '2026-11-20T04:30:00Z',
  saturn: '2026-10-04T23:30:00Z',
  uranus: '2026-11-25T23:30:00Z',
};
const CASES: Case[] = [
  // The scenes of check:invariants that show a planet.
  { name: 'scene jupiter', planet: 'jupiter', t: '2026-06-21T19:20:00Z', lat: 50.45, lon: 30.52, fov: 0.3, seeing: 2 },
  { name: 'scene noon', planet: 'venus', t: '2026-06-21T09:30:00Z', lat: 50.45, lon: 30.52, fov: 2 },
  { name: 'scene twilight', planet: 'venus', t: '2026-06-21T19:05:00Z', lat: 50.45, lon: 30.52, fov: 90 },
  { name: 'scene twilight', planet: 'jupiter', t: '2026-06-21T19:05:00Z', lat: 50.45, lon: 30.52, fov: 90 },
  // From a point to a resolved disc, in both seasons of phase.
  ...[0.05, 0.3, 0.69, 0.71, 2, 8, 20].flatMap((radius) => [
    { name: 'opposition', planet: 'jupiter', t: T.jupiter, lat: -17, lon: 0, radius },
    { name: 'crescent', planet: 'venus', t: T.venus, lat: 0, lon: 0, radius, off: [0.13, -0.21] as [number, number] },
  ]),
  { name: 'wide profile', planet: 'jupiter', t: T.jupiter, lat: -17, lon: 0, radius: 8, instrument: 60 },
  { name: 'off axis', planet: 'jupiter', t: T.jupiter, lat: -17, lon: 0, fov: 40, off: [1.2, 0.7] },
  { name: 'off axis', planet: 'saturn', t: T.saturn, lat: 0, lon: 0, fov: 8, off: [-1.4, -0.8] },
  { name: 'pole on', planet: 'uranus', t: T.uranus, lat: 0, lon: 0, radius: 12 },
  { name: 'tilted', planet: 'saturn', t: T.saturn, lat: 0, lon: 0, radius: 12, off: [0.4, 0.3] },
  { name: 'half phase', planet: 'mercury', t: '2026-02-19T18:00:00Z', lat: 0, lon: 0, radius: 6 },
  // Three models over the same primitives, through the production buffers and passes.
  { name: 'banded', planet: 'jupiter', t: T.jupiter, lat: -17, lon: 0, radius: 3, surface: 'jupiter' },
  { name: 'banded', planet: 'jupiter', t: T.jupiter, lat: -17, lon: 0, radius: 15, surface: 'jupiter' },
  { name: 'banded', planet: 'jupiter', t: T.jupiter, lat: -17, lon: 0, radius: 110, surface: 'jupiter' },
  { name: 'granulated', planet: 'uranus', t: T.uranus, lat: 0, lon: 0, radius: 12, surface: 'sun' },
  { name: 'granulated', planet: 'uranus', t: T.uranus, lat: 0, lon: 0, radius: 2500, surface: 'sun', size: 0.05 },
];
const WIDTH = 640,
  HEIGHT = 360;
const wanted = named[0] ?? '';
// The detector's profile: Moffat β = 3 of this FWHM, cut where it falls to 10⁻⁴ of white, from 3 FWHM to 128 pixels
// or 6 FWHM, whichever is more.
const ALPHA = 0.5 / Math.sqrt(2 ** (1 / 3) - 1);
const pointReach = (fwhm: number, peak: number) =>
  Math.min(
    Math.max(128, 6 * fwhm),
    Math.max(3 * fwhm, ALPHA * fwhm * Math.sqrt(Math.max(0, Math.cbrt(peak / 1e-4) - 1))),
  );

interface Runtime {
  renderer: RenderState & Inspected;
  sky: Sky;
  state: { view: View; options: Options; place: Place };
}
const { server, url } = await startServer(5210);
const browser = await launchChrome();
const errors: string[] = [],
  rows: object[] = [],
  failures: string[] = [];
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  let loaded = '';
  const labelOf = (c: (typeof CASES)[number]) => `${c.name} ${c.planet} ${c.radius ? 'r=' + c.radius : 'fov=' + c.fov}`;
  for (const c of shard(CASES.filter((c) => labelOf(c).includes(wanted)))) {
    const label = labelOf(c);
    const query = `t=${c.t}&lat=${c.lat ?? 0}&lon=${c.lon ?? 0}&h=0&look=${c.planet}&fov=5&rate=0&terrain=0&land=field&milkyway=0&labels=0&glare=0&eye=0&seeing=0&presentation=native`;
    if (loaded !== query) {
      await page.goto(url + '?' + query);
      await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
        timeout: 180_000,
      });
      assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
      loaded = query;
    }
    const shot = await page.evaluate(
      async ({ c, surface }) => {
        const { renderer: r, sky, state } = (window as unknown as { stellune: Runtime }).stellune;
        const index = sky.planets.findIndex((p) => p.name === c.planet),
          body = sky.planets[index]!,
          height = r.targets!.height;
        r.points.probe = { body: index };
        // The body keeps its surface brightness. With its own flux over the larger disc it fell to a hundred of the
        // smallest steps of half-float, and the check measured their rounding.
        if (c.size)
          Object.assign(body, {
            angularRadius: c.size,
            magnitude: body.magnitude - 5 * Math.log10(c.size / body.angularRadius),
          });
        const apparent = r.apparent(body.direction),
          [x, y] = c.off ?? [0, 0];
        const fov = c.fov ? (c.fov * Math.PI) / 180 : 2 * Math.atan((body.angularRadius * height) / 2 / c.radius!);
        // Turn the camera so that the planet stands off the axis. The exact place comes from the projection.
        const half = Math.tan(Math.min(fov, 1) / 2);
        const view = {
          fov,
          elevation: Math.asin(apparent[2]) - Math.atan(y * half),
          azimuth:
            Math.atan2(apparent[0], apparent[1]) -
            Math.atan(x * half) / Math.max(0.2, apparent[2] < 1 ? Math.sqrt(1 - apparent[2] ** 2) : 1),
        };
        const lighting = r.frame.lighting,
          planet = lighting.planets[index]!;
        if (planet.surface !== surface || c.size) {
          planet.surface = surface;
          lighting.sky = undefined; // light it again
        }
        r.readapt();
        const options = { ...state.options, seeing: c.seeing ?? 0, instrument: c.instrument ?? 0 };
        r.render(sky, view, options, 0, 123.456, 1);
        // Before the next frame of the app itself changes them.
        const { width } = r.targets!,
          pixelAngle = r.view.pixelAngle;
        const [image, meter] = await Promise.all([r.readScene(0, 0, width, height, 'points'), r.readAdaptation()]);
        const bytes = new Uint8Array(image.data.buffer);
        let encoded = '';
        for (let i = 0; i < bytes.length; i += 16384) encoded += String.fromCharCode(...bytes.subarray(i, i + 16384));
        const lit = r.frame.lighting.planets[index]!;
        return {
          view,
          width,
          height,
          apparent,
          pixelAngle,
          exposure: meter[0]!,
          encoded: btoa(encoded),
          direction: body.direction,
          toSun: body.toSun,
          enuToBody: body.enuToBody,
          distance: body.distanceKm,
          flux: Array.from(lit.irradiance),
          place: JSON.parse(JSON.stringify(state.place)) as Place,
        };
      },
      { c, surface: c.surface && FIXTURES[c.surface] },
    );

    // ---- the observer
    const bytes = Buffer.from(shot.encoded, 'base64'),
      pixels = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    const { view, width, height } = shot,
      d = shot.direction as Vec3,
      at = shot.apparent as Vec3;
    const p = projection(view, width, height);
    const place = (v: Vec3) => {
      const out: [number, number] = [0, 0];
      assert.ok(projectInto(out, p, v));
      return out;
    };
    const centre = place(at);
    // How the screen moves with the sky at the planet, by differences of the projection itself.
    const e1 = unit(cross(at, [0, 0, 1])),
      e2 = cross(e1, at),
      step = 1e-5;
    const slope = (e: Vec3) => {
      const move = (s: number) => place(unit([at[0] + s * e[0], at[1] + s * e[1], at[2] + s * e[2]]));
      const a = move(step),
        b = move(-step);
      return [(a[0] - b[0]) / (2 * step), -(a[1] - b[1]) / (2 * step)] as const; // pixels right, up per radian
    };
    const [a, b] = [slope(e1), slope(e2)],
      det = a[0] * b[1] - a[1] * b[0],
      scaleUp = Math.sqrt(det);
    assert.ok(det > 0, 'East is right of north as the observer sees them');
    // The sky direction that moves right on the screen, then the one that moves up, at right angles to it.
    const turn = Math.atan2(a[1] - b[0], a[0] + b[1]);
    const inFrame = (x: number, y: number): Vec3 => [0, 1, 2].map((i) => x * e1[i]! + y * e2[i]!) as Vec3;
    const right = inFrame(Math.cos(turn), -Math.sin(turn)),
      up = inFrame(Math.sin(turn), Math.cos(turn));
    // Refraction lifts the planet's image without turning it: carry the tangents from the apparent to the true place.
    const axis = cross(at, d),
      sine = Math.hypot(...axis);
    const carry = (v: Vec3): Vec3 => {
      if (sine < 1e-12) return v;
      const k = scale(axis, 1 / sine),
        c = Math.sqrt(1 - sine * sine),
        kv = cross(k, v),
        along = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
      return [0, 1, 2].map((i) => v[i]! * c + kv[i]! * sine + k[i]! * along * (1 - c)) as Vec3;
    };
    const [equatorial, polar] = PLANETS.find((q) => q.name === c.planet)!.radius;
    const r = (c.size ?? Math.asin(equatorial / shot.distance)) * scaleUp,
      pa = shot.pixelAngle;
    const seeing = (c.seeing ?? 0) * Math.pow(1 / Math.max(at[2], 0.02), 0.6);
    const fwhm = Math.max(1.6, Math.hypot(seeing, c.instrument ?? 0) / 206265 / pa),
      alpha = ALPHA * fwhm;
    const beam = directBeam(shot.place, at[2], shot.flux),
      omega = 1 / (scaleUp * scaleUp);
    const reach = pointReach(fwhm, (((Math.max(...beam) * shot.exposure) / omega) * 2) / (Math.PI * alpha * alpha));
    const scene: Scene = {
      direction: d,
      right: carry(right),
      up: carry(up),
      toSun: shot.toSun as Vec3,
      enuToBody: shot.enuToBody as Mat3,
      flat: polar / equatorial,
      r,
      alpha,
      reach,
    };
    // Nodes closer than the profile is wide where it is steep, a few where only its wing arrives.
    // Detail finer than 200 radians averages out of a small disc and out of the total.
    const model = c.surface && FIXTURES[c.surface],
      smooth = model && { ...model, waves: model.waves.filter((w) => Math.hypot(...w.k) <= 200) };
    scene.surface = smooth;
    const K = profile(alpha, reach),
      small = r < 40;
    const { light, total: area } = samples(scene, small ? Math.max(model ? 96 : 48, Math.ceil((14 * r) / alpha)) : 96),
      far = samples(scene, 24).light;
    if (!small) {
      // A disc of many profile widths: some of its pixels one by one, against its total light.
      scene.surface = model;
      let delta = 0,
        sum = 0,
        gain = 0;
      for (let i = 0; i < 80; i++) {
        const spot = (share: number, middle: number, size: number) =>
          Math.floor(Math.min(size - 1, Math.max(0, middle + ((share % 1) - 0.5) * Math.min(size, 2.2 * r))));
        const x = spot(i * 0.61803, centre[0], width),
          y = spot(i * 0.41421, centre[1], height);
        const value = ((pixels[4 * (y * width + x) + 1]! / shot.exposure) * omega) / beam[1]!;
        const expected = around(scene, area, x + 0.5 - centre[0], centre[1] - y - 0.5, 500);
        delta += Math.abs(value - expected);
        sum += expected;
        gain += value;
      }
      const row = {
        name: label,
        elevation: Math.asin(at[2]),
        r,
        fwhm,
        reach,
        flux: Math.abs(gain / sum - 1),
        l1: delta / sum,
      };
      const missed = (['flux', 'l1'] as const).filter((k) => !(row[k] <= SCALE_TARGETS[k]));
      rows.push({ ...row, missed });
      if (missed.length) failures.push(`${label}: ${missed.join(', ')}`);
      console.log(
        `${label.padEnd(30)} ${((row.elevation * 180) / Math.PI).toFixed(0).padStart(2)}° up  r ${r.toFixed(0)} px, 80 pixels  mean ${(100 * row.flux).toFixed(3)}%  L1 ${(100 * row.l1).toFixed(3)}%${missed.length ? '  MISSED ' + missed.join(', ') : ''}`,
      );
      continue;
    }
    const sums = [0, 0, 0, 0];
    for (let i = 0; i < pixels.length; i++) sums[i % 4]! += ((pixels[i]! / shot.exposure) * omega) / beam[i % 4]!;
    /** The drawn image, scaled to the observer's light, against the observer's at this offset from the expected place. */
    const against = (ox: number, oy: number) => {
      let l1 = 0,
        total = 0;
      const m = [0, 0, 0, 0],
        share = new Float64Array(width * height);
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const dx = x + 0.5 - centre[0] - ox,
            dy = centre[1] - y - 0.5 - oy;
          if (Math.abs(dx) < r + reach + 1 && Math.abs(dy) < r + reach + 1)
            total += share[y * width + x] = whole(Math.hypot(dx, dy) < r + 8 * alpha ? light : far, K, dx, dy);
        }
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const i = y * width + x,
            value = ((pixels[4 * i + 1]! / shot.exposure) * omega) / beam[1]! / sums[1]!,
            expected = share[i]! / total;
          l1 += Math.abs(value - expected);
          m[0]! += (x + 0.5) * value;
          m[1]! -= (y + 0.5) * value;
          m[2]! += (x + 0.5) * expected;
          m[3]! -= (y + 0.5) * expected;
        }
      return { l1, total, x: m[0]! - m[2]!, y: m[1]! - m[3]! };
    };
    // The photocentre, in seconds of arc, then the shape about it. Near the horizon the renderer and the observer take
    // the bending from one table by different interpolation.
    const first = against(0, 0),
      offset = Math.hypot(first.x, first.y),
      bent = Math.asin(Math.min(1, sine));
    const second = offset > 0.01 ? against(first.x, first.y) : first;
    const row = {
      name: label,
      elevation: Math.asin(at[2]),
      r,
      fwhm,
      reach,
      share: first.total,
      offset,
      arcsec: (offset / scaleUp) * 206265,
      bent: bent * 206265,
      flux: Math.max(...sums.map((v) => Math.abs(v / first.total - 1))),
      l1: second.l1,
      shift: Math.hypot(second.x, second.y),
    };
    const missed: string[] = (['l1', 'shift'] as const).filter((k) => !(row[k] <= SCALE_TARGETS[k]));
    if (!(offset <= SCALE_TARGETS.shift + bent * 1e-3 * scaleUp)) missed.push('place');
    // Below 10° the light is judged against the transmittance table's own residual, which no planet kernel can change.
    if (!(row.flux <= (row.elevation > Math.PI / 18 ? SCALE_TARGETS.flux : 0.01))) missed.push('flux');
    rows.push({ ...row, missed });
    if (missed.length) failures.push(`${label}: ${missed.join(', ')}`);
    console.log(
      `${label.padEnd(30)} ${((Math.asin(at[2]) * 180) / Math.PI).toFixed(0).padStart(2)}° up  r ${r.toFixed(3).padStart(7)} px  FWHM ${fwhm.toFixed(2)}  in view ${row.share.toFixed(4)}  XYZV ${(100 * row.flux).toFixed(3)}%  place ${row.offset.toFixed(4)} px  shape L1 ${(100 * row.l1).toFixed(3)}%${missed.length ? '  MISSED ' + missed.join(', ') : ''}`,
    );
  }
} finally {
  await browser.close();
  await server.close();
}
mkdirSync(root + 'checks/out', { recursive: true });
writeFileSync(root + 'checks/out/observer.json', JSON.stringify(rows, null, 1));
assert.deepEqual(errors, []);
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('ok:', rows.length, 'planets as an independent observer sees them');
