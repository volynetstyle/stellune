// The stars and planets on the GPU (points.wgsl): the survey's stars that the view needs (src/render/starTiles.ts),
// the planets of this instant, the cull pass that places, refracts and tests each one and writes the instances and
// the indirect draw, and the points pass that draws them into the points target.
import { PLANETS } from '../astro/bodies.ts';
import { starDirection, type Sky } from '../astro/sky.ts';
import { cross, solveLens } from '../physics/lens.ts';
import { reflectedIrradiance } from '../physics/sources.ts';
import { dot, type Vec3 } from '../astro/vec.ts';
import type { StarSurvey } from '../astro/survey.ts';
import { bindGroup, StructWriter, uniformBuffer } from './gpu.ts';
import { dispatch, type Pipelines } from './pipelines.ts';
import { POOL, StarTiles } from './starTiles.ts';
import { writeView, type LightingState, type ViewState } from './state.ts';
import type { PlaceState } from './atmosphere.ts';
import type { GpuTimer } from './timer.ts';

const ra = cross.ra * Math.PI / 180, dec = cross.dec * Math.PI / 180;
const zero: Vec3 = [0, 0, 0];
const paths = solveLens(cross);
// Moffat bulge with half-light radius 4.1 arcsec.
const components = [...paths.map(p => ({ ...p, fwhm: 0, magnitude: cross.magnitude - 2.5 * Math.log10(p.gain), slope: -1 })),
  { west: 0, north: 0, fwhm: cross.halfLight * 2 * Math.sqrt((Math.cbrt(2) - 1) / (Math.SQRT2 - 1)),
    magnitude: cross.galaxyMagnitude, slope: 1 }]
  .map(p => {
    const a = ra - p.west / (206265 * Math.cos(dec)), d = dec + p.north / 206265;
    const direction: Vec3 = [Math.cos(d)*Math.cos(a), Math.cos(d)*Math.sin(a), Math.sin(d)];
    return { direction, flux: reflectedIrradiance(p.magnitude, p.slope), fwhm: p.fwhm };
  });
export const MAX_BODIES = PLANETS.length + components.length;
const EMPTY_DRAW = new Uint32Array([6, 0, 0, 0]);

/** What the points pass needs of the frame's options. */
export interface PointOptions {
  instrument?: number;
  refraction: boolean;
  eye: boolean;
  seeing: number;
  darkSkyLimit: number;
}

export class Points {
  readonly uniform: GPUBuffer;
  readonly bodies: GPUBuffer;
  readonly instances: GPUBuffer;
  readonly drawArgs: GPUBuffer;
  /** The survey's stars on the GPU, and the groups of them the cull pass is dispatched over. */
  readonly stars: StarTiles;
  readonly starGroups: GPUBuffer;
  private readonly writer = new StructWriter(208);
  private readonly bodyWriter = new StructWriter(96 * MAX_BODIES);
  /** The lighting version the bodies buffer holds. */
  bodiesVersion = -1;
  /** The points target's radiance bound of the last frame drawn: adaptation reads that frame. */
  radiance = 0;
  /** Development checks may isolate a source without altering the eye or its flux. */
  declare probe?: { star: number } | { planet: number };
  /** The screen the stars are selected for, filled each frame. */
  private readonly clip = { right: [1, 0, 0] as Vec3, up: [0, 1, 0] as Vec3, x: 0, y: 0 };

  constructor(private readonly device: GPUDevice, private readonly p: Pipelines, survey: StarSurvey) {
    const B = GPUBufferUsage;
    this.uniform = uniformBuffer(device, 'point frame', this.writer.bytes);
    this.bodies = device.createBuffer({ label: 'bodies', size: 96 * MAX_BODIES, usage: B.STORAGE | B.COPY_DST });
    this.instances = device.createBuffer({ label: 'instances', size: 48 * (POOL + MAX_BODIES), usage: B.STORAGE });
    this.drawArgs = device.createBuffer({ label: 'draw args', size: 16, usage: B.STORAGE | B.INDIRECT | B.COPY_DST });
    this.stars = new StarTiles(device, survey);
    this.starGroups = device.createBuffer({
      label: 'visible star groups', size: this.stars.groups.byteLength, usage: B.STORAGE | B.COPY_DST,
    });
  }

  bindDraw(mask: GPUTextureView) {
    return bindGroup(this.device, 'points draw', this.p.drawLayout, [[0, this.uniform], [8, mask], [9, this.instances]]);
  }

  bindCull(sky: GPUTextureView, refraction: GPUTextureView, adaptation: GPUBuffer, mask: GPUTextureView) {
    return bindGroup(this.device, 'cull', this.p.cullLayout, [
      this.uniform, this.stars.buffer, this.bodies, this.instances, this.drawArgs, sky, refraction, adaptation, mask, [11, this.starGroups],
    ]);
  }

  /** Culls on the GPU and draws indirect into `pass` (the points target). */
  draw(
    encoder: GPUCommandEncoder, atmosphere: GPUBindGroup, cull: GPUBindGroup, draw: GPUBindGroup, pass: GPURenderPassDescriptor,
    sky: Sky, l: LightingState, v: ViewState, place: PlaceState, options: PointOptions, horizonSin: number, time: number,
    timer?: GpuTimer,
  ) {
    const { device } = this;
    const planets = l.planets;
    if (this.bodiesVersion !== l.version) {
      const bw = this.bodyWriter.reset();
      for (const b of planets)
        bw.vec3(b.direction).float(b.angularRadius).s16(b.irradiance).vec3(b.toSun).float(0);
      for (const p of components)
        bw.vec3(starDirection(sky, p.direction, zero, 0)).float(0).s16(p.flux).vec3(zero).float(p.fwhm);
      device.queue.writeBuffer(this.bodies, 0, bw.end());
      this.bodiesVersion = l.version;
    }
    const refraction = options.refraction;
    const pw = writeView(this.writer.reset(), v).float(time);
    pw.mat3(sky.gcrsToEnu).vec3(sky.observerAu).float(sky.yearsSinceJ2000).vec3(sky.beta).uint(POOL);
    pw.uint(MAX_BODIES)
      .uint(options.eye ? 0 : 1)
      .float(options.seeing)
      .float(options.darkSkyLimit);
    // Conservative cone to the farthest corner, including the sprite margin and
    // maximum atmospheric bending. Reject stars before refraction and projection.
    const maxBend = refraction ? place.maxBending : 0;
    const cone = v.starCone + maxBend + 1e-4;
    const floor = horizonSin - maxBend - 1e-4;
    pw.float(horizonSin)
      .float(refraction ? 1 : 0)
      .vec2(floor, Math.cos(Math.min(Math.PI, cone)));
    // sin(theta)/rho decreases radially for k in [1,2]. The largest lateral
    // component on each axis occurs on that axis, capped at the hemisphere.
    const clip = this.clip;
    clip.right = v.right;
    clip.up = v.up;
    clip.x = Math.sin(Math.min(Math.PI / 2, v.starX + maxBend + 1e-4));
    clip.y = Math.sin(Math.min(Math.PI / 2, v.starY + maxBend + 1e-4));
    const changed = this.stars.select(sky.gcrsToEnu, v.forward, cone, floor, clip);
    this.radiance = pointRadianceBound(v.pixelAngle, options.seeing, sky.planets, v.forward, cone, this.stars.brightest);
    pw.vec3(sky.observer.fromSun).float(sky.observer.deflection).float(this.radiance);
    if (changed && this.stars.count) {
      device.queue.writeBuffer(this.starGroups, 0, this.stars.groups, 0, this.stars.count);
    }
    if (import.meta.env.DEV) {
      const probe = this.probe;
      const seed = probe && ('star' in probe ? this.stars.slotOf(probe.star) ?? POOL + MAX_BODIES : POOL + probe.planet);
      pw.uint(seed === undefined ? 0 : seed + 1);
    }
    pw.float(options.instrument ?? 0).uint(planets.length);
    device.queue.writeBuffer(this.uniform, 0, pw.end());
    device.queue.writeBuffer(this.drawArgs, 0, EMPTY_DRAW);
    dispatch(encoder, this.p.cull, 1 + this.stars.count, 1, atmosphere, cull, timer?.pass(this.p.cull.label));
    if (import.meta.env.DEV) pass.timestampWrites = timer?.pass('points');
    const points = encoder.beginRenderPass(pass);
    points.setPipeline(this.p.points);
    points.setBindGroup(0, atmosphere);
    points.setBindGroup(1, draw);
    points.drawIndirect(this.drawArgs, 0);
    points.end();
  }
}

// The unit of the points target (stars and planets, src/render/shaders/points.wgsl). The target is rgba16float and
// holds XYZV radiance × exposure × s. The radiance of a point source grows as 1/(pixel solid angle) until seeing
// resolves it, and a planet's disc is as bright per steradian as its surface at every zoom: a narrow field at a dark
// sky's exposure goes past half-float's 65504 (Sirius at 1° on 400 px; Venus's disc at any zoom). s keeps the brightest
// radiance this frame can hold at POINTS_PEAK or below, and every reader divides it out again (common.wgsl
// pointsScale: points.wgsl writes, display.wgsl and adapt.wgsl read, inspect.ts for checks), so it changes the
// representation only. s = 1 unless the frame needs it.

/** The largest value s lets a texel of the points target reach: half of half-float's largest. As in common.wgsl. */
export const POINTS_PEAK = 32768;
/** Illuminance (lux) of a V = 0 source: 683 lm/W × Σ ȳ (nm) × 3.631e-11 W m⁻² nm⁻¹ (points.wgsl V0_LUX). */
const V0_LUX = 683 * 106.8564 * 3.631e-11;
/** Sirius, the brightest point of the star survey. */
const BRIGHTEST_STAR_V = -1.46;
/** Peak of the Moffat β = 3 profile of unit flux and unit FWHM: 8 (2^⅓ − 1) / π. */
const MOFFAT_PEAK = (8 * (2 ** (1 / 3) - 1)) / Math.PI;
/**
 * From photopic Y to the largest channel of XYZV: Z or scotopic V′ of a hot star stay below 4 Y; the scintillation
 * factor 1 + σ stays below 1.45 (points.wgsl).
 */
const CHANNELS = 4 * 1.45;

export interface PointSource {
  direction: Vec3;
  angularRadius: number;
  magnitude: number;
  phaseAngle: number;
}

const lux = (v: number) => V0_LUX * 10 ** (-0.4 * v);
/** Peak radiance of a point of this flux at this FWHM (radians). */
const point = (flux: number, fwhm: number) => (MOFFAT_PEAK * flux) / (fwhm * fwhm);

/**
 * An upper bound on the largest channel of the radiance (cd/m²) that points.wgsl draws this frame: the brightest
 * star as a point at the smallest seeing (the zenith's), and each planet in view (within `cone` of `forward`, its
 * disc included) as a point or, once it covers pixels, as its sunlit disc (the shader's Lambert weight at its own
 * phase).
 */
export function pointRadianceBound(pixelAngle: number, seeingArcsec: number, planets: readonly PointSource[], forward: Vec3, cone: number,
  brightest = BRIGHTEST_STAR_V) {
  const fwhm = Math.max(1.6 * pixelAngle, seeingArcsec / 206265);
  let bound = point(lux(brightest), fwhm);
  for (let i = 0; i < planets.length; i++) {
    const p = planets[i]!;
    if (!(dot(p.direction, forward) >= Math.cos(Math.min(Math.PI, cone + p.angularRadius)))) continue;
    const flux = lux(p.magnitude);
    bound = Math.max(bound, point(flux, fwhm));
    const r = p.angularRadius / pixelAngle;
    if (r < 0.5) continue;
    const g = p.phaseAngle;
    const integral = (2 / 3) * ((Math.PI - g) * Math.cos(g) + Math.sin(g));
    bound = Math.max(bound, flux / (Math.max(integral * Math.max(r, 0.7) ** 2, 1e-6) * pixelAngle * pixelAngle));
  }
  return bound * CHANNELS;
}

/** s for a frame's exposure and radiance bound, as common.wgsl pointsScale. */
export const pointsScale = (exposure: number, radiance: number) => Math.min(1, POINTS_PEAK / Math.max(exposure * radiance, 1e-30));

// ---------------------------------------------------------------- sprite reach (points.wgsl pointReach)
/** Displayed radiance × exposure below which a point's wing is invisible: a third of the first 8-bit sRGB step. */
export const SPRITE_FLOOR = 1e-4;
/** The largest sprite radius, pixels. Past it the profile is tapered to zero over the sprite and renormalized. */
export const SPRITE_CAP = 128;
/** α / FWHM of the Moffat β = 3 profile: 1 / (2 √(2^⅓ − 1)). */
export const MOFFAT_ALPHA = 1 / (2 * Math.sqrt(2 ** (1 / 3) - 1));
/** An exposure above a natural night sky's (~100–200): the CPU's star margin holds the reach of Sirius at it. */
const MARGIN_EXPOSURE = 1000;

/** The radius (pixels) where a Moffat point of `fwhm` pixels whose centre shows `peak` falls to SPRITE_FLOOR. */
export function pointReach(fwhm: number, peak: number) {
  const r = MOFFAT_ALPHA * fwhm * Math.sqrt(Math.max(Math.cbrt(peak / SPRITE_FLOOR) - 1, 0));
  return Math.min(Math.max(r, 3 * fwhm), SPRITE_CAP);
}

/**
 * The reach of the brightest star at MARGIN_EXPOSURE: its peak at the narrowest profile (the zenith's seeing, or
 * 1.6 px), its width at the widest (seeing at the horizon) — the larger of each, as the reach grows with both.
 */
export function starReachBound(pixelAngle: number, seeingArcsec: number) {
  const narrow = Math.max(1.6, seeingArcsec / 206265 / pixelAngle);
  const wide = Math.max(1.6, (seeingArcsec / 206265) * 50 ** 0.6 / pixelAngle);
  const flux = V0_LUX * 10 ** (-0.4 * BRIGHTEST_STAR_V) * CHANNELS;
  const peak = (MOFFAT_PEAK * flux * MARGIN_EXPOSURE) / (narrow * pixelAngle) ** 2;
  return pointReach(wide, peak);
}

/** Upper bound on the sprite extent in points.wgsl: a star's reach (points.ts starReachBound) or a planet's
 * disc. Use the outermost possible centre for the projection stretch, before tightening the margin.
 * For 1 ≤ k ≤ 2 both dθ/dρ and sin(θ)/ρ are at least 1/(1+ρ²). */
export function spriteMargin(width: number, height: number, pixelAngle: number, seeing: number, radius: number) {
  const disc = radius / pixelAngle;
  const outer = SPRITE_CAP + disc;
  const rho = pixelAngle * Math.hypot(width / 2 + outer, height / 2 + outer);
  return Math.ceil(Math.min(outer, Math.max(starReachBound(pixelAngle, seeing), disc * (1 + rho * rho) + 1))) + 1;
}
