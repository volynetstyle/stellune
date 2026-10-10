import type { Vec3, TimeInstant } from '../observation/units.ts';
import { timeInstant } from '../observation/units.ts';
import type { PlanetState } from './types.ts';
import { add, scale, sub } from '../../shared/vector.ts';
import { bodyRotation } from './rotation.ts';

interface Segment {
  start: number;
  end: number;
  target: number;
  center: number;
  frame: number;
  type: number;
  first: number;
  last: number;
}
export interface StateVector {
  readonly positionKm: Vec3;
  readonly velocityKmPerSecond: Vec3;
}
const zero = (): StateVector => ({
  positionKm: { x: 0, y: 0, z: 0 },
  velocityKmPerSecond: { x: 0, y: 0, z: 0 },
});
/** NAIF DAF SPK type 2/3 reader. Float64 Chebyshev state, kernel priority and center chains.
 * Unsupported segment/frame types fail explicitly. This is not a substitute for all CSPICE features.
 */
export class SpkKernel {
  private readonly view: DataView;
  private readonly little: boolean;
  readonly segments: readonly Segment[];
  constructor(buffer: ArrayBuffer) {
    this.view = new DataView(buffer);
    const text = (start: number, length: number) =>
      new TextDecoder('ascii').decode(new Uint8Array(buffer, start, length));
    if (buffer.byteLength < 1024 || text(0, 8).trim() !== 'DAF/SPK')
      throw new RangeError('Expected a NAIF DAF/SPK kernel.');
    const format = text(88, 8).trim();
    if (format !== 'LTL-IEEE' && format !== 'BIG-IEEE')
      throw new RangeError('Unsupported DAF floating-point format.');
    this.little = format === 'LTL-IEEE';
    const int = (offset: number) => this.view.getInt32(offset, this.little);
    if (int(8) !== 2 || int(12) !== 6) throw new RangeError('Invalid SPK summary format.');
    const segments: Segment[] = [],
      visited = new Set<number>();
    let record = int(76);
    while (record !== 0) {
      if (visited.has(record) || record < 1 || record * 1024 > buffer.byteLength)
        throw new RangeError('Invalid DAF summary chain.');
      visited.add(record);
      const base = (record - 1) * 1024,
        count = this.view.getFloat64(base + 16, this.little);
      if (!Number.isInteger(count) || count < 0 || count > 25)
        throw new RangeError('Invalid DAF summary count.');
      for (let i = 0; i < count; i++) {
        const offset = base + 24 + i * 40,
          segment = {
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
          segment.first < 1 ||
          segment.last < segment.first ||
          segment.last * 8 > buffer.byteLength ||
          segment.end < segment.start
        )
          throw new RangeError('Invalid SPK segment bounds.');
        segments.push(segment);
      }
      record = this.view.getFloat64(base, this.little);
    }
    this.segments = segments;
  }
  private word(address: number) {
    return this.view.getFloat64((address - 1) * 8, this.little);
  }
  segment(target: number, secondsTdb: number): Segment | undefined {
    return [...this.segments]
      .reverse()
      .find(
        (segment) =>
          segment.target === target && secondsTdb >= segment.start && secondsTdb <= segment.end,
      );
  }
  evaluate(segment: Segment, secondsTdb: number): StateVector {
    if ((segment.type !== 2 && segment.type !== 3) || segment.frame !== 1)
      throw new RangeError(`Unsupported SPK type ${segment.type} or frame ${segment.frame}.`);
    const initial = this.word(segment.last - 3),
      interval = this.word(segment.last - 2),
      recordSize = this.word(segment.last - 1),
      records = this.word(segment.last),
      components = segment.type === 2 ? 3 : 6,
      coefficients = (recordSize - 2) / components;
    if (
      !(interval > 0) ||
      !Number.isInteger(records) ||
      records < 1 ||
      !Number.isInteger(coefficients) ||
      coefficients < 1 ||
      segment.first + records * recordSize - 1 !== segment.last - 4
    )
      throw new RangeError('Invalid Chebyshev segment directory.');
    const record = Math.min(
        records - 1,
        Math.max(0, Math.floor((secondsTdb - initial) / interval)),
      ),
      first = segment.first + record * recordSize,
      midpoint = this.word(first),
      radius = this.word(first + 1),
      argument = (secondsTdb - midpoint) / radius;
    if (!(radius > 0) || Math.abs(argument) > 1 + 1e-10)
      throw new RangeError('Epoch lies outside Chebyshev record.');
    const t = [1, argument],
      derivative = [0, 1];
    for (let i = 2; i < coefficients; i++) {
      t[i] = 2 * argument * t[i - 1]! - t[i - 2]!;
      derivative[i] = 2 * t[i - 1]! + 2 * argument * derivative[i - 1]! - derivative[i - 2]!;
    }
    const values = Array<number>(components).fill(0),
      velocity = Array<number>(3).fill(0);
    for (let component = 0; component < components; component++)
      for (let i = 0; i < coefficients; i++) {
        const c = this.word(first + 2 + component * coefficients + i);
        values[component]! += c * t[i]!;
        if (component < 3 && segment.type === 2)
          velocity[component]! += (c * derivative[i]!) / radius;
      }
    return {
      positionKm: { x: values[0]!, y: values[1]!, z: values[2]! },
      velocityKmPerSecond: {
        x: segment.type === 3 ? values[3]! : velocity[0]!,
        y: segment.type === 3 ? values[4]! : velocity[1]!,
        z: segment.type === 3 ? values[5]! : velocity[2]!,
      },
    };
  }
}
/** Text-kernel assignments only between begindata/begintext. Numeric PCK pool supports +=. */
export function parsePck(text: string): ReadonlyMap<string, readonly number[]> {
  const data = text
      .split(/\\begindata/i)
      .slice(1)
      .map((v) => v.split(/\\begintext/i)[0])
      .join('\n'),
    pool = new Map<string, number[]>();
  for (const match of data.matchAll(/([A-Z][A-Z0-9_]+)\s*(\+?=)\s*(\([^)]*\)|[-+\d.DEde]+)/g)) {
    const values = match[3]!
      .replace(/[()]/g, '')
      .trim()
      .split(/[\s,]+/)
      .map((v) => Number(v.replace(/[dD]/g, 'e')));
    if (values.every(Number.isFinite))
      pool.set(match[1]!, match[2] === '+=' ? [...(pool.get(match[1]!) ?? []), ...values] : values);
  }
  return pool;
}
export function pckOrientation(
  pool: ReadonlyMap<string, readonly number[]>,
  body: number,
  epoch: TimeInstant<'TDB'>,
) {
  const days = epoch.julianDay - 2451545,
    centuries = days / 36525;
  const polynomial = (key: string, t: number) => {
    const coefficients = pool.get(`BODY${body}_${key}`);
    if (!coefficients) throw new RangeError(`Missing PCK orientation ${body}/${key}.`);
    return coefficients.reduceRight((sum, value) => sum * t + value, 0);
  };
  let ra = polynomial('POLE_RA', centuries),
    dec = polynomial('POLE_DEC', centuries),
    meridian = polynomial('PM', days);
  const angles = pool.get(`BODY${Math.trunc(body / 100)}_NUT_PREC_ANGLES`) ?? [],
    raTerms = pool.get(`BODY${body}_NUT_PREC_RA`) ?? [],
    decTerms = pool.get(`BODY${body}_NUT_PREC_DEC`) ?? [],
    pmTerms = pool.get(`BODY${body}_NUT_PREC_PM`) ?? [];
  for (let i = 0; i < angles.length / 2; i++) {
    const argument = ((angles[2 * i]! + angles[2 * i + 1]! * centuries) * Math.PI) / 180;
    ra += (raTerms[i] ?? 0) * Math.sin(argument);
    dec += (decTerms[i] ?? 0) * Math.cos(argument);
    meridian += (pmTerms[i] ?? 0) * Math.sin(argument);
  }
  return bodyRotation(ra, dec, meridian);
}
export class LeapSeconds {
  private readonly entries: readonly { milliseconds: number; offset: number }[];
  constructor(lsk: string) {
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
    this.entries = [...block.matchAll(/(\d+)\s*,?\s*@(\d{4})-([A-Z]{3})-(\d+)/gi)].map((m) => ({
      offset: Number(m[1]),
      milliseconds: Date.UTC(Number(m[2]), months.indexOf(m[3]!.toUpperCase()), Number(m[4])),
    }));
    if (
      !this.entries.length ||
      this.entries.some(
        (v, i, a) =>
          !Number.isFinite(v.milliseconds) || (i > 0 && v.milliseconds <= a[i - 1]!.milliseconds),
      )
    )
      throw new RangeError('Invalid LSK leap second table.');
  }
  utcToTdb(date: Date): TimeInstant<'TDB'> {
    const entry = [...this.entries].reverse().find((v) => v.milliseconds <= date.getTime());
    if (!entry) throw new RangeError('UTC epoch precedes the loaded leap-second table.');
    const ttSeconds = (date.getTime() - Date.UTC(2000, 0, 1, 12)) / 1000 + entry.offset + 32.184;
    // Standard LSK DELTET constants: periodic TT→TDB term, accurate to tens of microseconds.
    const anomaly = 6.239996 + 1.99096871e-7 * ttSeconds,
      eccentric = anomaly + 0.01671 * Math.sin(anomaly),
      tdbSeconds = ttSeconds + 0.001657 * Math.sin(eccentric);
    return timeInstant(2451545 + tdbSeconds / 86400, 'TDB');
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
    const seconds = (epoch.julianDay - 2451545) * 86400;
    const absolute = (body: number, visited = new Set<number>()): StateVector => {
      if (body === 0) return zero();
      if (visited.has(body)) throw new RangeError('Cyclic SPK center chain.');
      visited.add(body);
      for (let i = this.kernels.length - 1; i >= 0; i--) {
        const kernel = this.kernels[i]!,
          segment = kernel.segment(body, seconds);
        if (segment) {
          const local = kernel.evaluate(segment, seconds),
            center = absolute(segment.center, visited);
          return {
            positionKm: add(local.positionKm, center.positionKm),
            velocityKmPerSecond: add(local.velocityKmPerSecond, center.velocityKmPerSecond),
          };
        }
      }
      throw new RangeError(`No SPK coverage for NAIF body ${body} at JD ${epoch.julianDay}.`);
    };
    const a = absolute(target),
      b = absolute(observer);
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
  const read = async (file: string) => {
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
