// Cuts JPL DE440s (NAIF SPK, Chebyshev type 2) into per-decade chunks the browser loads on demand.
// No resampling: every chunk holds the original records whose intervals intersect the decade, bit for bit.
//
//   node --experimental-strip-types tools/build-ephemeris.mts --spk <de440s.bsp> [--from 1900 --to 2100]
//
// Chunk format "SEPH" v1, little endian:
//   u32 magic 'SEPH', u32 version, f64 startTdb, f64 endTdb (TDB seconds from J2000), u32 bodyCount, u32 pad
//   bodyCount × { i32 target, i32 center, f64 initTdb, f64 intervalSec, u32 coefficients, u32 records,
//                 u32 recordSize, u32 offsetWords }   (40 bytes)
//   f64 words: for each body, `records` records of [mid, radius, x[coefficients], y[...], z[...]]
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i]!.replace(/^--/, ''), process.argv[i + 1]!);
const spkPath = args.get('spk');
if (!spkPath) throw new Error('Usage: build-ephemeris.mts --spk <de440s.bsp> [--from 1900 --to 2100]');
const fromYear = Number(args.get('from') ?? 1900),
  toYear = Number(args.get('to') ?? 2100);

const EXPECTED_SHA256 = 'c1c7feeab882263fc493a9d5a5b2ddd71b54826cdf65d8d17a76126b260a49f2';
const bytes = readFileSync(spkPath);
const digest = createHash('sha256').update(bytes).digest('hex');
if (digest !== EXPECTED_SHA256) throw new Error(`Unexpected DE440s digest ${digest}`);
const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const view = new DataView(buffer);
if (new TextDecoder().decode(new Uint8Array(buffer, 0, 7)) !== 'DAF/SPK') throw new Error('Not a DAF/SPK file');
if (new TextDecoder().decode(new Uint8Array(buffer, 88, 8)) !== 'LTL-IEEE')
  throw new Error('Expected little-endian SPK');
const int = (o: number) => view.getInt32(o, true),
  dbl = (o: number) => view.getFloat64(o, true);
const word = (address: number) => dbl((address - 1) * 8);

interface Segment {
  target: number;
  center: number;
  frame: number;
  type: number;
  start: number;
  end: number;
  first: number;
  last: number;
}
const segments: Segment[] = [];
for (let record = int(76); record !== 0;) {
  const base = (record - 1) * 1024,
    count = dbl(base + 16);
  for (let i = 0; i < count; i++) {
    const o = base + 24 + i * 40;
    segments.push({
      start: dbl(o),
      end: dbl(o + 8),
      target: int(o + 16),
      center: int(o + 20),
      frame: int(o + 24),
      type: int(o + 28),
      first: int(o + 32),
      last: int(o + 36),
    });
  }
  record = dbl(base);
}
const BODIES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 199, 299, 301, 399];
for (const b of BODIES) {
  const s = segments.filter((x) => x.target === b);
  if (s.length !== 1 || s[0]!.type !== 2 || s[0]!.frame !== 1)
    throw new Error(`Body ${b}: expected one type-2 J2000 segment`);
}

const J2000_MS = Date.UTC(2000, 0, 1, 12);
// Chunk bounds are TDB instants on 1 January 00:00 of each decade; a 2-day margin covers TDB-UTC and light time.
const tdbOfYear = (year: number) => (Date.UTC(year, 0, 1) - J2000_MS) / 1000;
const MARGIN = 2 * 86400;
const outDir = `${root}public/data/ephemeris`;
mkdirSync(outDir, { recursive: true });
const manifest: { file: string; startTdb: number; endTdb: number; sha256: string; bytes: number }[] = [];

for (let decade = fromYear; decade < toYear; decade += 10) {
  const lo = tdbOfYear(decade) - MARGIN,
    hi = tdbOfYear(decade + 10) + MARGIN;
  const bodies = BODIES.map((target) => {
    const s = segments.find((x) => x.target === target)!;
    const init = word(s.last - 3),
      interval = word(s.last - 2),
      recordSize = word(s.last - 1),
      records = word(s.last);
    const first = Math.max(0, Math.floor((lo - init) / interval)),
      last = Math.min(records - 1, Math.floor((hi - init) / interval));
    const words = new Float64Array((last - first + 1) * recordSize);
    for (let r = first; r <= last; r++)
      for (let k = 0; k < recordSize; k++) words[(r - first) * recordSize + k] = word(s.first + r * recordSize + k);
    return {
      target,
      center: s.center,
      init: init + first * interval,
      interval,
      coefficients: (recordSize - 2) / 3,
      records: last - first + 1,
      recordSize,
      words,
    };
  });
  const headerBytes = 32 + bodies.length * 40;
  const totalWords = bodies.reduce((n, b) => n + b.words.length, 0);
  const out = new ArrayBuffer(headerBytes + totalWords * 8);
  const w = new DataView(out);
  w.setUint32(0, 0x48504553, true); // 'SEPH'
  w.setUint32(4, 1, true);
  w.setFloat64(8, lo, true);
  w.setFloat64(16, hi, true);
  w.setUint32(24, bodies.length, true);
  let offset = 0;
  bodies.forEach((b, i) => {
    const o = 32 + i * 40;
    w.setInt32(o, b.target, true);
    w.setInt32(o + 4, b.center, true);
    w.setFloat64(o + 8, b.init, true);
    w.setFloat64(o + 16, b.interval, true);
    w.setUint32(o + 24, b.coefficients, true);
    w.setUint32(o + 28, b.records, true);
    w.setUint32(o + 32, b.recordSize, true);
    w.setUint32(o + 36, offset, true);
    new Float64Array(out, headerBytes + offset * 8, b.words.length).set(b.words);
    offset += b.words.length;
  });
  const file = `de440s-${decade}.seph`;
  const data = new Uint8Array(out);
  writeFileSync(`${outDir}/${file}`, data);
  manifest.push({
    file,
    startTdb: lo,
    endTdb: hi,
    sha256: createHash('sha256').update(data).digest('hex'),
    bytes: data.byteLength,
  });
}
writeFileSync(
  `${outDir}/manifest.json`,
  JSON.stringify(
    {
      source:
        'JPL DE440s via NAIF generic kernels, https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/de440s.bsp',
      sourceSha256: EXPECTED_SHA256,
      frame: 'ICRF (NAIF J2000), km, TDB seconds past J2000',
      bodies: BODIES,
      chunks: manifest,
    },
    null,
    1,
  ),
);
console.log(
  `ephemeris: ${manifest.length} chunks, ${(manifest.reduce((n, m) => n + m.bytes, 0) / 1048576).toFixed(1)} MiB, ${fromYear}-${toYear}`,
);
