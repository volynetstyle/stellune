// The white of every place of a magnified view (src/render/shaders/white.wgsl), in a whole frame of the app after the eye
// has settled for two minutes:
//  - model: the gains of every cell are the ones retina.ts finds in Float64 on every pixel of the same frame;
//  - disc: a body takes no pattern from the eye: inside its disc, where it is lit, the gains move a white by less than can be seen;
//  - frame: the white belongs to the frame it is applied to, also in the first one after a turn and on a target of another size;
//  - Moon: its light reaches the colour of the eye that looks at it, and leaves the exposure as it was.
//   node --experimental-strip-types checks/white.mts [--shard=1/2]
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { Sky } from '../src/astro/sky.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { View } from '../src/render/projection.ts';
import type { Options } from '../src/render/state.ts';
import { benign, launchChrome, root, startServer } from './browser.mts';
import { tolerance } from '../spec/semantics.ts';
import { cat02, cat02Inverse, PARTS, placesGains } from './retina.ts';
import { shard } from './shard.ts';

/** Not a multiple of a cell of the map (6 pixels): the frame cuts the last ones. */
const N = 476;
interface Runtime { renderer: RenderState & Inspected; sky: Sky; state: { view: View; options: Options } }
const CASES = [
  // The Moon from a third of the view's height to a part of its face.
  { name: 'moon', body: 'moon', q: 't=2026-12-24T00:00:00Z&look=moon&fov=1.5' },
  { name: 'moon', body: 'moon', q: 't=2026-12-24T00:00:00Z&look=moon&fov=0.6' },
  { name: 'moon', body: 'moon', q: 't=2026-12-24T00:00:00Z&look=moon&fov=0.2' },
  { name: 'moon quarter', body: 'moon', q: 't=2026-12-17T19:00:00Z&look=moon&fov=0.8' },
  { name: 'moon low', body: 'moon', q: 't=2026-12-23T18:30:00Z&look=moon&fov=0.8' },
  // Discs on a black, a blue and a dawning sky.
  { name: 'jupiter', body: 'jupiter', q: 't=2026-01-14T23:30:00Z&look=jupiter&fov=0.05' },
  { name: 'venus', body: 'venus', q: 't=2026-12-17T05:20:00Z&look=venus&fov=0.1' },
  { name: 'venus', body: 'venus', q: 't=2026-12-17T05:20:00Z&look=venus&fov=0.0125' },
  { name: 'venus day', body: 'venus', q: 't=2026-12-17T09:00:00Z&look=venus&fov=0.05' },
  // No body: a red horizon below a blue sky, with part of the surroundings still seen.
  { name: 'dusk', body: '', q: 't=2026-12-17T18:10:00Z&az=247&el=3&fov=6' },
];
/**
 * Relative error of the gains on a lit face, of 99 % of all cells and of any. The sky far from a disc is the hardest: the
 * Gaussians of meter.wgsl fall short of the optics' wide scatter, by 8 % up to 3° and by 40 % at 7°. Where the scatter of a
 * warm disc is as bright as a blue sky this moves the place's own gain by up to 0.25 × 0.4 × 1.7, a fifth of which counts.
 */
const FACE = 0.01, TYPICAL = 0.025, WORST = 0.035;
/** What the gains do to a white over the lit face, Δu′v′: no more than the contract's resolution of a colour. */
const PATTERN = tolerance('eye.colour');
const uv = (gains: readonly number[]) => {
  const [X, Y, Z] = cat02Inverse(cat02([0.95047, 1, 1.08883]).map((v, c) => v * gains[c]!)) as [number, number, number], d = X + 15 * Y + 3 * Z;
  return [4 * X / d, 9 * Y / d] as const;
};
const SETTLED = 130;
interface Shot {
  light: number[]; state: number[]; rods: boolean; altitude: number;
  whites: { columns: number; rows: number; cell: number; gains: number[] };
  disc?: { x: number; y: number; radius: number };
}
/** The frame's map of whites, or another one in its place, against the model on every pixel of the frame. */
function compare({ light: pixels, state: s, rods, disc, whites: own }: Shot, { columns, rows, cell, gains } = own) {
  const channel = (k: number) => Float64Array.from({ length: N * N }, (_, i) => Math.max(0, pixels[4 * i + k]!));
  const light = [channel(0), channel(1), channel(2), channel(3)] as const;
  const model = placesGains(light, N, { share: s[38]!, xyz: s.slice(42, 45), photopic: s[45]!, scotopic: s[46]! }, rods);
  const misses: [number, number, number][] = [], face: number[][] = [];
  // Well inside the disc, and bright all around: a phase has a dark side.
  const margin = disc ? Math.min(8, disc.radius / 3) : 0;
  const inside = (x: number, y: number) => !!disc && Math.hypot(x + 0.5 - disc.x, y + 0.5 - disc.y) < disc.radius;
  const peak = light[1].reduce((a, v, i) => disc && !inside(i % N, Math.floor(i / N)) ? a : Math.max(a, v), 0);
  let onFace = 0;
  /** The pixels at the centre of a cell, two of them when it lies between pixels. The frame cuts the last cell. */
  const centre = (i: number) => {
    const twice = i * cell + Math.min(N, (i + 1) * cell) - 1;
    return [Math.floor(twice / 2), Math.ceil(twice / 2)] as const;
  };
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    const here = gains.slice(4 * (y * columns + x), 4 * (y * columns + x) + 3), px = centre(x), py = centre(y);
    const near = py.flatMap(j => px.map(i => model.gains[j * N + i]!));
    // The memory is the state's own: it has not settled on a frame that has just been turned.
    const want = [0, 1, 2].map(k => near.reduce((sum, g) => sum + g[k]!, 0) / near.length + PARTS.slow * (s[35 + k]! - model.memory[k]!));
    const miss = Math.max(...here.map((g, k) => Math.abs(g / want[k]! - 1)));
    misses.push([miss, px[1], py[1]]);
    if ([[0, 0], [-margin, 0], [margin, 0], [0, -margin], [0, margin]].every(([dx, dy]) => {
      const i = Math.round(px[1] + dx!), j = Math.round(py[1] + dy!);
      return inside(i, j) && (i < 0 || j < 0 || i >= N || j >= N || light[1][j * N + i]! > peak / 10);
    })) {
      face.push(here);
      onFace = Math.max(onFace, miss);
    }
  }
  return { model, misses, face, onFace, peak };
}
const out = `${root}checks/out`;
mkdirSync(out, { recursive: true });
const { server, url } = await startServer(5233);
const browser = await launchChrome();
const errors: string[] = [], rows: object[] = [];
/** How far off the map of the frame before the turn would be, at most: the turn has to tell the two apart. */
let lateness = 0;
try {
  const page = await browser.newPage({ viewport: { width: N, height: N }, deviceScaleFactor: 1 });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !benign(m.text())) errors.push(m.text()); });
  await page.goto(`${url}?t=2026-12-24T00:00:00Z&lat=0&lon=0&terrain=0&land=field&labels=0&rate=0&look=moon&fov=1`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 300_000 });
  await page.addStyleTag({ content: 'body *:not(#sky):not(:has(#sky)) { visibility: hidden !important }' });
  for (const c of shard(CASES)) {
    const label = `${c.name} ${/fov=([\d.]+)/.exec(c.q)![1]}°`;
    const { shot, turned, resized } = await page.evaluate(async ({ c, N, SETTLED }) => {
      const s = (window as unknown as { stellune: Runtime & { show(q: string): Promise<void> } }).stellune, r = s.renderer;
      await s.show(`${c.q}&terrain=0&labels=0&milkyway=0&rate=0`);
      const body = c.body === 'moon' ? s.sky.moon : s.sky.planets.find(x => x.name === c.body);
      const take = async (view: View) => {
        const read = (target: 'scene' | 'points' | 'lunar') => r.readScene(0, 0, N, N, target);
        const [p, q, l, a, w] = await Promise.all([read('points'), read('scene'), read('lunar'), r.readAdaptation(), r.readWhites()]);
        const light = Array.from({ length: 4 * N * N }, (_, i) => p.data[i]! / a[0]! + q.data[i]! / a[13]! + l.data[i]!);
        const at = body && r.apparent(body.direction), px = [0, 0] as [number, number];
        if (at) projectInto(px, { ...viewBasis(view), k: r.view.k, edge: r.view.edge, width: N, height: N }, at);
        return { light, state: [...a], whites: { ...w, gains: [...w.gains] }, rods: s.state.options.mesopic,
          disc: body ? { x: px[0], y: px[1], radius: body.angularRadius / r.view.pixelAngle } : undefined,
          altitude: at ? Math.asin(at[2]) * 180 / Math.PI : 0 };
      };
      const { projectInto, viewBasis } = await import('/src/render/' + 'projection.ts') as typeof import('../src/render/projection.ts');
      const { view, options } = s.state;
      for (let i = 0; i < SETTLED; i++) r.render(s.sky, view, options, 1, 100, 1);
      const shot = await take(view);
      // One frame after a turn by a quarter of the view, up, so that the body is seen elsewhere.
      const other = { ...view, elevation: view.elevation + view.fov * Math.PI / 180 / 4 };
      r.render(s.sky, other, options, 1 / 60, 100, 1);
      const turned = await take(other);
      // One frame on a new target.
      r.render(s.sky, view, options, 1 / 60, 100, 0.75);
      const { columns, rows, cell, gains } = await r.readWhites();
      const resized = { columns, rows, cell, gains: [...gains], size: [r.view.width, r.view.height] as const };
      r.render(s.sky, view, options, 1 / 60, 100, 1);
      return { shot, turned, resized };
    }, { c, N, SETTLED });
    await page.screenshot({ path: `${out}/white-${label.replace(/\W+/g, '-')}.png` });
    const r = shot, s = r.state, { columns, rows: lines } = r.whites;
    if (!columns) { errors.push(`${label}: no map of the whites`); continue; }
    const { model, misses, face, onFace, peak } = compare(shot);
    misses.sort((a, b) => a[0] - b[0]);
    const typical = misses[Math.floor(0.99 * (misses.length - 1))]![0], [worst, wx, wy] = misses.at(-1)!;
    const seen = face.map(uv), range = (k: 0 | 1) => Math.max(...seen.map(v => v[k])) - Math.min(...seen.map(v => v[k]));
    const pattern = face.length ? Math.hypot(range(0), range(1)) : 0;
    const at = (i: number) => model.gains[i]!.map(v => v.toFixed(3)).join(' ');
    const centre = (lines >> 1) * columns + (columns >> 1), corner = 0, f = (g: readonly number[]) => g.map(v => v.toFixed(3)).join(' ');
    const turn = compare(turned), late = compare(turned, shot.whites);
    const most = (m: typeof misses) => m.reduce((a, v) => Math.max(a, v[0]), 0);
    const afterTurn = most(turn.misses), withLast = most(late.misses);
    // The same view on a coarser target: the cell there over the cell at the same place here.
    const place = (w: { columns: number; rows: number; cell: number; gains: number[] }, size: number, u: number, v: number) => {
      const at = Math.min(w.rows - 1, Math.floor(v * size / w.cell)) * w.columns + Math.min(w.columns - 1, Math.floor(u * size / w.cell));
      return w.gains.slice(4 * at, 4 * at + 3);
    };
    let afterResize = 0;
    for (const u of [0.02, 0.5, 0.98]) for (const v of [0.02, 0.5, 0.98]) {
      const here = place(shot.whites, N, u, v), there = place(resized, resized.size[0], u, v);
      afterResize = Math.max(afterResize, ...here.map((g, k) => Math.abs(there[k]! / g - 1)));
    }
    const row = { label, altitude: r.altitude, share: s[38], exposure: s[0], adapted: s[1], typical, worst, onFace, pattern, face: face.length, afterTurn, withLast, afterResize,
      centre: r.whites.gains.slice(4 * centre, 4 * centre + 3), corner: r.whites.gains.slice(0, 3), memory: s.slice(35, 38), modelMemory: model.memory };
    rows.push(row);
    console.log(`${label} alt ${r.altitude.toFixed(0)}° share ${s[38]!.toFixed(3)} peak ${peak.toPrecision(3)} adapted ${s[1]!.toPrecision(3)} cd/m² exposure ${s[0]!.toPrecision(3)} lunar ${s[31]!.toPrecision(3)}`
      + ` | gains centre ${f(row.centre)} (model ${at((N / 2) * N + N / 2)}) corner ${f(row.corner)} (model ${at(corner)}) memory ${f(row.memory)} (model ${f(model.memory)})`
      + ` | error 99 % ${typical.toFixed(4)} worst ${worst.toFixed(4)} at ${Math.hypot(wx - N / 2, wy - N / 2).toFixed(0)} px where it adapts to ${model.luminance[wy * N + wx]!.toPrecision(2)} cd/m² | face ${face.length} cells, error ${onFace.toFixed(4)}, pattern Δu′v′ ${pattern.toFixed(4)}`
      + ` | one frame after a turn ${afterTurn.toFixed(4)} (the last map ${withLast.toFixed(4)}), on a target of ${resized.size.join(' × ')} ${afterResize.toFixed(4)}`);
    if (c.body && !(r.altitude > 5)) errors.push(`${label}: the body is at ${r.altitude.toFixed(0)}°`);
    if (!(typical <= TYPICAL && worst <= WORST)) errors.push(`${label}: gains off the model by ${typical.toFixed(4)} (99 %), ${worst.toFixed(4)} (worst)`);
    if (c.body && !face.length) errors.push(`${label}: no cell inside the lit face`);
    if (!(afterTurn <= WORST)) errors.push(`${label}: one frame after a turn the gains are off the model by ${afterTurn.toFixed(4)}`);
    if (!turned.whites.columns) errors.push(`${label}: no map of the whites after a turn`);
    const fits = (n: number, size: number) => n === Math.ceil(size / resized.cell);
    if (!(fits(resized.columns, resized.size[0]) && fits(resized.rows, resized.size[1]) && resized.size[0] < N)) errors.push(`${label}: a target of ${resized.size} with a map of ${resized.columns} × ${resized.rows} cells of ${resized.cell}`);
    if (!(afterResize <= WORST)) errors.push(`${label}: the gains on a new target differ by ${afterResize.toFixed(4)}`);
    lateness = Math.max(lateness, withLast);
    if (!(onFace <= FACE)) errors.push(`${label}: gains on the disc off the model by ${onFace.toFixed(4)}`);
    if (!(pattern <= PATTERN)) errors.push(`${label}: the eye paints a pattern on the disc, Δu′v′ ${pattern.toFixed(4)}`);
  }
} finally {
  await browser.close();
  await server.close();
}
writeFileSync(`${out}/white.json`, JSON.stringify(rows));
assert.ok(rows.length);
if (!(lateness > 2 * WORST)) errors.push(`The last frame's map is off by ${lateness.toFixed(4)} only: the turn proves nothing`);
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
