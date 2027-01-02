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
import { nightSky, sightTable, type NightSky } from '../physics/sight.ts';
import { zodiacalLogS10 } from '../physics/sources.ts';
import { BAND_COUNT, CIE_V_SCOTOPIC, CIE_X, CIE_Y, CIE_Z } from '../physics/spectralData.ts';
import { SUNLIGHT_ANGLES, SUNLIGHT_ROWS } from '../physics/sunlight.ts';
import { toHalf } from './half.ts';
import { decode } from './decode.ts';
import { bindGroup, StructWriter, uniformBuffer, type Resource } from './gpu.ts';
import { AIR_CODE, dispatch, type AirPipelines, type Pipelines } from './pipelines.ts';
import { SkyTable, type Near } from './skyTable.ts';
import type { Place } from './state.ts';
import type { GpuTimer } from './timer.ts';
import { UNATTENDED, type Give, type Pace } from './turns.ts';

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

/** How the tables of a place are made: until the signal says that they are no longer wanted, and each step of the work
 *  told by its name, with a promise that settles when the GPU has done it. */
export interface Preparation {
  readonly signal?: AbortSignal;
  readonly follow?: (name: string, done: Promise<unknown>) => unknown;
  /** Without it the GPU has nothing else to do, and is given a portion as soon as it is done with the one before. */
  readonly between?: Pace;
  readonly skies?: FirstSkies;
  /** Where the light of places is kept from one opening of the page to the next. */
  readonly store?: FieldStore;
}

/** The skies made with the tables, down to `quarters` of them, so that the first frame in new air has none left to make. */
export interface FirstSkies {
  readonly p: SkyPipelines;
  readonly refraction: boolean;
  /** Where the sources are now, and how far to go (SkyTable.ahead). */
  readonly near: () => readonly Near[];
  readonly turns: () => number;
  readonly quarters: number;
}

/** Keeps the sum of the orders of scattering, by all that it is computed from. The tables are made of it in one pass,
 *  the same as after the orders themselves. */
export interface FieldStore {
  /** The sum in so many bytes, if it is there. */
  find(inputs: Blob, size: number): Promise<ArrayBuffer | undefined>;
  /** Takes it when there is time: `read` brings it from the GPU, and `drop` frees the copy there, read or not. */
  keep(inputs: Blob, read: () => Promise<ArrayBuffer>, drop: () => void): void;
}

type SkyPipelines = Pick<Pipelines, 'fillSlice' | 'sliceLayout'>;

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
  /** Henyey–Greenstein-family asymmetry of its aerosol. */
  readonly aerosolG: number;
  readonly sights: (refraction: boolean) => Sights;
  readonly skies: (refraction: boolean, p: SkyPipelines) => SkyTable;
}

/** The lines of sight of the sky map, and the night's own light along them (src/physics/sight.ts). */
export interface Sights {
  readonly sight: Float32Array<ArrayBuffer>;
  readonly night: NightSky;
}

/** The multiple-scattering grid of atmosphere.wgsl (DENSITY_*) and the light field of lut.wgsl (SH_L, FIELD_K). */
const DENSITY = { phi: 16, muS: 64, theta: 32, r: 32 } as const;
const SH_L = 8;
const FIELD_K = ((SH_L + 1) * (SH_L + 2)) / 2 + 1;
/**
 * Orders of scattering integrated one by one; lut.wgsl adds the rest as a geometric series. Integrating six instead
 * changes the sky of the DISORT cases (tests/fixtures/transfer.json) by at most 0.11 %; degree 12 instead of SH_L,
 * by 0.48 %; a 64 × 32 view grid instead of DENSITY's, by 0.41 %. The tables before 2026-12-29 cost
 * ~145 ms of GPU time on an Iris Xe, once per place; these take 1.13 times as long in SwiftShader (spec/validation.md).
 */
const ORDERS = 4;
/** The points of the grid in all band layers: a workgroup each. */
const POINTS = DENSITY.muS * DENSITY.r * 4;
/** What a point takes, in units of the work between frames: in the first order, in another, and in a density table. */
const FIRST_COST = 0.036,
  ORDER_COST = 0.024,
  DENSITY_COST = 0.0043;
/** A light field: FIELD_K vec4f for each grid point and band layer. */
const FIELD_BYTES = POINTS * FIELD_K * 16;

/** A step of the work on the tables. `give` gives it to the GPU, by and by, and `left` says whether anything is left. */
interface Step {
  readonly name: string;
  readonly give: Give;
  readonly left: () => boolean;
}

export class Atmosphere {
  private readonly writer = new StructWriter(800);
  private readonly dummy: GPUTexture;
  private readonly dummyVolume: GPUTexture;
  private readonly sampler: GPUSampler;
  readonly zodiacal: GPUTexture;
  private air?: Air;
  /** Grows with every place. What is bound to its textures is bound again then. */
  version = 0;

  constructor(
    private readonly device: GPUDevice,
    private readonly p: AirPipelines,
  ) {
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
  get aerosolG() {
    return this.current.aerosolG;
  }
  get refraction() {
    return this.air?.refraction;
  }
  /** The elevation without the air of what is seen at this one, radians. */
  airless(elevation: number, enabled: boolean) {
    const bent = enabled ? this.refraction?.at(elevation) : 0;
    return elevation - (bent || 0);
  }
  /** The elevation at which what is at this one without the air is seen, radians. Under the visible horizon it is bent as on it. */
  seenAt(elevation: number, enabled: boolean) {
    const table = this.refraction;
    if (!table || !enabled) return elevation;
    const seen = table.apparentOf(elevation);
    return Number.isFinite(seen) ? seen : elevation + table.at(table.horizonApparent);
  }
  /** The lines of sight, bent by the air or straight, as the option of the view has it. */
  sights(refraction: boolean): Sights {
    return this.current.sights(refraction);
  }
  /** The skies of the place by the height of the Sun, seen through the air as sights() has it. They live as long as its tables. */
  skies(refraction: boolean, p: SkyPipelines): SkyTable {
    return this.current.skies(refraction, p);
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
    const made: Air['resources'][number][] = [];
    try {
      const { air, steps, spent } = this.make(place, physics, made, { timer });
      for (const { give, left } of steps) while (left()) give(Infinity);
      for (const buffer of spent) buffer.destroy(); // freed once the submitted work is done
      this.prepared(air, made).commit();
    } catch (error) {
      for (const resource of made) resource.destroy();
      throw error;
    }
  }

  /**
   * As set(), in two steps, with the GPU asked in between: rejects if it has no memory for the tables or refuses any of
   * the work on them. It goes to the GPU in portions: all at once is seconds of work for a slow one, whose driver then
   * takes it for stuck and ends the device. Once a sky is on screen a portion is what a frame leaves time for
   * (`between`), so that nothing that moves is held up.
   */
  async check(
    place: Place,
    physics: PlacePhysics = placePhysics(place.site, place.eyeHeight, place.atmosphere),
    { signal, follow, store, between, skies }: Preparation = {},
    timer?: GpuTimer,
  ): Promise<PreparedAir> {
    const made: Air['resources'][number][] = [];
    try {
      const inputs = store && this.inputs(place, physics),
        kept = inputs && (await store.find(inputs, FIELD_BYTES));
      if (!kept) await Promise.all([this.p.firstOrder.begin(), this.p.nextOrder.begin()]);
      signal?.throwIfAborted();
      // The tables are made and written together with the first portion.
      let tables = undefined as ReturnType<Atmosphere['make']> | undefined,
        accepted: Promise<unknown> | undefined,
        done: Promise<unknown> | undefined;
      const give = (units: number) => {
        if (signal?.aborted) return 0;
        let given = 0,
          name = '';
        accepted = this.ask(() => {
          tables ??= this.make(place, physics, made, { timer, kept, skies });
          const step = tables.steps[0]!;
          ({ name } = step);
          given = step.give(units);
          if (!step.left()) tables.steps.shift();
        });
        done = this.device.queue.onSubmittedWorkDone();
        if (name) follow?.(name, done);
        return given;
      };
      while (!tables || tables.steps.length) {
        if (between) await between(give);
        else give(UNATTENDED);
        await accepted;
        // Between frames whoever draws them knows how much the GPU has to do.
        if (!between) await done;
        signal?.throwIfAborted();
      }
      await done;
      signal?.throwIfAborted();
      if (inputs && !kept) this.keep(tables.light, inputs, store);
      for (const buffer of tables.spent) buffer.destroy(); // freed once the submitted work is done
      return this.prepared(tables.air, made);
    } catch (error) {
      for (const resource of made) resource.destroy();
      if (signal?.aborted) throw error;
      console.error((error as Error).message);
      throw new Error(NO_AIR, { cause: error });
    }
  }

  /** Hands the sum of the orders to the store, which reads it later. Without memory for the copy it is not kept. */
  private keep(sum: GPUBuffer, inputs: Blob, store: FieldStore) {
    const { device } = this;
    let copy: GPUBuffer | undefined;
    const copied = this.ask(() => {
      copy = device.createBuffer({
        label: 'light field to keep',
        size: FIELD_BYTES,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      });
      const encoder = device.createCommandEncoder({ label: 'light field to keep' });
      encoder.copyBufferToBuffer(sum, 0, copy, 0, FIELD_BYTES);
      device.queue.submit([encoder.finish()]);
    });
    copied.catch(() => {});
    const read = async () => {
      await copied;
      await copy!.mapAsync(GPUMapMode.READ);
      return copy!.getMappedRange().slice(0);
    };
    store.keep(inputs, read, () => copy?.destroy());
  }

  /** Does something with the GPU, and rejects if that throws or the GPU refuses it. Its errors are caught here only
   *  while `work` runs: those of a frame drawn meanwhile are the frame's. */
  private async ask(work: () => void): Promise<void> {
    const { device } = this;
    device.pushErrorScope('validation');
    device.pushErrorScope('out-of-memory');
    let failure: Error | undefined;
    try {
      work();
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
    }
    const refused = await Promise.all([device.popErrorScope(), device.popErrorScope()]);
    if (failure) throw failure;
    const error = refused[0] ?? refused[1];
    if (error) throw new Error(error.message);
  }

  /** The tables, once they are filled. */
  private prepared(air: Air, made: Air['resources']): PreparedAir {
    return {
      discard: () => {
        for (const resource of made) resource.destroy();
      },
      commit: () => {
        const old = this.air;
        this.air = air;
        this.version++;
        // Freed once the frames already submitted are done with them. None is being encoded: that takes one call.
        for (const resource of old?.resources ?? []) resource.destroy();
      },
    };
  }

  /** The uniform of a place, until the next is written. */
  private constants(place: Place, physics: PlacePhysics, refraction: RefractionTable) {
    const { site, atmosphere } = place,
      { earthRadiusKm, observerKm } = placeColumn(site, place.eyeHeight),
      coefficients = bandCoefficients(atmosphere);
    const w = this.writer.reset();
    w.s16(coefficients.rayleigh).s16(coefficients.aerosol).s16(coefficients.ozone);
    w.s16(CIE_X).s16(CIE_Y).s16(CIE_Z).s16(CIE_V_SCOTOPIC).s16(atmosphere.groundAlbedo);
    w.s16(REFLECTANCE_RED).s16(REFLECTANCE_BLUE).s16(DISPERSION).s16(physics.night.ground);
    w.float(earthRadiusKm)
      .float(earthRadiusKm + physics.topKm)
      .float(earthRadiusKm + observerKm);
    w.float(atmosphere.aerosolAlbedo).float(atmosphere.aerosolAsymmetry).float(PROFILE_SAMPLES);
    w.float(Math.sin(physics.sunlightDip)).float(Math.sin(refraction.horizonApparent));
    return w.end();
  }
  /** All that the light field of a place is computed from: the programs, and what they read. */
  private inputs(place: Place, physics: PlacePhysics) {
    return new Blob([
      AIR_CODE,
      JSON.stringify([ORDERS, DENSITY, FIELD_K]),
      this.constants(place, physics, placeRefraction(physics)),
      momentsOf(place),
      physics.table,
      physics.rays,
      physics.sunlight,
    ]);
  }

  /** The tables of a place, and the work that fills them, in order. Each is in `made` as soon as it is there. What only
   *  that work needs (18 MiB) is in `spent`, for the caller to free. `light` is the sum of the orders, and `kept` the
   *  same, computed before. */
  private make(
    place: Place,
    physics: PlacePhysics,
    made: (GPUBuffer | GPUTexture)[],
    { timer, kept, skies }: { timer?: GpuTimer; kept?: ArrayBuffer; skies?: Preparation['skies'] } = {},
  ): { air: Air; steps: Step[]; light: GPUBuffer; spent: GPUBuffer[] } {
    const { device } = this,
      { queue } = device,
      { COPY_DST, STORAGE_BINDING, COPY_SRC } = GPUTextureUsage;
    const keep = <T extends GPUBuffer | GPUTexture>(resource: T) => {
      made.push(resource);
      return resource;
    };
    const { earthRadiusKm, observerKm } = placeColumn(place.site, place.eyeHeight);
    const coefficients = bandCoefficients(place.atmosphere);
    const refraction = placeRefraction(physics);

    const uniform = keep(uniformBuffer(device, 'atmosphere', this.writer.bytes)),
      moments = keep(uniformBuffer(device, 'aerosol phase moments', 64));
    queue.writeBuffer(uniform, 0, this.constants(place, physics, refraction));
    queue.writeBuffer(moments, 0, momentsOf(place));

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
    // The irradiance of ground by the sky (64 source angles × at sea level and at the eye × 4 layers).
    const ground = keep(this.texture('ground irradiance', [muS, 2, 4], 'rgba16float', stored));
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
    const { dummy, dummyVolume } = this;
    const spent: GPUBuffer[] = [];
    const spend = (buffer: GPUBuffer) => {
      spent.push(keep(buffer));
      return buffer;
    };
    // Two orders of the light field and their running sum.
    const light = (label: string, usage: number) =>
      spend(device.createBuffer({ label, size: FIELD_BYTES, usage: GPUBufferUsage.STORAGE | usage }));
    const orders = kept ? [] : [light('light field odd', 0), light('light field even', 0)],
      sum = light('light field sum', kept ? GPUBufferUsage.COPY_DST : GPUBufferUsage.COPY_SRC);
    if (kept) queue.writeBuffer(sum, 0, kept);
    const lit = bind(density, ground);
    const building = bind(dummyVolume, dummy);
    const field = (n: number) => orders[(n + 1) % 2]!;
    const steps: Step[] = [];
    const submit = (label: string, encode: (encoder: GPUCommandEncoder) => void) => {
      const encoder = device.createCommandEncoder({ label });
      encode(encoder);
      const collect = import.meta.env.DEV ? timer?.finish(encoder) : undefined;
      queue.submit([encoder.finish()]);
      collect?.();
    };
    /** One pass over the grid, in portions with a submission of their own: each point is computed by itself. */
    const pass = (
      name: string,
      cost: number,
      pipeline: GPUComputePipeline,
      air: GPUBindGroup,
      layout: GPUBindGroupLayout,
      own: [number, Resource][],
      last = 0,
    ) => {
      const opens = !steps.length;
      let from = 0;
      const step: Step = {
        name,
        left: () => from < POINTS,
        give(units) {
          const count = Math.min(POINTS - from, Math.max(1, Math.floor(units / cost))),
            order = spend(uniformBuffer(device, 'scattering order', 16));
          queue.writeBuffer(order, 0, Uint32Array.of(from, last, 0, 0));
          const group = bindGroup(device, name, layout, [[1, order], ...own]);
          // The checks know the work by its first and last portion (checks/kept.ts).
          const begins = opens && !from ? ', first' : '';
          from += count;
          const ends = step === final && from === POINTS ? ', last' : '';
          submit('atmosphere lookups' + begins + ends, (encoder) =>
            dispatch(encoder, pipeline, count, 1, air, group, timer?.pass(name)),
          );
          return Math.ceil(count * cost);
        },
      };
      steps.push(step);
      return step;
    };
    const scatter = (source: GPUBuffer, name: string) =>
      pass(name, DENSITY_COST, this.p.scatteringDensity, building, this.p.densityLayout, [
        [2, source],
        [5, moments],
        [6, density.createView()],
        [7, array(ground)],
      ]);
    for (let n = 1; n <= ORDERS && !kept; n++) {
      if (n > 1) scatter(field(n - 1), 'scattering density ' + n);
      pass(
        'scattering order ' + n,
        n === 1 ? FIRST_COST : ORDER_COST,
        (n === 1 ? this.p.firstOrder : this.p.nextOrder).take(),
        lit,
        this.p.orderLayout,
        [
          [2, field(n + 1)],
          [3, field(n)],
          [4, sum],
        ],
        Number(n === ORDERS),
      );
    }
    const final: Step = scatter(sum, 'scattering density');

    const bottom = Math.fround(earthRadiusKm),
      eye = Math.fround(earthRadiusKm + observerKm);
    let straight: Sights | undefined;
    const tables: SkyTable[] = [];
    const unbent = () => {
      const sight = sightTable(physics, earthRadiusKm, observerKm, { refractivity: 0 });
      return { sight, night: nightSky(sight, place.atmosphere) };
    };
    const air: Air = {
      resources: made,
      group: lit,
      refractionTexture,
      refractionMapTexture,
      refraction,
      rays: physics.rays,
      coefficients,
      aerosolG: place.atmosphere.aerosolAsymmetry,
      sights: (refraction) => (refraction ? physics : (straight ??= unbent())),
      skies: (refraction, p) =>
        (tables[Number(refraction)] ??= new SkyTable(device, p, lit, air.sights(refraction), keep)),
      state: {
        maxBending,
        groundSin: eye > bottom ? -Math.sqrt((eye - bottom) * (eye + bottom)) / eye : -1,
        horizonSin: Math.sin(refraction.horizonApparent),
        geometricHorizonSin: -Math.sqrt(Math.max(0, 1 - (earthRadiusKm / (earthRadiusKm + observerKm)) ** 2)),
      },
    };
    if (skies) {
      const table = air.skies(skies.refraction, skies.p);
      let left = true;
      steps.push({
        name: 'skies of the place',
        left: () => left,
        give(units) {
          const count = table.ahead(skies.near(), units, skies.quarters, skies.turns());
          left = count > 0;
          if (left) submit('skies of the place', (encoder) => void table.make(encoder, timer));
          return count;
        },
      });
    }
    return { air, steps, light: sum, spent };
  }

  /** The apparent direction of a source at a true direction (refraction inverse) into `out`; unchanged below the visible horizon,
   *  or bent there as on it, for the middle of a `disc` that has not set as a whole. */
  apparentInto(direction: Vec3, enabled: boolean, out: Vec3, disc = false): Vec3 {
    out[0] = direction[0];
    out[1] = direction[1];
    out[2] = direction[2];
    const table = this.refraction;
    const h = Math.hypot(direction[0], direction[1]);
    if (!table || !enabled || h === 0) return out;
    const e = Math.atan2(direction[2], h),
      ea = disc ? this.seenAt(e, true) : table.apparentOf(e);
    if (!Number.isFinite(ea)) return out;
    const c = Math.cos(ea) / h;
    out[0] = direction[0] * c;
    out[1] = direction[1] * c;
    out[2] = Math.sin(ea);
    return out;
  }
}

const momentsOf = ({ atmosphere }: Place) => Float32Array.from(phaseMoments(atmosphere.aerosolAsymmetry, 16));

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
