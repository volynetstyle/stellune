// Nobody may notice how skies, tables and landscapes are made: the frames that a reader sees while the time is thrown about,
// just after the page has opened, and while a place, its air or its ground changes. The app is the real one. Its clock, its
// timers and its GPU are played: a pass of the tables, the skies or the blocks of a landscape takes what its workgroups cost
// in SwiftShader, scaled to a device, an image what its texels do, and the rest of a frame a fixed time. No pixel is computed,
// and a run comes out the same on any machine. So it is no measure of a real GPU, whose own times are in spec/frame-cost.md.
//   node --experimental-strip-types checks/unseen.mts [--device=Adreno] [--base=../base]
// --base plays another checkout as well, and prints its frames above those of this one.
import { strict as assert } from 'node:assert';
import { benign, launchChrome, root } from './browser.mts';
import { Builds } from './measure.mts';

/** ms of SwiftShader for a workgroup, by the pipeline (an ARM runner, 2026-12-30). */
const COSTS: [string, number][] = [
  ['sky slices', 0.7],
  ['first order of scattering', 0.361],
  ['next order of scattering', 0.244],
  ['scattering density', 0.043],
  ['bc7-rgba-unorm-srgb', 0.133],
];
/** ms of SwiftShader for a megabyte of an image that is copied to the GPU, with the mip made of it. */
const COPY = 6.4;
/** The same for a megabyte of numbers that are written as they are. */
const WRITE = 1.1;
interface Device {
  /** The rest of a frame, ms. */
  frame: number;
  /** ms for a ms of SwiftShader. */
  scale: number;
  /** The longest that the reader may wait for other air or another landscape, ms. */
  wait: number;
}
/** The tables of a place took 145 ms on an Iris Xe and at least 2.3 s on an Adreno 610, by its report of 2026-12-27, and take
 *  1.13 times as long since. What stands between them is a guess, and so are the frames. */
const DEVICES: Record<string, Device> = {
  'Iris Xe': { frame: 3, scale: 0.0158, wait: 800 },
  'a phone': { frame: 6, scale: 0.06, wait: 5000 },
  'Adreno 610': { frame: 14, scale: 0.232, wait: 12_000 },
};
const REFRESH = 1000 / 60;
/** So much later than the GPU is done the page hears of it, ms: Chrome asks its GPU every 1 or 2 ms, and passes it on. */
const HEARD = 2;

/** A frame: when it was begun and when the GPU had finished it, and the GPU's time for it and for what it was given after it. */
interface Frame {
  at: number;
  done: number;
  own: number;
  more: number;
}
interface Outcome {
  frames: Frame[];
  /** From the first work on the tables of a place until its sky, or on a landscape until it is there, ms. */
  wait?: number;
}
interface Played {
  start(frame: number, scale: number): Promise<void>;
  /** Plays so many ms, and gives the frames of them. */
  run(ms: number, each?: (t: number) => void): Promise<Frame[]>;
  now(): number;
  /** The images copied to the GPU, or parts of them, and the maps written to it so far as to their second level. */
  copies: number;
  maps: number;
}
interface Scope {
  play: Played;
  /** The browser's own. */
  later: typeof setTimeout;
  stellune: {
    renderer: {
      skyMap: { forget(): void; table?: { whole: boolean } };
      atmosphere: { version: number };
      landscapeId: string;
      readonly pace?: (give: (units: number) => number) => Promise<void>;
      preparePlace(...given: unknown[]): Promise<unknown>;
    };
    state: {
      rate: number;
      utcMs: number;
      land: string;
      view: { azimuth: number };
      place: { site: object; atmosphere: { ozone: number } };
    };
  };
}

/** Runs in the page before its own scripts. */
function play([costs, copy, write, heard]: [[string, number][], number, number, number]) {
  const real = {
    now: performance.now.bind(performance),
    frame: requestAnimationFrame.bind(window),
    timeout: setTimeout.bind(window),
    interval: setInterval.bind(window),
    clear: clearTimeout.bind(window),
  };
  let on = false,
    now = 0,
    /** Until when the GPU is at work. */
    busy = 0,
    ids = 1e9,
    frameMs = 0,
    scale = 0;
  let callbacks: FrameRequestCallback[] = [];
  interface Event {
    at: number;
    run: () => void;
    every?: number;
  }
  const timers = new Map<number, Event>();
  let answers: Event[] = [];
  /** Of an encoder and its commands: the label, and ms of SwiftShader. */
  const costOf = new WeakMap<object, { label: string; ms: number }>(),
    encoders = new WeakMap<object, object>(),
    programs = new WeakMap<object, string>();
  /** The last frame, and that of this refresh. */
  let last: Frame | undefined, drawn: Frame | undefined;

  performance.now = () => (on ? now : real.now());
  window.requestAnimationFrame = (run) => (on ? callbacks.push(run) : real.frame(run));
  const timer = (run: TimerHandler, ms: number, given: unknown[], every?: number) => {
    timers.set(++ids, { at: now + ms, run: () => (run as (...a: unknown[]) => void)(...given), every });
    return ids;
  };
  window.setTimeout = ((run: TimerHandler, ms = 0, ...given: unknown[]) =>
    on ? timer(run, ms, given) : real.timeout(run, ms, ...given)) as typeof setTimeout;
  window.setInterval = ((run: TimerHandler, ms = 0, ...given: unknown[]) =>
    on ? timer(run, ms, given, ms) : real.interval(run, ms, ...given)) as typeof setInterval;
  window.clearTimeout = window.clearInterval = ((id?: number) => {
    if (id !== undefined && !timers.delete(id)) real.clear(id);
  }) as typeof clearTimeout;

  const { finish, beginComputePass } = GPUCommandEncoder.prototype,
    { setPipeline, dispatchWorkgroups } = GPUComputePassEncoder.prototype,
    { popErrorScope } = GPUDevice.prototype;
  GPUCommandEncoder.prototype.beginComputePass = function (d) {
    const pass = beginComputePass.call(this, d);
    encoders.set(pass, this);
    return pass;
  };
  GPUComputePassEncoder.prototype.setPipeline = function (p) {
    programs.set(this, p.label);
    setPipeline.call(this, p);
  };
  GPUComputePassEncoder.prototype.dispatchWorkgroups = function (x, y = 1, z = 1) {
    const encoder = encoders.get(this)!,
      [, ms] = costs.find(([label]) => label === programs.get(this)) ?? ['', 0];
    costOf.set(encoder, { label: '', ms: (costOf.get(encoder)?.ms ?? 0) + ms * x * y * z });
    dispatchWorkgroups.call(this, x, y, z);
  };
  GPUCommandEncoder.prototype.finish = function (d) {
    const commands = finish.call(this, d);
    costOf.set(commands, { label: this.label, ms: costOf.get(this)?.ms ?? 0 });
    return commands;
  };
  // Nothing reaches the real one.
  GPUQueue.prototype.submit = function (list) {
    if (!on) return;
    for (const commands of list) {
      const { label, ms } = costOf.get(commands)!,
        cost = ms * scale + (label === 'frame' ? frameMs : 0);
      busy = Math.max(busy, now) + cost;
      // What is given between two frames counts with the first of them.
      if (label === 'frame') last = drawn = { at: now, done: busy, own: cost, more: 0 };
      else if (last) last.more += cost;
    }
  };
  const { copyExternalImageToTexture, writeTexture } = GPUQueue.prototype;
  /** So many bytes come to the GPU between two frames. */
  const brought = (bytes: number, ms: number) => {
    const cost = (bytes / 2 ** 20) * ms * scale;
    busy = Math.max(busy, now) + cost;
    if (last) last.more += cost;
  };
  GPUQueue.prototype.writeTexture = function (destination, data, layout, size) {
    writeTexture.call(this, destination, data, layout, size);
    const { texture, mipLevel, origin } = destination,
      [, rows = 1] = size as number[];
    if (['milky way', 'moon albedo'].includes(texture.label) && mipLevel === 1 && !(origin as number[])[1])
      played.maps++;
    if (on) brought((layout.bytesPerRow ?? 0) * rows, write);
  };
  GPUQueue.prototype.copyExternalImageToTexture = function (source, destination, size) {
    if (!on) {
      copyExternalImageToTexture.call(this, source, destination, size);
      return;
    }
    const [width, height = 1] = size as number[];
    played.copies++;
    brought(4 * width! * height, copy);
  };
  GPUQueue.prototype.onSubmittedWorkDone = () =>
    new Promise((done) => {
      if (on) answers.push({ at: Math.max(busy, now) + heard, run: () => done(undefined) });
      else done(undefined);
    });
  GPUDevice.prototype.popErrorScope = function () {
    popErrorScope.call(this).catch(() => {});
    return Promise.resolve(null);
  };

  const { port1, port2 } = new MessageChannel();
  let settled = () => {};
  port1.onmessage = () => settled();
  /** All that follows from an answer, however many promises long. */
  const settle = () =>
    new Promise<void>((done) => {
      settled = done;
      port2.postMessage(0);
    });
  /** What comes first until then, of the answers and the timers. It is taken from them. */
  const next = (until: number) => {
    let first: Event | undefined, id: number | undefined;
    for (const answer of answers) if (answer.at <= until && !(first && first.at <= answer.at)) first = answer;
    for (const [k, t] of timers)
      if (t.at <= until && !(first && first.at <= t.at)) {
        first = t;
        id = k;
      }
    if (id === undefined) answers = answers.filter((a) => a !== first);
    else timers.delete(id);
    if (first && id !== undefined && first.every) timers.set(id, { ...first, at: first.at + first.every });
    return first;
  };
  /** Until the next refresh of the display, and its callbacks. */
  const refresh = async (ms: number) => {
    const until = now + ms;
    for (let event; (event = next(until)); await settle()) {
      now = Math.max(now, event.at);
      event.run();
    }
    now = until;
    drawn = undefined;
    const due = callbacks;
    callbacks = [];
    for (const run of due) run(now);
    const frame = drawn as Frame | undefined;
    await settle();
    return frame;
  };
  const played: Played = {
    async start(frame, s) {
      now = real.now();
      busy = now;
      on = true;
      frameMs = frame;
      scale = s;
      // The callback that the page had asked the browser for comes in the browser's own time.
      while (!callbacks.length) await new Promise((r) => real.timeout(r, 20));
    },
    now: () => now,
    copies: 0,
    maps: 0,
    async run(ms, each) {
      const frames: Frame[] = [],
        from = now;
      while (now - from < ms - 1e-6) {
        each?.(now - from);
        const frame = await refresh(1000 / 60);
        if (frame) frames.push(frame);
      }
      return frames;
    },
  };
  Object.assign(window, { play: played, later: real.timeout });
}

/** Runs in the page: what a reader does, on one device. */
async function scenarios([frame, scale]: [number, number]) {
  const { play, later, stellune } = window as unknown as Scope,
    { renderer, state } = stellune,
    { atmosphere, skyMap } = renderer,
    begin = state.utcMs,
    out: Record<string, Outcome> = {};
  globalThis.skiesAhead = true;
  await play.start(frame, scale);

  /** The page half a second after its first sky, which had only its own skies made. */
  const opened = async () => {
    state.rate = 86400;
    await play.run(100);
    state.rate = 0;
    state.utcMs = begin;
    skyMap.forget();
    await play.run(500);
  };
  const back = (t: number) => (state.rate = t < 1500 ? 86400 : -86400);

  // The first night brings the maps of the Milky Way and of the Moon. They are read in a worker, in its own time: here they
  // wait for their first turn until they are wanted.
  const { pace } = renderer;
  let asked = 0,
    come = () => {};
  const wanted = new Promise<void>((resolve) => (come = resolve));
  if (pace)
    Object.defineProperty(renderer, 'pace', {
      configurable: true,
      value: async (give: (units: number) => number) => {
        asked++;
        await wanted;
        return pace(give);
      },
    });
  state.utcMs = begin + 8 * 3_600_000;
  for (let i = 0; i < 2000 && Math.max(asked, play.maps) < 2; i++) {
    await play.run(1000 / 60);
    await new Promise((r) => later(r, 5));
  }
  if (Math.max(asked, play.maps) < 2) throw new Error('The maps have not come');
  await opened();
  come();
  out['a day a second as the maps come'] = { frames: await play.run(4000, back) };
  if (play.maps < 2) throw new Error('The maps are not on the GPU');
  delete (renderer as { pace?: unknown }).pace;

  await opened();
  // Ten hours to and fro, a second each way.
  const hand = (t: number) => (state.rate = 18_000 * Math.PI * Math.cos((Math.PI * t) / 1000));
  out['a hand on the time, just opened'] = { frames: await play.run(5000, hand) };
  await opened();
  out['a day a second and back, just opened'] = { frames: await play.run(4000, back) };

  /** From the first work on the tables until a second after the sky is that of the last air asked for. */
  const change = async (rate: number, ...asks: (() => void)[]) => {
    state.rate = 0;
    for (let i = 0; i < 600 && !skyMap.table?.whole; i++) await play.run(100);
    if (!skyMap.table?.whole) throw new Error('The skies of the place are not made');
    state.rate = rate;
    await play.run(1000);
    const frames: Frame[] = [],
      { version } = atmosphere,
      { preparePlace } = renderer;
    let begun: number | undefined, wait: number | undefined;
    renderer.preparePlace = function (...given) {
      begun = play.now();
      return preparePlace.apply(this, given);
    };
    for (const ask of asks) {
      // As a hand on a slider or in the list of places. The next comes while the tables are made.
      window.dispatchEvent(new Event('input'));
      ask();
      begun = undefined;
      for (let i = 0; i < 2000 && begun === undefined; i++) {
        await play.run(1000 / 60);
        // The physics of the place come from a worker, in its own time.
        await new Promise((r) => later(r, 5));
      }
      if (ask !== asks.at(-1)) frames.push(...(await play.run(100)));
    }
    while (begun !== undefined && wait === undefined && play.now() - begun < 30_000) {
      frames.push(...(await play.run(1000 / 60)));
      if (atmosphere.version !== version) wait = play.now() - begun;
    }
    renderer.preparePlace = preparePlace;
    if (wait === undefined) throw new Error('The place has not come');
    if (atmosphere.version !== version + 1) throw new Error('A place that is no longer asked for has come');
    frames.push(...(await play.run(1000)));
    return { frames, wait };
  };
  const { place } = state,
    air = () => (place.atmosphere = { ...place.atmosphere, ozone: place.atmosphere.ozone + 7 });
  out['other air, at rest'] = await change(0, air);
  out['a hand on the air, at rest'] = await change(0, air, air, air);
  out['another place, at rest'] = await change(0, () => (place.site = { latitude: 37, longitude: 20, height: 0 }));
  out['other air, an hour a second'] = await change(3600, air);
  out['other air, a day a second'] = await change(86400, air);

  /** From the first work on another landscape until a second after it is there. */
  const ground = async (id: string, turning: number) => {
    await play.run(1000);
    const frames: Frame[] = [],
      { copies } = play,
      { azimuth } = state.view,
      from = play.now(),
      turn = () => {
        state.view.azimuth = azimuth + turning * (play.now() - from);
        // As a finger on the sky: the frames of a motion.
        if (turning) document.getElementById('sky')!.dispatchEvent(new WheelEvent('wheel', { cancelable: true }));
      };
    state.land = id;
    for (let i = 0; i < 6000 && play.copies === copies; i++) {
      await play.run(1000 / 60, turn);
      // The image is read in a worker, in its own time.
      await new Promise((r) => later(r, 5));
    }
    const begun = play.now();
    while (renderer.landscapeId !== id && play.now() - begun < 60_000)
      frames.push(...(await play.run(1000 / 60, turn)));
    if (renderer.landscapeId !== id) throw new Error('The landscape has not come');
    const wait = play.now() - begun;
    frames.push(...(await play.run(1000, turn)));
    state.view.azimuth = azimuth;
    return { frames, wait };
  };
  state.rate = 0;
  out['another landscape, at rest'] = await ground('rogland', 0);
  out['another landscape, turning'] = await ground('autumnhill', 0.0003);
  return out;
}

const option = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const only = option('device') ?? '',
  base = option('base');
const at = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? NaN;
/** The middle, 95 %, 99 % and all of them. */
const spread = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return [0.5, 0.95, 0.99, 1].map((p) => at(sorted, p));
};
const text = (values: number[]) => values.map((v) => v.toFixed(1).padStart(6)).join('');
/** From one picture on the display to the next, ms: each is taken at the first refresh after it is done. */
const gaps = (frames: Frame[]) => {
  const shown = frames.map((f) => Math.ceil((f.done - frames[0]!.at) / REFRESH - 1e-6));
  return shown.slice(1).map((s, i) => (s - shown[i]!) * REFRESH);
};
const late = (frames: Frame[]) => frames.filter((f) => f.done - f.at > REFRESH).length;

const wrong: string[] = [];
const builds = new Builds(),
  // Nothing is computed, so nothing is taken from what the checks keep.
  browser = await launchChrome({ kept: false });
try {
  for (const [device, { frame, scale, wait: longest }] of Object.entries(DEVICES)) {
    if (!device.includes(only)) continue;
    console.log(`\n${device}: ${frame} ms a frame, ${Math.round(10_360 * scale)} ms the tables of a place`);
    console.log(
      `${' '.repeat(40)}GPU ms with a frame     | ms between pictures     | late, of  | wait, ms\n${' '.repeat(40)}${'   50 %  95 %  99 %  most |'.repeat(2)}`,
    );
    const lines: string[][] = [];
    for (const build of base === undefined ? [root] : [base, root]) {
      const context = await browser.newContext({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 1 }),
        page = await context.newPage(),
        errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
      });
      await page.addInitScript(play, [COSTS, COPY, WRITE, HEARD] as [[string, number][], number, number, number]);
      // The Sun sets and the full Moon rises, the hour with the most skies to make.
      const scene = 't=2026-08-28T15:00:00Z&rate=0&lat=45&lon=20&h=0&az=290&el=15&fov=70&presentation=adaptive';
      await page.goto(`${await builds.url(build)}?${scene}`);
      await page.waitForFunction(() => document.body.dataset.ready ?? document.body.dataset.error, null, {
        timeout: 120_000,
      });
      const all = await page.evaluate(scenarios, [frame, scale] as [number, number]);
      await context.close();
      assert.deepEqual(errors, []);
      for (const [i, [name, { frames, wait }]] of Object.entries(all).entries()) {
        const given = spread(frames.map((f) => f.own + f.more)),
          between = spread(gaps(frames)),
          tardy = late(frames);
        (lines[i] ??= []).push(
          `${(build === root ? name : `  before: ${name}`).padEnd(40)}${text(given)} |${text(between)} |${String(tardy).padStart(4)} ${String(frames.length).padStart(4)} |${wait === undefined ? '' : wait.toFixed(0).padStart(6)}`,
        );
        if (build !== root) continue;
        const where = `${device}, ${name}`;
        if (wait !== undefined && wait > longest) wrong.push(`${where}: it has come after ${wait.toFixed(0)} ms`);
        // A GPU that has the time for its frames is never late with one. One that has not gets little more to do.
        if (frame < 0.7 * REFRESH ? tardy : given[1]! > 3 * REFRESH)
          wrong.push(`${where}: ${tardy} frames of ${frames.length} are late, 95 % within ${given[1]!.toFixed(1)} ms`);
      }
    }
    for (const line of lines.flat()) console.log(line);
  }
} finally {
  await browser.close();
  await builds.close();
}
assert.deepEqual(wrong, []);
console.log('\nok: nobody sees how skies, tables and landscapes are made');
