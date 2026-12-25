// The atmosphere of one place on the GPU (bind group 0 of every atmospheric pass): its band coefficients and spectral
// tables, the density profile, what the rays to the eye meet, the light of a source inside the air, the
// multiple-scattering density and ground irradiance, the refraction table and the zodiacal light. All of it changes with
// the place and the weather only (setPlace). Every place has tables of its own: those of the next are made beside those
// in use, which nothing writes to.
import type { Vec3 } from '../astro/vec.ts';
import { airTransmission } from '../physics/airpath.ts';
import { bandCoefficients, phaseMoments, PROFILE_SAMPLES, type BandCoefficients } from '../physics/atmosphere.ts';
import { NO_AIR, placeColumn, placePhysics, placeRefraction, type PlacePhysics } from '../physics/place.ts';
import { REFLECTANCE_BLUE, REFLECTANCE_RED } from '../physics/reflectance.ts';
import {
  dispersionRatio,
  REFRACTION_MAP_SAMPLES,
  REFRACTION_SAMPLES,
  refractionElevation,
  refractionMap,
  type RefractionTable,
} from '../physics/refraction.ts';
import { zodiacalLogS10, lowerAirglow, nightDiffuse, upperAirglow } from '../physics/sources.ts';
import { BAND_COUNT, CIE_V_SCOTOPIC, CIE_X, CIE_Y, CIE_Z } from '../physics/spectralData.ts';
import { SUNLIGHT_ANGLES, SUNLIGHT_ROWS } from '../physics/sunlight.ts';
import { toHalf } from './half.ts';
import { decode } from './decode.ts';
import { bindGroup, StructWriter, uniformBuffer } from './gpu.ts';
import { dispatch, type Pipelines } from './pipelines.ts';
import type { Place } from './state.ts';
import type { GpuTimer } from './timer.ts';

/** Refractivity of the air in each band, relative to the reference band. */
const DISPERSION = Array.from({ length: BAND_COUNT }, (_, b) => dispersionRatio(b));

/** What the rest of the frame needs to know about the place: its refracted horizon and how far light bends. */
export interface PlaceState {
  /** Sine of the refracted horizon's elevation. */
  horizonSin: number;
  /** Sine of the geometric horizon's dip (refraction off). */
  geometricHorizonSin: number;
  /** Sine of the lowest ray that misses the ground sphere, with the radii in f32 as the shaders hold them; −1 on the sphere. */
  groundSin: number;
  /** The largest bending, at the horizon, radians. */
  maxBending: number;
}

/**
 * The air of a place, made and not yet in use. Nothing has changed before commit(), which only puts it in the place of
 * the old: it asks nothing of the GPU that could be refused, so there is no such thing as a part of it.
 */
export interface PreparedAir {
  readonly commit: () => void;
  /** Frees what it holds, if it is not wanted after all. */
  readonly discard: () => void;
}

/** What one place has on the GPU (34 MiB, nearly all of it the density), and on the CPU with it. */
interface Air {
  readonly resources: readonly (GPUBuffer | GPUTexture)[];
  readonly group: GPUBindGroup;
  readonly refractionTexture: GPUTexture;
  readonly refractionMapTexture: GPUTexture;
  readonly refraction: RefractionTable;
  readonly rays: Float32Array;
  readonly coefficients: BandCoefficients;
  readonly state: PlaceState;
}

/** The multiple-scattering grid of atmosphere.wgsl (DENSITY_*) and the light field of lut.wgsl (SH_L, FIELD_K). */
const DENSITY = { phi: 16, muS: 64, theta: 32, r: 32 } as const;
const SH_L = 8;
const FIELD_K = ((SH_L + 1) * (SH_L + 2)) / 2 + 1;
/**
 * Orders of scattering integrated one by one; lut.wgsl adds the rest as a geometric series. Integrating six instead
 * changes the sky of the DISORT cases (tests/fixtures/transfer.json) by at most 0.11 %; degree 12 instead of SH_L,
 * by 0.48 %; a 64 × 32 view grid instead of DENSITY's, by 0.41 %. All of it costs ~145 ms of GPU time on an Iris Xe,
 * once per place (spec/validation.md).
 */
const ORDERS = 4;

export class Atmosphere {
  private readonly writer = new StructWriter(928);
  /** The order uniforms of lut.wgsl. Its light fields live only while the lookups are built (18 MiB). */
  private readonly orders: GPUBuffer[];
  private readonly dummy: GPUTexture;
  private readonly dummyVolume: GPUTexture;
  private readonly sampler: GPUSampler;
  readonly zodiacal: GPUTexture;
  private air?: Air;
  /** Grows with every place. What is bound to its textures is bound again then. */
  version = 0;

  constructor(
    private readonly device: GPUDevice,
    private readonly p: Pipelines,
  ) {
    this.orders = Array.from({ length: ORDERS }, (_, i) => {
      const buffer = uniformBuffer(device, 'scattering order ' + (i + 1), 16);
      device.queue.writeBuffer(buffer, 0, Uint32Array.of(i + 1, i + 1 === ORDERS ? 1 : 0, 0, 0));
      return buffer;
    });
    this.dummy = this.texture('dummy', [1, 1, 4], 'rgba16float');
    this.dummyVolume = this.texture('dummy volume', [1, 1, 1], 'rgba16float', 0, true);
    this.sampler = device.createSampler({ label: 'linear', magFilter: 'linear', minFilter: 'linear' });
    this.zodiacal = zodiacalTexture(device);
  }

  private texture(label: string, size: GPUExtent3DStrict, format: GPUTextureFormat, usage = 0, volume = false) {
    usage |= GPUTextureUsage.TEXTURE_BINDING;
    return this.device.createTexture({ label, size, dimension: volume ? '3d' : '2d', format, usage });
  }

  private get current() {
    if (!this.air) throw new Error('setPlace first');
    return this.air;
  }
  /** Group 0 of the atmospheric passes. */
  get group() {
    return this.current.group;
  }
  /** Refraction at each sample elevation and the bending of its apparent ray (rg32float). */
  get refractionTexture() {
    return this.current.refractionTexture;
  }
  /** The same as a map of directions (refractionMap, rg32float), for the rays of the scene. */
  get refractionMapTexture() {
    return this.current.refractionMapTexture;
  }
  get state() {
    return this.current.state;
  }
  get refraction() {
    return this.air?.refraction;
  }
  /** What the air leaves in a band of what is seen at the sine of an elevation (seenThrough in atmosphere.wgsl). */
  transmission(sine: number, band: number) {
    const { rays, coefficients } = this.current;
    return airTransmission(rays, coefficients, sine, band);
  }

  /**
   * A new place or weather: everything that depends on it is rebuilt now. `physics` may come from a worker
   * (placePhysics in src/render/decode.worker.ts); without it it is computed here, with the same result.
   */
  set(
    place: Place,
    physics: PlacePhysics = placePhysics(place.site, place.eyeHeight, place.atmosphere),
    timer?: GpuTimer,
  ) {
    this.prepare(place, physics, timer).commit();
  }

  /** As set(), in two steps, with the GPU asked in between: rejects if it has no memory for the tables or refuses any of
   *  the work on them. */
  async check(place: Place, physics: PlacePhysics, timer?: GpuTimer): Promise<PreparedAir> {
    const { device } = this;
    let prepared: PreparedAir | undefined, failure: unknown;
    device.pushErrorScope('validation');
    device.pushErrorScope('out-of-memory');
    try {
      prepared = this.prepare(place, physics, timer);
    } catch (error) {
      failure = error;
    }
    const refused = await Promise.all([device.popErrorScope(), device.popErrorScope()]);
    failure ??= refused[0] ?? refused[1];
    if (prepared && !failure) return prepared;
    prepared?.discard();
    console.error((failure as Error | GPUError).message);
    throw new Error(NO_AIR);
  }

  /** Makes the tables of a place and fills them. If that fails half way, what there is of them is freed. */
  private prepare(place: Place, physics: PlacePhysics, timer?: GpuTimer): PreparedAir {
    const made: (GPUBuffer | GPUTexture)[] = [];
    const discard = () => {
      for (const resource of made) resource.destroy();
    };
    try {
      const air = this.make(place, physics, made, timer);
      return {
        discard,
        commit: () => {
          const old = this.air;
          this.air = air;
          this.version++;
          // Freed once the frames already submitted are done with them. None is being encoded: that takes one call.
          for (const resource of old?.resources ?? []) resource.destroy();
        },
      };
    } catch (error) {
      discard();
      throw error;
    }
  }

  /** The tables of a place. Each is in `made` as soon as it is there. */
  private make(place: Place, physics: PlacePhysics, made: (GPUBuffer | GPUTexture)[], timer?: GpuTimer): Air {
    const { device } = this,
      { queue } = device,
      { COPY_DST, STORAGE_BINDING, COPY_SRC } = GPUTextureUsage;
    const keep = <T extends GPUBuffer | GPUTexture>(resource: T) => {
      made.push(resource);
      return resource;
    };
    const { site, atmosphere } = place;
    const { earthRadiusKm, observerKm } = placeColumn(site, place.eyeHeight);
    const coefficients = bandCoefficients(atmosphere);
    const refraction = placeRefraction(physics);

    const w = this.writer.reset();
    w.s16(coefficients.rayleigh).s16(coefficients.aerosol).s16(coefficients.ozone);
    w.s16(CIE_X).s16(CIE_Y).s16(CIE_Z).s16(CIE_V_SCOTOPIC).s16(atmosphere.groundAlbedo);
    w.s16(lowerAirglow).s16(upperAirglow).s16(nightDiffuse).s16(REFLECTANCE_RED).s16(REFLECTANCE_BLUE).s16(DISPERSION);
    w.float(earthRadiusKm)
      .float(earthRadiusKm + physics.topKm)
      .float(earthRadiusKm + observerKm);
    w.float(atmosphere.aerosolAlbedo).float(atmosphere.aerosolAsymmetry).float(PROFILE_SAMPLES);
    w.float(Math.sin(physics.sunlightDip)).float(Math.sin(refraction.horizonApparent));
    const uniform = keep(uniformBuffer(device, 'atmosphere', this.writer.bytes)),
      moments = keep(uniformBuffer(device, 'aerosol phase moments', 64));
    queue.writeBuffer(uniform, 0, w.end());
    queue.writeBuffer(moments, 0, Float32Array.from(phaseMoments(atmosphere.aerosolAsymmetry, 16)));

    // Refraction at each sample; rays into the ground hold the value of the lowest ray that reaches space.
    const values = new Float32Array(2 * REFRACTION_SAMPLES);
    const maxBending = refraction.at(refraction.horizonApparent);
    for (let i = 0; i < REFRACTION_SAMPLES; i++) {
      const e = refractionElevation(i / (REFRACTION_SAMPLES - 1));
      values[2 * i] = refraction.at(Math.max(e, refraction.horizonApparent));
      const apparent = refraction.apparentOf(e);
      values[2 * i + 1] = Number.isFinite(apparent) ? apparent - e : maxBending;
    }
    const row = (label: string, data: Float32Array<ArrayBuffer>, width: number, format: GPUTextureFormat) => {
      const texture = keep(this.texture(label, [width, 1], format, COPY_DST));
      queue.writeTexture({ texture }, data, { bytesPerRow: data.byteLength }, [width, 1]);
      return texture;
    };
    const profile = row('profile', physics.table, PROFILE_SAMPLES, 'rgba32float'),
      rays = row('rays', physics.rays, REFRACTION_MAP_SAMPLES, 'rgba32float'),
      refractionTexture = row('refraction', values, REFRACTION_SAMPLES, 'rg32float'),
      refractionMapTexture = row('refraction map', refractionMap(refraction), REFRACTION_MAP_SAMPLES, 'rg32float');
    const sunlight = keep(this.texture('sunlight', [SUNLIGHT_ANGLES, SUNLIGHT_ROWS, 4], 'rgba16float', COPY_DST));
    queue.writeTexture(
      { texture: sunlight },
      physics.sunlight,
      { bytesPerRow: SUNLIGHT_ANGLES * 8, rowsPerImage: SUNLIGHT_ROWS },
      [SUNLIGHT_ANGLES, SUNLIGHT_ROWS, 4],
    );

    const { phi, muS, theta, r } = DENSITY,
      stored = STORAGE_BINDING | COPY_SRC;
    // J of orders ≥ 2 per unit scattering coefficient: (azimuth × source angle, view angle, layer × height).
    const density = keep(
      this.texture('multiple scattering density', [phi * muS, theta, 4 * r], 'rgba16float', stored, true),
    );
    // The ground's irradiance by the sky (64 source angles × 4 layers).
    const ground = keep(this.texture('ground irradiance', [muS, 1, 4], 'rgba16float', stored));
    const array = (t: GPUTexture) => t.createView({ dimension: '2d-array' });
    const bind = (density: GPUTexture, ground: GPUTexture) =>
      bindGroup(device, 'atmosphere', this.p.atmoLayout, [
        uniform,
        profile.createView(),
        rays.createView(),
        density.createView(),
        this.sampler,
        array(ground),
        array(sunlight),
      ]);

    // Lookups: the orders of scattering, each integrating the density table of the one before; then the density table of
    // their sum.
    const encoder = device.createCommandEncoder({ label: 'atmosphere lookups' });
    const { dummy, dummyVolume } = this;
    // Two orders of the light field and their running sum.
    const fields = ['light field odd', 'light field even', 'light field sum'].map((label) =>
      keep(device.createBuffer({ label, size: muS * r * 4 * FIELD_K * 16, usage: GPUBufferUsage.STORAGE })),
    );
    const [odd, even, sum] = fields;
    const lit = bind(density, ground);
    const building = bind(dummyVolume, dummy);
    const field = (n: number) => (n % 2 ? odd! : even!);
    const scatter = (source: GPUBuffer, label: string) =>
      dispatch(
        encoder,
        this.p.scatteringDensity,
        muS * r,
        4,
        building,
        bindGroup(device, 'scattering density', this.p.densityLayout, [
          [2, source],
          [5, moments],
          [6, density.createView()],
          [7, array(ground)],
        ]),
        timer?.pass(label),
      );
    for (let n = 1; n <= ORDERS; n++) {
      if (n > 1) scatter(field(n - 1), 'scattering density ' + n);
      dispatch(
        encoder,
        this.p.scatteringOrder,
        muS * r,
        4,
        lit,
        bindGroup(device, 'scattering order', this.p.orderLayout, [
          [1, this.orders[n - 1]!],
          [2, field(n + 1)],
          [3, field(n)],
          [4, sum!],
        ]),
        timer?.pass('scattering order ' + n),
      );
    }
    scatter(sum!, 'scattering density');
    const collect = import.meta.env.DEV ? timer?.finish(encoder) : undefined;
    queue.submit([encoder.finish()]);
    for (const buffer of fields) buffer.destroy(); // freed once the submitted work is done
    collect?.();

    const bottom = Math.fround(earthRadiusKm),
      eye = Math.fround(earthRadiusKm + observerKm);
    return {
      resources: made,
      group: lit,
      refractionTexture,
      refractionMapTexture,
      refraction,
      rays: physics.rays,
      coefficients,
      state: {
        maxBending,
        groundSin: eye > bottom ? -Math.sqrt((eye - bottom) * (eye + bottom)) / eye : -1,
        horizonSin: Math.sin(refraction.horizonApparent),
        geometricHorizonSin: -Math.sqrt(Math.max(0, 1 - (earthRadiusKm / (earthRadiusKm + observerKm)) ** 2)),
      },
    };
  }

  /** The apparent direction of a source at a true direction (refraction inverse) into `out`; unchanged below the visible horizon. */
  apparentInto(direction: Vec3, enabled: boolean, out: Vec3): Vec3 {
    out[0] = direction[0];
    out[1] = direction[1];
    out[2] = direction[2];
    const table = this.refraction;
    const h = Math.hypot(direction[0], direction[1]);
    if (!table || !enabled || h === 0) return out;
    const ea = table.apparentOf(Math.atan2(direction[2], h));
    if (!Number.isFinite(ea)) return out;
    const c = Math.cos(ea) / h;
    out[0] = direction[0] * c;
    out[1] = direction[1] * c;
    out[2] = Math.sin(ea);
    return out;
  }
}

/** The nonuniform 11 × 19 zodiacal grid, interpolated in log brightness by the GPU. */
function zodiacalTexture(device: GPUDevice) {
  const size = [11, 19] as const;
  const texture = device.createTexture({
    label: 'zodiacal light',
    size,
    format: 'r16float',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture({ texture }, Uint16Array.from(zodiacalLogS10, toHalf), { bytesPerRow: size[0] * 2 }, size);
  return texture;
}

/** A place's atmosphere column and refraction table (src/physics/place.ts), computed in a worker. */
export const placePhysicsOffThread = (place: Place) =>
  decode<PlacePhysics>({ kind: 'place', site: place.site, eyeHeight: place.eyeHeight, atmosphere: place.atmosphere });
