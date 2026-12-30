// An observer of the planets that shares with the renderer only the definition of the detector's profile: the judge of
// checks/observer.mts, which draws the next planets meanwhile (pool.ts).
import assert from 'node:assert/strict';
import { SCALE_TARGETS } from '../spec/scale.ts';
import { PLANETS } from '../src/astro/bodies.ts';
import { cross, scale, unit, type Mat3, type Vec3 } from '../src/astro/vec.ts';
import { projectInto, projection, type View } from '../src/render/projection.ts';
import type { Place } from '../src/render/state.ts';
import { directBeam } from './direct-beam.ts';
import { FIXTURES } from './surface-fixtures.ts';
import { around, profile, samples, whole, type Scene } from './surface-oracle.ts';

export interface Case {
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
/** The drawn image of a planet, and the sky, the air and the camera that it was drawn from. */
export interface Shot {
  /** XYZV of every pixel in the exposure's unit. */
  pixels: Float32Array;
  view: View;
  width: number;
  height: number;
  apparent: readonly number[];
  pixelAngle: number;
  exposure: number;
  direction: readonly number[];
  toSun: readonly number[];
  enuToBody: readonly (readonly number[])[];
  distance: number;
  flux: number[];
  place: Place;
}
// The detector's profile: Moffat β = 3 of this FWHM, cut where it falls to 10⁻⁴ of white, from 3 FWHM to 128 pixels
// or 6 FWHM, whichever is more.
const ALPHA = 0.5 / Math.sqrt(2 ** (1 / 3) - 1);
const pointReach = (fwhm: number, peak: number) =>
  Math.min(
    Math.max(128, 6 * fwhm),
    Math.max(3 * fwhm, ALPHA * fwhm * Math.sqrt(Math.max(0, Math.cbrt(peak / 1e-4) - 1))),
  );

/** Where the observer finds the planet on the target, how it is turned there, and what light comes from it. */
export function seenBy(c: Pick<Case, 'planet' | 'size' | 'seeing' | 'instrument'>, shot: Shot) {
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
  return { scene, centre, beam, omega, fwhm, scaleUp, sine, elevation: Math.asin(at[2]) };
}

/** The planet as the observer sees it against the one drawn. */
export function judge(label: string, c: Case, shot: Shot) {
  const { pixels, width, height } = shot,
    { scene, centre, beam, omega, fwhm, scaleUp, sine, elevation } = seenBy(c, shot),
    { r, alpha, reach } = scene;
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
      elevation,
      r,
      fwhm,
      reach,
      flux: Math.abs(gain / sum - 1),
      l1: delta / sum,
    };
    const missed: string[] = (['flux', 'l1'] as const).filter((k) => !(row[k] <= SCALE_TARGETS[k]));
    const said = `${label.padEnd(30)} ${((row.elevation * 180) / Math.PI).toFixed(0).padStart(2)}° up  r ${r.toFixed(0)} px, 80 pixels  mean ${(100 * row.flux).toFixed(3)}%  L1 ${(100 * row.l1).toFixed(3)}%${missed.length ? '  MISSED ' + missed.join(', ') : ''}`;
    return { row, missed, said };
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
    elevation,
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
  // Below 10° the light is judged against the residual of the map of the rays, which no planet kernel can change.
  if (!(row.flux <= (row.elevation > Math.PI / 18 ? SCALE_TARGETS.flux : 0.01))) missed.push('flux');
  const said = `${label.padEnd(30)} ${((elevation * 180) / Math.PI).toFixed(0).padStart(2)}° up  r ${r.toFixed(3).padStart(7)} px  FWHM ${fwhm.toFixed(2)}  in view ${row.share.toFixed(4)}  XYZV ${(100 * row.flux).toFixed(3)}%  place ${row.offset.toFixed(4)} px  shape L1 ${(100 * row.l1).toFixed(3)}%${missed.length ? '  MISSED ' + missed.join(', ') : ''}`;
  return { row, missed, said };
}
