// What the app renders, finds and shows, recorded from one build and compared with another on the same GPU: the
// check for a change of representation that must not change the sky (a refactor). Record before the change, compare
// after every step of it:
//   node --experimental-strip-types checks/invariants.mts --record
//   node --experimental-strip-types checks/invariants.mts
// After a deliberate, separately proven change of some scenes, replace only their frames. The rest keeps its record:
//   node --experimental-strip-types checks/invariants.mts --record=jupiter,noon
// Or compare with another checkout of the repository, which needs its own node_modules, in the same run on the same
// GPU. CI compares a branch with the place it left master in this way, on SwiftShader (.github/workflows/ci.yml):
//   node --experimental-strip-types checks/invariants.mts --base=../base [frames|catalogue]
// On SwiftShader what a commit shows is kept in .tmp/kept, which CI carries from run to run, and the base is read from
// there. It says nothing against a branch by itself: a difference counts once the base, observed anew here, shows it too.
// --keep observes this checkout for the branches that will leave master at it.
// A commit that changes the sky or the catalogue on purpose says so in a trailer with the names of what it changes: a
// frame, `frames` for all of them, or search, select, follow, pick. The check prints those changes and lets them pass:
//   Changes-sky: jupiter, noon
// Records are stored by scene.xyzv version in checks/out/invariants-v<N>/. The HDR storage scale is part of that contract.
//   frames      every scene of check:gpu, and the atlas layers wide and zoomed, with the scintillation clock frozen: the
//               scene, points and mask targets as 8 × 8-pixel block sums (XYZV) with their Y-weighted centroids and an
//               exact hash, the adaptation state, and the page as shown (display, labels, overlays, panels);
//   catalogue   the search rows of a set of queries, the info panel and relations of what Enter selects, a relation
//               followed, and what a tap on the tracked object picks.
// Points are blended in the order the GPU emits them, so their texels may differ in the last bits of a half float
// from run to run; everything else is expected bit for bit.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import type { Browser } from 'playwright-core';
import sharp from 'sharp';
import { benign, drawAgain, launchChrome, openSky, root, wakeNav } from './browser.mts';
import { used } from './kept.ts';
import { OBSERVABLES } from '../spec/semantics.ts';
import { SCENES } from './scenes.mts';
import { compareFrame, validateFrame, TARGETS, type Frame } from './frame-diff.ts';
import { Builds } from './measure.mts';
import { named } from './shard.ts';

const dir = `${root}checks/out/invariants-v${OBSERVABLES['scene.xyzv'].version}`;
const record = process.argv.includes('--record'),
  keep = process.argv.includes('--keep');
const base = process.argv.find((a) => a.startsWith('--base='))?.slice('--base='.length);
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
const asked = (part: 'frames' | 'catalogue') => !named.length || named.includes(part);
for (const name of named) if (!['frames', 'catalogue'].includes(name)) throw new Error(`unknown part "${name}"`);
if (named.length && !keep && base === undefined) throw new Error('a part is compared with --base= or kept with --keep');
for (const name of replace) if (!FRAMES[name]) throw new Error(`unknown frame "${name}" in --record=`);
if (base !== undefined) {
  if (record || keep || replace.length) throw new Error('--base= compares two builds and records neither');
  if (realpathSync(base) === realpathSync(root)) throw new Error(`--base=${base} is this checkout`);
  // Without its own packages Node would look for them in the folders above, which may be this checkout's.
  if (!existsSync(`${base}/node_modules`)) throw new Error(`--base=${base} has no node_modules: install them there`);
}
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

const PARTS: (keyof Catalogue)[] = ['search', 'select', 'follow', 'pick'];
interface Observed {
  adapter: string;
  frames: Record<string, Frame>;
  shots: Record<string, Buffer>;
  catalogue: Catalogue;
}

/** The time of the frames that are compared, ms: one phase of the scintillation. */
const INSTANT = 123_456;
interface Still {
  /** The time of every frame once it is set. */
  frozen?: number;
  /** Until nothing on the page moves by itself any more: what fades has faded. */
  still(): Promise<void>;
  /** After so many frames of the app, on a page that is still. */
  frames(count: number): Promise<void>;
  /** Until everything the app has asked of the GPU has come back to it. */
  answered(): Promise<void>;
  switchLayers(layers: readonly string[], on: boolean): void;
  stellune: {
    renderer: { device: GPUDevice; readapt(): void; backdrop: object };
    show(query: string): Promise<void>;
    state: { labels: boolean };
  };
}
/** What one build shows: the frames of `scenes` and the catalogue, or the part asked for. */
async function observe(browser: Browser, url: string, scenes = FRAMES): Promise<Observed> {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  // One instant of the frame clock for every frame once set: the scintillation phase and dt = 0 (no temporal drift).
  await page.addInitScript(() => {
    const w = window as unknown as Still,
      { requestAnimationFrame: ask, cancelAnimationFrame: cancel } = window,
      waiting = new Set<number>();
    let called = 0;
    const next = () => new Promise((done) => ask.call(window, done));
    window.requestAnimationFrame = (frame) => {
      const id = ask.call(window, (now) => {
        waiting.delete(id);
        frame(w.frozen ?? now);
        called++;
      });
      waiting.add(id);
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      waiting.delete(id);
      cancel.call(window, id);
    };
    w.still = async () => {
      const from = performance.now();
      // The app asks for its next frame, and whatever fades on its own (src/app/timeline/tape.ts) for one more.
      do {
        if (performance.now() - from > 60_000) throw new Error('The page does not come to rest');
        await next();
      } while (waiting.size > 1 || document.getAnimations().some((a) => a.playState === 'running'));
    };
    w.frames = async (count) => {
      for (const until = called + count; called < until;) await next();
    };
    w.switchLayers = (layers, on) => {
      for (const layer of layers) {
        const box = document.querySelector<HTMLInputElement>(`[data-layer="${layer}"]`)!;
        if (box.checked === on) continue;
        box.checked = on;
        box.dispatchEvent(new Event('change'));
      }
    };
    w.answered = async () => {
      const { device, backdrop } = w.stellune.renderer,
        { wanted, busy } = backdrop as { wanted?: boolean; busy?: boolean };
      if (typeof wanted !== 'boolean' || typeof busy !== 'boolean')
        throw new Error('src/render/backdrop.ts no longer says what it waits for');
      const from = performance.now(),
        waits = () => (backdrop as { wanted: boolean }).wanted || (backdrop as { busy: boolean }).busy;
      do {
        if (performance.now() - from > 60_000) throw new Error('The picture behind the names does not come');
        await w.frames(1);
        await device.queue.onSubmittedWorkDone();
        await next();
      } while (waits());
    };
  });

  const frames: Record<string, Frame> = {};
  const shots: Record<string, Buffer> = {};
  const catalogue: Catalogue = { search: {}, select: {}, follow: {}, pick: {} };
  await openSky(page, `${url}?${CATALOGUE_SCENE}&rate=0`, { draw: false });
  const adapter = await page.evaluate(async () => {
    const a = await navigator.gpu.requestAdapter();
    return a ? `${a.info.vendor} ${a.info.architecture} ${a.info.description}`.trim() : '';
  });
  const done = async (): Promise<Observed> => {
    await page.close();
    if (errors.length) throw new Error([...new Set(errors)].slice(0, 6).join('\n'));
    for (const [name, frame] of Object.entries(frames)) validateFrame(name, frame, blockCount);
    return { adapter, frames, shots, catalogue };
  };
  await page.evaluate((at) => ((window as unknown as Still).frozen = at), INSTANT);
  /** Another scene. None of its frames is drawn before it is asked for. */
  const show = (scene: string) =>
    page.evaluate((q) => {
      skipFrames(true);
      holdFrames(false);
      return (window as unknown as Still).stellune.show(q);
    }, `${scene}&rate=0`);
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
    page.evaluate(({ layers, on }) => (window as unknown as Still).switchLayers(layers, on), { layers: LAYERS, on });

  // ---------------------------------------------------------------- frames
  // The bar at the top leaves a few seconds after the sky opens (src/app/ui/presence.ts).
  if (asked('frames')) await page.waitForFunction(() => document.getElementById('panel')!.dataset.quiet !== undefined);
  for (const [index, [name, { scene, layers }]] of Object.entries(asked('frames') ? scenes : {}).entries()) {
    await setLayers(!!layers);
    await show(scene);
    // Catalogues and star tiles for the layers.
    await quiet();
    frames[name] = await page.evaluate(
      async ({ targets, block, instant, later, layers }) => {
        const w = window as unknown as Still;
        await w.still();
        // Now as show() draws it. The eye reads in a narrow field what is on screen, so it adapts to that once more.
        skipFrames(false);
        await w.frames(2);
        w.stellune.renderer.readapt();
        // The names go by the eye and by the picture behind them. Both are read twice a second: in one frame of its own
        // time. An answer still on its way would keep them from asking then.
        await w.answered();
        w.frozen = later;
        await w.frames(1);
        w.frozen = instant;
        await w.answered();
        // A name keeps the place it has found, also one found before that answer. Put them away and set them out afresh.
        const { state } = w.stellune,
          { labels } = state;
        w.switchLayers(layers, false);
        state.labels = false;
        await w.frames(2);
        w.switchLayers(layers, true);
        state.labels = labels;
        await w.frames(2);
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
        // This frame stays on screen for the readbacks and the screenshot.
        holdFrames(true);
        const r = w.stellune.renderer as unknown as R;
        const { width, height } = r.targets;
        const out: Record<string, Summary> = {};
        const [adaptation, ...pixels] = await Promise.all([
          r.readAdaptation(),
          ...targets.map((target) => r.readScene(0, 0, width, height, target)),
        ]);
        for (const [i, target] of targets.entries()) {
          const { data } = pixels[i]!;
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
        return { targets: out as Frame['targets'], adaptation: [...adaptation] };
      },
      {
        targets: TARGETS,
        block: BLOCK,
        instant: INSTANT,
        later: INSTANT + 1000 * (index + 1),
        layers: layers ? LAYERS : [],
      },
    );
    shots[name] = await page.screenshot();
    console.log(`${name}: ${TARGETS.map((t) => `${t} ${frames[name]!.targets[t].hash.slice(0, 10)}`).join(' · ')}`);
  }
  if (!asked('catalogue')) return done();
  await setLayers(false);

  // ---------------------------------------------------------------- catalogue
  await show(CATALOGUE_SCENE);
  // What can be seen, and so named and picked, goes by the eye. After that nothing here is read from a picture.
  await drawAgain(page);
  await page.evaluate(() => skipFrames(true));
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
        // All that the catalogue says: one paragraph, or two with the text between them.
        details: [...info.querySelectorAll(':scope > p:not(.text, .credit)')]
          .map((p) => p.textContent)
          .filter(Boolean)
          .join('\n')
          // The magnitude ended the first line before it went to the numbers.
          .replace(' · mag ', '\nmag '),
        relations: [...info.querySelectorAll('nav button')].map((b) => b.textContent ?? ''),
        // In degrees: the card says it in words, and has the number as a hint.
        readout: info.querySelector('small')!.title || (info.querySelector('small')!.textContent ?? ''),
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
    // The panel is completed as the star's sources, the numbers and the boundaries arrive, and with the next second.
    await quiet();
    await page
      .waitForFunction(
        () => {
          const info = document.getElementById('target')!;
          return info.hidden || info.querySelector('small')!.textContent;
        },
        null,
        { timeout: 5_000 },
      )
      .catch(() => {});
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
    // On a small screen the folded card has them further down.
    await page.locator('#target nav button').first().dispatchEvent('click');
    await quiet();
    catalogue.follow[query] = (await panel())?.title ?? null;
  }
  // A tap on the tracked object (kept at the centre of the view) picks it again.
  for (const query of ['Vega', 'Saturn', 'M31']) {
    await select(query);
    // The view turns to it within a second.
    await page.waitForTimeout(1200);
    await page.mouse.click(WIDTH / 2, HEIGHT / 2);
    await page.waitForTimeout(300);
    catalogue.pick[query] = (await panel())?.title ?? null;
  }
  await clear();
  return done();
}

type Failure = { of: string; what: string };
/** What `now` shows differently from `then`, and by which frame or part of the catalogue. */
async function compare(then: Observed, now: Observed): Promise<{ report: string[]; failures: Failure[] }> {
  const report: string[] = [],
    failures: Failure[] = [];
  const fail = (of: string, what: string) => failures.push({ of, what });
  for (const name of Object.keys(then.frames)) if (!now.frames[name]) fail(name, `${name}: missing current scene`);
  for (const [name, frame] of Object.entries(now.frames)) {
    const was = then.frames[name];
    if (!was) {
      fail(name, `${name}: not recorded`);
      continue;
    }
    const { notes, failures: changes } = compareFrame(name, frame, was, blockCount);
    for (const change of changes) fail(name, change);
    // The page: the display dithers with the frame count, by up to one code value.
    const [x, y] = await Promise.all([now.shots[name]!, then.shots[name]!].map((png) => sharp(png).raw().toBuffer()));
    if (x!.length !== y!.length) fail(name, `${name}: different page buffer sizes`);
    let max = 0,
      over = 0;
    for (let i = 0; i < x!.length; i++) {
      const d = Math.abs(x![i]! - y![i]!);
      max = Math.max(max, d);
      if (d > 2) over++;
    }
    notes.push(`page max Δ ${max}${over ? `, ${over} values > 2` : ''}`);
    if (over > 0) fail(name, `${name}: ${over} page values differ by more than 2 codes (max ${max})`);
    report.push(`${name.padEnd(12)} ${notes.join(' · ')}`);
  }
  for (const part of PARTS) {
    const a = now.catalogue[part],
      b = then.catalogue[part];
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const x = JSON.stringify(a[key]),
        y = JSON.stringify(b[key]);
      if (x !== y) fail(part, `${part} "${key}":\n    was ${y}\n    now ${x}`);
    }
  }
  if (asked('catalogue'))
    report.push(`catalogue: ${PARTS.map((part) => `${Object.keys(now.catalogue[part]).length} ${part}`).join(', ')}`);
  return { report, failures };
}

function write({ adapter, frames, shots, catalogue }: Observed, to = dir) {
  if (asked('frames')) writeFileSync(`${to}/frames.json`, JSON.stringify({ adapter, frames }));
  for (const [name, png] of Object.entries(shots)) writeFileSync(`${to}/${name}.png`, png);
  if (asked('catalogue')) writeFileSync(`${to}/catalogue.json`, JSON.stringify(catalogue, null, 1));
}

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
/** Where what a checkout shows is kept, by its commit, the browser and the code that observes; nowhere on a real GPU, whose
 *  driver has no version here, or with changes that are in no commit. */
function placeOf(checkout: string, browser: Browser): string | undefined {
  if (process.env.STELLUNE_GPU !== 'swiftshader' || git(checkout, 'status', '--porcelain', '-uno')) return;
  const key = createHash('sha256').update(
    [git(checkout, 'rev-parse', 'HEAD'), browser.version(), process.platform, process.arch, ...named].join(),
  );
  for (const file of ['invariants.mts', 'scenes.mts', 'browser.mts', 'kept.ts', 'measure.mts'])
    key.update(readFileSync(`${root}checks/${file}`));
  return `${root}.tmp/kept/sky-${key.digest('hex').slice(0, 24)}`;
}
function store(place: string | undefined, seen: Observed) {
  if (!place) return;
  // It is there whole or not at all.
  const part = `${place}.${process.pid}`;
  mkdirSync(part, { recursive: true });
  write(seen, part);
  writeFileSync(`${part}/adapter`, seen.adapter);
  if (!existsSync(place)) renameSync(part, place);
}
function stored(place: string | undefined): Observed | undefined {
  if (!place || !existsSync(place)) return;
  used(place);
  const json = (name: string) => JSON.parse(readFileSync(`${place}/${name}.json`, 'utf8')) as unknown;
  return {
    adapter: readFileSync(`${place}/adapter`, 'utf8'),
    frames: asked('frames') ? (json('frames') as Pick<Observed, 'frames'>).frames : {},
    shots: Object.fromEntries(
      readdirSync(place)
        .filter((file) => file.endsWith('.png'))
        .map((file) => [file.slice(0, -'.png'.length), readFileSync(`${place}/${file}`)]),
    ),
    catalogue: asked('catalogue') ? (json('catalogue') as Catalogue) : { search: {}, select: {}, follow: {}, pick: {} },
  };
}

/** The names after Changes-sky in the commits that this checkout has and the base does not. Any line that begins with it counts:
 *  git itself reads trailers in the last paragraph alone, and a blank line before the next one would hide them. */
function declared(base: string): Set<string> {
  const from = git(base, 'rev-parse', 'HEAD');
  console.log(`\nthe base is ${git(base, 'log', '-1', '--format=%h %s')}`);
  const names = [...git(root, 'log', '--format=%B', `${from}..HEAD`).matchAll(/^Changes-sky:(.*(?:\n[ \t]+.*)*)/gm)]
    .flatMap(([, names]) => names!.split(/[\s,]+/))
    .filter(Boolean)
    .flatMap((name) => (name === 'frames' ? Object.keys(FRAMES) : [name]));
  for (const name of names)
    if (!FRAMES[name] && !(PARTS as string[]).includes(name)) throw new Error(`Changes-sky: unknown name "${name}"`);
  return new Set(names);
}

const builds = new Builds();
const browser = await launchChrome();
try {
  if (base !== undefined) {
    const allowed = declared(base),
      place = placeOf(base, browser);
    const observeBase = async () => {
      const seen = await observe(browser, await builds.url(base));
      store(place, seen);
      return seen;
    };
    // A comparison that finds everything the same must be able to find a difference: the Sun a second later.
    const { scene } = FRAMES.noon!,
      later = scene.replace(':00Z', ':01Z');
    if (later === scene) throw new Error('the control moved no time');
    const observeThis = async () =>
      observe(browser, await builds.url(root), { ...FRAMES, 'a second later': { scene: later } });
    let then = stored(place);
    const kept = !!then;
    console.log(kept ? 'what it shows is kept from another run. This build:' : 'the base, then this build:');
    let now: Observed;
    if (then) now = await observeThis();
    // The catalogue mostly waits: for a file, for rows that stop changing.
    else if (!asked('frames')) [then, now] = await Promise.all([observeBase(), observeThis()]);
    else {
      then = await observeBase();
      now = await observeThis();
    }
    const control = now.frames['a second later'];
    delete now.frames['a second later'];
    const silent = (failures: Failure[]) => failures.filter((f) => !allowed.has(f.of));
    let { report, failures } = await compare(then, now);
    if (kept && (then.adapter !== now.adapter || silent(failures).length)) {
      console.log('\nthis is not what was kept, so the base is observed here too:');
      then = await observeBase();
      ({ report, failures } = await compare(then, now));
    }
    write(then);
    console.log('\n' + report.join('\n'));
    if (now.adapter !== then.adapter) throw new Error(`the base ran on ${then.adapter}, this build on ${now.adapter}`);
    const changed = new Set(failures.map((f) => f.of));
    for (const { of, what } of failures) if (allowed.has(of)) console.log(`declared: ${what}`);
    for (const name of allowed)
      if (!changed.has(name) && asked(FRAMES[name] ? 'frames' : 'catalogue'))
        console.log(`declared, but the same: ${name}`);
    for (const of of changed) if (now.shots[of]) writeFileSync(`${dir}/${of}-now.png`, now.shots[of]);
    if (silent(failures).length) {
      console.error(
        `\nchanged and not declared (see Changes-sky in this file):\n${silent(failures)
          .map((f) => f.what)
          .join('\n')}`,
      );
      process.exitCode = 1;
    } else console.log(allowed.size ? 'ok: no change but the declared ones' : 'ok: the same sky, the same catalogue');
    if (asked('frames')) {
      if (compareFrame('noon', control!, now.frames.noon!, blockCount).failures.length)
        console.log('ok: a second of the Sun shows');
      else {
        console.error('a second of the Sun does not show: this comparison cannot see a change');
        process.exitCode = 1;
      }
    }
  } else if (keep) {
    const place = placeOf(root, browser);
    if (!place) throw new Error('--keep is for a commit on SwiftShader, without changes on disk');
    if (stored(place)) console.log(`kept before: ${place}`);
    else {
      store(place, await observe(browser, await builds.url(root)));
      console.log(`kept in ${place}`);
    }
  } else {
    const now = await observe(browser, await builds.url(root));
    const { adapter, frames, shots } = now;
    if (process.argv.includes('--snapshot')) writeFileSync(`${dir}/current.json`, JSON.stringify({ adapter, frames }));
    if (record) {
      write(now);
      console.log(`\nrecorded ${Object.keys(frames).length} frames and the catalogue in ${dir} on ${adapter}`);
    } else {
      if (!existsSync(`${dir}/frames.json`))
        throw new Error(`no record in ${dir}: run with --record on the build to compare with`);
      const before = JSON.parse(readFileSync(`${dir}/frames.json`, 'utf8')) as Pick<Observed, 'adapter' | 'frames'>;
      if (before.adapter !== adapter)
        throw new Error(`recorded on ${before.adapter}, this GPU is ${adapter}: record again`);
      if (replace.length) {
        for (const name of replace) {
          before.frames[name] = frames[name]!;
          writeFileSync(`${dir}/${name}.png`, shots[name]!);
        }
        writeFileSync(`${dir}/frames.json`, JSON.stringify(before));
        console.log(`\nreplaced ${replace.join(', ')} in ${dir}. Comparing the rest.`);
      }
      const then: Observed = {
        ...before,
        shots: Object.fromEntries(Object.keys(before.frames).map((name) => [name, readFileSync(`${dir}/${name}.png`)])),
        catalogue: JSON.parse(readFileSync(`${dir}/catalogue.json`, 'utf8')) as Catalogue,
      };
      const { report, failures } = await compare(then, now);
      console.log(report.join('\n'));
      if (failures.length) {
        console.error('\n' + failures.map((f) => f.what).join('\n'));
        process.exitCode = 1;
      } else console.log('ok: the same sky, the same catalogue');
    }
  }
} finally {
  await browser.close();
  await builds.close();
}
