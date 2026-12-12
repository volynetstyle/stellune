// Run after build-stars. Input is a directory of Gaia Archive TAP CSV slices (see data/README.md).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { astrometry, cellId, MAS, PAGE, STRIDE, visual } from '../src/astro/gaia.ts';
import { type Vec3 } from '../src/astro/vec.ts';

const dir = process.argv[2];
if (!dir) throw Error('Pass the directory containing r0.csv … r23.csv');
const root = 'public/data/';
const base = readFileSync(root + 'stars.bin');
const stars = new Float32Array(base.buffer, base.byteOffset + 16, (base.length - 16) / 4);
const count = stars.length / 9;
const distances = new Float64Array(count).fill(Infinity);
const bins = new Map<number, number[]>();
const key = (x: number, y: number, z: number) => x * 2048 ** 2 + y * 2048 + z;
const bin = (x: number) => Math.floor(x * 500);
// Index each bright star in every bin intersecting its 3 arcsecond neighbourhood.
const radius = 3000 * MAS;
for (let i = 0; i < count; i++) {
  const u = stars.subarray(i * 9, i * 9 + 3);
  for (let x = bin(u[0]! - radius); x <= bin(u[0]! + radius); x++)
    for (let y = bin(u[1]! - radius); y <= bin(u[1]! + radius); y++)
      for (let z = bin(u[2]! - radius); z <= bin(u[2]! + radius); z++) {
        const k = key(x, y, z);
        if (!bins.has(k)) bins.set(k, []);
        bins.get(k)!.push(i);
      }
}
const n = 1947966;
const packed = Buffer.alloc(n * STRIDE);
const tiles = new Map<number, number[]>();
const ids = new Set<bigint>();
const matchedRows = new Int32Array(count).fill(-1);
const cells = new Uint16Array(n);
const extras: number[] = [];
function include(row: number) {
  const cell = cells[row]!;
  if (!tiles.has(cell)) tiles.set(cell, []);
  tiles.get(cell)!.push(row);
}
function nearest(p: Vec3) {
  const candidates = bins.get(key(bin(p[0]), bin(p[1]), bin(p[2])));
  let index = -1,
    d = radius ** 2;
  if (candidates)
    for (const i of candidates) {
      const o = i * 9;
      const dist = (p[0] - stars[o]!) ** 2 + (p[1] - stars[o + 1]!) ** 2 + (p[2] - stars[o + 2]!) ** 2;
      if (dist < d) {
        d = dist;
        index = i;
      }
    }
  if (index < 0 || distances[index]! <= d) return -1;
  distances[index] = d;
  return index;
}
const short = (x: number) => Math.min(32767, Math.max(-32767, Math.round(x)));
for (let slice = 0; slice < 24; slice++) {
  const rows = readFileSync(dir + '/r' + slice + '.csv', 'utf8')
    .trim()
    .split(/\r?\n/);
  if (rows.shift() !== 'source_id,ra,dec,parallax,pmra,pmdec,phot_g_mean_mag,bp_rp,radial_velocity')
    throw Error('Invalid CSV');
  rows.sort();
  for (const line of rows) {
    const f = line.split(',');
    const id = BigInt(f[0]!),
      row = ids.size,
      o = row * STRIDE;
    ids.add(id);
    if (ids.size !== row + 1 || f.length !== 9 || !f[1] || !f[2] || !f[6]) throw Error(line);
    const ra = +f[1]!,
      dec = +f[2]!,
      plx = +f[3]!,
      east = +f[4]!,
      north = +f[5]!,
      g = +f[6]!;
    const colour = f[7] ? +f[7] : NaN;
    packed.writeUInt32LE(Math.round(ra * 1e7), o);
    packed.writeInt32LE(Math.round(dec * 1e7), o + 4);
    packed.writeInt16LE(short(east * 5), o + 8);
    packed.writeInt16LE(short(north * 5), o + 10);
    packed.writeFloatLE(plx, o + 12);
    packed.writeUInt16LE(Math.round(g * 1000), o + 16);
    packed.writeInt16LE(f[7] ? short(colour * 1000) : -32768, o + 18);
    packed.writeInt16LE(f[8] ? short(+f[8] * 10) : -32768, o + 20);
    packed.writeBigUInt64LE(id, o + 24);
    const { p } = astrometry(ra, dec, east, north, plx);
    cells[row] = cellId(p);
    const index = nearest(p);
    if (index === -1) {
      if (g < 8.5) extras.push(row);
      else include(row);
    } else {
      if (matchedRows[index]! >= 0) include(matchedRows[index]!);
      matchedRows[index] = row;
    }
  }
}
if (ids.size !== n) throw Error('Expected ' + n + ' unique Gaia sources, received ' + ids.size);
const out = Buffer.alloc(base.length + extras.length * 36);
base.copy(out);
out.writeUInt32LE(count + extras.length, 8);
const body = new Float32Array(out.buffer, out.byteOffset + 16, (out.length - 16) / 4);
const meta = Buffer.alloc((count + extras.length) * STRIDE);
let matched = 0;
for (let i = 0; i < count + extras.length; i++) {
  const row = i < count ? matchedRows[i]! : extras[i - count]!;
  if (row < 0) continue;
  const o = row * STRIDE;
  packed.copy(meta, i * STRIDE, o, o + STRIDE);
  if (i < count) {
    matched++;
    // Preserve the bright-star photometry and the validated Hipparcos solutions
    // for bright, fast-moving and unresolved systems.
    if (
      body[i * 9 + 7]! < 6 ||
      Math.hypot(...body.subarray(i * 9 + 3, i * 9 + 6)) > 500 * MAS ||
      packed.readFloatLE(o + 12) <= 0 ||
      distances[i]! > (1000 * MAS) ** 2
    )
      continue;
  }
  const { p, mx, my, mz, parallax } = astrometry(
    packed.readUInt32LE(o) / 1e7,
    packed.readInt32LE(o + 4) / 1e7,
    packed.readInt16LE(o + 8) / 5,
    packed.readInt16LE(o + 10) / 5,
    packed.readFloatLE(o + 12),
  );
  body.set([...p, mx, my, mz, parallax], i * 9);
  if (i >= count) {
    const c = packed.readInt16LE(o + 18);
    const { v, temperature } = visual(packed.readUInt16LE(o + 16) / 1000, c === -32768 ? NaN : c / 1000);
    body.set([v, temperature], i * 9 + 7);
  }
}
const dest = root + 'gaia/';
mkdirSync(dest, { recursive: true });
const files: Record<string, string> = {};
function save(name: string, data: Buffer) {
  writeFileSync(dest + name + '.bin', data);
  files[name] = createHash('sha256').update(data).digest('hex');
}
for (let i = 0; i < meta.length; i += PAGE * STRIDE)
  save('core' + i / (PAGE * STRIDE), meta.subarray(i, i + PAGE * STRIDE));
let largest = 0;
for (const [cell, rows] of tiles) {
  largest = Math.max(largest, rows.length);
  const data = Buffer.alloc(rows.length * STRIDE);
  rows.forEach((row, i) => packed.copy(data, i * STRIDE, row * STRIDE, (row + 1) * STRIDE));
  save(String(cell), data);
}
writeFileSync(root + 'stars.bin', out);
writeFileSync(dest + 'manifest.json', JSON.stringify({ n, matched, extra: extras.length, files }));
console.log({ n, matched, extra: extras.length, tiles: tiles.size, largest });
