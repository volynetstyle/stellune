// What the app renders, finds and shows, recorded from one build and compared with another on the same GPU: the
// check for a change of representation that must not change the sky (a refactor). Record before the change, compare
// after every step of it:
//   node --experimental-strip-types checks/invariants.mts --record
//   node --experimental-strip-types checks/invariants.mts
// After a deliberate, separately proven change of some scenes, replace only their frames. The rest keeps its record:
//   node --experimental-strip-types checks/invariants.mts --record=jupiter,noon
// Or compare with another checkout of the repository, which needs its own node_modules, in the same run on the same
// GPU. CI compares a branch with the place it left master in this way, on SwiftShader (.github/workflows/ci.yml):
//   node --experimental-strip-types checks/invariants.mts --base=../base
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
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import type { Browser } from 'playwright-core';
import sharp from 'sharp';
import { benign, launchChrome, root, wakeNav } from './browser.mts';
import { OBSERVABLES } from '../spec/semantics.ts';
import { SCENES } from './scenes.mts';
import { compareFrame, validateFrame, TARGETS, type Frame } from './frame-diff.ts';
import { Builds } from './measure.mts';

const dir = `${root}checks/out/invariants-v${OBSERVABLES['scene.xyzv'].version}`;
const record = process.argv.includes('--record');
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
for (const name of replace) if (!FRAMES[name]) throw new Error(`unknown frame "${name}" in --record=`);
if (base !== undefined) {
  if (record || replace.length) throw new Error('--base= compares two builds and records neither');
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

/** What one build shows: the frames of `scenes` and, with `browse`, the catalogue. */
async function observe(browser: Browser, url: string, scenes = FRAMES, browse = true): Promise<Observed> {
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
  await page.goto(`${url}?${CATALOGUE_SCENE}&rate=0`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
    timeout: 300_000,
  });
  if (await page.evaluate(() => document.body.dataset.error))
    throw new Error(await page.evaluate(() => document.body.dataset.error));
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
  for (const [name, { scene, layers }] of Object.entries(scenes)) {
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
  if (!browse) return done();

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
  report.push(`catalogue: ${PARTS.map((part) => `${Object.keys(now.catalogue[part]).length} ${part}`).join(', ')}`);
  return { report, failures };
}

function write(seen: Observed) {
  writeFileSync(`${dir}/frames.json`, JSON.stringify({ adapter: seen.adapter, frames: seen.frames }));
  for (const [name, png] of Object.entries(seen.shots)) writeFileSync(`${dir}/${name}.png`, png);
  writeFileSync(`${dir}/catalogue.json`, JSON.stringify(seen.catalogue, null, 1));
}

/** The names in the Changes-sky trailers of the commits that this checkout has and the base does not. */
function declared(base: string): Set<string> {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const from = git(base, 'rev-parse', 'HEAD');
  console.log(`\nthe base is ${git(base, 'log', '-1', '--format=%h %s')}`);
  const names = git(root, 'log', '--format=%(trailers:key=Changes-sky,valueonly)', `${from}..HEAD`)
    .split(/[\s,]+/)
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
    const allowed = declared(base);
    const then = await observe(browser, await builds.url(base));
    write(then);
    console.log('\nthis build:');
    const url = await builds.url(root);
    const now = await observe(browser, url);
    const { report, failures } = await compare(then, now);
    console.log('\n' + report.join('\n'));
    if (now.adapter !== then.adapter) throw new Error(`the base ran on ${then.adapter}, this build on ${now.adapter}`);
    const changed = new Set(failures.map((f) => f.of));
    for (const { of, what } of failures) if (allowed.has(of)) console.log(`declared: ${what}`);
    for (const name of allowed) if (!changed.has(name)) console.log(`declared, but the same: ${name}`);
    const silent = failures.filter((f) => !allowed.has(f.of));
    for (const of of new Set(failures.map((f) => f.of)))
      if (now.shots[of]) writeFileSync(`${dir}/${of}-now.png`, now.shots[of]);
    if (silent.length) {
      console.error(
        `\nchanged and not declared (see Changes-sky in this file):\n${silent.map((f) => f.what).join('\n')}`,
      );
      process.exitCode = 1;
    } else console.log(allowed.size ? 'ok: no change but the declared ones' : 'ok: the same sky, the same catalogue');
    // A comparison that finds everything the same must be able to find a difference: the Sun a second later.
    console.log('\ncontrol, a second later:');
    const { scene } = FRAMES.noon!,
      later = scene.replace(':00Z', ':01Z');
    if (later === scene) throw new Error('the control moved no time');
    const control = await observe(browser, url, { noon: { scene: later } }, false);
    if (compareFrame('noon', control.frames.noon!, now.frames.noon!, blockCount).failures.length)
      console.log('ok: it shows');
    else {
      console.error('a second of the Sun does not show: this comparison cannot see a change');
      process.exitCode = 1;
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
