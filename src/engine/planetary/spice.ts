import type { Vec3, TimeInstant } from '../observation/units.ts';
import { timeInstant } from '../observation/units.ts';
import type { PlanetState } from './types.ts';
import { add, scale, sub } from '../../shared/vector.ts';
import { bodyRotation } from './rotation.ts';

const J2000 = 2451545;
const DAY_SECONDS = 86400;
const DEGREES_TO_RADIANS = Math.PI / 180;
const EPOCH_UTC_MS = Date.UTC(2000, 0, 1, 12);

interface ChebyshevDirectory {
  readonly initial: number;
  readonly interval: number;
  readonly recordSize: number;
  readonly records: number;
  readonly coefficients: number;
}

interface Segment {
  readonly start: number;
  readonly end: number;
  readonly target: number;
  readonly center: number;
  readonly frame: number;
  readonly type: number;
  readonly first: number;
  readonly last: number;
  readonly directory?: ChebyshevDirectory | undefined;
}

export interface StateVector {
  readonly positionKm: Vec3;
  readonly velocityKmPerSecond: Vec3;
}

function zero(): StateVector {
  return {
    positionKm: { x: 0, y: 0, z: 0 },
    velocityKmPerSecond: { x: 0, y: 0, z: 0 },
  };
}

/** Missing kernel/time coverage is recoverable; malformed or unsupported kernels are not. */
export class SpiceCoverageError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = 'SpiceCoverageError';
  }
}

/** Reads SPK type 2/3 segments in J2000 (frame 1), preserving DAF priority. */
export class SpkKernel {
  private readonly view: DataView;
  private readonly little: boolean;
  private readonly byTarget = new Map<number, Segment[]>();
  readonly segments: readonly Segment[];

  constructor(buffer: ArrayBuffer) {
    this.view = new DataView(buffer);
    const text = (start: number, length: number) =>
      new TextDecoder('ascii').decode(new Uint8Array(buffer, start, length));

    if (buffer.byteLength < 1024 || text(0, 8).trim() !== 'DAF/SPK') {
      throw new RangeError('Expected a NAIF DAF/SPK kernel.');
    }
    const format = text(88, 8).trim();
    if (format !== 'LTL-IEEE' && format !== 'BIG-IEEE') {
      throw new RangeError('Unsupported DAF floating-point format.');
    }
    this.little = format === 'LTL-IEEE';
    const int = (offset: number) => this.view.getInt32(offset, this.little);

    if (int(8) !== 2 || int(12) !== 6) {
      throw new RangeError('Invalid SPK summary format.');
    }

    const segments: Segment[] = [];
    const visited = new Set<number>();
    let record = int(76);
    const physicalRecords = Math.floor(buffer.byteLength / 1024);

    while (record !== 0) {
      if (
        !Number.isInteger(record) ||
        record < 1 ||
        record > physicalRecords ||
        visited.has(record)
      ) {
        throw new RangeError('Invalid DAF summary chain.');
      }
      visited.add(record);
      const base = (record - 1) * 1024;
      const next = this.view.getFloat64(base, this.little);
      const count = this.view.getFloat64(base + 16, this.little);
      if (!Number.isInteger(count) || count < 0 || count > 25) {
        throw new RangeError('Invalid DAF summary count.');
      }
      for (let i = 0; i < count; i++) {
        const offset = base + 24 + i * 40;
        const raw = {
          start: this.view.getFloat64(offset, this.little),
          end: this.view.getFloat64(offset + 8, this.little),
          target: int(offset + 16),
          center: int(offset + 20),
          frame: int(offset + 24),
          type: int(offset + 28),
          first: int(offset + 32),
          last: int(offset + 36),
        };
        if (
          !Number.isFinite(raw.start) ||
          !Number.isFinite(raw.end) ||
          raw.end < raw.start ||
          raw.first < 1 ||
          raw.last < raw.first ||
          raw.last * 8 > buffer.byteLength
        ) {
          throw new RangeError('Invalid SPK segment bounds.');
        }

        let directory: ChebyshevDirectory | undefined;
        if ((raw.type === 2 || raw.type === 3) && raw.frame === 1) {
          if (raw.last - raw.first < 4) throw new RangeError('Invalid SPK directory.');
          const initial = this.word(raw.last - 3);
          const interval = this.word(raw.last - 2);
          const recordSize = this.word(raw.last - 1);
          const records = this.word(raw.last);
          const components = raw.type === 2 ? 3 : 6;
          const coefficients = (recordSize - 2) / components;
          if (
            !Number.isFinite(initial) ||
            !Number.isFinite(interval) ||
            !(interval > 0) ||
            !Number.isSafeInteger(recordSize) ||
            !Number.isSafeInteger(records) ||
            records < 1 ||
            !Number.isSafeInteger(coefficients) ||
            coefficients < 1 ||
            raw.first + records * recordSize !== raw.last - 3
          ) {
            throw new RangeError('Invalid Chebyshev segment directory.');
          }
          directory = { initial, interval, recordSize, records, coefficients };
        }
        const segment: Segment = { ...raw, directory };
        segments.push(segment);
        const group = this.byTarget.get(segment.target);
        if (group) group.push(segment);
        else this.byTarget.set(segment.target, [segment]);
      }
      if (!Number.isInteger(next) || next < 0 || next > physicalRecords) {
        throw new RangeError('Invalid DAF summary link.');
      }
      record = next;
    }
    this.segments = segments;
  }

  private word(address: number): number {
    return this.view.getFloat64((address - 1) * 8, this.little);
  }

  segment(target: number, secondsTdb: number): Segment | undefined {
    const group = this.byTarget.get(target);
    if (!group) return undefined;
    for (let i = group.length - 1; i >= 0; i--) {
      const s = group[i]!;
      if (secondsTdb >= s.start && secondsTdb <= s.end) return s;
    }
    return undefined;
  }

  evaluate(segment: Segment, secondsTdb: number): StateVector {
    if ((segment.type !== 2 && segment.type !== 3) || segment.frame !== 1) {
      throw new RangeError(`Unsupported SPK type ${segment.type} or frame ${segment.frame}.`);
    }
    const d = segment.directory;
    if (!d || !Number.isFinite(secondsTdb)) {
      throw new RangeError('Invalid Chebyshev segment or epoch.');
    }
    if (secondsTdb < segment.start || secondsTdb > segment.end) {
      throw new RangeError('Epoch lies outside SPK segment coverage.');
    }

    const record = Math.min(
      d.records - 1,
      Math.max(0, Math.floor((secondsTdb - d.initial) / d.interval)),
    );
    const first = segment.first + record * d.recordSize;
    const mid = this.word(first);
    const radius = this.word(first + 1);
    if (!(radius > 0) || !Number.isFinite(radius)) {
      throw new RangeError('Invalid Chebyshev record radius.');
    }
    const x = (secondsTdb - mid) / radius;
    if (!Number.isFinite(x) || Math.abs(x) > 1 + 1e-10) {
      throw new RangeError('Epoch lies outside Chebyshev record.');
    }

    const isType2 = segment.type === 2;
    const components = isType2 ? 3 : 6;
    const n = d.coefficients;
    const twice = 2 * x;
    const view = this.view;
    const little = this.little;
    let px = 0,
      py = 0,
      pz = 0;
    let vx = 0,
      vy = 0,
      vz = 0;

    for (let component = 0; component < components; component++) {
      const base = (first + 1 + component * n) * 8;
      let b1 = 0,
        b2 = 0;
      let db1 = 0,
        db2 = 0;
      for (let k = n - 1; k >= 1; k--) {
        const c = view.getFloat64(base + k * 8, little);
        const b = c + twice * b1 - b2;
        if (isType2) {
          const db = 2 * b1 + twice * db1 - db2;
          db2 = db1;
          db1 = db;
        }
        b2 = b1;
        b1 = b;
      }
      const value = view.getFloat64(base, little) + x * b1 - b2;
      const derivative = isType2 ? (b1 + x * db1 - db2) / radius : 0;
      switch (component) {
        case 0:
          px = value;
          vx = derivative;
          break;
        case 1:
          py = value;
          vy = derivative;
          break;
        case 2:
          pz = value;
          vz = derivative;
          break;
        case 3:
          vx = value;
          break;
        case 4:
          vy = value;
          break;
        case 5:
          vz = value;
          break;
      }
    }
    return {
      positionKm: { x: px, y: py, z: pz },
      velocityKmPerSecond: { x: vx, y: vy, z: vz },
    };
  }
}

/** Reads numeric assignments within text PCK data sections, including += and D exponents. */
function kernelData(text: string): string {
  // Control words must appear on their own line, not in explanatory prose.
  return text
    .split(/^\s*\\begindata\s*$/im)
    .slice(1)
    .map((section) => section.split(/^\s*\\begintext\s*$/im)[0])
    .join('\n');
}

export function parsePck(text: string): ReadonlyMap<string, readonly number[]> {
  const data = kernelData(text);
  const pool = new Map<string, number[]>();
  const assignment = /([A-Z][A-Z0-9_]+)\s*(\+?=)\s*(\([^)]*\)|[-+\d.DEde]+)/g;
  for (const match of data.matchAll(assignment)) {
    const values = match[3]!
      .replace(/[()]/g, '')
      .trim()
      .split(/[\s,]+/)
      .map((v) => Number(v.replace(/[dD]/g, 'e')));
    if (!values.every(Number.isFinite)) continue;
    pool.set(match[1]!, match[2] === '+=' ? [...(pool.get(match[1]!) ?? []), ...values] : values);
  }
  return pool;
}

/** Body pole/prime meridian orientation from a text PCK (TDB input). */
export function pckOrientation(
  pool: ReadonlyMap<string, readonly number[]>,
  body: number,
  epoch: TimeInstant<'TDB'>,
) {
  if (epoch.scale !== 'TDB' || !Number.isFinite(epoch.julianDay))
    throw new RangeError('PCK requires a finite TDB epoch.');
  const centuries = (epoch.julianDay - J2000) / 36525;
  const days = epoch.julianDay - J2000;
  const polynomial = (key: string, t: number): number => {
    const coefficients = pool.get(`BODY${body}_${key}`);
    if (!coefficients?.length) throw new RangeError(`Missing PCK orientation ${body}/${key}.`);
    let result = 0;
    for (let i = coefficients.length - 1; i >= 0; i--) result = result * t + coefficients[i]!;
    return result;
  };
  let ra = polynomial('POLE_RA', centuries);
  let dec = polynomial('POLE_DEC', centuries);
  let meridian = polynomial('PM', days);

  const system = Math.trunc(body / 100);
  const degree = pool.get(`BODY${system}_MAX_PHASE_DEGREE`)?.[0] ?? 1;
  if (!Number.isInteger(degree) || degree < 1 || degree > 3) {
    throw new RangeError('Unsupported text PCK phase degree.');
  }
  const stride = degree + 1;
  const angles = pool.get(`BODY${system}_NUT_PREC_ANGLES`) ?? [];
  const raTerms = pool.get(`BODY${body}_NUT_PREC_RA`) ?? [];
  const decTerms = pool.get(`BODY${body}_NUT_PREC_DEC`) ?? [];
  const pmTerms = pool.get(`BODY${body}_NUT_PREC_PM`) ?? [];
  const termCount = Math.max(raTerms.length, decTerms.length, pmTerms.length);
  if (angles.length % stride || termCount * stride > angles.length) {
    throw new RangeError('Inconsistent PCK periodic phase coefficients.');
  }

  for (let i = 0; i < termCount; i++) {
    const offset = i * stride;
    let phase = 0;
    for (let k = degree; k >= 0; k--) {
      phase = phase * centuries + angles[offset + k]!;
    }
    const theta = phase * DEGREES_TO_RADIANS;
    const sin = Math.sin(theta);
    const cos = Math.cos(theta);
    ra += (raTerms[i] ?? 0) * sin;
    dec += (decTerms[i] ?? 0) * cos;
    meridian += (pmTerms[i] ?? 0) * sin;
  }
  // Preserve the existing bodyRotation argument convention.
  return bodyRotation(ra, dec, meridian);
}

function spiceNumber(text: string): number {
  return Number(text.replace(/[dD]/g, 'e'));
}

function lskConstant(lsk: string, key: string): number {
  const re = new RegExp(`DELTET\\/${key}\\s*=\\s*([+\\-\\d.DEde]+)`, 'i');
  const match = lsk.match(re);
  const value = match ? spiceNumber(match[1]!) : NaN;
  if (!Number.isFinite(value)) throw new RangeError(`Missing or invalid LSK ${key}.`);
  return value;
}

export class LeapSeconds {
  private readonly entries: readonly { milliseconds: number; offset: number }[];
  private readonly deltaTA: number;
  private readonly k: number;
  private readonly eb: number;
  private readonly m0: number;
  private readonly m1: number;

  constructor(lsk: string) {
    lsk = kernelData(lsk);
    this.deltaTA = lskConstant(lsk, 'DELTA_T_A');
    this.k = lskConstant(lsk, 'K');
    this.eb = lskConstant(lsk, 'EB');
    const m = lsk.match(/DELTET\/M\s*=\s*\(\s*([^\s,()]+)[,\s]+([^\s,()]+)/i);
    if (!m) throw new RangeError('LSK is missing DELTET/M.');
    this.m0 = spiceNumber(m[1]!);
    this.m1 = spiceNumber(m[2]!);
    if (!Number.isFinite(this.m0) || !Number.isFinite(this.m1)) {
      throw new RangeError('Invalid LSK DELTET/M.');
    }

    const block = lsk.match(/DELTET\/DELTA_AT\s*=\s*\(([^)]*)\)/i)?.[1];
    if (!block) throw new RangeError('LSK is missing DELTET/DELTA_AT.');
    const months = [
      'JAN',
      'FEB',
      'MAR',
      'APR',
      'MAY',
      'JUN',
      'JUL',
      'AUG',
      'SEP',
      'OCT',
      'NOV',
      'DEC',
    ];
    this.entries = [...block.matchAll(/(\d+)\s*,?\s*@([0-9]{4})-([A-Z]{3})-(\d+)/gi)].map((m) => {
      const month = months.indexOf(m[3]!.toUpperCase());
      if (month < 0) throw new RangeError('Invalid LSK month.');
      const milliseconds = Date.UTC(Number(m[2]), month, Number(m[4]));
      return { offset: Number(m[1]), milliseconds };
    });
    if (
      this.entries.length === 0 ||
      this.entries.some(
        (v, i, a) =>
          !Number.isFinite(v.milliseconds) ||
          !Number.isFinite(v.offset) ||
          (i > 0 && v.milliseconds <= a[i - 1]!.milliseconds),
      )
    ) {
      throw new RangeError('Invalid LSK leap second table.');
    }
  }

  utcToTdb(date: Date): TimeInstant<'TDB'> {
    const utc = date.getTime();
    if (!Number.isFinite(utc)) throw new RangeError('Invalid UTC Date.');
    let deltaAt: number | undefined;
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const entry = this.entries[i]!;
      if (utc >= entry.milliseconds) {
        deltaAt = entry.offset;
        break;
      }
    }
    if (deltaAt === undefined)
      throw new SpiceCoverageError('UTC epoch precedes the loaded leap-second table.');
    const tt = (utc - EPOCH_UTC_MS) / 1000 + deltaAt + this.deltaTA;
    let tdb = tt;
    // Small fixed-point correction: the mean anomaly is defined in TDB seconds.
    for (let i = 0; i < 3; i++) {
      const anomaly = this.m0 + this.m1 * tdb;
      const eccentric = anomaly + this.eb * Math.sin(anomaly);
      tdb = tt + this.k * Math.sin(eccentric);
    }
    return timeInstant(J2000 + tdb / DAY_SECONDS, 'TDB');
  }
}

export class SpiceEphemeris {
  readonly kernels: readonly SpkKernel[];
  readonly pck: ReadonlyMap<string, readonly number[]>;
  readonly leaps: LeapSeconds;

  constructor(
    kernels: readonly SpkKernel[],
    pck: ReadonlyMap<string, readonly number[]>,
    leaps: LeapSeconds,
  ) {
    this.kernels = kernels;
    this.pck = pck;
    this.leaps = leaps;
  }

  state(target: number, epoch: TimeInstant<'TDB'>, observer = 0): StateVector {
    if (
      epoch.scale !== 'TDB' ||
      !Number.isFinite(epoch.julianDay) ||
      !Number.isSafeInteger(target) ||
      !Number.isSafeInteger(observer)
    )
      throw new RangeError('SPK requires integer body IDs and a finite TDB epoch.');
    if (target === observer) return zero();
    const seconds = (epoch.julianDay - J2000) * DAY_SECONDS;
    const evaluated = new Map<number, StateVector>();
    const visiting = new Set<number>();
    const absolute = (body: number): StateVector => {
      if (body === 0) return zero();
      const cached = evaluated.get(body);
      if (cached) return cached;
      if (visiting.has(body)) throw new RangeError('Cyclic SPK center chain.');
      visiting.add(body);
      try {
        let selected: Segment | undefined;
        let kernel: SpkKernel | undefined;
        for (let i = this.kernels.length - 1; i >= 0; i--) {
          const candidate = this.kernels[i]!;
          selected = candidate.segment(body, seconds);
          if (selected) {
            kernel = candidate;
            break;
          }
        }
        if (!kernel || !selected) {
          throw new SpiceCoverageError(
            `No SPK coverage for NAIF body ${body} at JD ${epoch.julianDay}.`,
          );
        }
        const local = kernel.evaluate(selected, seconds);
        const center = absolute(selected.center);
        const result = {
          positionKm: add(local.positionKm, center.positionKm),
          velocityKmPerSecond: add(local.velocityKmPerSecond, center.velocityKmPerSecond),
        };
        evaluated.set(body, result);
        return result;
      } finally {
        visiting.delete(body);
      }
    };
    const a = absolute(target);
    const b = absolute(observer);
    return {
      positionKm: sub(a.positionKm, b.positionKm),
      velocityKmPerSecond: sub(a.velocityKmPerSecond, b.velocityKmPerSecond),
    };
  }

  planet(body: number, epoch: TimeInstant<'TDB'>): PlanetState {
    const state = this.state(body, epoch);
    return {
      epoch,
      positionMeters: scale(state.positionKm, 1000),
      velocityMetersPerSecond: scale(state.velocityKmPerSecond, 1000),
      inertialToBody: pckOrientation(this.pck, body, epoch),
      provider: 'NAIF SPK/PCK/LSK',
      assumptions: [
        'Type 2/3 SPK in J2000; text PCK orientation.',
        'UTC→TDB periodic LSK approximation; Date cannot represent leap-second instants.',
      ],
    };
  }
}

export async function loadSpiceEphemeris(
  base = '/planetary/kernels',
  signal?: AbortSignal,
): Promise<SpiceEphemeris> {
  const read = async (file: string): Promise<Response> => {
    const response = await fetch(`${base}/${file}`, signal ? { signal } : {});
    if (!response.ok) throw new Error(`Cannot load SPICE kernel ${file}: ${response.status}.`);
    return response;
  };
  const [spk, pck, lsk] = await Promise.all([
    read('de432s.bsp').then((r) => r.arrayBuffer()),
    read('pck00011.tpc').then((r) => r.text()),
    read('naif0012.tls').then((r) => r.text()),
  ]);
  return new SpiceEphemeris([new SpkKernel(spk)], parsePck(pck), new LeapSeconds(lsk));
}
