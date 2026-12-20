// JPL DE440s positions and velocities, evaluated in float64 from the original Chebyshev records (SPK type 2).
// The data is cut into decade chunks by tools/build-ephemeris.mts; a chunk is fetched only for the decade asked for,
// and refused unless its SHA-256 matches the manifest.
import type { Vec3 } from './vec.ts';
import { SharedReads } from './shared.ts';

export const NAIF = {
  mercuryBary: 1,
  venusBary: 2,
  emb: 3,
  marsBary: 4,
  jupiterBary: 5,
  saturnBary: 6,
  uranusBary: 7,
  neptuneBary: 8,
  plutoBary: 9,
  sun: 10,
  mercury: 199,
  venus: 299,
  moon: 301,
  earth: 399,
} as const;

/** In km and km/s, ICRF, relative to the SSB. */
export interface State {
  readonly position: Vec3;
  readonly velocity: Vec3;
}

interface BodyTable {
  center: number;
  init: number;
  interval: number;
  coefficients: number;
  records: number;
  recordSize: number;
  offset: number;
}

export class EphemerisChunk {
  readonly startTdb: number;
  readonly endTdb: number;
  private readonly words: Float64Array;
  private readonly bodies = new Map<number, BodyTable>();

  constructor(buffer: ArrayBuffer) {
    const view = new DataView(buffer);
    if (view.getUint32(0, true) !== 0x48504553 || view.getUint32(4, true) !== 1)
      throw new RangeError('Not a SEPH v1 chunk');
    this.startTdb = view.getFloat64(8, true);
    this.endTdb = view.getFloat64(16, true);
    const count = view.getUint32(24, true),
      headerBytes = 32 + count * 40;
    this.words = new Float64Array(buffer, headerBytes);
    for (let i = 0; i < count; i++) {
      const o = 32 + i * 40;
      this.bodies.set(view.getInt32(o, true), {
        center: view.getInt32(o + 4, true),
        init: view.getFloat64(o + 8, true),
        interval: view.getFloat64(o + 16, true),
        coefficients: view.getUint32(o + 24, true),
        records: view.getUint32(o + 28, true),
        recordSize: view.getUint32(o + 32, true),
        offset: view.getUint32(o + 36, true),
      });
    }
  }

  covers(tdb: number) {
    return tdb >= this.startTdb && tdb <= this.endTdb;
  }

  /** Add one segment. Only the observer needs the derivative of the Chebyshev series. */
  private local(target: number, tdb: number, p: Vec3, v?: Vec3): number {
    const b = this.bodies.get(target);
    if (!b) throw new RangeError(`No ephemeris for NAIF ${target}`);
    const index = Math.min(b.records - 1, Math.max(0, Math.floor((tdb - b.init) / b.interval)));
    const base = b.offset + index * b.recordSize,
      w = this.words;
    const mid = w[base]!,
      radius = w[base + 1]!,
      x = (tdb - mid) / radius;
    if (!(Math.abs(x) <= 1 + 1e-9)) throw new RangeError(`Epoch outside the ephemeris chunk for NAIF ${target}`);
    const n = b.coefficients;
    // Clenshaw-free direct recurrence; n ≤ 14 in DE440s, all in float64.
    const a = base + 2,
      b0 = a + n,
      c = b0 + n;
    let t0 = 1,
      t1 = x,
      d0 = 0,
      d1 = 1;
    let vx = w[a + 1]!,
      vy = w[b0 + 1]!,
      vz = w[c + 1]!;
    let px = w[a]! + vx * x,
      py = w[b0]! + vy * x,
      pz = w[c]! + vz * x;
    for (let i = 2; i < n; i++) {
      const t2 = 2 * x * t1 - t0;
      const cx = w[a + i]!,
        cy = w[b0 + i]!,
        cz = w[c + i]!;
      px += cx * t2;
      py += cy * t2;
      pz += cz * t2;
      if (v) {
        const d2 = 2 * t1 + 2 * x * d1 - d0;
        vx += cx * d2;
        vy += cy * d2;
        vz += cz * d2;
        d0 = d1;
        d1 = d2;
      }
      t0 = t1;
      t1 = t2;
    }
    p[0] += px;
    p[1] += py;
    p[2] += pz;
    if (v) {
      v[0] += vx / radius;
      v[1] += vy / radius;
      v[2] += vz / radius;
    }
    return b.center;
  }

  /** Barycentric position in caller-owned storage, optionally with velocity. */
  positionInto(target: number, tdb: number, position: Vec3, velocity?: Vec3): Vec3 {
    position[0] = position[1] = position[2] = 0;
    if (velocity) velocity[0] = velocity[1] = velocity[2] = 0;
    for (let body = target, guard = 0; body !== 0; guard++) {
      if (guard > 4) throw new RangeError('Cyclic ephemeris centre chain');
      body = this.local(body, tdb, position, velocity);
    }
    return position;
  }

  /** Barycentric (SSB) state of a NAIF body. */
  state(target: number, tdb: number): State {
    const velocity: Vec3 = [0, 0, 0];
    const position = this.positionInto(target, tdb, [0, 0, 0], velocity);
    return { position, velocity };
  }
}

export interface EphemerisManifest {
  source: string;
  sourceSha256: string;
  chunks: { file: string; startTdb: number; endTdb: number; sha256: string; bytes: number }[];
}

async function sha256Hex(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Loads chunks lazily. `read` maps a file name to its bytes (fetch in the browser, fs in tests). */
export class Ephemeris {
  private readonly loaded = new Map<string, EphemerisChunk>();
  private readonly pending = new SharedReads<EphemerisChunk>();
  constructor(
    readonly manifest: EphemerisManifest,
    private readonly read: (file: string, signal?: AbortSignal) => Promise<ArrayBuffer>,
  ) {}

  get range(): [number, number] {
    const c = this.manifest.chunks;
    return [c[0]!.startTdb, c[c.length - 1]!.endTdb];
  }

  /** The file whose interior covers this epoch, if any. */
  fileFor(tdb: number) {
    return this.entryFor(tdb)?.file;
  }

  private entryFor(tdb: number) {
    // Chunks overlap by their margins; prefer the one whose interior holds the epoch.
    let best: EphemerisManifest['chunks'][number] | undefined,
      bestMargin = -Infinity;
    for (const c of this.manifest.chunks) {
      const margin = Math.min(tdb - c.startTdb, c.endTdb - tdb);
      if (margin >= 0 && margin > bestMargin) {
        best = c;
        bestMargin = margin;
      }
    }
    return best;
  }

  /** Ensures the chunk for an epoch is resident. Rejects outside DE440s coverage of the shipped chunks. */
  async prepare(tdb: number, signal?: AbortSignal): Promise<EphemerisChunk> {
    signal?.throwIfAborted();
    const entry = this.entryFor(tdb);
    if (!entry) {
      const [a, b] = this.range;
      const year = (s: number) => (2000 + s / 31557600).toFixed(0);
      throw new RangeError(`The ephemeris covers ${year(a)}–${year(b)}`);
    }
    const ready = this.loaded.get(entry.file);
    if (ready) return ready;
    return this.pending.read(entry.file, signal, async (loading) => {
      const bytes = await this.read(entry.file, loading);
      loading.throwIfAborted();
      const checksum = await sha256Hex(bytes);
      loading.throwIfAborted();
      if (checksum !== entry.sha256) throw new Error(`Ephemeris chunk ${entry.file} failed its checksum`);
      const chunk = new EphemerisChunk(bytes);
      this.loaded.set(entry.file, chunk);
      return chunk;
    });
  }

  ready(tdb: number): EphemerisChunk | undefined {
    const entry = this.entryFor(tdb);
    return entry && this.loaded.get(entry.file);
  }

  /** Synchronous access once prepared; throws if the chunk is not resident. */
  chunk(tdb: number): EphemerisChunk {
    const chunk = this.ready(tdb);
    if (!chunk) throw new RangeError('Ephemeris chunk not loaded for this epoch');
    return chunk;
  }

  state(target: number, tdb: number): State {
    return this.chunk(tdb).state(target, tdb);
  }
}
