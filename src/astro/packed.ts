// Stellune's packed data: named typed columns in one file, gzip-compressed (tools/build-catalog.mts writes it, the app
// and the tests read it). The layout:
//   u32 magic 'STLN', u32 version, u32 header bytes, the header (JSON), then from the next multiple of 8 bytes each column
//   at the 8-aligned offset the header gives.
// The header holds the columns' [type, offset, length] and small metadata (counts, lists of names). The strings are
// one UTF-8 column, each ended by a NUL. Integer columns wider than one byte store differences modulo 2^32.
// Sorted ids, ranges and repeated references then give gzip long runs of small values.

const MAGIC = 0x4e4c5453;
const VERSION = 3;

const ARRAYS = { u8: Uint8Array, i32: Int32Array, u32: Uint32Array, f64: Float64Array } as const;
type ColumnType = keyof typeof ARRAYS;
type ColumnOf<T extends ColumnType> = InstanceType<(typeof ARRAYS)[T]>;
export type Column = ColumnOf<ColumnType>;

interface Header<M> {
  meta: M;
  columns: Record<string, [ColumnType, number, number]>;
  /** How many strings the $text column ends. */
  strings: number;
}

/** A packed file read back: its metadata, its columns and its strings. */
export interface Packed<M> {
  readonly meta: M;
  readonly strings: readonly string[];
  column<T extends ColumnType>(name: string, type: T): ColumnOf<T>;
}

/** Builds a packed file: columns in any order, strings interned (same text, same index). */
export class PackWriter<M> {
  private readonly columns: [string, ColumnType, ArrayLike<number>][] = [];
  private readonly strings: string[] = [];
  private readonly index = new Map<string, number>();
  private readonly meta: M;
  constructor(meta: M) {
    this.meta = meta;
  }
  string(text: string): number {
    let i = this.index.get(text);
    if (i === undefined) {
      this.index.set(text, (i = this.strings.length));
      this.strings.push(text);
    }
    return i;
  }
  column(name: string, type: ColumnType, values: ArrayLike<number>) {
    this.columns.push([name, type, values]);
    return this;
  }
  /** The file, uncompressed (compress it with gzip to publish). */
  bytes(): Uint8Array {
    const encoder = new TextEncoder();
    if (this.strings.some((s) => s.includes('\0'))) throw Error('A packed string cannot hold NUL');
    const blob = encoder.encode(this.strings.map((s) => s + '\0').join(''));
    const all: [string, ColumnType, ArrayLike<number>][] = [...this.columns, ['$text', 'u8', blob]];
    const columns: Header<M>['columns'] = {};
    let offset = 0;
    for (const [name, type, values] of all) {
      columns[name] = [type, offset, values.length];
      offset += Math.ceil((values.length * ARRAYS[type].BYTES_PER_ELEMENT) / 8) * 8;
    }
    const header = encoder.encode(
      JSON.stringify({ meta: this.meta, columns, strings: this.strings.length } satisfies Header<M>),
    );
    const start = Math.ceil((12 + header.length) / 8) * 8;
    const out = new Uint8Array(start + offset);
    new Uint32Array(out.buffer, 0, 3).set([MAGIC, VERSION, header.length]);
    out.set(header, 12);
    for (const [name, type, values] of all) {
      const [, at, length] = columns[name]!;
      const column = new ARRAYS[type](out.buffer, start + at, length);
      column.set(values);
      if (type === 'u32' || type === 'i32')
        for (let i = length - 1; i > 0; i--) column[i] = column[i]! - column[i - 1]!;
    }
    return out;
  }
}

/** Reads a packed file (uncompressed bytes). Leave the input intact for other readers. */
export function readPacked<M>(buffer: ArrayBuffer): Packed<M> {
  const [magic, version, length] = new Uint32Array(buffer, 0, 3);
  if (magic !== MAGIC || version !== VERSION) throw Error('Not a Stellune packed file');
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 12, length))) as Header<M>;
  const start = Math.ceil((12 + length!) / 8) * 8;
  const column = <T extends ColumnType>(name: string, type: T): ColumnOf<T> => {
    const entry = header.columns[name];
    if (!entry || entry[0] !== type) throw Error(`Packed column ${name}: ${entry?.[0] ?? 'missing'}, not ${type}`);
    const view = new ARRAYS[type](buffer, start + entry[1], entry[2]);
    if (type !== 'u32' && type !== 'i32') return view as ColumnOf<T>;
    const decoded = view.slice();
    for (let i = 1; i < decoded.length; i++) decoded[i] = decoded[i]! + decoded[i - 1]!;
    return decoded as ColumnOf<T>;
  };
  const strings = new TextDecoder().decode(column('$text', 'u8')).split('\0', header.strings);
  return { meta: header.meta, strings, column };
}

/** The bytes of a gzip stream. */
export async function gunzip(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
