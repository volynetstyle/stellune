// The atmosphere of one place on the GPU (bind group 0 of every atmospheric pass): its band coefficients and spectral
// tables, the density profile, the transmittance lookup, the multiple-scattering density and ground irradiance, the
// refraction table and the zodiacal light. All of it changes with the place and the weather only (setPlace).
import type { Vec3 } from '../astro/vec.ts';
import { bandCoefficients, phaseMoments, PROFILE_SAMPLES } from '../physics/atmosphere.ts';
import { NO_AIR, placeColumn, placePhysics, placeRefraction, type PlacePhysics } from '../physics/place.ts';
import { REFLECTANCE_BLUE, REFLECTANCE_RED } from '../physics/reflectance.ts';
import {
  REFRACTION_MAP_SAMPLES,
  REFRACTION_SAMPLES,
  refractionElevation,
  refractionMap,
  type RefractionTable,
} from '../physics/refraction.ts';
import { zodiacalLogS10, lowerAirglow, nightDiffuse, upperAirglow } from '../physics/sources.ts';
import { CIE_V_SCOTOPIC, CIE_X, CIE_Y, CIE_Z } from '../physics/spectralData.ts';
import { toHalf } from './half.ts';
import { decode } from './decode.ts';
import { bindGroup, StructWriter, uniformBuffer } from './gpu.ts';
import { dispatch, type Pipelines } from './pipelines.ts';
import type { Place } from './state.ts';
import type { GpuTimer } from './timer.ts';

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

/** The air of a place, ready and not yet in use. Nothing has changed before commit(). */
export interface PreparedAir {
  readonly commit: () => void;
  /** Frees what it holds, if it is not wanted after all. */
  readonly discard: () => void;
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
  private readonly uniform: GPUBuffer;
  private readonly writer = new StructWriter(864);
  private readonly profile: GPUTexture;
  private readonly transmittance: GPUTexture;
  /** J of orders ≥ 2 per unit scattering coefficient: (azimuth × source angle, view angle, layer × height). */
  private readonly density: GPUTexture;
  /** The ground's irradiance by the sky (64 source angles × 4 layers). */
  private readonly ground: GPUTexture;
  /** The order uniforms of lut.wgsl. Its light fields live only while the lookups are built (18 MiB). */
  private readonly orders: GPUBuffer[];
  private readonly moments: GPUBuffer;
  private readonly dummy: GPUTexture;
  private readonly dummyVolume: GPUTexture;
  private readonly sampler: GPUSampler;
  /** Refraction at each sample elevation and the bending of its apparent ray (rg32float). */
  readonly refractionTexture: GPUTexture;
  /** The same as a map of directions (refractionMap, rg32float), for the rays of the scene. */
  readonly refractionMapTexture: GPUTexture;
  readonly zodiacal: GPUTexture;
  /** Group 0 of the atmospheric passes, once a place is set. */
  group!: GPUBindGroup;
  refraction?: RefractionTable;
  state: PlaceState = { horizonSin: 0, geometricHorizonSin: 0, groundSin: 0, maxBending: 0 };
  /** Grows with every place. */
  version = 0;

  constructor(
    private readonly device: GPUDevice,
    private readonly p: Pipelines,
  ) {
    const T = GPUTextureUsage;
    const tex = (label: string, size: GPUExtent3DStrict, format: GPUTextureFormat, extra = 0) =>
      device.createTexture({ label, size, format, usage: T.TEXTURE_BINDING | extra });
    this.uniform = uniformBuffer(device, 'atmosphere', this.writer.bytes);
    this.profile = tex('profile', [PROFILE_SAMPLES, 1], 'rgba32float', T.COPY_DST);
    this.transmittance = tex('transmittance', [256, 64, 4], 'rgba16float', T.STORAGE_BINDING | T.COPY_SRC);
    const { phi, muS, theta, r } = DENSITY;
    this.density = device.createTexture({
      label: 'multiple scattering density',
      size: [phi * muS, theta, 4 * r],
      dimension: '3d',
      format: 'rgba16float',
      usage: T.TEXTURE_BINDING | T.STORAGE_BINDING | T.COPY_SRC,
    });
    this.ground = tex('ground irradiance', [muS, 1, 4], 'rgba16float', T.STORAGE_BINDING | T.COPY_SRC);
    this.orders = Array.from({ length: ORDERS }, (_, i) => {
      const buffer = uniformBuffer(device, 'scattering order ' + (i + 1), 16);
      device.queue.writeBuffer(buffer, 0, Uint32Array.of(i + 1, i + 1 === ORDERS ? 1 : 0, 0, 0));
      return buffer;
    });
    this.moments = uniformBuffer(device, 'aerosol phase moments', 64);
    this.dummy = tex('dummy', [1, 1, 4], 'rgba16float');
    this.dummyVolume = device.createTexture({
      label: 'dummy volume',
      size: [1, 1, 1],
      dimension: '3d',
      format: 'rgba16float',
      usage: T.TEXTURE_BINDING,
    });
    this.sampler = device.createSampler({ label: 'linear', magFilter: 'linear', minFilter: 'linear' });
    this.refractionTexture = tex('refraction', [REFRACTION_SAMPLES, 1], 'rg32float', T.COPY_DST);
    this.refractionMapTexture = tex('refraction map', [REFRACTION_MAP_SAMPLES, 1], 'rg32float', T.COPY_DST);
    this.zodiacal = zodiacalTexture(device);
  }

  private bind(transmittance: GPUTexture, density: GPUTexture, ground: GPUTexture) {
    const array = (t: GPUTexture) => t.createView({ dimension: '2d-array' });
    return bindGroup(this.device, 'atmosphere', this.p.atmoLayout, [
      this.uniform,
      this.profile.createView(),
      array(transmittance),
      density.createView(),
      this.sampler,
      array(ground),
    ]);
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

  /** As set(), in two steps, with the GPU asked in between: rejects if it has no memory for the work or refuses it. */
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

  /** All that can fail comes first: the tables and the commands. Then, in commit(), the writes and the submission. */
  private prepare(place: Place, physics: PlacePhysics, timer?: GpuTimer): PreparedAir {
    const { device } = this;
    const { site, atmosphere } = place;
    const { earthRadiusKm, observerKm } = placeColumn(site, place.eyeHeight);
    const coefficients = bandCoefficients(atmosphere);
    const refraction = placeRefraction(physics);

    const w = this.writer.reset();
    w.s16(coefficients.rayleigh).s16(coefficients.aerosol).s16(coefficients.ozone);
    w.s16(CIE_X).s16(CIE_Y).s16(CIE_Z).s16(CIE_V_SCOTOPIC).s16(atmosphere.groundAlbedo);
    w.s16(lowerAirglow).s16(upperAirglow).s16(nightDiffuse).s16(REFLECTANCE_RED).s16(REFLECTANCE_BLUE);
    w.float(earthRadiusKm)
      .float(earthRadiusKm + physics.topKm)
      .float(earthRadiusKm + observerKm);
    w.float(atmosphere.aerosolAlbedo).float(atmosphere.aerosolAsymmetry).float(PROFILE_SAMPLES).float(0).float(0);
    const uniform = w.end(),
      moments = Float32Array.from(phaseMoments(atmosphere.aerosolAsymmetry, 16));

    // Refraction at each sample; rays into the ground hold the value of the lowest ray that reaches space.
    const values = new Float32Array(2 * REFRACTION_SAMPLES);
    const maxBending = refraction.at(refraction.horizonApparent);
    for (let i = 0; i < REFRACTION_SAMPLES; i++) {
      const e = refractionElevation(i / (REFRACTION_SAMPLES - 1));
      values[2 * i] = refraction.at(Math.max(e, refraction.horizonApparent));
      const apparent = refraction.apparentOf(e);
      values[2 * i + 1] = Number.isFinite(apparent) ? apparent - e : maxBending;
    }
    const map = refractionMap(refraction);

    // Lookups: transmittance first; then the orders of scattering, each integrating the density table of the one
    // before; then the density table of their sum.
    const encoder = device.createCommandEncoder({ label: 'atmosphere lookups' });
    const out = (t: GPUTexture) =>
      bindGroup(device, 'lut out', this.p.lutLayout, [t.createView({ dimension: '2d-array' })]);
    const { transmittance, density, ground, dummy, dummyVolume } = this;
    // Two orders of the light field and their running sum.
    const fields = ['light field odd', 'light field even', 'light field sum'].map((label) =>
      device.createBuffer({
        label,
        size: DENSITY.muS * DENSITY.r * 4 * FIELD_K * 16,
        usage: GPUBufferUsage.STORAGE,
      }),
    );
    const [odd, even, sum] = fields;
    dispatch(
      encoder,
      this.p.transmittance,
      32,
      8,
      this.bind(dummy, dummyVolume, dummy),
      out(transmittance),
      timer?.pass(this.p.transmittance.label),
    );
    const lit = this.bind(transmittance, density, ground);
    const building = this.bind(transmittance, dummyVolume, dummy);
    const field = (n: number) => (n % 2 ? odd! : even!);
    const { muS, r } = DENSITY;
    const scatter = (source: GPUBuffer, label: string) =>
      dispatch(
        encoder,
        this.p.scatteringDensity,
        muS * r,
        4,
        building,
        bindGroup(device, 'scattering density', this.p.densityLayout, [
          [2, source],
          [5, this.moments],
          [6, density.createView()],
          [7, ground.createView({ dimension: '2d-array' })],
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
    const commands = [encoder.finish()];
    const bottom = Math.fround(earthRadiusKm),
      eye = Math.fround(earthRadiusKm + observerKm);
    const state = {
      maxBending,
      groundSin: eye > bottom ? -Math.sqrt((eye - bottom) * (eye + bottom)) / eye : -1,
      horizonSin: Math.sin(refraction.horizonApparent),
      geometricHorizonSin: -Math.sqrt(Math.max(0, 1 - (earthRadiusKm / (earthRadiusKm + observerKm)) ** 2)),
    };
    const discard = () => {
      for (const buffer of fields) buffer.destroy();
    };
    const row = (texture: GPUTexture, data: Float32Array<ArrayBuffer>, width: number) =>
      device.queue.writeTexture({ texture }, data, { bytesPerRow: data.byteLength }, [width, 1]);
    return {
      discard,
      commit: () => {
        device.queue.writeBuffer(this.uniform, 0, uniform);
        device.queue.writeBuffer(this.moments, 0, moments);
        row(this.profile, physics.table, PROFILE_SAMPLES);
        row(this.refractionTexture, values, REFRACTION_SAMPLES);
        row(this.refractionMapTexture, map, REFRACTION_MAP_SAMPLES);
        device.queue.submit(commands);
        discard(); // freed once the submitted work is done
        if (import.meta.env.DEV) collect?.();
        this.refraction = refraction;
        this.group = lit;
        this.state = state;
        this.version++;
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
