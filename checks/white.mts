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
import { pool } from './pool.ts';
import { cat02, cat02Inverse, PIXEL } from './retina.ts';
import { shard } from './shard.ts';
import type { Shot } from './white-model.ts';

/** Not a multiple of a cell of the map (6 pixels): the frame cuts the last ones. */
const N = 476;
interface Runtime {
  renderer: RenderState & Inspected;
  sky: Sky;
  state: { view: View; options: Options };
}
const CASES: { name: string; body: string; q: string; late?: boolean }[] = [
  // The Moon from a third of the view's height to a part of its face.
  { name: 'moon', body: 'moon', q: 't=2026-12-24T00:00:00Z&look=moon&fov=1.5' },
  { name: 'moon', body: 'moon', q: 't=2026-12-24T00:00:00Z&look=moon&fov=0.6' },
  { name: 'moon', body: 'moon', q: 't=2026-12-24T00:00:00Z&look=moon&fov=0.2' },
  { name: 'moon quarter', body: 'moon', q: 't=2026-12-17T19:00:00Z&look=moon&fov=0.8' },
  { name: 'moon low', body: 'moon', late: true, q: 't=2026-12-23T18:30:00Z&look=moon&fov=0.8' },
  // Discs on a black, a blue and a dawning sky.
  { name: 'jupiter', body: 'jupiter', q: 't=2026-01-14T23:30:00Z&look=jupiter&fov=0.05' },
  { name: 'venus', body: 'venus', q: 't=2026-12-17T05:20:00Z&look=venus&fov=0.1' },
  { name: 'venus', body: 'venus', q: 't=2026-12-17T05:20:00Z&look=venus&fov=0.0125' },
  { name: 'venus day', body: 'venus', late: true, q: 't=2026-12-17T09:00:00Z&look=venus&fov=0.05' },
  // No body: a red horizon below a blue sky, with part of the surroundings still seen.
  { name: 'dusk', body: '', q: 't=2026-12-17T18:10:00Z&az=247&el=3&fov=6' },
];
/**
 * Relative error of the gains on a lit face, of 99 % of all cells and of any. The sky far from a disc is the hardest: the
 * Gaussians of meter.wgsl fall short of the optics' wide scatter, by 8 % up to 3° and by 40 % at 7°. Where the scatter of a
 * warm disc is as bright as a blue sky this moves the place's own gain by up to 0.25 × 0.4 × 1.7, a fifth of which counts.
 */
const FACE = 0.01,
  TYPICAL = 0.025,
  WORST = 0.035;
/** Of any cell when the body is at the edge: 7° to 10° past its limb the widest Gaussian has ended and the scatter has not. */
const FAR = 0.08;
/** What the gains do to a white over the lit face, Δu′v′: no more than the contract's resolution of a colour. */
const PATTERN = tolerance('eye.colour');
const uv = (gains: readonly number[]) => {
  const [X, Y, Z] = cat02Inverse(cat02([0.95047, 1, 1.08883]).map((v, c) => v * gains[c]!)) as [number, number, number],
    d = X + 15 * Y + 3 * Z;
  return [(4 * X) / d, (9 * Y) / d] as const;
};
const SETTLED = 130;
const out = `${root}checks/out`;
mkdirSync(out, { recursive: true });
const { server, url } = await startServer(5233);
const browser = await launchChrome();
const model = pool<typeof import('./white-model.ts')>(new URL('./white-model.ts', import.meta.url));
const errors: string[] = [],
  rows: object[] = [];
type Case = (typeof CASES)[number];
try {
  const page = await browser.newPage({ viewport: { width: N, height: N }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  await page.goto(`${url}?t=2026-12-24T00:00:00Z&lat=0&lon=0&terrain=0&land=field&labels=0&rate=0&look=moon&fov=1`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
    timeout: 300_000,
  });
  await page.addStyleTag({ content: 'body *:not(#sky):not(:has(#sky)) { visibility: hidden !important }' });
  const labelOf = (c: Case) => `${c.name} ${/fov=([\d.]+)/.exec(c.q)![1]}°`;
  const draw = (c: Case) =>
    page.evaluate(
      async ({ c, SETTLED }) => {
        const s = (window as unknown as { stellune: Runtime & { show(q: string): Promise<void> } }).stellune,
          r = s.renderer;
        holdFrames(false);
        await s.show(`${c.q}&terrain=0&labels=0&milkyway=0&rate=0`);
        holdFrames(true);
        const body = c.body === 'moon' ? s.sky.moon : s.sky.planets.find((x) => x.name === c.body);
        const take = async (view: View) => {
          // Everything of this very frame: the app draws its own while the readbacks are under way.
          const size = r.view.width,
            { k, edge, pixelAngle } = r.view;
          const read = (target: 'scene' | 'points' | 'lunar') => r.readScene(0, 0, size, size, target);
          const [p, q, l, a, w] = await Promise.all([
            read('points'),
            read('scene'),
            read('lunar'),
            r.readAdaptation(),
            r.readWhites(),
          ]);
          const light = p.data.map((v, i) => v / a[0]! + q.data[i]! / a[13]! + l.data[i]!);
          const at = body && r.apparent(body.direction),
            px = [0, 0] as [number, number];
          if (at) projectInto(px, { ...viewBasis(view), k, edge, width: size, height: size }, at);
          return {
            size,
            light,
            state: [...a],
            whites: w,
            rods: s.state.options.mesopic,
            disc: body ? { x: px[0], y: px[1], radius: body.angularRadius / pixelAngle } : undefined,
            altitude: at ? (Math.asin(at[2]) * 180) / Math.PI : 0,
          };
        };
        const { projectInto, viewBasis } = (await import(
          '/src/render/' + 'projection.ts'
        )) as typeof import('../src/render/projection.ts');
        const { view, options } = s.state;
        for (let i = 0; i < SETTLED; i++) r.render(s.sky, view, options, 1, 100, 1);
        const shot = await take(view);
        // One frame after a turn up: the body is seen near the lower edge.
        const other = { ...view, elevation: view.elevation + view.fov * 0.4 };
        r.render(s.sky, other, options, 1 / 60, 100, 1);
        const first = take(other);
        // The same view once more, with no time between: what a map that is a frame late would show only now.
        r.render(s.sky, other, options, 0, 100, 1);
        const again = (await r.readWhites()).gains,
          turned = await first;
        // One frame on a new target.
        r.render(s.sky, view, options, 1 / 60, 100, 0.75);
        const resized = await take(view);
        r.render(s.sky, view, options, 1 / 60, 100, 1);
        return { shot, turned, again, resized };
      },
      { c, SETTLED },
    );
  const judge = async (c: Case, { shot, turned, again, resized }: Awaited<ReturnType<typeof draw>>) => {
    const label = labelOf(c);
    const r = shot,
      s = r.state,
      { columns, rows: lines } = r.whites;
    if (!columns) {
      errors.push(`${label}: no map of the whites`);
      return;
    }
    const compare = (shot: Shot, ...instead: Shot['whites'][]) =>
      model.run('compare', shot, (PIXEL * N) / shot.size, instead);
    const [settled, { own: turn, instead }, { own: anew }] = await Promise.all([
      compare(shot),
      compare(turned, shot.whites),
      compare(resized),
    ]);
    const late = instead[0]!,
      { misses, face, onFace, adapted } = settled.own,
      { peak, memory } = settled;
    const typical = misses[Math.floor(0.99 * (misses.length - 1))]![0],
      [worst, wx, wy] = misses.at(-1)!;
    const seen = face.map(uv),
      range = (k: 0 | 1) => Math.max(...seen.map((v) => v[k])) - Math.min(...seen.map((v) => v[k]));
    const pattern = face.length ? Math.hypot(range(0), range(1)) : 0;
    const centre = (lines >> 1) * columns + (columns >> 1),
      f = (g: readonly number[]) => g.map((v) => v.toFixed(3)).join(' ');
    const [afterTurn, fx, fy] = turn.misses.at(-1)!,
      [afterResize] = anew.misses.at(-1)!;
    const behind = turned.whites.gains.reduce((a, g, i) => Math.max(a, Math.abs(g / again[i]! - 1)), 0);
    const lateBehind = shot.whites.gains.reduce((a, g, i) => Math.max(a, Math.abs(g / again[i]! - 1)), 0);
    // How far from the body the turned frame is worst, on the retina.
    const reach = turned.disc ? (Math.hypot(fx - turned.disc.x, fy - turned.disc.y) - turned.disc.radius) * PIXEL : 0;
    const row = {
      label,
      altitude: r.altitude,
      share: s[38],
      exposure: s[0],
      adapted: s[1],
      typical,
      worst,
      onFace,
      pattern,
      face: face.length,
      afterTurn,
      reach,
      behind,
      lateBehind,
      afterResize,
      turnedFace: turn.onFace,
      lastOnFace: late.onFace,
      resizedFace: anew.onFace,
      centre: [...r.whites.gains.subarray(4 * centre, 4 * centre + 3)],
      corner: [...r.whites.gains.subarray(0, 3)],
      memory: s.slice(35, 38),
      modelMemory: memory,
    };
    rows.push(row);
    console.log(
      `${label} alt ${r.altitude.toFixed(0)}° share ${s[38]!.toFixed(3)} peak ${peak.toPrecision(3)} adapted ${s[1]!.toPrecision(3)} cd/m² exposure ${s[0]!.toPrecision(3)} lunar ${s[31]!.toPrecision(3)}` +
        ` | gains centre ${f(row.centre)} (model ${f(settled.centre)}) corner ${f(row.corner)} (model ${f(settled.corner)}) memory ${f(row.memory)} (model ${f(memory)})` +
        ` | error 99 % ${typical.toFixed(4)} worst ${worst.toFixed(4)} at ${Math.hypot(wx - N / 2, wy - N / 2).toFixed(0)} px where it adapts to ${adapted.toPrecision(2)} cd/m² | face ${face.length} cells, error ${onFace.toFixed(4)}, pattern Δu′v′ ${pattern.toFixed(4)}` +
        ` | one frame after a turn ${afterTurn.toFixed(4)} at ${reach.toFixed(1)}° from the limb, to the next frame ${behind.toFixed(5)} (the last map ${lateBehind.toFixed(4)}), face ${turn.face.length} cells ${turn.onFace.toFixed(4)} (the last map ${late.onFace.toFixed(4)}), on a target of ${resized.size} px ${afterResize.toFixed(4)}, face ${anew.onFace.toFixed(4)}`,
    );
    if (c.body && !(r.altitude > 5)) errors.push(`${label}: the body is at ${r.altitude.toFixed(0)}°`);
    if (!(typical <= TYPICAL && worst <= WORST))
      errors.push(`${label}: gains off the model by ${typical.toFixed(4)} (99 %), ${worst.toFixed(4)} (worst)`);
    if (c.body && !face.length) errors.push(`${label}: no cell inside the lit face`);
    for (const [when, frame, seen, worstOfAll, limit] of [
      ['after a turn', turned, turn, afterTurn, FAR],
      ['on a new target', resized, anew, afterResize, WORST],
    ] as const) {
      const { columns, rows, cell } = frame.whites;
      if (columns !== Math.ceil(frame.size / cell) || rows !== columns)
        errors.push(`${label}: ${when}, a map of ${columns} × ${rows} cells of ${cell} for ${frame.size} px`);
      if (!(worstOfAll <= limit && seen.onFace <= FACE))
        errors.push(
          `${label}: the first frame ${when} has gains off the model by ${worstOfAll.toFixed(4)}, on the disc ${seen.onFace.toFixed(4)}`,
        );
      if (c.body && !seen.face.length) errors.push(`${label}: no cell inside the lit face ${when}`);
    }
    if (!(behind < 1e-3))
      errors.push(`${label}: the map of the first frame after a turn moves by ${behind.toFixed(4)} in the next one`);
    if (!(resized.size < N)) errors.push(`${label}: the target kept its size`);
    // The map of the frame before would fail on these, or the turn proves nothing.
    if (c.late && !(late.onFace > 2 * FACE))
      errors.push(`${label}: the last frame's map is off by ${late.onFace.toFixed(4)} only`);
    if (!(onFace <= FACE)) errors.push(`${label}: gains on the disc off the model by ${onFace.toFixed(4)}`);
    if (!(pattern <= PATTERN))
      errors.push(`${label}: the eye paints a pattern on the disc, Δu′v′ ${pattern.toFixed(4)}`);
  };
  // While one case is judged, the next is drawn.
  let judged = Promise.resolve();
  for (const c of shard(CASES)) {
    const shots = await draw(c);
    await page.screenshot({ path: `${out}/white-${labelOf(c).replace(/\W+/g, '-')}.png` });
    await judged;
    judged = judge(c, shots);
  }
  await judged;
} finally {
  await model.close();
  await browser.close();
  await server.close();
}
writeFileSync(`${out}/white.json`, JSON.stringify(rows));
assert.ok(rows.length);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
