// A page of 20,000 sources of Gaia DR4 as ESA keeps it (archive.ts) → the records and identities of a star tile (survey.ts). Of
// Parquet this reads what tools/build-archive.mts has found every page to be: a V1 data page of one optional column, packed with
// Zstandard, its values plain. The page's own checksum is compared, for the bytes are not ours.
import { decompress } from 'fzstd';
import { FAINT_BINS, FAINT_FROM, FAINT_STEP, HIDDEN_V, SURVEY_G, type ArchivePage } from './archive.ts';
import { astrometryInto, visual } from './gaia.ts';
import { FLAG, META, NONE_I16, NONE_U16, RECORD } from './survey.ts';

/** For eight bytes at once (Kounavis and Berry 2005): what a byte is worth so many bytes before the end. */
const CRC = new Int32Array(8 * 256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC[n] = c;
}
for (let n = 256; n < CRC.length; n++) CRC[n] = CRC[CRC[n - 256]! & 255]! ^ (CRC[n - 256]! >>> 8);
export function crc32(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    { length } = bytes;
  let c = -1,
    i = 0;
  for (; i + 8 <= length; i += 8) {
    const a = c ^ view.getInt32(i, true),
      b = view.getInt32(i + 4, true);
    c =
      CRC[1792 + (a & 255)]! ^
      CRC[1536 + ((a >>> 8) & 255)]! ^
      CRC[1280 + ((a >>> 16) & 255)]! ^
      CRC[1024 + (a >>> 24)]! ^
      CRC[768 + (b & 255)]! ^
      CRC[512 + ((b >>> 8) & 255)]! ^
      CRC[256 + ((b >>> 16) & 255)]! ^
      CRC[b >>> 24]!;
  }
  for (; i < length; i++) c = CRC[(c ^ bytes[i]!) & 255]! ^ (c >>> 8);
  return ~c;
}

/** The numbers of a struct of Thrift's compact protocol by the path of their fields, and where it ends. */
function thrift(bytes: Uint8Array) {
  let at = 0;
  const found = new Map<string, number>();
  const byte = () => {
    if (at >= bytes.length) throw new Error('A page ends in its header');
    return bytes[at++]!;
  };
  const varint = () => {
    let value = 0;
    for (let scale = 1; ; scale *= 128) {
      const b = byte();
      value += (b & 127) * scale;
      if (b < 128) return value;
    }
  };
  const zigzag = () => {
    const n = varint();
    return n % 2 ? -(n + 1) / 2 : n / 2;
  };
  const value = (type: number, path: string) => {
    if (type <= 2) return;
    if (type === 3) byte();
    else if (type <= 6) found.set(path, zigzag());
    else if (type === 7) at += 8;
    else if (type === 8) at += varint();
    else if (type === 12) struct(path + '.');
    else throw new Error('A page has a header of another kind');
  };
  const struct = (path: string) => {
    for (let field = 0; ;) {
      const head = byte();
      if (!head) return;
      field = head >> 4 ? field + (head >> 4) : zigzag();
      value(head & 15, path + field);
    }
  };
  struct('');
  return { found, end: at };
}

/** A column's values, and for each row which of them it has (−1: none). */
function column(bytes: Uint8Array<ArrayBuffer>, rows: number) {
  const { found, end } = thrift(bytes),
    [type, size, packed, crc, count, encoding] = ['1', '2', '3', '4', '5.1', '5.2'].map((f) => found.get(f));
  if (type !== 0 || encoding !== 0 || count !== rows || end + packed! !== bytes.length)
    throw new Error('The archive of Gaia has another page here');
  const body = bytes.subarray(end);
  if (crc !== undefined && crc !== crc32(body)) throw new Error('A page of Gaia failed its checksum');
  const page = decompress(body, new Uint8Array(size!)),
    view = new DataView(page.buffer, page.byteOffset, page.byteLength);
  const has = new Int32Array(rows),
    levels = 4 + view.getUint32(0, true);
  let row = 0,
    values = 0;
  // Runs of one bit, or groups of eight.
  for (let at = 4; at < levels && row < rows;) {
    let run = 0;
    for (let scale = 1; ; scale *= 128) {
      const b = page[at++]!;
      run += (b & 127) * scale;
      if (b < 128) break;
    }
    if (run & 1)
      for (let k = run >> 1; k > 0; k--, at++)
        for (let bit = 0; bit < 8 && row < rows; bit++) has[row++] = (page[at]! >> bit) & 1 ? values++ : -1;
    else {
      const yes = page[at++]!,
        end = Math.min(rows, row + (run >> 1));
      while (row < end) has[row++] = yes ? values++ : -1;
    }
  }
  if (row !== rows) throw new Error('A page of Gaia lacks rows');
  // Whole numbers of eight and of four bytes, wherever in the page they began.
  return { values: page.slice(levels).buffer, count: values, has };
}
/** The number of each row, NaN where it has none. */
function numbers<A extends Float32Array | Float64Array>(
  { values, count, has }: ReturnType<typeof column>,
  Kind: { new (from: ArrayBuffer | number): A; BYTES_PER_ELEMENT: number },
): A {
  if (values.byteLength !== count * Kind.BYTES_PER_ELEMENT) throw new Error('A page of Gaia lacks values');
  const given = new Kind(values);
  if (count === has.length) return given;
  const all = new Kind(has.length);
  for (let row = 0; row < has.length; row++) all[row] = has[row]! < 0 ? NaN : given[has[row]!]!;
  return all;
}

/**
 * The page from the bytes of its columns. `first`: the source_id it has to begin with. `known`: sources that the survey has
 * although they are faint.
 */
export function readArchivePage(
  pages: readonly ArrayBuffer[],
  rows: number,
  first: bigint,
  known: ReadonlySet<bigint> = new Set(),
): ArchivePage {
  const [ids, ...columns] = pages.map((bytes) => column(new Uint8Array(bytes), rows)),
    [ra, dec, plx, east, north] = columns.slice(0, 5).map((c) => numbers(c, Float64Array)),
    [g, colour, velocity] = columns.slice(5).map((c) => numbers(c, Float32Array));
  if (ids!.values.byteLength !== 8 * rows) throw new Error('A page of Gaia lacks values');
  // The ids are looked at as two numbers each: a BigInt is an object.
  const id = new BigInt64Array(ids!.values),
    half = new Uint32Array(ids!.values);
  if (id[0] !== first) throw new Error('The archive of Gaia has other sources here');
  const records = new Float32Array(rows * RECORD),
    sources = new ArrayBuffer(rows * META),
    words = new Uint32Array(sources),
    shorts = new Int16Array(sources),
    light = new Float64Array(FAINT_BINS);
  const hidden = new Set<number>();
  for (const source of known) {
    const row = id.indexOf(source);
    if (row >= 0) hidden.add(row);
  }
  let high = -1,
    low = 0;
  for (let row = 0; row < rows; row++) {
    const h = half[2 * row + 1]!,
      l = half[2 * row]!;
    if (h < high || (h === high && l <= low)) throw new Error('The archive of Gaia has other sources here');
    high = h;
    low = l;
    const a = ra![row]!,
      d = dec![row]!,
      G = g![row]!,
      c = colour![row]!,
      rv = velocity![row]!,
      o = row * RECORD;
    if (!(a >= 0 && a <= 360 && Math.abs(d) <= 90)) throw new Error('A source of Gaia has no place');
    // Without a motion it stays where it was seen.
    astrometryInto(records, o, a, d, east![row]! || 0, north![row]! || 0, plx![row]! || 0);
    const { v, temperature } = visual(G, c),
      shown = G >= SURVEY_G && !hidden.has(row);
    records[o + 7] = shown ? v : HIDDEN_V;
    records[o + 8] = temperature;
    if (shown) {
      const bin = Math.floor((v - FAINT_FROM) / FAINT_STEP);
      light[Math.max(0, Math.min(FAINT_BINS - 1, bin))]! += 10 ** (-0.4 * (v - 10));
    }
    words[4 * row] = l;
    words[4 * row + 1] = h;
    const m = 8 * row + 4;
    shorts[m] = Number.isFinite(G) ? Math.round(G * 1000) : NONE_U16;
    shorts[m + 1] = Number.isFinite(c) ? Math.round(c * 1000) : NONE_I16;
    shorts[m + 2] = Number.isFinite(rv) ? Math.round(rv * 10) : NONE_I16;
    shorts[m + 3] = FLAG.gaiaAstrometry | FLAG.gaiaPhotometry;
  }
  return { records, sources, light };
}
