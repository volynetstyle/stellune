// What the renderer keeps from frame to frame, each structure updated in place when its cause changes and read by the
// passes that need it. Nothing here is rebuilt per frame.
//   Place:         where the observer stands and the air above them; the GPU side is src/render/atmosphere.ts.
//   ViewState:     the view's basis and projection constants, the target's size, the sprite margin.
//   LightingState: the light of one instant, from the observed sky (src/astro/sky.ts): the spectral irradiance of the
//                  Sun, the Moon and the planets, lunar photometry, the frames of the galaxy and the ecliptic.
import { AU_KM } from '../astro/apparent.ts';
import { MOON_RADIUS_KM, PLANETS, SUN_RADIUS_KM } from '../astro/bodies.ts';
import type { Site } from '../astro/earth.ts';
import { ICRS_TO_GALACTIC, type Sky } from '../astro/sky.ts';
import { SECONDS_PER_DAY } from '../astro/time.ts';
import {
  DEG,
  identity,
  matmulInto,
  mulInto,
  mulTransposeInto,
  rotX,
  transposeInto,
  type Mat3,
  type Vec3,
} from '../astro/vec.ts';
import type { AtmosphereSettings } from '../physics/atmosphere.ts';
import { effectiveEarthshine } from '../physics/earthshine.ts';
import {
  shadowAngles,
  shadowReaches,
  shadowTableInto,
  SHADOW_NODES,
  SOLID_EARTH,
  type ShadowState,
} from '../physics/eclipse.ts';
import {
  lunarEclipseInto,
  lunarPhotometry,
  MOON_GLARE_SAMPLES,
  type AlbedoMap,
  type LunarPhotometry,
} from '../physics/moon.ts';
import { createShape, shapeInto, type Shape, type Surface } from '../physics/surface.ts';
import { planetIrradianceInto, solarIrradianceInto, solarLimbMean, zodiacalPerS10 } from '../physics/sources.ts';
import { BAND_COUNT } from '../physics/spectralData.ts';
import type { ObserverCalibration } from './display.ts';
import type { StructWriter } from './gpu.ts';
import type { Projection } from './projection.ts';

export interface Place {
  site: Site;
  /** Eye above the ground, metres. */
  eyeHeight: number;
  atmosphere: AtmosphereSettings;
}

const OBLIQUITY_J2000 = (84381.406 / 3600) * (Math.PI / 180); // IAU 2006
const GCRS_TO_ECLIPTIC = rotX(OBLIQUITY_J2000);

/** A source: its direction refers to the sky it was lit from; its irradiance (W m⁻² nm⁻¹, 16 bands) is kept here. */
export interface Source {
  direction: Vec3;
  angularRadius: number;
  readonly irradiance: Float64Array;
}
/** A planet: its shape and illumination are normalized here, before any view. A surface model is optional data. */
export interface PointBody extends Source {
  readonly shape: Shape;
  surface?: Surface;
  days: number;
}
/** Lunar photometry integrated at one instant and place; reused for a minute of sky time either way, in fast time for
 *  longer (updateLighting). */
export type MoonPhotometry = LunarPhotometry & {
  readonly utcMs: number;
  readonly site: Site;
  readonly albedo: AlbedoMap;
};

export interface LightingState {
  /** Grows with every update: what was written from it is stale when it differs. */
  version: number;
  /** The sky it was lit from. */
  sky?: Sky;
  readonly sun: Source;
  readonly moon: Source;
  moonPhotometry?: MoonPhotometry;
  /** It is older than it may be at rest: the same sky is to be lit once more. */
  moonPending: boolean;
  /** Share of the Sun's term of the lunar disc that the Earth's shadow leaves, per band; 1 outside eclipses. */
  readonly moonSunShare: Float64Array;
  /** The glare cells of moonPhotometry under the Earth's shadow. */
  readonly moonGlare: Vec3[];
  /** When the shadow was last evaluated, against which photometry; NaN before. */
  moonShadowMs: number;
  moonShadowOf?: MoonPhotometry;
  /**
   * The Earth's shadow for the lunar disc on the GPU (scene.wgsl eclipseShadow), while any of the Moon may be in it:
   * the Earth, the Sun and the pole on the Moon's axes with the radii, then S_b tabulated (shadowTableInto).
   */
  readonly moonShadow: Float32Array<ArrayBuffer>;
  moonShadowActive: boolean;
  moonToSun: Vec3;
  readonly moonBrightAxis: Vec3;
  /** Where the middle of the light on the Moon's disc is: a crescent shines from its bright limb. */
  readonly moonlight: Vec3;
  enuToMoon: Mat3;
  /** Effective irradiance at the Moon from the sunlit Earth (physics/earthshine.ts), W m⁻² nm⁻¹. */
  readonly earthshine: Float64Array;
  readonly sunLimbMean: readonly number[];
  readonly zodiacal: readonly number[];
  readonly enuToGalactic: Mat3;
  readonly galacticBeta: Vec3;
  readonly enuToEcliptic: Mat3;
  sunEclipticLongitude: number;
  readonly planets: readonly PointBody[];
}

const bands = () => new Float64Array(BAND_COUNT);
const up = (): Vec3 => [0, 0, 1];
export function createLighting(): LightingState {
  return {
    version: 0,
    sun: { direction: up(), angularRadius: 0, irradiance: bands() },
    moon: { direction: up(), angularRadius: 0, irradiance: bands() },
    moonPending: false,
    moonSunShare: bands().fill(1),
    moonGlare: Array.from({ length: MOON_GLARE_SAMPLES }, (): Vec3 => [0, 0, 0]),
    moonShadowMs: NaN,
    moonShadow: new Float32Array(MOON_SHADOW_FLOATS),
    moonShadowActive: false,
    moonToSun: up(),
    moonBrightAxis: up(),
    moonlight: up(),
    enuToMoon: identity(),
    earthshine: bands(),
    sunLimbMean: solarLimbMean,
    zodiacal: zodiacalPerS10,
    enuToGalactic: identity(),
    galacticBeta: [0, 0, 0],
    enuToEcliptic: identity(),
    sunEclipticLongitude: 0,
    planets: PLANETS.map(() => ({
      direction: up(),
      angularRadius: 0,
      irradiance: bands(),
      shape: createShape(),
      days: 0,
    })),
  };
}

const enuToGcrs = identity();
const sunAtMoon = bands();
const gcrsToMoon = identity();
const shadowOnMoon = { earth: up(), sun: up(), pole: up() } satisfies ShadowState;

/**
 * Sky time between evaluations of the Earth's shadow on the Moon (moon.eclipseShadow). The shadow crosses the Moon in
 * about an hour; in this time the disc's flux and its glare cells move by less than the shadow's budget allows
 * (tests/eclipse.test.ts).
 */
export const ECLIPSE_CADENCE_MS = 1000;
/** Floats of LightingState.moonShadow: four vec4 of geometry, then the table. */
export const MOON_SHADOW_FLOATS = 16 + SHADOW_NODES * BAND_COUNT;
const centre = { sun: 0, earth: 0, separation: 0 };
const ORIGIN: Vec3 = [0, 0, 0];

/** The Earth's shadow on the integrated disc, every ECLIPSE_CADENCE_MS of sky time or with new photometry. */
function shadeMoon(l: LightingState, sky: Sky, photometry: MoonPhotometry) {
  // enuToBody = bodyFrame · gcrsToEnuᵀ, so the GCRS axes reach the Moon's through gcrsToEnu.
  // The disc on the GPU takes the geometry of every sky; the integrals and the table wait for the cadence.
  const s = sky.shadow,
    g = l.moonShadow;
  if (s) {
    matmulInto(gcrsToMoon, sky.moon.enuToBody, sky.gcrsToEnu);
    mulInto(shadowOnMoon.earth, gcrsToMoon, s.earth);
    mulInto(shadowOnMoon.sun, gcrsToMoon, s.sun);
    mulInto(shadowOnMoon.pole, gcrsToMoon, s.pole);
    g.set(shadowOnMoon.earth, 0);
    g.set(shadowOnMoon.sun, 4);
    g.set(shadowOnMoon.pole, 8);
    g[3] = SOLID_EARTH.equatorialKm;
    g[7] = SOLID_EARTH.polarKm;
    g[11] = SUN_RADIUS_KM;
    g[12] = MOON_RADIUS_KM;
  } else g.fill(0, 0, 16);
  const same = l.moonShadowOf === photometry;
  if (same && Math.abs(sky.instant.utcMs - l.moonShadowMs) < ECLIPSE_CADENCE_MS) return;
  l.moonShadowOf = photometry;
  l.moonShadowMs = sky.instant.utcMs;
  const was = l.moonShadowActive;
  l.moonShadowActive = s !== undefined && lunarEclipseInto(photometry, shadowOnMoon, l.moonSunShare, l.moonGlare);
  // Outside an eclipse the lighting holds no table: the same sky lights the same, whatever came before it.
  if (was && !l.moonShadowActive) g.fill(0, 16);
  if (l.moonShadowActive) {
    shadowTableInto(shadowAngles(shadowOnMoon, ORIGIN, centre), g, 16);
    return;
  }
  // Outside an eclipse the disc is as lunarPhotometry made it: copied once per integration, by index (a destructured
  // copy allocates, and with the sky running this runs every frame).
  if (same && !was) return;
  l.moonSunShare.fill(1);
  for (let i = 0; i < MOON_GLARE_SAMPLES; i++) {
    const from = photometry.glare[i]!,
      to = l.moonGlare[i]!;
    to[0] = from[0];
    to[1] = from[1];
    to[2] = from[2];
  }
}

/** The middle of the light on a disc at `moon`, from the cells of its glare: x along `bright`, y across, in radii. */
function moonlightInto(out: Vec3, moon: Vec3, bright: Vec3, radius: number, glare: readonly Vec3[]) {
  let x = 0,
    y = 0;
  for (let i = 0; i < glare.length; i++) {
    const cell = glare[i]!;
    x += radius * cell[0] * cell[2];
    y += radius * cell[1] * cell[2];
  }
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3,
      k = (i + 2) % 3;
    out[i] = moon[i]! + x * bright[i]! + y * (bright[j]! * moon[k]! - bright[k]! * moon[j]!);
  }
  const length = Math.hypot(out[0], out[1], out[2]);
  for (let i = 0; i < 3; i++) out[i]! /= length;
}

/** How old lunar photometry may be at rest, and at most in fast time, ms. In the longer time the light of the Moon changes
 *  by 0.5 %, and its bright limb turns by 0.2°. */
const PHOTOMETRY_LASTS = 60_000,
  PHOTOMETRY_LASTS_FAST = 20 * 60_000;

/**
 * Lights `l` from `sky`: everything in place but a new lunar integration, at most once a minute of sky time. It takes a
 * millisecond, so that in fast time not more than every tenth frame makes one. `moonPending` then asks for one more light
 * of the same sky, which is no step in time and brings it up to date.
 */
export function updateLighting(l: LightingState, sky: Sky, albedo: AlbedoMap): LightingState {
  const earthSunAu = sky.sun.distanceKm / AU_KM;
  const sunAtObserver = solarIrradianceInto(l.sun.irradiance, earthSunAu);
  // Age from the last integration, not the previous frame. A site change alters topocentric libration.
  const cached = l.moonPhotometry;
  const { utcMs } = sky.instant,
    step = l.sky ? Math.abs(utcMs - l.sky.instant.utcMs) : 0;
  // The patches for the Earth's shadow are kept only near it, with a wider reach than lunarEclipseInto's.
  const near = sky.shadow !== undefined && shadowReaches(sky.shadow, 1.05 * MOON_RADIUS_KM);
  const lasts = near ? PHOTOMETRY_LASTS : Math.min(PHOTOMETRY_LASTS_FAST, Math.max(PHOTOMETRY_LASTS, 10 * step));
  const photometry =
    cached &&
    cached.site === sky.site &&
    cached.albedo === albedo &&
    Math.abs(cached.utcMs - utcMs) < lasts &&
    (!near || cached.patches.length > 0)
      ? cached
      : {
          utcMs,
          site: sky.site,
          albedo,
          ...lunarPhotometry(
            {
              direction: sky.moon.direction,
              toSun: sky.moon.toSun,
              enuToMoon: sky.moon.enuToBody,
              phaseAngle: sky.moon.phaseAngle,
              sunMoonDistanceAu: sky.moon.sunDistanceAu,
              earthSunDistanceAu: earthSunAu,
              earthshine: effectiveEarthshine(sky.earthshine),
            },
            albedo,
            near,
          ),
        };
  l.moonPhotometry = photometry;
  l.moonPending = Math.abs(photometry.utcMs - utcMs) >= PHOTOMETRY_LASTS;
  shadeMoon(l, sky, photometry);
  // Both terms of the rendered disc illuminate the atmosphere and terrain. Projected solid angle is π sin²α.
  const alpha = sky.moon.angularRadius;
  solarIrradianceInto(sunAtMoon, sky.moon.sunDistanceAu);
  const projected = Math.sin(alpha) ** 2;
  for (let b = 0; b < BAND_COUNT; b++) {
    l.earthshine[b] = photometry.earthshineRelative[b]! * sunAtObserver[b]!;
    l.moon.irradiance[b] =
      projected *
      (photometry.reflectance[b]! * sunAtMoon[b]! * l.moonSunShare[b]! + photometry.opposition[b]! * l.earthshine[b]!);
  }

  transposeInto(enuToGcrs, sky.gcrsToEnu);
  matmulInto(l.enuToEcliptic, GCRS_TO_ECLIPTIC, enuToGcrs);
  matmulInto(l.enuToGalactic, ICRS_TO_GALACTIC, enuToGcrs);
  mulInto(l.galacticBeta, ICRS_TO_GALACTIC, sky.beta);
  const e = l.enuToEcliptic,
    s = sky.sun.direction;
  // atan2 of the first two components of enuToEcliptic · s.
  l.sunEclipticLongitude = Math.atan2(
    e[1][0] * s[0] + e[1][1] * s[1] + e[1][2] * s[2],
    e[0][0] * s[0] + e[0][1] * s[1] + e[0][2] * s[2],
  );

  l.sun.direction = sky.sun.direction;
  l.sun.angularRadius = sky.sun.angularRadius;
  l.moon.direction = sky.moon.direction;
  l.moon.angularRadius = alpha;
  l.moonToSun = sky.moon.toSun;
  l.enuToMoon = sky.moon.enuToBody;
  mulTransposeInto(l.moonBrightAxis, sky.moon.enuToBody, photometry.brightAxis);
  moonlightInto(l.moonlight, sky.moon.direction, l.moonBrightAxis, Math.sin(alpha), l.moonGlare);
  for (let i = 0; i < l.planets.length; i++) {
    const p = sky.planets[i]!,
      b = l.planets[i]!;
    b.direction = p.direction;
    b.angularRadius = p.angularRadius;
    const { name, radius } = PLANETS[i]!;
    planetIrradianceInto(b.irradiance, name, p.phaseAngle / DEG, p.magnitude);
    b.days = sky.instant.tdbSec / SECONDS_PER_DAY;
    shapeInto(b.shape, p.direction, p.toSun, p.enuToBody, radius[1] / radius[0], b.surface, b.days);
  }
  l.sky = sky;
  l.version++;
  return l;
}

/**
 * The view as the passes see it (src/render/projection.ts): its basis, projection constants and target size, and the
 * star-sprite margin around it. Recomputed when the view, the target or what the margin depends on changes.
 */
export interface ViewState extends Projection {
  azimuth: number;
  elevation: number;
  fov: number;
  /** Pixels around the target in which a sprite can still reach it. */
  margin: number;
  /** What the margin was computed for: seeing and the largest planet's angular radius. */
  seeing: number;
  radius: number;
  pixelAngle: number;
  /** The corner angle of the image and an upper bound on the sine of its elevation. */
  corner: number;
  highestSin: number;
  /** The same projection extended by the sprite margin, before atmospheric bending. */
  starCone: number;
  starX: number;
  starY: number;
}
export const createViewState = (): ViewState => ({
  azimuth: NaN,
  elevation: NaN,
  fov: NaN,
  width: 0,
  height: 0,
  k: 1,
  margin: 0,
  seeing: NaN,
  radius: NaN,
  edge: 0,
  pixelAngle: 0,
  corner: 0,
  highestSin: 0,
  starCone: 0,
  starX: 0,
  starY: 0,
  forward: [0, 1, 0],
  right: [1, 0, 0],
  up: [0, 0, 1],
});
/** The view as WGSL View (common.wgsl). */
export function writeView(w: StructWriter, v: ViewState) {
  return w
    .vec3(v.right)
    .float(v.edge)
    .vec3(v.up)
    .float(v.k)
    .vec3(v.forward)
    .float(v.width / v.height)
    .vec2(v.width, v.height)
    .float(v.pixelAngle);
}

/**
 * What a frame may have to redo, as bits in topological order: each is redone when it, or anything upstream of it,
 * is dirty. The edges (AFTER) are the whole graph:
 *   ATMOSPHERE (a new place or weather) → SKY_MAP, LIGHTING
 *   SKY_MAP    (the sky map rebuilt)    → LIGHTING
 *   LIGHTING   (the light on the scene) → SCENE, ADAPT
 *   SCENE      (the cached scene)       → DISPLAY
 *   STARS      (the stars and planets)  → DISPLAY
 *   ADAPT      (the eye's adaptation)   → DISPLAY
 *   DISPLAY    (the image on screen)
 * DISPLAY is redone every frame (scintillation, dither); the others only for their causes.
 */
export const DIRTY = { ATMOSPHERE: 1, SKY_MAP: 2, LIGHTING: 4, SCENE: 8, STARS: 16, ADAPT: 32, DISPLAY: 64 } as const;
const AFTER = [
  DIRTY.SKY_MAP | DIRTY.LIGHTING,
  DIRTY.LIGHTING,
  DIRTY.SCENE | DIRTY.ADAPT,
  DIRTY.DISPLAY,
  DIRTY.DISPLAY,
  DIRTY.DISPLAY,
  0,
] as const;
/** The bits and everything downstream of them: one pass, as the bits are in topological order. */
export function downstream(bits: number): number {
  for (let i = 0; i < AFTER.length; i++) if (bits & (1 << i)) bits |= AFTER[i]!;
  return bits;
}

export interface Options {
  /** The photographed landscape. */
  terrain: boolean;
  milkyWay: boolean;
  refraction: boolean;
  glare: boolean;
  mesopic: boolean;
  /** The eye's adaptation to the colour of its illuminant (CAT02), seen on a D65 display. */
  chromatic: boolean;
  /** true: visibility of the dark-adapted eye (Crumey 2014); false: a linear camera. */
  eye: boolean;
  /** Seeing FWHM, arcseconds. */
  seeing: number;
  /** A narrow field is taken by a telescope above the seeing (seeingLeft). */
  adaptive?: boolean;
  /** The maps of the planets' surfaces (planetMaps.ts); without them every disc is even. */
  planetMaps?: boolean;
  /** Naked-eye limit against a dark sky (2e-4 cd/m²), V. */
  darkSkyLimit: number;
  instrument?: number;
  milkyWayScale: number;
  /** Calibration of the display mapping: scotopic white and the cones' half-chroma luminance (src/render/display.ts). */
  observer: ObserverCalibration;
  /** Debug: the scene target holds only the analytic coverage of the Moon (R) and Sun (G) discs. */
  geometry?: boolean;
  emissionProbe?: 'A' | 'B' | 'D';
  emissionGain?: number;
}

/** Field of view, radians, from which a narrower one is taken by a telescope and no longer by the eye. */
const TELESCOPE_FOV = Math.PI / 180;
/**
 * The share of the seeing that is left. Nobody magnifies a hundred times with the bare eye: a field under a degree is that
 * of a telescope, and this one stands above the air that blurs. The seeing goes with the fourth power of the field and
 * is gone before a pixel is as fine as its 2″, so that no zoom shows it as a blur; scintillation goes in step. What the
 * air takes from the light, its bending and the brightness of the sky stay those of the place, and so does the
 * detector's own profile. The rule knows the field alone, neither the pixels nor what is in view.
 */
export const seeingLeft = (options: { adaptive?: boolean }, fov: number) =>
  options.adaptive ? Math.min(1, fov / TELESCOPE_FOV) ** 4 : 1;

/** The disc of the Sun or the Moon as the picture has it (src/render/display.ts discScale, discLift). Only the picture: light,
 *  eclipses and the eye's adaptation go by the body's own radius and place. */
export class DrawnDisc {
  angularRadius = 0;
  /** How much higher than the body it stands, radians without the air. */
  lift = 0;
  /** Its middle without the air, */
  readonly direction: Vec3 = [0, 0, 1];
  /** and as it is seen. */
  readonly apparent: Vec3 = [0, 0, 1];
  /** The middle of what has risen of it: its stray light in the eye comes from there. */
  readonly risen: Vec3 = [0, 0, 1];
}

/** Shared CPU parameters for the frame and the eye. Updated before encoding any pass. */
export class FrameState {
  readonly lighting = createLighting();
  readonly view = createViewState();
  readonly sunApparent: Vec3 = [0, 0, 1];
  readonly moonApparent: Vec3 = [0, 0, 1];
  readonly sunDrawn = new DrawnDisc();
  readonly moonDrawn = new DrawnDisc();
  horizonSin = 0;
  flags = 0;
  /** What stands in the picture for a body of this name, if not its own disc. */
  drawn(body: string | undefined) {
    return body === 'sun' ? this.sunDrawn : body === 'moon' ? this.moonDrawn : undefined;
  }
}

/** Shared by scene shading and texture demand. A resident map cannot change a daytime frame. */
export function milkyWayVisible(frame: FrameState, options: Pick<Options, 'milkyWay' | 'milkyWayScale'>): boolean {
  return (
    options.milkyWay &&
    options.milkyWayScale > 0 &&
    frame.sunApparent[2] <= frame.horizonSin &&
    frame.view.highestSin >= frame.horizonSin - 0.02
  );
}
