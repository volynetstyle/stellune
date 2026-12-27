// node compare.mjs <reference> <other>...: layer by layer, how far the other is from the reference.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
const [refName, ...others] = process.argv.slice(2), root = 'checks/out/probe/';
const HALF = Float32Array.from({ length: 65536 }, (_, h) => { const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023; return e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15); });
const isHalf = (n) => /density$|ground$|input sunlight|^hdr/.test(n) && !/sampled/.test(n);
const load = (who, n) => { const b = readFileSync(`${root}${who}/${n}`), a = b.buffer.slice(b.byteOffset, b.byteOffset + b.length); return isHalf(n.slice(0, -4)) ? Float32Array.from(new Uint16Array(a), (h) => HALF[h]) : new Float32Array(a); };
const far = (a, b) => { let sum = 0, all = 0, max = 0, at = -1, bad = 0, same = 0, bias = 0; for (let i = 0; i < a.length; i++) { const x = a[i], y = b[i]; if (!Number.isFinite(y) || !Number.isFinite(x)) { if (!Object.is(x, y)) bad++; continue; } if (x === y) same++; const d = Math.abs(x - y); sum += d; bias += y - x; all += Math.abs(x); if (d > max) { max = d; at = i; } } return `mean |Δ| ${(100 * sum / all).toFixed(3)} % bias ${(100 * bias / all).toFixed(3)} % same ${(100 * same / a.length).toFixed(1)} % max ${max.toPrecision(3)} at ${at} (${a[at]?.toPrecision(5)} → ${b[at]?.toPrecision(5)}) not finite ${bad}`; };
for (const who of others) {
  console.log(`\n=== ${who} against ${refName}`);
  for (const n of readdirSync(root + refName).sort((a, b) => (Number.parseInt(a) || (a.startsWith('input') ? 0 : 50)) - (Number.parseInt(b) || (b.startsWith('input') ? 0 : 50)))) {
    if (!existsSync(`${root}${who}/${n}`)) { console.log(n, 'missing'); continue; }
    const a = load(refName, n), b = load(who, n); if (a.length !== b.length) { console.log(n, 'sizes', a.length, b.length); continue; }
    console.log(n.slice(0, -4).padEnd(24), far(a, b));
  }
}
for (const who of [refName, ...others]) {
  console.log(`\n=== ${who}: its own filter against its own loads`);
  for (const n of readdirSync(root + who).filter((f) => f.startsWith('sampled'))) { const v = load(who, n), pick = (k) => { const o = new Float32Array(v.length / 4); for (let i = 0; i < v.length / 16; i++) o.set(v.subarray(i * 16 + k * 4, i * 16 + k * 4 + 4), i * 4); return o; };
    const filter = pick(0), mixed = pick(1), nearest = pick(2), place = pick(3); console.log(n.slice(0, -4).padEnd(24), 'filter−mixed', far(mixed, filter)); console.log(''.padEnd(24), 'filter−nearest', far(nearest, filter));
    // Weights that the filter used along each axis cannot be told here; the places of its worst errors can.
    const worst = Array.from({ length: filter.length / 4 }, (_, i) => [Math.abs(filter[i * 4] - mixed[i * 4]) / (Math.abs(mixed[i * 4]) + 1e-9), i]).sort((p, q) => q[0] - p[0]).slice(0, 5); console.log('    worst', worst.map(([e, i]) => `${(100 * e).toFixed(1)}% @${[...place.subarray(i * 4, i * 4 + 3)].map((x) => x.toFixed(2))} ${filter[i * 4].toPrecision(4)}/${mixed[i * 4].toPrecision(4)}`).join('  ')); }
}
