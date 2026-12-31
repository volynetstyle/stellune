// Every star of the survey, by numbers: what light each band brings and who draws it, how the V and the colour made from Gaia
// agree with Hipparcos (HYG), what is counted twice and what is missing, and what the map of the Milky Way holds beside it.
import { readFileSync } from 'node:fs';
import { FLAG, measurementAt, flagsAt, sourceIdAt, readRecords, readSources, surveyTiles } from '../src/astro/survey.ts';
import { pixelCentre } from '../src/astro/healpix.ts';
import { visual } from '../src/astro/gaia.ts';
import type { Vec3 } from '../src/astro/vec.ts';

const sky = new URL('../public/data/sky/', import.meta.url);
const parts = ['hyg', 'gaia'].map((n) => JSON.parse(readFileSync(new URL(n + '.json', sky), 'utf8')));
const tilesOf = surveyTiles(parts), m = { count: parts[0].count + parts[1].count, levels: parts[0].levels };
const N = m.count,
  u = new Float64Array(3 * N), V = new Float64Array(N), T = new Float64Array(N), PM = new Float64Array(N), PLX = new Float64Array(N),
  G = new Float64Array(N).fill(NaN), C = new Float64Array(N).fill(NaN), flags = new Uint8Array(N), has = new Uint8Array(N), level = new Uint8Array(N);
const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
[0].forEach(() => {
  for (const { level: k, first, count, records: rp, sources: sp } of tilesOf) {
    const r = readRecords(ab(readFileSync(new URL(rp, sky))), count),
      s = readSources(ab(readFileSync(new URL(sp, sky))), count);
    for (let i = 0; i < count; i++) {
      const n = first + i;
      for (let j = 0; j < 3; j++) u[3 * n + j] = r[9 * i + j]!;
      PM[n] = Math.hypot(r[9 * i + 3]!, r[9 * i + 4]!, r[9 * i + 5]!);
      PLX[n] = r[9 * i + 6]!;
      V[n] = r[9 * i + 7]!;
      T[n] = r[9 * i + 8]!;
      flags[n] = flagsAt(s, i);
      level[n] = k;
      if (sourceIdAt(s, i)) {
        has[n] = 1;
        const g = measurementAt(s, i)!;
        G[n] = g.g;
        C[n] = g.colour;
      }
    }
  }
});
const median = (a: number[]) => { a.sort((x, y) => x - y); return a.length ? a[a.length >> 1]! : NaN; };
const spread = (a: number[]) => { const c = median([...a]); return 1.4826 * median(a.map((x) => Math.abs(x - c))); };
const f = (x: number, d = 2) => x.toFixed(d).padStart(8);

// Galactic latitude of a J2000 direction.
const POLE = [-0.867666149, -0.1980763734, 0.4559837762];
const lat = (n: number) => (Math.asin(u[3 * n]! * POLE[0]! + u[3 * n + 1]! * POLE[1]! + u[3 * n + 2]! * POLE[2]!) * 180) / Math.PI;
const B = new Float32Array(N).map((_, n) => lat(n));
const SKY = 41252.96,
  zones: [string, number, number][] = [['all', 0, 90], ['|b|<5', 0, 5], ['5-15', 5, 15], ['15-30', 15, 30], ['30-60', 30, 60], ['>60', 60, 90]],
  area = zones.map(([, a, b]) => SKY * (Math.sin((b * Math.PI) / 180) - Math.sin((a * Math.PI) / 180)));
console.log(`A. Light by band, S10 (V = 10 stars to a square degree)\n${'V'.padEnd(12)}${'stars'.padStart(9)}${zones.map((z) => z[0].padStart(8)).join('')}`);
const cuts = [-30, 0, 2, 4, 6, 6.5, 7, 8, 9, 10, 10.5, 11, 11.5, 12, 30];
for (let c = 0; c + 1 < cuts.length; c++) {
  let n = 0;
  const s = zones.map(() => 0);
  for (let i = 0; i < N; i++)
    if (V[i]! >= cuts[c]! && V[i]! < cuts[c + 1]!) {
      n++;
      const light = 10 ** (-0.4 * (V[i]! - 10)), b = Math.abs(B[i]!);
      zones.forEach(([, lo, hi], z) => { if (b >= lo && b < hi) s[z]! += light / area[z]!; });
    }
  console.log(`${(cuts[c] + '..' + cuts[c + 1]).padEnd(12)}${String(n).padStart(9)}${s.map((x) => f(x)).join('')}`);
}
console.log('   by the level of the survey');
m.levels.forEach((l, k) => {
  const s = zones.map(() => 0);
  let red = 0, all = 0;
  for (let i = 0; i < N; i++) if (level[i] === k) {
    const light = 10 ** (-0.4 * (V[i]! - 10)), b = Math.abs(B[i]!);
    all += light; red += light / T[i]!;
    zones.forEach(([, lo, hi], z) => { if (b >= lo && b < hi) s[z]! += light / area[z]!; });
  }
  console.log(`${`${l.minV}..${l.maxV}`.padEnd(12)}${String(l.count).padStart(9)}${s.map((x) => f(x)).join('')}   mean mired ${(1e6 * red / all).toFixed(0)}`);
});

console.log('\nB. V of HYG less V from G and BP−RP, by colour (only 7 < V < 11 with Gaia photometry)');
const table = (from: number, to: number, step: number, key: (n: number) => number, pick: (n: number) => boolean, value: (n: number) => number, d = 3) => {
  for (let x = from; x < to; x += step) {
    const a: number[] = [];
    for (let n = 0; n < N; n++) if (pick(n) && key(n) >= x && key(n) < x + step) { const v = value(n); if (Number.isFinite(v)) a.push(v); }
    if (a.length > 5) console.log(`  ${x.toFixed(2).padStart(6)} … ${(x + step).toFixed(2).padStart(6)}  n ${String(a.length).padStart(7)}  median ${f(median([...a]), d)}  spread ${f(spread(a), d)}`);
  }
};
const both = (n: number) => (flags[n]! & FLAG.hyg) !== 0 && has[n] === 1 && Number.isFinite(G[n]) && Number.isFinite(C[n]);
const rieRaw = (g: number, c: number) => g + 0.02704 - 0.01424 * c + 0.2156 * c * c - 0.01426 * c ** 3;
table(-0.6, 5.2, 0.2, (n) => C[n]!, (n) => both(n) && V[n]! > 7 && V[n]! < 11, (n) => V[n]! - visual(G[n]!, C[n]!).v);
console.log('   the same without the clamp of the colour at 2.8');
table(2.0, 6, 0.4, (n) => C[n]!, (n) => both(n), (n) => V[n]! - rieRaw(G[n]!, C[n]!));
console.log('   by brightness');
table(1, 13, 0.5, (n) => G[n]!, both, (n) => V[n]! - visual(G[n]!, C[n]!).v);
let clamped = 0, blank = 0, only = 0, lightBlank = 0;
const redder: number[] = [];
for (let n = 0; n < N; n++) if (!(flags[n]! & FLAG.hyg)) {
  only++;
  if (!Number.isFinite(C[n])) { blank++; lightBlank += 10 ** (-0.4 * (V[n]! - 10)); }
  else if (C[n]! > 2.8) { clamped++; redder.push(rieRaw(G[n]!, C[n]!) - V[n]!); }
}
console.log(`   Gaia alone: ${only} stars, ${blank} without a colour (${(lightBlank / SKY).toFixed(3)} S10), ${clamped} redder than the clamp, drawn too bright by a median of ${median(redder).toFixed(2)} mag`);

console.log('\nC. B−V of HYG by BP−RP, beside the 0.76 (BP−RP) that is drawn; temperatures');
const bv = (t: number) => { let a = -0.4, b = 2.5; for (let i = 0; i < 40; i++) { const x = (a + b) / 2, y = 4600 * (1 / (0.92 * x + 1.7) + 1 / (0.92 * x + 0.62)); if (y > t) a = x; else b = x; } return (a + b) / 2; };
for (let x = -0.4; x < 4.4; x += 0.2) {
  const a: number[] = [];
  for (let n = 0; n < N; n++) if (both(n) && V[n]! < 9 && V[n]! > 5 && C[n]! >= x && C[n]! < x + 0.2) a.push(bv(T[n]!));
  if (a.length < 8) continue;
  const mid = median([...a]), c = x + 0.1, t = (b: number) => 4600 * (1 / (0.92 * b + 1.7) + 1 / (0.92 * b + 0.62));
  console.log(`  BP−RP ${c.toFixed(1).padStart(5)}  n ${String(a.length).padStart(6)}  B−V ${mid.toFixed(3)} ± ${spread(a).toFixed(3)}  drawn ${(0.76 * Math.min(2.8, c)).toFixed(3)}  T ${t(mid).toFixed(0)} drawn ${t(0.76 * Math.min(2.8, c)).toFixed(0)}`);
}

console.log('\nD. Neighbours closer than 10″');
const cell = 400, key = (x: number, y: number, z: number) => (x * 1024 + y) * 1024 + z, bins = new Map<number, number[]>(), of = (x: number) => Math.floor((x + 1) * cell);
for (let n = 0; n < N; n++) { const k = key(of(u[3 * n]!), of(u[3 * n + 1]!), of(u[3 * n + 2]!)); const b = bins.get(k); if (b) b.push(n); else bins.set(k, [n]); }
const ARC = Math.PI / 180 / 3600, kinds = new Map<string, { n: number; light: number; close: number }>();
const suspicious: [number, number, number][] = [];
let combined = 0, apart = 0, extra = 0;
for (let n = 0; n < N; n++) {
  const c = [0, 1, 2].map((j) => of(u[3 * n + j]!));
  for (let x = c[0]! - 1; x <= c[0]! + 1; x++) for (let y = c[1]! - 1; y <= c[1]! + 1; y++) for (let z = c[2]! - 1; z <= c[2]! + 1; z++)
    for (const o of bins.get(key(x, y, z)) ?? []) {
      if (o <= n) continue;
      const d = Math.hypot(u[3 * n]! - u[3 * o]!, u[3 * n + 1]! - u[3 * o + 1]!, u[3 * n + 2]! - u[3 * o + 2]!) / ARC;
      if (d > 10) continue;
      const name = (i: number) => (flags[i]! & FLAG.hyg ? (has[i] ? 'HYG+Gaia' : 'HYG alone') : 'Gaia alone'),
        k = [name(n), name(o)].sort().join(' & '), e = kinds.get(k) ?? { n: 0, light: 0, close: 0 };
      e.n++;
      e.light += 10 ** (-0.4 * (Math.max(V[n]!, V[o]!) - 10)) / SKY;
      if (d < 3 && Math.abs(V[n]! - V[o]!) < 1) e.close++;
      kinds.set(k, e);
      if (k === 'Gaia alone & HYG alone') suspicious.push([n, o, d]);
      // Whether the V of a Hipparcos star already holds the light of the neighbour that is drawn beside it.
      const [h, g] = flags[n]! & FLAG.hyg ? [n, o] : [o, n];
      if (k === 'Gaia alone & HYG+Gaia' && Number.isFinite(C[h]) && d < 10) {
        const own = visual(G[h]!, C[h]!).v, sum = -2.5 * Math.log10(10 ** (-0.4 * own) + 10 ** (-0.4 * V[g]!));
        if (own - sum > 0.1) { if (Math.abs(V[h]! - sum) < Math.abs(V[h]! - own)) { combined++; extra += 10 ** (-0.4 * (V[g]! - 10)) / SKY; } else apart++; }
      }
    }
}
for (const [k, e] of kinds) console.log(`  ${k.padEnd(28)} ${e.n} pairs, the fainter ones ${e.light.toFixed(3)} S10; ${e.close} within 3″ and 1 mag`);
console.log(`  HYG stars whose V is that of the pair: ${combined}, of the star alone: ${apart}; light counted twice ${extra.toFixed(3)} S10`);
suspicious.sort((a, b) => Math.min(V[a[0]]!, V[a[1]]!) - Math.min(V[b[0]]!, V[b[1]]!));
for (const [n, o, d] of suspicious.slice(0, 40)) console.log(`    V ${V[n]!.toFixed(2)} and ${V[o]!.toFixed(2)}, ${d.toFixed(1)}″ apart (${flags[n]! & 1 ? 'HYG' : 'Gaia'} first), motion ${(PM[n]! / ARC).toFixed(2)} ${(PM[o]! / ARC).toFixed(2)}″/yr`);
const dup = suspicious.filter(([n, o]) => Math.abs(V[n]! - V[o]!) < 0.7);
console.log(`  of ${suspicious.length} such pairs ${dup.length} are alike in V: ${dup.reduce((s, [n, o]) => s + 10 ** (-0.4 * (Math.max(V[n]!, V[o]!) - 10)) / SKY, 0).toFixed(3)} S10`);

console.log('\nE. Who is missing where');
for (const [a, b] of [[-3, 3], [3, 5], [5, 6], [6, 7], [7, 8], [8, 9], [9, 10], [10, 11], [11, 12], [12, 22]] as const) {
  let h = 0, hg = 0, g = 0;
  for (let n = 0; n < N; n++) if (V[n]! >= a && V[n]! < b) { if (flags[n]! & FLAG.hyg) { if (has[n]) hg++; else h++; } else g++; }
  console.log(`  V ${a}…${b}: HYG alone ${h}, both ${hg}, Gaia alone ${g}`);
}
const bright: number[] = [];
for (let n = 0; n < N; n++) if (!(flags[n]! & FLAG.hyg) && V[n]! < 6.8) bright.push(n);
bright.sort((a, b) => V[a]! - V[b]!);
for (const n of bright.slice(0, 40)) {
  let near = 1e9, w = -1;
  const c = [0, 1, 2].map((j) => of(u[3 * n + j]!));
  for (let x = c[0]! - 1; x <= c[0]! + 1; x++) for (let y = c[1]! - 1; y <= c[1]! + 1; y++) for (let z = c[2]! - 1; z <= c[2]! + 1; z++)
    for (const o of bins.get(key(x, y, z)) ?? []) { if (o === n || V[o]! > V[n]! + 1.5) continue; const d = Math.hypot(u[3 * n]! - u[3 * o]!, u[3 * n + 1]! - u[3 * o + 1]!, u[3 * n + 2]! - u[3 * o + 2]!) / ARC; if (d < near) { near = d; w = o; } }
  const ra = ((Math.atan2(u[3 * n + 1]!, u[3 * n]!) * 180) / Math.PI + 360) % 360, dec = (Math.asin(u[3 * n + 2]!) * 180) / Math.PI;
  console.log(`    Gaia alone V ${V[n]!.toFixed(2)} G ${G[n]!.toFixed(2)} BP−RP ${C[n]!.toFixed(2)} at ${ra.toFixed(4)} ${dec.toFixed(4)}; nearest as bright ${near.toFixed(0)}″ V ${w < 0 ? '—' : V[w]!.toFixed(2)}`);
}
const huge = [...Array(N).keys()].filter((n) => PLX[n]! / ARC > 0.77);
console.log(`  parallaxes over 0.77″: ${huge.map((n) => `V ${V[n]!.toFixed(1)}: ${(PLX[n]! / ARC).toFixed(3)}`).join(', ')}`);

console.log('\nF. Stars of the tiles that a view needs (POOL holds 262144)');
let worst9 = 0, worst25 = 0;
const centres = m.levels.map((l) => l.tiles.map(([p]) => pixelCentre(l.order, p)));
for (let i = 0; i < 4000; i++) {
  const z = 1 - (2 * (i + 0.5)) / 4000, a = i * 2.399963, r = Math.sqrt(1 - z * z), d: Vec3 = [r * Math.cos(a), r * Math.sin(a), z];
  const load = (k: number, cone: number) => m.levels[k]!.tiles.reduce((s, t, j) => { const c = centres[k]![j]!; return s + (c[0] * d[0] + c[1] * d[1] + c[2] * d[2] > Math.cos(cone + t[3] + 0.011) ? t[2] : 0); }, 0);
  const deg = Math.PI / 180;
  worst9 = Math.max(worst9, load(0, 9 * deg) + load(1, 9 * deg) + load(2, 9 * deg) + load(3, 9 * deg) + load(4, 9 * deg));
  worst25 = Math.max(worst25, load(0, 25 * deg) + load(1, 25 * deg) + load(2, 25 * deg) + load(3, 25 * deg));
}
console.log(`  cone 9°: at most ${worst9}; cone 25°: at most ${worst25}`);

