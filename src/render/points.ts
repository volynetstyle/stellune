// Survey stars, planets and steady point sources share the cull and indirect draw passes in points.wgsl.
import { SURVEY_G } from '../astro/archive.ts';
import type { ObservedPoint } from '../astro/scene.ts';
import { starDirection, type Sky } from '../astro/sky.ts';
import { copyInto, dot, unitInPlace, type Vec3 } from '../astro/vec.ts';
import type { StarSurvey } from '../astro/survey.ts';
import { normalizeSpectrumToV, tiltedSolar } from '../physics/sources.ts';
import { BAND_COUNT } from '../physics/spectralData.ts';
import type { Surface } from '../physics/surface.ts';
import { Course, MOST } from './course.ts';
import { BODY_BYTES, packTerms, TERM_CAPACITY, TERM_FLOATS, writeBody } from './bodies.ts';
import { STAR_DISCS, daysOf, StarDiscs, type StarDisc } from './starDiscs.ts';
import { bindGroup, StructWriter, uniformBuffer } from './gpu.ts';
import { dispatch, type Pipelines } from './pipelines.ts';
import { PlanetMaps, WIDEST } from './planetMaps.ts';
import { EMERGE, POOL, StarTiles, type Narrow } from './starTiles.ts';
import { seeingLeft, writeView, type LightingState, type ViewState } from './state.ts';
import type { Atmosphere } from './atmosphere.ts';
import type { GpuTimer } from './timer.ts';

const zero: Vec3 = [0, 0, 0],
  up: Vec3 = [0, 0, 1];
const NO_LIGHT = new Float64Array(BAND_COUNT);
/** The space station while the Sun shines on it. */
const lit = ({ station }: Sky) => (station?.magnitude === undefined ? undefined : station);
/** The space station of V = 0. Its own colour was not measured: this is sunlight. */
const STATION_LIGHT = normalizeSpectrumToV(tiltedSolar(0), 0),
  /** Its width, seconds of arc, as of a planet that does not twinkle. It is up to 54″ long, and drawn as a point. */
  STATION_WIDTH = 3;
/** The indirect draw, emptied every frame, then the count of prepared points, emptied with the geometry. */
const EMPTY_DRAW = new Uint32Array([6, 0, 0, 0, 0, 0, 0, 0]);
/** Prepared and Instance in points.wgsl, bytes. */
const PREPARED_BYTES = 48,
  INSTANCE_BYTES = 32;
/** Words of the uniform that only modulate a source: the clock and the radiance bound. */
const TIME_WORD = 15,
  RADIANCE_WORD = 48;
/** PointFrame in points.wgsl, bytes. */
const FRAME_BYTES = 304;
/** starDisc in PointFrame, words. */
const STAR_WORD = 52;

/** What the points pass needs of the frame's options. */
export interface PointOptions {
  instrument?: number;
  refraction: boolean;
  eye: boolean;
  seeing: number;
  adaptive?: boolean;
  planetMaps?: boolean;
  darkSkyLimit: number;
}

export class Points {
  readonly uniform: GPUBuffer;
  readonly bodies: GPUBuffer;
  readonly instances: GPUBuffer;
  readonly drawArgs: GPUBuffer;
  /** Every source in the view before scintillation, the eye's threshold and exposure: kept while the geometry stands. */
  readonly prepared: GPUBuffer;
  private readonly surfaceTerms: GPUBuffer;
  private readonly terms = new Float32Array(TERM_CAPACITY * TERM_FLOATS);
  /** Whether a body of the last write has waves or spots, and the pipeline for them. */
  private detailed = false;
  private detailedSurfaces?: GPURenderPipeline;
  /** The survey's stars on the GPU, and the groups of them the cull pass is dispatched over. */
  readonly stars: StarTiles;
  readonly starGroups: GPUBuffer;
  /** The stars drawn as surfaces, after the planets among the bodies. */
  readonly starDiscs = new StarDiscs();
  /** The planets whose surface is known, drawn with it. */
  readonly maps: PlanetMaps;
  private discsVersion = -1;
  private readonly writer = new StructWriter(FRAME_BYTES);
  private readonly bodyWriter: StructWriter;
  private readonly bodyCount: number;
  /** The lighting version the bodies buffer holds. */
  bodiesVersion = -1;
  /** Grows whenever the sources were projected again (checks/invalidation.mts). */
  geometryVersion = 0;
  /** What the prepared sources were made from: the uniform without its modulation, and the versions of its inputs. */
  private readonly geometry = { words: new Uint32Array(FRAME_BYTES / 4), bodies: -1, sky: -1, place: -1 };
  /** The points target's radiance bound of the last frame drawn: adaptation reads that frame. */
  radiance = 0;
  /** The same of the sources alone that twinkle: whether the next frame differs from it. */
  twinkling = 0;
  /** Development checks may isolate a source without altering the eye or its flux. */
  declare probe?: { star: number } | { body: number };
  /** The cone of directions and the least sine of elevation the stars are chosen for, and whether that brought others. */
  private cone = 0;
  private floor = 0;
  private chosen = false;
  private readonly narrow = { forward: [0, 0, 1] as Vec3, cone: 0, x: 0, y: 0 };
  private readonly course = new Course();
  /** Where the course leads, for StarTiles.select. */
  private readonly ahead = {
    forward: this.course.forward,
    cone: 0,
    narrow: undefined as Narrow | undefined,
    goal: undefined as Vec3 | undefined,
    opens: 1,
  };
  private readonly far = { forward: [0, 0, 1] as Vec3, cone: 0, x: 0, y: 0 };
  private readonly goal: Vec3 = [0, 0, 1];
  /** Whether the last view was one that shows stars of the archive (faintShows). */
  private faint = false;
  private readonly bent: Vec3 = [0, 0, 0];
  /** The screen the stars are selected for, filled each frame. */
  private readonly clip = { right: [1, 0, 0] as Vec3, up: [0, 1, 0] as Vec3, x: 0, y: 0 };

  constructor(
    private readonly device: GPUDevice,
    private readonly p: Pipelines,
    survey: StarSurvey,
    planetCount: number,
    private readonly sources: readonly ObservedPoint[],
  ) {
    const B = GPUBufferUsage;
    const discs = planetCount + STAR_DISCS;
    // The last is the space station, which takes part only where it is seen.
    this.bodyCount = discs + sources.length + 1;
    this.bodyWriter = new StructWriter(BODY_BYTES * this.bodyCount);
    this.uniform = uniformBuffer(device, 'point frame', this.writer.bytes);
    this.bodies = device.createBuffer({ label: 'bodies', size: this.bodyWriter.bytes, usage: B.STORAGE | B.COPY_DST });
    this.instances = device.createBuffer({
      label: 'instances',
      size: INSTANCE_BYTES * (POOL + discs + this.bodyCount),
      usage: B.STORAGE,
    });
    this.prepared = device.createBuffer({
      label: 'prepared sources',
      size: PREPARED_BYTES * (POOL + this.bodyCount),
      usage: B.STORAGE,
    });
    this.surfaceTerms = device.createBuffer({
      label: 'surface terms',
      size: this.terms.byteLength,
      usage: B.STORAGE | B.COPY_DST,
    });
    this.drawArgs = device.createBuffer({
      label: 'draw args',
      size: EMPTY_DRAW.byteLength,
      usage: B.STORAGE | B.INDIRECT | B.COPY_DST,
    });
    this.maps = new PlanetMaps(device, p);
    this.stars = new StarTiles(device, survey);
    this.starGroups = device.createBuffer({
      label: 'visible star groups',
      size: this.stars.groups.byteLength,
      usage: B.STORAGE | B.COPY_DST,
    });
  }

  bindDraw(mask: GPUTextureView) {
    return bindGroup(this.device, 'points draw', this.p.drawLayout, [
      [0, this.uniform],
      [2, this.bodies],
      [8, mask],
      [9, this.instances],
      [10, this.surfaceTerms],
    ]);
  }

  bindCull(sky: GPUTextureView, refraction: GPUTextureView, adaptation: GPUBuffer) {
    return bindGroup(this.device, 'cull', this.p.cullLayout, [
      this.uniform,
      this.stars.buffer,
      this.bodies,
      this.instances,
      this.drawArgs,
      sky,
      refraction,
      adaptation,
      [11, this.starGroups],
      [12, this.prepared],
    ]);
  }

  /** Where the view looks outside the air: refraction moves all of a narrow one alike. */
  private outside(v: ViewState, air: Atmosphere, refraction: boolean) {
    const { narrow, bent } = this,
      { forward } = narrow;
    // The wide glow about a star is that of the bright ones, which the survey has: these end with the picture.
    narrow.cone = v.corner;
    narrow.x = (v.pixelAngle * v.width) / 2;
    narrow.y = (v.pixelAngle * v.height) / 2;
    copyInto(forward, v.forward);
    for (let i = 0; refraction && i < 3; i++) {
      air.apparentInto(forward, true, bent);
      for (let k = 0; k < 3; k++) forward[k]! += v.forward[k]! - bent[k]!;
    }
    unitInPlace(forward);
    return narrow;
  }

  /** Whether the state of the eye decides which stars a view asks for, or one that it may soon be. */
  wonders(corner: number) {
    return this.stars.narrow(corner / MOST);
  }
  /** Whether stars that the survey may lack show in a view, whose pixels are `zoom` times as wide as this one's. `forward`: where
   *  it looks outside the air. */
  private shows(v: ViewState, forward: Vec3, zoom: number, moon: Disc, eye: Float32Array | undefined, least: number) {
    const corner = v.corner * zoom;
    return (
      this.stars.narrow(corner) &&
      !!eye &&
      !covers(moon, forward, corner) &&
      faintShows(v.pixelAngle * zoom, v.seeing, eye[47]!, eye[0]! * eye[1]!, least)
    );
  }

  /**
   * Chooses the stars of the view, before the scene is drawn, which has the light of the others (starlight.ts). `eye`: the state
   * of the eye as last read (adapt.wgsl), if it was. The archive is not asked for stars that will not show once it is adapted.
   * `dt`: since the last frame, s.
   */
  choose(
    sky: Sky,
    v: ViewState,
    air: Atmosphere,
    options: PointOptions,
    horizonSin: number,
    dt: number,
    eye?: Float32Array,
  ) {
    const { refraction } = options,
      { course, ahead } = this;
    const moves = course.update(v.forward, v.corner, dt),
      { zoom } = course,
      magnified = options.eye ? undefined : eye;
    const outside = this.wonders(v.corner) ? this.outside(v, air, refraction) : undefined;
    // While the eye starts anew, as when the time is scrubbed, the same view keeps its stars.
    if (!outside) this.faint = false;
    else if (eye || options.eye || course.leapt || !this.stars.narrow(v.corner))
      this.faint = this.shows(v, outside.forward, 1, sky.moon, magnified, this.faint ? STILL_SHOWS : 1);
    // Conservative cone to the farthest corner, including the sprite margin and
    // maximum atmospheric bending. Reject stars before refraction and projection.
    const maxBend = refraction ? air.state.maxBending : 0;
    this.cone = v.starCone + maxBend + 1e-4;
    this.floor = horizonSin - maxBend - 1e-4;
    // sin(theta)/rho decreases radially for k in [1,2]. The largest lateral
    // component on each axis occurs on that axis, capped at the hemisphere.
    const clip = this.clip;
    clip.right = v.right;
    clip.up = v.up;
    clip.x = Math.sin(Math.min(Math.PI / 2, v.starX + maxBend + 1e-4));
    clip.y = Math.sin(Math.min(Math.PI / 2, v.starY + maxBend + 1e-4));
    if (moves) {
      ahead.cone = Math.min(Math.PI, this.cone * zoom);
      ahead.opens = course.opens(EMERGE);
      ahead.narrow = ahead.goal = undefined;
      if (outside) {
        const { far, goal } = this;
        // The air bends the view there as here, but for less than the margin of such a view.
        for (let i = 0; i < 3; i++) {
          const bent = outside.forward[i]! - v.forward[i]!;
          far.forward[i] = course.forward[i]! + bent;
          goal[i] = course.goal[i]! + bent;
        }
        unitInPlace(far.forward);
        unitInPlace(goal);
        far.cone = outside.cone * zoom;
        far.x = outside.x * zoom;
        far.y = outside.y * zoom;
        if (this.shows(v, far.forward, zoom, sky.moon, magnified, 1)) {
          ahead.narrow = far;
          if (course.closes) ahead.goal = goal;
        }
      }
    }
    this.chosen = this.stars.select(
      sky.gcrsToEnu,
      v.forward,
      this.cone,
      this.floor,
      clip,
      this.faint ? outside : undefined,
      moves ? ahead : undefined,
      dt,
    );
  }

  /**
   * Draws the points target, once the stars are chosen: the sources in the view projected again when the sky, the view,
   * the air or the resident stars changed, otherwise as they were, then this frame's scintillation, eye and exposure.
   */
  draw(
    encoder: GPUCommandEncoder,
    atmosphere: GPUBindGroup,
    cull: GPUBindGroup,
    draw: GPUBindGroup,
    pass: GPURenderPassDescriptor,
    sky: Sky,
    l: LightingState,
    v: ViewState,
    air: Atmosphere,
    options: PointOptions,
    horizonSin: number,
    time: number,
    skyVersion: number,
    timer?: GpuTimer,
  ) {
    const { device } = this;
    const planets = l.planets;
    const refraction = options.refraction;
    const left = seeingLeft(options, v.fov),
      seeing = options.seeing * left;
    const pw = writeView(this.writer.reset(), v).float(time);
    pw.mat3(sky.gcrsToEnu).vec3(sky.observerAu).float(sky.yearsSinceJ2000).vec3(sky.beta).uint(POOL);
    pw.uint(this.bodyCount - (lit(sky) ? 0 : 1))
      .uint(options.eye ? 0 : 1)
      .float(seeing)
      .float(options.darkSkyLimit);
    const { cone, floor, chosen: changed } = this;
    pw.float(horizonSin)
      .float(refraction ? 1 : 0)
      .vec2(floor, Math.cos(Math.min(Math.PI, cone)));
    const { starDiscs } = this;
    starDiscs.update(this.stars, sky, v, air, refraction, cone, changed);
    this.writeBodies(sky, l);
    const { maps } = this,
      mapped = maps.update(sky, l, v, options.planetMaps !== false);
    this.twinkling = Math.max(
      pointRadianceBound(
        v.pixelAngle,
        seeing,
        sky.planets,
        v.forward,
        cone,
        Math.max(this.stars.brightest, starDiscs.brightestPoint),
        TWINKLES,
      ),
      starDiscRadianceBound(v.pixelAngle, seeing, starDiscs.discs, starDiscs.count),
    );
    // What shines steadily may be brighter: the larger planets, the space station.
    this.radiance = Math.max(
      this.twinkling,
      pointRadianceBound(v.pixelAngle, seeing, sky.planets, v.forward, cone, Infinity),
    );
    const station = lit(sky);
    if (station)
      this.radiance = Math.max(
        this.radiance,
        pointRadianceBound(
          v.pixelAngle,
          seeing,
          [{ direction: station.direction, angularRadius: 0, magnitude: station.magnitude!, phaseAngle: 0 }],
          v.forward,
          cone,
          Infinity,
        ),
      );
    pw.vec3(sky.observer.fromSun).float(sky.observer.deflection).float(this.radiance);
    if (changed && this.stars.count) {
      device.queue.writeBuffer(this.starGroups, 0, this.stars.groups, 0, this.stars.count);
    }
    if (import.meta.env.DEV) {
      const probe = this.probe;
      let seed =
        probe && ('star' in probe ? (this.stars.slotOf(probe.star) ?? POOL + this.bodyCount) : POOL + probe.body);
      for (let i = 0; i < starDiscs.count; i++) if (seed === starDiscs.discs[i]!.slot) seed = POOL + planets.length + i;
      pw.uint(seed === undefined ? 0 : seed + 1);
    }
    pw.float(options.instrument ?? 0).uint(planets.length + STAR_DISCS);
    const disc = (i: number) => (i < starDiscs.count ? starDiscs.discs[i] : undefined);
    pw.vec4(0, 0, 0, 0);
    for (let i = 0; i < STAR_DISCS; i++) pw.u32[STAR_WORD + i] = (disc(i)?.slot ?? -1) + 1;
    for (let i = 0; i < STAR_DISCS; i++) pw.vec4(disc(i)?.x ?? 0, disc(i)?.y ?? 0, 0, 0);
    pw.float(left);
    device.queue.writeBuffer(this.uniform, 0, pw.end());
    // Projected anew also while the program that keeps them is not compiled yet.
    const fresh = this.geometryChanged(pw.u32, skyVersion, air.version) || changed || !this.p.modulate.ready;
    device.queue.writeBuffer(this.drawArgs, 0, EMPTY_DRAW, 0, fresh ? 5 : 4);
    if (fresh) {
      this.geometryVersion++;
      dispatch(encoder, this.p.cull, 1 + this.stars.count, 1, atmosphere, cull, timer?.pass(this.p.cull.label));
    } else {
      // The exact number is on the GPU. Lanes past it return at once.
      const most = this.bodyCount + 64 * this.stars.count;
      const modulate = this.p.modulate.take();
      dispatch(encoder, modulate, Math.ceil(most / 64), 1, atmosphere, cull, timer?.pass(modulate.label));
    }
    if (import.meta.env.DEV) pass.timestampWrites = timer?.pass('points');
    const points = encoder.beginRenderPass(pass);
    points.setBindGroup(0, atmosphere);
    points.setBindGroup(1, draw);
    points.setPipeline(
      this.detailed || starDiscs.count ? (this.detailedSurfaces ??= this.p.createDetailedSurfaces()) : this.p.surfaces,
    );
    const discs = planets.length + starDiscs.count;
    if (mapped) {
      // Those with a map have a program of their own. The others are drawn in runs between them.
      let from = 0;
      for (let i = 0; i <= discs; i++) {
        if (i < discs && !(i < planets.length && maps.shows(i))) continue;
        if (i > from) points.draw(6, i - from, 0, from);
        from = i + 1;
      }
      for (let i = 0; i < planets.length; i++) if (maps.shows(i)) maps.draw(points, i);
    } else points.draw(6, discs);
    points.setPipeline(this.p.points);
    points.drawIndirect(this.drawArgs, 0);
    points.end();
  }

  /** The bodies in the order of the shader's: planets, star discs (zero where there is none), steady points, and the space
   *  station where it is seen. */
  private writeBodies(sky: Sky, l: LightingState) {
    const { device, starDiscs } = this;
    if (this.bodiesVersion === l.version && this.discsVersion === starDiscs.version) return;
    const bw = this.bodyWriter.reset();
    let terms = 0;
    const pack = (surface: Surface, days: number) => {
      const count = surface.waves.length + surface.spots.length;
      if (terms + count > TERM_CAPACITY) throw new RangeError('Too many surface terms');
      packTerms(this.terms, terms, surface, days);
      terms += count;
    };
    for (const b of l.planets) {
      writeBody(bw, b.direction, b.angularRadius, b.irradiance, 0, b.shape, b.surface, terms, b.days);
      if (b.surface) pack(b.surface, b.days);
    }
    const days = daysOf(sky);
    for (let i = 0; i < STAR_DISCS; i++) {
      if (i >= starDiscs.count) {
        writeBody(bw, up, 0, NO_LIGHT, 0);
        continue;
      }
      const d = starDiscs.discs[i]!,
        { model } = d,
        shape = starDiscs.shape(d, sky, days),
        { surface } = model;
      writeBody(bw, d.direction, d.angularRadius, model.star.irradiance, 0, shape, surface, terms, days, d.key);
      pack(surface, days);
    }
    this.detailed = terms > 0;
    if (terms) device.queue.writeBuffer(this.surfaceTerms, 0, this.terms, 0, terms * TERM_FLOATS);
    for (const p of this.sources)
      writeBody(bw, starDirection(sky, p.direction, zero, 0), 0, p.spectrum, p.intrinsicFwhm);
    const station = lit(sky);
    if (station) {
      const share = 10 ** (-0.4 * station.magnitude!);
      writeBody(
        bw,
        station.direction,
        0,
        STATION_LIGHT.map((light) => light * share),
        STATION_WIDTH,
      );
    }
    const spare = station ? 0 : BODY_BYTES;
    device.queue.writeBuffer(this.bodies, 0, bw.end(spare), 0, bw.bytes - spare);
    this.bodiesVersion = l.version;
    this.discsVersion = starDiscs.version;
  }

  /** Compares the inputs of the projection with those it was last made from, and keeps the new ones. */
  private geometryChanged(words: Uint32Array, skyVersion: number, placeVersion: number) {
    const g = this.geometry;
    let changed = g.bodies !== this.bodiesVersion || g.sky !== skyVersion || g.place !== placeVersion;
    for (let i = 0; i < words.length; i++) {
      if (i === TIME_WORD || i === RADIANCE_WORD || words[i] === g.words[i]) continue;
      g.words[i] = words[i]!;
      changed = true;
    }
    g.bodies = this.bodiesVersion;
    g.sky = skyVersion;
    g.place = placeVersion;
    return changed;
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

/** The largest angular radius of a source that twinkles, as in points.wgsl. */
export const TWINKLES = 3 / 206265;

const lux = (v: number) => V0_LUX * 10 ** (-0.4 * v);
/** Peak radiance of a point of this flux at this FWHM (radians). */
const point = (flux: number, fwhm: number) => (MOFFAT_PEAK * flux) / (fwhm * fwhm);

/**
 * An upper bound on the largest channel of the radiance (cd/m²) that points.wgsl draws this frame: the brightest
 * star as a point at the smallest seeing (the zenith's), and each planet in view (within `cone` of `forward`, its
 * disc included) as a point or, once it covers pixels, as its sunlit disc (the shader's Lambert weight at its own
 * phase). Planets with a larger angular radius than `widest` are left out.
 */
export function pointRadianceBound(
  pixelAngle: number,
  seeingArcsec: number,
  planets: readonly PointSource[],
  forward: Vec3,
  cone: number,
  brightest = BRIGHTEST_STAR_V,
  widest = Infinity,
) {
  const fwhm = Math.max(1.6 * pixelAngle, seeingArcsec / 206265);
  let bound = point(lux(brightest), fwhm);
  for (let i = 0; i < planets.length; i++) {
    const p = planets[i]!;
    if (p.angularRadius > widest) continue;
    if (!(dot(p.direction, forward) >= Math.cos(Math.min(Math.PI, cone + WIDEST * p.angularRadius)))) continue;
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

/** The same for the stars drawn as discs: never above the star as a point, nor above its photosphere's brightest place. */
function starDiscRadianceBound(pixelAngle: number, seeingArcsec: number, discs: readonly StarDisc[], count: number) {
  const fwhm = Math.max(1.6 * pixelAngle, seeingArcsec / 206265);
  let bound = 0;
  for (let i = 0; i < count; i++) {
    const { v, angularRadius: a } = discs[i]!;
    // 1.6: the centre over the mean of the darkest limb law. 2.6: the brightest cell.
    bound = Math.max(bound, Math.min(point(lux(v), fwhm), (2.6 * 1.6 * lux(v)) / (Math.PI * a * a)));
  }
  return bound * CHANNELS;
}

/**
 * What a change of the radiance does on screen, in steps of an 8-bit display. The steps of a bright sky are wider. The darkest
 * sky in view is taken as a fifth of the adapted luminance, and the tone curve, which narrows the change further, is left out.
 */
function steps(radiance: number, exposure: number, key: number) {
  const background = 0.2 * key;
  const slope = background <= 0.0031308 ? 12.92 : (1.055 / 2.4) * background ** (1 / 2.4 - 1);
  return 255 * radiance * exposure * slope;
}
/** Whether the twinkling of points under this bound (pointRadianceBound) can be seen. */
export const twinkles = (radiance: number, exposure: number, adapted: number) =>
  steps((radiance / CHANNELS) * 0.45, exposure, exposure * adapted) > 1;
type Disc = Pick<Sky['moon'], 'direction' | 'angularRadius'>;
/** Whether a disc fills the view and hides every star. The exposure does not tell: the eye is adapted without the Moon (meter.wgsl). */
export const covers = ({ direction, angularRadius }: Disc, forward: Vec3, corner: number) =>
  corner < angularRadius && dot(direction, forward) > Math.cos(angularRadius - corner);
/** A view that shows the stars of the archive goes on to until they are fainter by 1.5 magnitudes: the eye adapts all the time. */
const STILL_SHOWS = 0.25;
/** Whether a point of light of this V can be seen, by `least` steps of the screen. By day few can. */
export const pointShows = (v: number, pixelAngle: number, seeing: number, exposure: number, key: number, least = 1) =>
  steps(point(lux(v), Math.max(1.6 * pixelAngle, seeing / 206265)), exposure, key) > least;
/** The same of the brightest star that the survey may lack. */
export const faintShows = (pixelAngle: number, seeing: number, exposure: number, key: number, least = 1) =>
  pointShows(SURVEY_G, pixelAngle, seeing, exposure, key, least);

/** s for a frame's exposure and radiance bound, as common.wgsl pointsScale. */
export const pointsScale = (exposure: number, radiance: number) =>
  Math.min(1, POINTS_PEAK / Math.max(exposure * radiance, 1e-30));

// ---------------------------------------------------------------- sprite reach (points.wgsl pointReach)
/** Displayed radiance × exposure below which a point's wing is invisible: a third of the first 8-bit sRGB step. */
export const SPRITE_FLOOR = 1e-4;
/** The largest sprite radius, pixels. Past it the profile is tapered to zero over the sprite and renormalized. */
export const SPRITE_CAP = 128;
/** The largest sprite for a profile of `fwhm` pixels: at least 6 widths, so that no zoom narrows the profile. */
export const spriteCap = (fwhm: number) => Math.max(SPRITE_CAP, 6 * fwhm);
/** α / FWHM of the Moffat β = 3 profile: 1 / (2 √(2^⅓ − 1)). */
export const MOFFAT_ALPHA = 1 / (2 * Math.sqrt(2 ** (1 / 3) - 1));
/** An exposure above a natural night sky's (~100–200): the CPU's star margin holds the reach of Sirius at it. */
const MARGIN_EXPOSURE = 1000;

/** The radius (pixels) where a Moffat point of `fwhm` pixels whose centre shows `peak` falls to SPRITE_FLOOR. */
export function pointReach(fwhm: number, peak: number) {
  const r = MOFFAT_ALPHA * fwhm * Math.sqrt(Math.max(Math.cbrt(peak / SPRITE_FLOOR) - 1, 0));
  return Math.min(Math.max(r, 3 * fwhm), spriteCap(fwhm));
}

/** The widest profile in the sky, pixels: the seeing at the horizon. */
const widest = (pixelAngle: number, seeingArcsec: number) =>
  Math.max(1.6, ((seeingArcsec / 206265) * 50 ** 0.6) / pixelAngle);
/**
 * The reach of the brightest star at MARGIN_EXPOSURE: its peak at the narrowest profile (the zenith's seeing, or
 * 1.6 px), its width at the widest (seeing at the horizon) — the larger of each, as the reach grows with both.
 */
export function starReachBound(pixelAngle: number, seeingArcsec: number) {
  const narrow = Math.max(1.6, seeingArcsec / 206265 / pixelAngle);
  const wide = widest(pixelAngle, seeingArcsec);
  const flux = V0_LUX * 10 ** (-0.4 * BRIGHTEST_STAR_V) * CHANNELS;
  const peak = (MOFFAT_PEAK * flux * MARGIN_EXPOSURE) / (narrow * pixelAngle) ** 2;
  return pointReach(wide, peak);
}

/** Upper bound on the sprite extent in points.wgsl: a star's reach (points.ts starReachBound) or a planet's
 * disc. Use the outermost possible centre for the projection stretch, before tightening the margin.
 * For 1 ≤ k ≤ 2 both dθ/dρ and sin(θ)/ρ are at least 1/(1+ρ²). */
export function spriteMargin(width: number, height: number, pixelAngle: number, seeing: number, radius: number) {
  const disc = radius / pixelAngle;
  const outer = spriteCap(widest(pixelAngle, seeing)) + disc;
  const rho = pixelAngle * Math.hypot(width / 2 + outer, height / 2 + outer);
  return Math.ceil(Math.min(outer, Math.max(starReachBound(pixelAngle, seeing), disc * (1 + rho * rho) + 1))) + 1;
}
