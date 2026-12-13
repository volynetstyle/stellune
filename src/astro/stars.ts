// The identities of the survey's stars (tools/build-sky.mts): names and designations by star id. The app's registry
// and the data build (tools/build-atlas.mts) read them through this one class.
import { bayer, NUMBERED, type Numbered } from './designations.ts';
import type { Vec3 } from './vec.ts';

/** [id, proper name, Bayer letter, Flamsteed number, constellation, Gliese–Jahreiss, GCVS variable or "="]. */
export type StarRow = [number, string, string, number, string, string, string];
export interface StarIdsFile {
  source: string;
  /** Stars in the survey. */
  count: number;
  stars: StarRow[];
  /** [label, id, id, …]: components of one multiple system. */
  systems: [string, ...number[]][];
}
export interface StarSystem {
  readonly label: string;
  readonly members: readonly number[];
}

export class StarIdentities {
  readonly count: number;
  private readonly rows = new Map<number, StarRow>();
  private readonly systemOf = new Map<number, StarSystem>();
  /** Per catalogue: numbers ascending, and the star id of each. */
  private numbers?: Record<Numbered, { numbers: Uint32Array; ids: Uint32Array }>;
  private numbersOf?: Map<number, [Numbered, number][]>;

  constructor(file: StarIdsFile) {
    this.count = file.count;
    for (const row of file.stars) this.rows.set(row[0], row);
    for (const [label, ...members] of file.systems) {
      const system = { label, members };
      for (const i of members) this.systemOf.set(i, system);
    }
  }

  /** The HIP, HD and HR numbers (public/data/sky/star-numbers.bin): [number, id] pairs sorted by number. */
  setNumbers(bytes: ArrayBuffer) {
    const head = new Uint32Array(bytes, 0, 5);
    if (head[0] !== 0x4d554e53 || head[1] !== 2) throw Error('star-numbers.bin: unexpected format');
    let o = 20;
    const numbers = {} as Record<Numbered, { numbers: Uint32Array; ids: Uint32Array }>;
    const of = new Map<number, [Numbered, number][]>();
    NUMBERED.forEach((catalogue, k) => {
      const n = head[2 + k]!;
      const pairs = new Uint32Array(bytes, o, n * 2);
      o += n * 8;
      const column = { numbers: new Uint32Array(n), ids: new Uint32Array(n) };
      for (let i = 0; i < n; i++) {
        column.numbers[i] = pairs[i * 2]!;
        column.ids[i] = pairs[i * 2 + 1]!;
        let list = of.get(column.ids[i]!);
        if (!list) of.set(column.ids[i]!, (list = []));
        list.push([catalogue, column.numbers[i]!]);
      }
      numbers[catalogue] = column;
    });
    if (o !== bytes.byteLength) throw Error('star-numbers.bin: unexpected length');
    this.numbers = numbers;
    this.numbersOf = of;
  }
  get hasNumbers() {
    return !!this.numbers;
  }

  /** The star with this HIP, HD or HR number. */
  byNumber(catalogue: Numbered, n: number): number | undefined {
    const column = this.numbers?.[catalogue];
    if (!column || n <= 0) return undefined;
    let lo = 0,
      hi = column.numbers.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (column.numbers[mid]! < n) lo = mid + 1;
      else hi = mid;
    }
    return column.numbers[lo] === n ? column.ids[lo] : undefined;
  }

  /** Every designation of a star: name, Bayer, Flamsteed, GCVS, GJ, then HR, HD, HIP when the numbers are loaded. */
  designations(i: number): string[] {
    const out: string[] = [];
    const row = this.rows.get(i);
    if (row) {
      const [, name, letter, flamsteed, con, gliese, variable] = row;
      if (name) out.push(name);
      if (letter) out.push(bayer(letter, con));
      if (flamsteed) out.push(flamsteed + ' ' + con);
      if (variable && variable !== '=') out.push(variable + ' ' + con);
      if (gliese) out.push(gliese.replace(/^Gl /, 'GJ '));
    }
    const numbers = this.numbersOf?.get(i) ?? [];
    for (const catalogue of ['HR', 'HD', 'HIP'] as const)
      for (const [c, n] of numbers) if (c === catalogue) out.push(catalogue + ' ' + n);
    return out;
  }

  /** Designations that find a star without being its own: the system's Bayer name for a component (α Cen for α¹ Cen). */
  aliases(i: number): string[] {
    const row = this.rows.get(i);
    return row && /-\d+$/.test(row[2]) ? [bayer(row[2].replace(/-\d+$/, ''), row[4])] : [];
  }

  /** Whether the star has a name in the traditional sense: proper, Bayer or Flamsteed. */
  titled(i: number) {
    const row = this.rows.get(i);
    return !!row && !!(row[1] || row[2] || row[3]);
  }

  /** Whether the GCVS lists the star as a variable. */
  variable(i: number) {
    return !!this.rows.get(i)?.[6];
  }
  name(i: number) {
    return this.rows.get(i)?.[1] || undefined;
  }
  system(i: number) {
    return this.systemOf.get(i);
  }
  /** Stars with a name or designation other than a catalogue number, in id (level, then brightness) order. */
  named() {
    return [...this.rows.keys()].sort((a, b) => a - b);
  }
}

/** The ICRS direction of a star record at a Julian epoch, without parallax: what a catalogue position is compared with. */
export function recordAt(record: ArrayLike<number>, epoch: number): Vec3 {
  const t = epoch - 2000;
  const x = record[0]! + record[3]! * t,
    y = record[1]! + record[4]! * t,
    z = record[2]! + record[5]! * t;
  const n = Math.hypot(x, y, z);
  return [x / n, y / n, z / n];
}
