// A page of 20,000 sources of Gaia DR4 as ESA keeps it (archive.ts) → the records and identities of a star tile (survey.ts). Of
// Parquet this reads what tools/build-archive.mts has found every page to be: a V1 data page of one optional column, packed with
// Zstandard, its values plain. The page's own checksum is compared, for the bytes are not ours.
import { decompress } from 'fzstd';
import { FAINT_BINS, FAINT_FROM, FAINT_STEP, HIDDEN_V, SURVEY_G, type ArchivePage } from './archive.ts';
import { astrometry, visual } from './gaia.ts';
import { FLAG, META, NONE_I16, NONE_U16, RECORD } from './survey.ts';

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
export function crc32(bytes: Uint8Array) {
  let c = -1;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]!) & 255]! ^ (c >>> 8);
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
    for (let field = 0; ; ) {
      const head = byte();
      if (!head) return;
      field = head >> 4 ? field + (head >> 4) : zigzag();
      value(head & 15, path + field);
    }
  };
  struct('');
  return { found, end: at };
}

/** The bytes of a column's values, and for each row which of them it has (−1: none). */
function column(bytes: Uint8Array, rows: number) {
  const { found, end } = thrift(bytes),
    [type, size, packed, crc, count, encoding] = ['1', '2', '3', '4', '5.1', '5.2'].map((f) => found.get(f));
  if (type !== 0 || encoding !== 0 || count !== rows || end + packed! !== bytes.length)
    throw new Error('The archive of Gaia has another page here');
  const body = bytes.subarray(end);
  if (crc !== undefined && crc !== crc32(body)) throw new Error('A page of Gaia failed its checksum');
  const page = decompress(body, new Uint8Array(size!)),
    view = new DataView(page.buffer, page.byteOffset, page.byteLength);
  const has = new Int32Array(rows).fill(-1),
    levels = 4 + view.getUint32(0, true);
  let row = 0,
    values = 0;
  const give = (yes: number) => {
    if (row < rows) has[row++] = yes ? values++ : -1;
  };
  // Runs of one bit, or groups of eight.
  for (let at = 4; at < levels && row < rows; ) {
    let run = 0;
    for (let scale = 1; ; scale *= 128) {
      const b = page[at++]!;
      run += (b & 127) * scale;
      if (b < 128) break;
    }
    if (run & 1)
      for (let k = run >> 1; k > 0; k--, at++) for (let bit = 0; bit < 8; bit++) give((page[at]! >> bit) & 1);
    else for (let k = page[at++]!, left = run >> 1; left > 0; left--) give(k);
  }
  if (row !== rows) throw new Error('A page of Gaia lacks rows');
  return { view, from: levels, has };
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
  const [ids, ...columns] = pages.map((bytes) => column(new Uint8Array(bytes), rows)) as ReturnType<typeof column>[];
  const [ra, dec, plx, east, north, g, colour, velocity] = columns.map(({ view, from, has }, k) => (row: number) => {
    const i = has[row]!;
    return i < 0 ? NaN : k < 5 ? view.getFloat64(from + 8 * i, true) : view.getFloat32(from + 4 * i, true);
  }) as ((row: number) => number)[];
  const records = new Float32Array(rows * RECORD),
    sources = new ArrayBuffer(rows * META),
    meta = new DataView(sources),
    light = new Float64Array(FAINT_BINS);
  let before = -1n;
  for (let row = 0; row < rows; row++) {
    const at = ids!.has[row]!,
      id = at < 0 ? -1n : ids!.view.getBigInt64(ids!.from + 8 * at, true);
    if (id <= before || (!row && id !== first)) throw new Error('The archive of Gaia has other sources here');
    before = id;
    const a = ra!(row),
      d = dec!(row),
      G = g!(row),
      c = colour!(row),
      rv = velocity!(row);
    if (!(a >= 0 && a <= 360 && Math.abs(d) <= 90)) throw new Error('A source of Gaia has no place');
    // Without a motion it stays where it was seen.
    const s = astrometry(a, d, east!(row) || 0, north!(row) || 0, plx!(row) || 0),
      { v, temperature } = visual(G, c);
    const shown = G >= SURVEY_G && !known.has(id);
    records.set([...s.p, s.mx, s.my, s.mz, s.parallax, shown ? v : HIDDEN_V, temperature], row * RECORD);
    if (shown) {
      const bin = Math.floor((v - FAINT_FROM) / FAINT_STEP);
      light[Math.max(0, Math.min(FAINT_BINS - 1, bin))]! += 10 ** (-0.4 * (v - 10));
    }
    const o = row * META;
    meta.setBigUint64(o, id, true);
    meta.setUint16(o + 8, Number.isFinite(G) ? Math.round(G * 1000) : NONE_U16, true);
    meta.setInt16(o + 10, Number.isFinite(c) ? Math.round(c * 1000) : NONE_I16, true);
    meta.setInt16(o + 12, Number.isFinite(rv) ? Math.round(rv * 10) : NONE_I16, true);
    meta.setUint16(o + 14, FLAG.gaiaAstrometry | FLAG.gaiaPhotometry, true);
  }
  return { records, sources, light };
}
