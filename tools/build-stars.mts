// HYG v3.8 → public/data/stars.bin: every catalogued star, brightest first, with its J2000 ICRS direction, proper
// motion as a tangent vector, parallax, V magnitude and effective temperature. The renderer applies proper motion,
// annual parallax and aberration for the instant on the GPU.
//
//   node --experimental-strip-types tools/build-stars.mts --hyg <hyg_v38.csv.gz>
//
// Format: u32 'STAR', u32 version 1, u32 count, u32 stride (floats), then count × [ux, uy, uz, mx, my, mz,
// parallax (rad), V, Teff (K)] as float32. Motion in rad per Julian year.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const path = process.argv[process.argv.indexOf('--hyg') + 1];
if (!path || !process.argv.includes('--hyg')) throw new Error('Usage: build-stars.mts --hyg <hyg_v38.csv.gz>');
const EXPECTED = '9e914eb4544c1d8f4a87e1184bbc5322de1a7d1b9cb3110e870d15bc01c91f9d';
const gz = readFileSync(path);
if (createHash('sha256').update(gz).digest('hex') !== EXPECTED) throw new Error('Unexpected HYG v3.8 digest');

function parseLine(line: string): string[] {
  const out: string[] = [];
  let field = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(field); field = ''; }
    else field += ch;
  }
  out.push(field);
  return out;
}

const lines = gunzipSync(gz).toString('utf8').split(/\r?\n/);
const header = parseLine(lines[0]!);
const col = (name: string) => header.indexOf(name);
const C = { id: col('id'), hip: col('hip'), proper: col('proper'), ra: col('ra'), dec: col('dec'), dist: col('dist'), pmra: col('pmra'), pmdec: col('pmdec'), mag: col('mag'), ci: col('ci'), bayer: col('bayer'), flam: col('flam'), con: col('con') };

/** Ballesteros (2012) B−V → effective temperature, B−V clamped to [−0.4, 2.5]. */
const temperature = (bv: number) => {
  const b = Math.min(2.5, Math.max(-0.4, bv));
  return 4600 * (1 / (0.92 * b + 1.7) + 1 / (0.92 * b + 0.62));
};
const MAS = Math.PI / 180 / 3600 / 1000;
interface Star { v: number; record: number[]; name?: string; label?: string; aliases: string[] }
const stars: Star[] = [];
for (let i = 1; i < lines.length; i++) {
  if (!lines[i]) continue;
  const f = parseLine(lines[i]!);
  if (f[C.id] === '0') continue; // the Sun
  const v = Number(f[C.mag]);
  if (!Number.isFinite(v)) continue;
  const ra = (Number(f[C.ra]) * 15 * Math.PI) / 180, dec = (Number(f[C.dec]) * Math.PI) / 180;
  const ca = Math.cos(ra), sa = Math.sin(ra), cd = Math.cos(dec), sd = Math.sin(dec);
  const pmra = Number(f[C.pmra]) * MAS, pmdec = Number(f[C.pmdec]) * MAS; // μα* = μα cos δ, as in Hipparcos
  const dist = Number(f[C.dist]);
  const parallax = dist > 0 && dist < 100000 ? (1 / dist) * (Math.PI / 180 / 3600) : 0;
  const ci = f[C.ci] === '' ? 0.65 : Number(f[C.ci]);
  stars.push({
    v,
    record: [cd * ca, cd * sa, sd, -sa * pmra - sd * ca * pmdec, ca * pmra - sd * sa * pmdec, cd * pmdec, parallax, v, temperature(ci)],
    name: f[C.proper] || undefined,
    aliases: [f[C.bayer], f[C.flam]].filter(Boolean).map(x => x + ' ' + f[C.con]),
    label: f[C.bayer] && f[C.con] ? `${f[C.bayer]} ${f[C.con]}` : f[C.flam] && f[C.con] ? `${f[C.flam]} ${f[C.con]}` : undefined,
  });
}
stars.sort((a, b) => a.v - b.v);
const STRIDE = 9;
const out = new ArrayBuffer(16 + stars.length * STRIDE * 4);
const head = new Uint32Array(out, 0, 4);
head.set([0x52415453, 1, stars.length, STRIDE]); // 'STAR'
const body = new Float32Array(out, 16);
stars.forEach((s, i) => body.set(s.record, i * STRIDE));
writeFileSync(`${root}public/data/stars.bin`, new Uint8Array(out));

const names = stars.flatMap((s, index) => (s.name || s.label ? [{ index, name: s.name ?? '', designation: s.label ?? '', aliases: s.aliases, v: Math.round(s.v * 100) / 100 }] : []));
writeFileSync(`${root}public/data/star-names.json`, JSON.stringify({ source: 'HYG v3.8 (CC BY-SA 4.0), David Nash / astronexus', names }));
console.log(`stars: ${stars.length} (V ${stars[0]!.v} … ${stars[stars.length - 1]!.v}), ${(out.byteLength / 1048576).toFixed(1)} MiB; ${names.length} names`);
