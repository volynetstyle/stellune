// Relations that hold whatever the right picture is (metamorphic tests): no reference values, one page against itself.
//   turn       a whole turn in azimuth, either way, is no turn;
//   display    what belongs to the eye or the screen (the mesopic and chromatic eye, glare, the gamut) changes the
//              image shown and not the light: the scene, points and mask targets stay;
//   still      with the time stopped, frames go by and the sky stays, with the eye's state;
//   return     a sky does not remember the skies before it: after another time, other fields, another size of the window
//              and an hour a second, the same request gives the same frame.
// The flux of a source across fields of view and grids is in check:stars and check:scale; a sky that does not depend on
// which textures have come, in check:assets and check:hidden; a place left and come back to, in check:faults.
// Every relation is checked by a day, a moonless night and a dusk with the Moon. Controls, in each of them: a hundredth
// of a turn must show in every target, and every display switch must change the picture.
//   node --experimental-strip-types checks/relations.mts [--shard=1/2]
import sharp from 'sharp';
import type { Sky } from '../src/astro/sky.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { View } from '../src/render/projection.ts';
import type { Options } from '../src/render/state.ts';
import { benign, launchChrome, openSky, startServer } from './browser.mts';
import { SCENES } from './scenes.mts';
import { shard } from './shard.ts';

const TARGETS = ['scene', 'points', 'mask'] as const;
type Target = (typeof TARGETS)[number];
const SWITCHES = ['mesopic', 'chromatic', 'glare'] as const;
/** Steps of a half float between two texels that count as the same: sprites blend in any order (check:invalidation).
 *  Near zero the steps are coarse, and where they are allowed a texel counts from 10⁻⁵ of the brightest (check:hidden). */
const STEPS: Record<Target, number> = { scene: 0, points: 8, mask: 0 },
  FAINT = 1e-5;

interface Kept {
  targets: Record<Target, Float32Array>;
  adaptation: Float32Array;
  utcMs: number;
}
interface Scope {
  frozen?: number;
  kept: Kept;
  stellune: {
    renderer: RenderState & Inspected;
    readonly sky: Sky;
    state: { view: View; options: Options; rate: number };
    show(query: string): Promise<void>;
  };
}
interface Difference {
  /** Texels further apart than STEPS, and the largest distance in shares of the brightest texel. */
  texels: Record<Target, number>;
  worst: Record<Target, number>;
  adaptation: number;
  seconds: number;
}

/** The scenes of this run. The second of two shards has the moonless night, whose frames take the most time. */
const names = shard(['noon', 'moonless', 'evening']);
/** What changes nothing that can be seen: no light of a moonless night is bright enough for a glare around it. */
const UNSEEN: Record<string, string[]> = { moonless: ['glare'] };

const { server, url } = await startServer(5212);
const browser = await launchChrome();
const failures: string[] = [];
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  // One instant of the frame clock while `frozen` is set: the scintillation holds still.
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => raf((t) => cb((window as unknown as Scope).frozen ?? t));
  });
  await openSky(page, `${url}?${SCENES[names[0]!]}&rate=0&labels=0`);

  const freeze = (on: boolean) =>
    page.evaluate((on) => {
      const w = window as unknown as Scope;
      if (on) w.frozen = 1e7;
      else delete w.frozen;
    }, on);
  const frames = (n: number) =>
    page.evaluate(async (n) => {
      holdFrames(false);
      for (let i = 0; i < n; i++) await new Promise((done) => requestAnimationFrame(done));
      await (window as unknown as Scope).stellune.renderer.device.queue.onSubmittedWorkDone();
    }, n);
  const show = (scene: string) =>
    page.evaluate((q) => {
      holdFrames(false);
      return (window as unknown as Scope).stellune.show(q);
    }, `${scene}&rate=0&labels=0`);
  /** Keeps the frame on screen as what the next ones are compared with, or compares it with the kept one. */
  const look = (keep: boolean) =>
    page.evaluate(
      async ({ keep, names, steps, faint }) => {
        // The frame on screen stays until the next one is asked for.
        holdFrames(true);
        const w = window as unknown as Scope,
          { renderer, sky } = w.stellune,
          { width, height } = renderer.targets!;
        const targets = {} as Kept['targets'];
        const [adaptation] = await Promise.all([
          renderer.readAdaptation(),
          ...names.map(async (name) => (targets[name] = (await renderer.readScene(0, 0, width, height, name)).data)),
        ]);
        const now: Kept = { targets, adaptation, utcMs: sky.instant.utcMs };
        if (keep) w.kept = now;
        const then = w.kept,
          difference: Difference = {
            texels: { scene: 0, points: 0, mask: 0 },
            worst: { scene: 0, points: 0, mask: 0 },
            adaptation: 0,
            seconds: Math.abs(now.utcMs - then.utcMs) / 1000,
          };
        for (const name of names) {
          const a = now.targets[name],
            b = then.targets[name];
          if (a.length !== b.length) throw new Error(`${name}: ${a.length} values against ${b.length}`);
          let peak = 0,
            worst = 0;
          for (const v of b) peak = Math.max(peak, Math.abs(v));
          const least = steps[name] ? faint * peak : 0;
          for (let i = 0; i < a.length; i++) {
            const d = Math.abs(a[i]! - b[i]!);
            // A NaN is no sky, and equal to nothing.
            if (d <= Math.max(least, steps[name] * 2 ** -10 * Math.max(Math.abs(a[i]!), Math.abs(b[i]!)))) continue;
            difference.texels[name]++;
            worst = Math.max(worst, d);
          }
          difference.worst[name] = worst / (peak || 1);
        }
        for (let i = 0; i < now.adaptation.length; i++) {
          const x = now.adaptation[i]!,
            y = then.adaptation[i]!;
          if (x !== y) difference.adaptation = Math.max(difference.adaptation, Math.abs(x - y) / (Math.abs(y) || 1));
        }
        return difference;
      },
      { keep, names: TARGETS, steps: STEPS, faint: FAINT },
    );
  const shot = async () =>
    sharp(await page.screenshot())
      .raw()
      .toBuffer();
  /** Values of the page further apart than its dither. */
  const changed = (a: Buffer, b: Buffer) => a.reduce((n, v, i) => n + (Math.abs(v - b[i]!) > 2 ? 1 : 0), 0);

  const holds = async (what: string, { eye = false }: { eye?: boolean } = {}) => {
    const d = await look(false);
    const off = TARGETS.filter((t) => d.texels[t] > 0);
    const notes = off.map((t) => `${t}: ${d.texels[t]} values, worst ${d.worst[t].toExponential(1)} of the peak`);
    if (d.seconds) notes.push(`the sky is ${d.seconds} s off`);
    if (eye && d.adaptation > 1e-3) notes.push(`the eye's state is off by ${d.adaptation.toExponential(1)}`);
    console.log(`  ${what.padEnd(28)} ${notes.length ? notes.join(' · ') : 'the same'}`);
    for (const note of notes) failures.push(`${what}: ${note}`);
  };
  const set = (options: Partial<Options>) =>
    page.evaluate((options) => {
      const { state } = (window as unknown as Scope).stellune;
      state.options = { ...state.options, ...options };
    }, options);
  const turn = (by: number) =>
    page.evaluate((by) => {
      const { state } = (window as unknown as Scope).stellune;
      state.view = { ...state.view, azimuth: state.view.azimuth + by };
    }, by);
  const cdp = await page.context().newCDPSession(page);
  const gamut = async (value: 'p3' | 'srgb') => {
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'color-gamut', value }] });
    await frames(3); // the page hears of it with a frame
    return page.evaluate(
      () =>
        (document.getElementById('sky') as HTMLCanvasElement).getContext('webgpu')!.getConfiguration?.()?.colorSpace,
    );
  };

  for (const name of names) {
    console.log(name);
    const acted = new Set<string>();
    const here = (what: string) => `${name}, ${what}`;
    await gamut('srgb');
    await freeze(true);
    await show(SCENES[name]!);
    await look(true);
    const before = await shot();

    for (const way of [1, -1]) {
      await turn(way * 2 * Math.PI);
      await frames(3);
      await holds(here(way > 0 ? 'a turn' : 'a turn back'), { eye: true });
    }
    await turn(0.02 * Math.PI);
    await frames(3);
    const control = await look(false);
    // By day no star shows, and the Moon is not in every view: what is dark stays dark.
    const blind = TARGETS.filter((t) => !control.texels[t]);
    console.log(`  control, 3.6° aside          shows in ${TARGETS.filter((t) => control.texels[t]).join(', ')}`);
    if (blind.includes('scene')) failures.push(`${name}: the control does not show in the scene`);
    for (const t of TARGETS) if (control.texels[t]) acted.add(t);
    await show(SCENES[name]!);

    for (const key of SWITCHES) {
      const was = await page.evaluate((key) => (window as unknown as Scope).stellune.state.options[key], key);
      await set({ [key]: !was });
      await frames(3);
      await holds(here(`${key} ${was ? 'off' : 'on'}`));
      if (changed(await shot(), before)) acted.add(key);
      await set({ [key]: was });
    }
    const space = await gamut('p3');
    await holds(here(`a ${space} canvas`), { eye: true });
    if (space === 'display-p3') acted.add('gamut');
    await gamut('srgb');

    await freeze(false);
    await frames(60);
    await freeze(true);
    await frames(3);
    await holds(here('60 frames, no time'), { eye: true });

    // Away: another sky, a narrow field, another window, and time that runs.
    await show(SCENES[name === 'moonless' ? 'sunset' : 'moonless']!);
    await show(SCENES.jupiter!);
    await page.setViewportSize({ width: 800, height: 600 });
    await show(SCENES.ground!);
    await page.evaluate(() => ((window as unknown as Scope).stellune.state.rate = 3600));
    await freeze(false);
    await frames(20);
    await freeze(true);
    await page.setViewportSize({ width: 640, height: 360 });
    await show(SCENES[name]!);
    await holds(here('there and back'), { eye: true });
    for (const what of [...TARGETS, ...SWITCHES])
      if (!acted.has(what) && !UNSEEN[name]?.includes(what))
        failures.push(`nothing in ${name} ever changed "${what}": its relations say nothing`);
    if (!acted.has('gamut')) console.log('  this Chrome gives no display-p3 canvas: the gamut was not checked');
  }
  if (errors.length) failures.push(...new Set(errors));
} finally {
  await browser.close();
  await server.close();
}
if (failures.length) {
  console.error('\n' + failures.join('\n'));
  process.exit(1);
}
console.log('ok: the relations hold');
