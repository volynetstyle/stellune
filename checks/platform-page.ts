// What runs in the page of platform.mts: around the app's own page (`hook`, before its scripts) and the page that opens
// it in a frame, scene by scene (`host`). `glance` is the same for a phone in a cloud. All are sent as text, so they use
// nothing from outside of themselves.

/** In the frame, which is of the same size everywhere: the pictures can be compared. */
export const SCENES = [
  ['night', 't=2026-08-12T21:30:00Z&az=180&el=30&fov=70'],
  ['day', 't=2026-06-21T09:30:00Z&az=180&el=25&fov=80'],
  ['moon', 't=2026-08-28T22:00:00Z&look=moon&fov=1.2'],
] as const;
/** Of the picture that is compared. */
export const GRID = [32, 18] as const;

export interface Adapter {
  vendor: string;
  architecture: string;
  device: string;
  description: string;
  fallback: boolean;
  features: string[];
  limits: Record<string, number>;
}
export interface Seen {
  scene: string;
  /** `ready`, `said`: the app says why it draws nothing; `late`: neither in time. */
  state: 'ready' | 'said' | 'late';
  message?: string;
  after: number;
  frames: number;
  agent: string;
  screen: string;
  /** Null: there is none; absent: the browser has no WebGPU. */
  adapter?: Adapter | null;
  /** Without one: what the browser offers to an app that can do with less (WebGPU's compatibility mode). */
  less?: Adapter | null;
  lost?: string;
  errors: string[];
  /** Mean colours of the cells of GRID, 0 to 255, row by row. */
  picture?: number[];
  shot?: string;
}
interface Said {
  errors: string[];
  adapter?: Adapter | null;
  less?: Adapter | null;
  lost?: string;
  frames: number;
  shots: number;
  canvas?: HTMLCanvasElement;
}

export function hook() {
  const said: Said = { errors: [], frames: 0, shots: 0 };
  (window as unknown as { said: Said }).said = said;
  const note = (text: unknown) => {
    if (said.errors.length < 12) said.errors.push(String(text).slice(0, 1500));
  };
  const { error } = console;
  console.error = (...given: unknown[]) => {
    note(given.join(' '));
    error.apply(console, given);
  };
  addEventListener('error', (e) => note(e.message));
  addEventListener('unhandledrejection', (e) => note(e.reason));
  if (!('gpu' in navigator) || typeof GPUAdapter === 'undefined') return;
  said.adapter = null;
  const describe = (adapter: GPUAdapter): Adapter => {
    const { info } = adapter,
      limits: Record<string, number> = {};
    for (const name in adapter.limits) {
      const value = (adapter.limits as unknown as Record<string, unknown>)[name];
      if (typeof value === 'number') limits[name] = value;
    }
    return {
      vendor: info.vendor,
      architecture: info.architecture,
      device: info.device,
      description: info.description,
      fallback: info.isFallbackAdapter,
      features: [...adapter.features].sort(),
      limits,
    };
  };
  const ask = GPU.prototype.requestAdapter;
  GPU.prototype.requestAdapter = async function (options) {
    const adapter = await ask.call(this, options);
    if (adapter) said.adapter = describe(adapter);
    else {
      const less = await ask.call(this, { ...options, featureLevel: 'compatibility' });
      said.less = less && describe(less);
    }
    return adapter;
  };
  const open = GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice = async function (d) {
    const device = await open.call(this, d);
    void device.lost.then((info) => (said.lost = `${info.reason}: ${info.message}`));
    return device;
  };
  // A picture can be taken only in the frame that draws it: right after the callback that asked for the canvas.
  const own = GPUCanvasContext.prototype.getCurrentTexture;
  let last = -Infinity;
  GPUCanvasContext.prototype.getCurrentTexture = function () {
    said.frames++;
    if (document.body.dataset.ready && performance.now() - last > 400) {
      last = performance.now();
      const { canvas } = this;
      queueMicrotask(() => {
        said.canvas ??= Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
        said.canvas.getContext('2d', { willReadFrequently: true })!.drawImage(canvas, 0, 0, 640, 360);
        said.shots++;
      });
    }
    return own.call(this);
  };
}

/** Opens the scenes one after another and gives what was seen of each. `late` is the hook for a page that the server
 *  has not put it into: what the app said before it came is lost, but not that it has stopped. */
async function walk(
  scenes: readonly (readonly [string, string])[],
  [columns, rows]: typeof GRID,
  root: string,
  send: (seen: Seen) => unknown,
  late?: () => void,
) {
  const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
  for (const [scene, query] of scenes) {
    const from = performance.now(),
      frame = document.createElement('iframe');
    frame.style.cssText = 'width:640px;height:360px;border:0;display:block';
    frame.src = `${root}sky/?${query}&rate=0&labels=0&land=field&terrain=0&presentation=native`;
    document.body.replaceChildren(frame);
    let state: Seen['state'] = 'late',
      ready = 0,
      after = 0;
    while (performance.now() - from < (late ? 60_000 : 200_000)) {
      await pause(250);
      const page = frame.contentWindow as unknown as (Window & { said?: Said }) | null,
        data = frame.contentDocument?.body?.dataset;
      if (late && page && !page.said && page.location.pathname.endsWith('/sky/'))
        (page as unknown as { eval(code: string): void }).eval(`(${late.toString()})()`);
      if (!page?.said || !data) continue;
      if (data.error) {
        state = 'said';
        break;
      }
      if (!data.ready) continue;
      after ||= performance.now() - from;
      ready ||= performance.now();
      // Long enough for the eye to have settled, also where a frame takes a second.
      const waited = performance.now() - ready;
      if (page.said.shots && waited > 4000 && (page.said.shots >= 8 || waited > 25_000)) {
        state = 'ready';
        break;
      }
    }
    const { said } = frame.contentWindow as unknown as { said?: Said };
    // Asked again through the hook, which has missed the app's own question.
    if (late && said?.adapter === null)
      await frame.contentWindow!.navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    let picture: number[] | undefined;
    if (said?.canvas) {
      const { data } = said.canvas.getContext('2d')!.getImageData(0, 0, 640, 360),
        w = 640 / columns,
        h = 360 / rows;
      picture = [];
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < columns; x++)
          for (let c = 0; c < 3; c++) {
            let sum = 0;
            for (let j = 0; j < h; j++)
              for (let i = 0; i < w; i++) sum += data[((y * h + j) * 640 + x * w + i) * 4 + c]!;
            picture.push(Math.round((10 * sum) / (w * h)) / 10);
          }
    }
    const seen: Seen = {
      scene,
      state,
      message: frame.contentDocument?.body?.dataset.error,
      after: after || performance.now() - from,
      frames: said?.frames ?? 0,
      agent: navigator.userAgent,
      screen: `${screen.width} × ${screen.height} × ${devicePixelRatio}`,
      adapter: said?.adapter,
      less: said?.less,
      lost: said?.lost,
      errors: said?.errors ?? ['the page was not there'],
      picture,
      shot: said?.canvas?.toDataURL('image/png'),
    };
    await send(seen);
  }
}
export const host = () => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=700"><title>Stellune on this device</title></head><body>
<script>{const send = (what) => fetch('/platform/', { method: 'POST', body: JSON.stringify(what) });
(${walk.toString()})(${JSON.stringify(SCENES)}, ${JSON.stringify(GRID)}, '/', send)
.then(() => send({ done: true })).then(() => (document.body.textContent = 'Done.'))}</script></body></html>`;
/** For WebDriver's asynchronous script, in any page of the published app: one scene, and the answer. */
export const glance = (scene: (typeof SCENES)[number][0], root: string) =>
  `const done = arguments[arguments.length - 1], seen = [];
(${walk.toString()})(${JSON.stringify(SCENES.filter(([name]) => name === scene))}, ${JSON.stringify(GRID)}, ${JSON.stringify(root)},
(s) => seen.push(s), ${hook.toString()}).then(() => done(seen), (e) => done(String(e)));`;
