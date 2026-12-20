// What the app renders, finds and shows, recorded from one build and compared with another on the same GPU: the
// check for a change of representation that must not change the sky (a refactor). Record before the change, compare
// after every step of it:
//   node --experimental-strip-types checks/invariants.mts --record
//   node --experimental-strip-types checks/invariants.mts
// After a deliberate, separately proven change of some scenes, replace only their frames. The rest keeps its record:
//   node --experimental-strip-types checks/invariants.mts --record=jupiter,noon
// Stored by scene.xyzv version in checks/out/invariants-v<N>/. The HDR storage scale is part of that contract.
//   frames      every scene of check:gpu, and the atlas layers wide and zoomed, with the scintillation clock frozen: the
//               scene, points and mask targets as 8 × 8-pixel block sums (XYZV) with their Y-weighted centroids and an
//               exact hash, the adaptation state, and the page as shown (display, labels, overlays, panels);
//   catalogue   the search rows of a set of queries, the info panel and relations of what Enter selects, a relation
//               followed, and what a tap on the tracked object picks.
// Points are blended in the order the GPU emits them, so their texels may differ in the last bits of a half float
// from run to run; everything else is expected bit for bit.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { benign, launchChrome, root, startServer, wakeNav } from './browser.mts';
import { OBSERVABLES } from '../spec/semantics.ts';
import { SCENES } from './scenes.mts';
import { compareFrame, validateFrame, TARGETS, type Frame } from './frame-diff.ts';

const dir = `${root}checks/out/invariants-v${OBSERVABLES['scene.xyzv'].version}`;
const record = process.argv.includes('--record');
const replace =
  process.argv
    .find((a) => a.startsWith('--record='))
    ?.slice('--record='.length)
    .split(',') ?? [];
mkdirSync(dir, { recursive: true });

const WIDTH = 640,
  HEIGHT = 360,
  BLOCK = 8;
const LAYERS = ['deep', 'hosts', 'lines', 'bounds', 'figures'];
const FRAMES: Record<string, { scene: string; layers?: boolean }> = {
  ...Object.fromEntries(Object.entries(SCENES).map(([name, scene]) => [name, { scene }])),
  'atlas-wide': { scene: 't=2026-08-12T21:30:00Z&az=180&el=25&fov=90', layers: true },
  'atlas-zoom': { scene: 't=2026-08-12T23:30:00Z&look=M31&fov=8', layers: true },
};
for (const name of replace) if (!FRAMES[name]) throw new Error(`unknown frame "${name}" in --record=`);
const CATALOGUE_SCENE = 't=2026-08-12T21:30:00Z&az=180&el=35&fov=100&labels=0';
const QUERIES = [
  'Sirius',
  'alpha Cen',
  'Rigil',
  'M31',
  'Andromeda',
  'NGC 7000',
  'HD 209458',
  'HIP 71683',
  'HR 7001',
  'TRAPPIST-1',
  'Jupiter',
  'Moon',
  'Orion',
  'Ori',
  'cen',
  'Pleiades',
  '51 Peg',
  'Mizar',
  'Gaia DR4 441695506175390848',
  '',
];
const SELECT = [
  'Sirius',
  'alpha Cen',
  'M31',
  'HD 209458',
  'TRAPPIST-1',
  'Jupiter',
  'Orion',
  'Mizar',
  'Vega',
  'Saturn',
  'Gaia DR4 441695506175390848',
];
/** Followed from the info panel: the first relation of each. */
const FOLLOW = ['alpha Cen', 'Mizar', 'M31'];

const blockCount = Math.ceil(WIDTH / BLOCK) * Math.ceil(HEIGHT / BLOCK);
type Summary = Frame['targets']['scene'];
interface Panel {
  title: string;
  details: string;
  relations: string[];
  readout: string;
}
interface Catalogue {
  search: Record<string, string[]>;
  select: Record<string, Panel | null>;
  follow: Record<string, string | null>;
  pick: Record<string, string | null>;
}

const { server, url } = await startServer(5191);
const browser = await launchChrome();
const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
});
// One instant of the frame clock for every frame once set: the scintillation phase and dt = 0 (no temporal drift).
await page.addInitScript(() => {
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => raf((t) => cb((window as unknown as { frozen?: number }).frozen ?? t));
});

const frames: Record<string, Frame> = {};
const shots: Record<string, Buffer> = {};
const catalogue: Catalogue = { search: {}, select: {}, follow: {}, pick: {} };
let adapter: string;
try {
  await page.goto(`${url}?${CATALOGUE_SCENE}&rate=0`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
    timeout: 300_000,
  });
  if (await page.evaluate(() => document.body.dataset.error))
    throw new Error(await page.evaluate(() => document.body.dataset.error));
  adapter = await page.evaluate(async () => {
    const a = await navigator.gpu.requestAdapter();
    return a ? `${a.info.vendor} ${a.info.architecture} ${a.info.description}`.trim() : '';
  });
  await page.evaluate(() => ((window as unknown as { frozen: number }).frozen = 123_456));
  const show = (scene: string) =>
    page.evaluate(
      (q) => (window as unknown as { stellune: { show(q: string): Promise<void> } }).stellune.show(q),
      `${scene}&rate=0`,
    );
  /** Until no request has started or ended for half a second: catalogues, star tiles and sources on demand. */
  const quiet = async () => {
    let last = -1,
      same = 0;
    for (let i = 0; i < 200 && same < 5; i++) {
      await page.waitForTimeout(100);
      const now = await page.evaluate(() => performance.getEntriesByType('resource').length);
      same = now === last ? same + 1 : 0;
      last = now;
    }
  };
  const setLayers = (on: boolean) =>
    page.evaluate(
      ({ layers, on }) => {
        for (const layer of layers) {
          const box = document.querySelector<HTMLInputElement>(`[data-layer="${layer}"]`)!;
          if (box.checked === on) continue;
          box.checked = on;
          box.dispatchEvent(new Event('change'));
        }
      },
      { layers: LAYERS, on },
    );

  // ---------------------------------------------------------------- frames
  // The bar at the top leaves a few seconds after the sky opens (src/app/presence.ts): not in the middle of a frame.
  await page.waitForFunction(() => {
    const panel = document.getElementById('panel')!;
    return panel.dataset.quiet !== undefined && !panel.getAnimations({ subtree: true }).length;
  });
  for (const [name, { scene, layers }] of Object.entries(FRAMES)) {
    await setLayers(!!layers);
    await show(scene);
    // Catalogues and star tiles for the layers, the adaptation readback for the labels' fade.
    await quiet();
    await page.waitForTimeout(500);
    frames[name] = await page.evaluate(
      async ({ targets, block }) => {
        type R = {
          readScene(
            x: number,
            y: number,
            w: number,
            h: number,
            t: string,
          ): Promise<{ width: number; height: number; data: Float32Array }>;
          readAdaptation(): Promise<Float32Array>;
          targets: { width: number; height: number };
        };
        const r = (window as unknown as { stellune: { renderer: R } }).stellune.renderer;
        const { width, height } = r.targets;
        const out: Record<string, Summary> = {};
        for (const target of targets) {
          const { data } = await r.readScene(0, 0, width, height, target);
          const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data as Float32Array<ArrayBuffer>));
          const bw = Math.ceil(width / block),
            bh = Math.ceil(height / block);
          const blocks = new Array(bw * bh * 4).fill(0),
            centroids = new Array(bw * bh * 2).fill(0);
          for (let y = 0; y < height; y++)
            for (let x = 0; x < width; x++) {
              const b = Math.floor(y / block) * bw + Math.floor(x / block),
                i = (y * width + x) * 4;
              for (let c = 0; c < 4; c++) blocks[b * 4 + c] += data[i + c]!;
              centroids[b * 2] += data[i + 1]! * (x + 0.5);
              centroids[b * 2 + 1] += data[i + 1]! * (y + 0.5);
            }
          for (let b = 0; b < bw * bh; b++) {
            const Y = blocks[b * 4 + 1];
            centroids[b * 2] = Y > 0 ? centroids[b * 2] / Y : 0;
            centroids[b * 2 + 1] = Y > 0 ? centroids[b * 2 + 1] / Y : 0;
          }
          out[target] = { hash: [...digest].map((v) => v.toString(16).padStart(2, '0')).join(''), blocks, centroids };
        }
        return { targets: out as Frame['targets'], adaptation: [...(await r.readAdaptation())] };
      },
      { targets: TARGETS, block: BLOCK },
    );
    shots[name] = await page.screenshot();
    console.log(`${name}: ${TARGETS.map((t) => `${t} ${frames[name]!.targets[t].hash.slice(0, 10)}`).join(' · ')}`);
  }
  await setLayers(false);

  // ---------------------------------------------------------------- catalogue
  await show(CATALOGUE_SCENE);
  const open = async () => {
    if (!(await page.evaluate(() => document.querySelector('dialog')!.open))) {
      await wakeNav(page);
      await page.click('#search');
    }
    await page.waitForFunction(() => document.querySelector('dialog')!.open);
  };
  const rows = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLButtonElement>('dialog .results > div > button')]
        .filter((b) => !b.hidden)
        .map((b) => b.innerText.replace(/\s+/g, ' ').trim()),
    );
  /** The rows once they stop changing (the catalogues load on the first focus). */
  const settled = async () => {
    let last = '',
      same = 0;
    for (let i = 0; i < 100 && same < 4; i++) {
      await page.waitForTimeout(100);
      const now = JSON.stringify(await rows());
      same = now === last ? same + 1 : 0;
      last = now;
    }
    return JSON.parse(last) as string[];
  };
  const panel = () =>
    page.evaluate(() => {
      const info = document.getElementById('target')!;
      if (info.hidden) return null;
      return {
        title: info.querySelector('h2')!.textContent ?? '',
        details: info.querySelector('p')?.textContent ?? '',
        relations: [...info.querySelectorAll('nav button')].map((b) => b.textContent ?? ''),
        readout: info.querySelector('small')!.textContent ?? '',
      };
    });
  const clear = () =>
    page.evaluate(() => {
      const info = document.getElementById('target')!;
      if (!info.hidden) info.querySelector('button')!.click();
    });
  const select = async (query: string) => {
    await clear();
    await open();
    await page.fill('dialog input', query);
    await settled();
    await page.press('dialog input', 'Enter');
    await page
      .waitForFunction(
        () => !document.querySelector('dialog')!.open || !document.getElementById('target')!.hidden,
        null,
        { timeout: 30_000 },
      )
      .catch(() => {});
    // The panel is completed as the star's sources, the numbers and the boundaries arrive.
    await quiet();
    return panel();
  };
  for (const query of QUERIES) {
    await open();
    await page.fill('dialog input', query);
    catalogue.search[query] = await settled();
  }
  await page.keyboard.press('Escape');
  for (const query of SELECT) catalogue.select[query] = await select(query);
  for (const query of FOLLOW) {
    const first = await select(query);
    if (!first?.relations.length) {
      catalogue.follow[query] = null;
      continue;
    }
    await page.click('#target nav button');
    await quiet();
    catalogue.follow[query] = (await panel())?.title ?? null;
  }
  // A tap on the tracked object (kept at the centre of the view) picks it again.
  for (const query of ['Vega', 'Saturn', 'M31']) {
    await select(query);
    await page.mouse.click(WIDTH / 2, HEIGHT / 2);
    await page.waitForTimeout(300);
    catalogue.pick[query] = (await panel())?.title ?? null;
  }
  await clear();
} finally {
  await browser.close();
  await server.close();
}
if (errors.length) {
  console.error([...new Set(errors)].slice(0, 6).join('\n'));
  process.exit(1);
}

for (const [name, frame] of Object.entries(frames)) validateFrame(name, frame, blockCount);
if (process.argv.includes('--snapshot')) writeFileSync(`${dir}/current.json`, JSON.stringify({ adapter, frames }));
if (record) {
  writeFileSync(`${dir}/frames.json`, JSON.stringify({ adapter, frames }));
  for (const [name, png] of Object.entries(shots)) writeFileSync(`${dir}/${name}.png`, png);
  writeFileSync(`${dir}/catalogue.json`, JSON.stringify(catalogue, null, 1));
  console.log(`\nrecorded ${Object.keys(frames).length} frames and the catalogue in ${dir} on ${adapter}`);
  process.exit(0);
}

// ---------------------------------------------------------------- compare
if (!existsSync(`${dir}/frames.json`)) {
  console.error(`no record in ${dir}: run with --record on the build to compare with`);
  process.exit(1);
}
const failures: string[] = [];
const before = JSON.parse(readFileSync(`${dir}/frames.json`, 'utf8')) as {
  adapter: string;
  frames: Record<string, Frame>;
};
if (before.adapter !== adapter) failures.push(`recorded on ${before.adapter}, this GPU is ${adapter}: record again`);
if (replace.length) {
  if (failures.length) throw new Error(failures[0]);
  for (const name of replace) {
    before.frames[name] = frames[name]!;
    writeFileSync(`${dir}/${name}.png`, shots[name]!);
  }
  writeFileSync(`${dir}/frames.json`, JSON.stringify(before));
  console.log(`\nreplaced ${replace.join(', ')} in ${dir}. Comparing the rest.`);
}
const report: string[] = [];
for (const name of Object.keys(before.frames)) if (!frames[name]) failures.push(`${name}: missing current scene`);
for (const [name, now] of Object.entries(frames)) {
  const then = before.frames[name];
  if (!then) {
    failures.push(`${name}: not recorded`);
    continue;
  }
  const { notes, failures: changes } = compareFrame(name, now, then, blockCount);
  failures.push(...changes);
  // The page: the display dithers with the frame count, by up to one code value.
  const [x, y] = await Promise.all(
    [shots[name]!, readFileSync(`${dir}/${name}.png`)].map((png) => sharp(png).raw().toBuffer()),
  );
  if (x!.length !== y!.length) failures.push(`${name}: different page buffer sizes`);
  let max = 0,
    over = 0;
  for (let i = 0; i < x!.length; i++) {
    const d = Math.abs(x![i]! - y![i]!);
    max = Math.max(max, d);
    if (d > 2) over++;
  }
  notes.push(`page max Δ ${max}${over ? `, ${over} values > 2` : ''}`);
  if (over > 0) failures.push(`${name}: ${over} page values differ by more than 2 codes (max ${max})`);
  report.push(`${name.padEnd(12)} ${notes.join(' · ')}`);
}
console.log(report.join('\n'));

const was = JSON.parse(readFileSync(`${dir}/catalogue.json`, 'utf8')) as Catalogue;
const section = <T,>(label: string, a: Record<string, T>, b: Record<string, T>) => {
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = JSON.stringify(a[key]),
      y = JSON.stringify(b[key]);
    if (x !== y) failures.push(`${label} "${key}":\n    was ${y}\n    now ${x}`);
  }
};
section('search', catalogue.search, was.search);
section('select', catalogue.select, was.select);
section('follow', catalogue.follow, was.follow);
section('pick', catalogue.pick, was.pick);
console.log(
  `catalogue: ${Object.keys(catalogue.search).length} searches, ${Object.keys(catalogue.select).length} panels, ${Object.keys(catalogue.follow).length} relations, ${Object.keys(catalogue.pick).length} taps`,
);

if (failures.length) {
  console.error('\n' + failures.join('\n'));
  process.exit(1);
}
console.log('ok: the same sky, the same catalogue');
