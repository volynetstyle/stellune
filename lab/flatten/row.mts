// Where do 90 ns a sample of the Moon's integral go? The loop written in several ways, each timed in a process of its own.
//   node --experimental-transform-types lab/flatten/row.mts [<variant>]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type * as Moon from '../../src/physics/moon.ts';

const root = fileURLToPath(new URL('../../', import.meta.url)),
  me = fileURLToPath(import.meta.url);
const source = readFileSync(root + 'src/physics/moon.ts', 'utf8');
const from = source.indexOf('function addRow('), to = source.indexOf('function sampleAlbedo(');
if (from < 0 || to < from) throw Error('no addRow');
const HEAD = `
const FACING = lunarFacingTable, LAST = FACING.length - 1;
const node = new Int32Array(SAMPLES), part = new Float64Array(SAMPLES);
function addRow(cells: Float64Array, patches: Float64Array, integrals: Float64Array, map: AlbedoMap, uniform: number,
  table: Float32Array, e1: Vec3, e2: Vec3, toObserver: Vec3, j: number) {
  const y = (j + 0.5) * (2 / SAMPLES) - 1, radius = Math.sqrt(1 - y * y);
  surfaceRowInto(law, table, Math.asin(y));
  const row = Math.floor((j * ROWS) / SAMPLES) * COLS, patchRow = Math.floor((j * PATCH_ROWS) / SAMPLES) * PATCH_COLS;
  const { place, height, width, seeliger, longitude } = chord;
  if (j === 0) for (let i = 0; i < SAMPLES; i++) {
    const u = Math.min(1, Math.max(0, longitude[i]!)) * (SURFACE_LONGITUDES - 1);
    node[i] = Math.min(SURFACE_LONGITUDES - 2, Math.floor(u));
    part[i] = u - node[i]!;
  }
  const ax = radius * e1[0], ay = radius * e1[1], az = radius * e1[2], bx = y * e2[0], by = y * e2[1], bz = y * e2[2],
    cx = radius * toObserver[0], cy = radius * toObserver[1], cz = radius * toObserver[2], area = radius * (2 / SAMPLES);
  const { width: columns, height: lines, luminance } = map, perLine = lines / Math.PI, perColumn = columns / (2 * Math.PI);
`;
const NORMAL = `
    const w = width[i]!;
    if (w === 0) continue;
    const p = place[i]!, h = height[i]!;
    const nx = p * ax + bx + h * cx, ny = p * ay + by + h * cy, nz = p * az + bz + h * cz;`;
const EXACT = `
    let a = uniform;
    if (a < 0) {
      const u = Math.floor(columns / 2 + Math.atan2(ny, nx) * perColumn), v = Math.floor(lines / 2 - Math.asin(Math.max(-1, Math.min(1, nz))) * perLine);
      a = luminance[Math.min(lines - 1, Math.max(0, v)) * columns + Math.min(columns - 1, Math.max(0, u))]!;
    }
    a *= w * area;
    const f = Math.acos(radius * h) * (LAST / (Math.PI / 2));`;
const FAST = `
    let a = uniform;
    if (a < 0) {
      const steep = Math.abs(ny) > Math.abs(nx), q = steep ? nx / ny : ny / nx, z = q * q;
      let t = q * (1 + z * (-0.3333314528 + z * (0.1999355085 + z * (-0.1420889944 + z * (0.1065626393 + z * (-0.07528964 + z * (0.0429096138 + z * (-0.0161657367 + z * 0.0028662257))))))));
      if (steep) t = (ny > 0 ? Math.PI / 2 : -Math.PI / 2) - t; else if (nx < 0) t += ny < 0 ? -Math.PI : Math.PI;
      const s = Math.min(1, Math.abs(nz)), r = Math.PI / 2 - Math.sqrt(1 - s) * (1.570796305 + s * (-0.2145988016 + s * (0.0889789874 + s * (-0.0501743046 + s * (0.030891881 + s * (-0.0170881256 + s * (0.0066700901 - s * 0.0012624911)))))));
      const u = Math.floor(columns / 2 + t * perColumn), v = Math.floor(lines / 2 - (nz < 0 ? -r : r) * perLine);
      a = luminance[Math.min(lines - 1, Math.max(0, v)) * columns + Math.min(columns - 1, Math.max(0, u))]!;
    }
    a *= w * area;
    const g = radius * h, f = Math.sqrt(1 - g) * (1.570796305 + g * (-0.2145988016 + g * (0.0889789874 + g * (-0.0501743046 + g * (0.030891881 + g * (-0.0170881256 + g * (0.0066700901 - g * 0.0012624911))))))) * (LAST / (Math.PI / 2));`;
const WEIGH = `
    const m = Math.min(LAST - 1, Math.floor(f)), earth = 0.5 * a * (FACING[m]! + (f - m) * (FACING[m + 1]! - FACING[m]!));
    const n = node[i]!, sun = a * seeliger[i]! * (law[n]! + part[i]! * (law[n + 1]! - law[n]!));
    const x = radius * p;`;
const SUM = `
    integrals[0]! += sun;
    integrals[1]! += earth;
    const k = 6 * (row + Math.floor(((x + 1) * COLS) / 2));
    cells[k]! += sun * x;
    cells[k + 1]! += sun * y;
    cells[k + 2]! += sun;
    cells[k + 3]! += earth * x;
    cells[k + 4]! += earth * y;
    cells[k + 5]! += earth;
    if (patches.length === 0) continue;
    const q = 6 * (patchRow + Math.floor(((x + 1) * PATCH_COLS) / 2));
    patches[q]! += sun * x;
    patches[q + 1]! += sun * y;
    patches[q + 2]! += sun;
    patches[q + 3]! += sun * nx;
    patches[q + 4]! += sun * ny;
    patches[q + 5]! += sun * nz;`;
const LOOP = '\n  for (let i = 0; i < SAMPLES; i++) {';
/** Of a chord, only four sums for each cell: y is the same in all of them. */
const FEW = `
    const c = Math.floor(((x + 1) * COLS) / 2);
    sunX[c]! += sun * x;
    sums[c]! += sun;
    earthX[c]! += earth * x;
    earths[c]! += earth;
    if (patches.length === 0) continue;
    const q = 6 * (patchRow + Math.floor(((x + 1) * PATCH_COLS) / 2));
    patches[q]! += sun * x;
    patches[q + 1]! += sun * y;
    patches[q + 2]! += sun;
    patches[q + 3]! += sun * nx;
    patches[q + 4]! += sun * ny;
    patches[q + 5]! += sun * nz;`;
const FEW_END = `
  for (let c = 0; c < COLS; c++) {
    const k = 6 * (row + c), s = sums[c]!, e = earths[c]!;
    integrals[0]! += s;
    integrals[1]! += e;
    cells[k]! += sunX[c]!; cells[k + 1]! += s * y; cells[k + 2]! += s;
    cells[k + 3]! += earthX[c]!; cells[k + 4]! += e * y; cells[k + 5]! += e;
    sunX[c] = sums[c] = earthX[c] = earths[c] = 0;
  }`;
const FEW_HEAD = 'const sunX = new Float64Array(4), sums = new Float64Array(4), earthX = new Float64Array(4), earths = new Float64Array(4);\n';
const variants: Record<string, string> = {
  now: source.slice(from, to),
  locals: HEAD + LOOP + NORMAL + EXACT + WEIGH + SUM + '\n  }\n}\n',
  'locals, polynomials': HEAD + LOOP + NORMAL + FAST + WEIGH + SUM + '\n  }\n}\n',
  'few sums': FEW_HEAD + HEAD + LOOP + NORMAL + EXACT + WEIGH + FEW + '\n  }' + FEW_END + '\n}\n',
  'few sums, polynomials': FEW_HEAD + HEAD + LOOP + NORMAL + FAST + WEIGH + FEW + '\n  }' + FEW_END + '\n}\n',
  // What parts cost: these give other numbers.
  '(no map)': (FEW_HEAD + HEAD + LOOP + NORMAL + FAST + WEIGH + FEW + '\n  }' + FEW_END + '\n}\n').replace('if (a < 0)', 'if (a < -2)'),
  '(no sums)': HEAD + LOOP + NORMAL + FAST + WEIGH + '\n    integrals[0]! += sun + earth * x;\n  }\n}\n',
};
const file = (name: string) => `src/physics/moon.row${Object.keys(variants).indexOf(name)}.ts`;
const cases: Moon.LunarGeometry[] = [];
type V = [number, number, number];
for (let i = 0; i < 120; i++) {
  const g = ((2 + i * 1.4) * Math.PI) / 180, p = i * 0.7, lon = 0.12 * Math.sin(i), lat = 0.11 * Math.cos(i * 1.3);
  const o: V = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)], a: V = [-Math.sin(lon), Math.cos(lon), 0],
    b: V = [o[1] * a[2] - o[2] * a[1], o[2] * a[0] - o[0] * a[2], o[0] * a[1] - o[1] * a[0]];
  cases.push({
    direction: [-o[0], -o[1], -o[2]],
    toSun: [0, 1, 2].map((k) => Math.cos(g) * o[k]! + Math.sin(g) * (Math.cos(p) * a[k]! + Math.sin(p) * b[k]!)) as V,
    enuToMoon: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    phaseAngle: g, earthSunDistanceAu: 1, sunMoonDistanceAu: 1, earthshine: new Array<number>(16).fill(1e-4),
  });
}
const map = { width: 512, height: 256, luminance: Float32Array.from({ length: 512 * 256 }, (_, i) => 0.5 + ((i * 7919) % 1000) / 1000) };

const wanted = process.argv[2];
if (wanted) {
  const { lunarPhotometry } = (await import(root + file(wanted))) as typeof Moon;
  const spans: number[] = [];
  let first = 0, sum = 0;
  for (let round = 0; round < 14; round++) {
    const start = performance.now();
    for (const c of cases) sum += lunarPhotometry(c, map).kSun[6]!;
    const ms = (performance.now() - start) / cases.length;
    if (!round) first = ms;
    if (round > 5) spans.push(ms);
  }
  spans.sort((a, b) => a - b);
  console.log(`  ${wanted.padEnd(24)} ${spans[4]!.toFixed(3)} ms, the first 120 ${first.toFixed(3)}, checksum ${sum}`);
} else {
  for (const [name, code] of Object.entries(variants)) writeFileSync(root + file(name), source.slice(0, from) + code + source.slice(to));
  const run = (name: string, ...flags: string[]) =>
    execFileSync(process.execPath, ['--experimental-transform-types', '--no-warnings', ...flags, me, name], { encoding: 'utf8', maxBuffer: 1 << 28 });
  for (let round = 0; round < 2; round++) for (const name of Object.keys(variants)) process.stdout.write(run(name));
  for (const name of ['now', 'few sums, polynomials']) {
    const lines = run(name, '--trace-opt', '--trace-deopt').split('\n').filter((l) => /addRow/.test(l));
    console.log(`\n${name}: ${lines.length} lines of the compiler about addRow`);
    for (const l of lines.slice(0, 24)) console.log('  ' + l.slice(0, 220));
  }
}
