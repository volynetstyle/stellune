// Shared by the checks: a Vite server on the working tree and Chrome with WebGPU.
// STELLUNE_GPU=swiftshader runs WebGPU on the CPU (CI runners without a GPU); the default uses the real GPU.
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { withKept } from './kept.ts';

export const root = fileURLToPath(new URL('..', import.meta.url));

export async function startServer(port: number): Promise<{ server: ViteDevServer; url: string }> {
  const server = await createServer({ root, logLevel: 'error', server: { port, strictPort: false } });
  await server.listen();
  return { server, url: server.resolvedUrls!.local[0]! + 'sky/' };
}

/** How every check starts Chrome. */
export function chromeOptions() {
  const software = process.env.STELLUNE_GPU === 'swiftshader';
  const args = [
    '--enable-unsafe-webgpu',
    '--enable-webgpu-developer-features', // unquantized timestamp queries
    '--ignore-gpu-blocklist',
    '--force-color-profile=srgb',
    ...(software
      ? [
          // WebGPU on SwiftShader Vulkan. On Linux without a GPU the compositor must also run ANGLE on SwiftShader, or
          // the canvas swap chain's shared image cannot be created and the device is lost on the first
          // getCurrentTexture ("A valid external Instance reference no longer exists"). On Windows that ANGLE
          // backend hides the WebGPU adapter, and the D3D compositor presents the swap chain as it is.
          '--use-webgpu-adapter=swiftshader',
          '--use-vulkan=swiftshader',
          ...(process.platform === 'linux'
            ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
            : ['--disable-vulkan-surface']),
          // One --enable-features wins: keep Playwright's own feature for screenshots in the list.
          '--enable-features=Vulkan,CDPScreenshotNewSurface',
          // On a CPU one dispatch (terrain, a full sky map) takes seconds: the GPU watchdog would kill the GPU process.
          '--disable-gpu-watchdog',
          '--disable-gpu-process-crash-limit',
        ]
      : process.platform === 'linux'
        ? ['--enable-features=Vulkan,CDPScreenshotNewSurface']
        : []),
    // STELLUNE_CHROME_LOG=1 (with DEBUG=pw:browser) prints Chrome's own log, GPU process included.
    ...(process.env.STELLUNE_CHROME_LOG ? ['--enable-logging=stderr', '--v=0'] : []),
  ];
  // Google Chrome has no build for Linux on ARM. Playwright's is made from the same source.
  const channel = process.platform === 'linux' && process.arch === 'arm64' ? 'chromium' : 'chrome';
  return { channel, headless: true, args };
}

/** `fresh`: the tables of a place are the subject here, and none are taken from those kept (checks/kept.ts). Without
 *  `kept` nothing is put around the browser's own functions for them, and their work goes to the GPU part by part. */
export async function launchChrome({ fresh = false, kept = true, archive = false } = {}): Promise<Browser> {
  const software = process.env.STELLUNE_GPU === 'swiftshader';
  const browser = await chromium.launch(chromeOptions());
  const { newContext } = browser;
  // Also the way of `browser.newPage`.
  browser.newContext = async (options) => {
    const context = await newContext.call(browser, options);
    await context.addInitScript(frames);
    // The sky of our own files only, whatever the network brings (checks/archive.mts asks for more).
    if (!archive) await context.addInitScript(() => void (globalThis.archive = false));
    // Its process has crashed, and the check is not at fault. The job begins it again (.github/checks.sh).
    if (software)
      context.on('console', (message) => {
        if (message.text().includes('A valid external Instance reference no longer exists'))
          console.log('The software GPU was lost');
      });
    return context;
  };
  return software && kept ? withKept(browser, fresh) : browser;
}

declare global {
  /** Keeps the frames back that a page draws by itself, or lets them come again. On a software GPU each of them takes
   *  every core from what is computed meanwhile: the check's own frames, a model in Float64. */
  var holdFrames: (on: boolean) => void;
  /** Frames that nobody looks at. They are encoded as always and never reach the GPU, which on a software GPU would take
   *  most of a second for each at night. After them the app makes all of it again, as after any frame that is lost
   *  (RenderState.forget). */
  var skipFrames: (on: boolean) => void;
  /** False: skies that no frame needs yet are not made (src/render/sky.ts). A software GPU would do it on every core. */
  var skiesAhead: boolean | undefined;
  var archive: boolean | undefined;
}
/** Runs in every page before its own scripts. A page that holds and skips nothing keeps the browser's own functions. */
function frames() {
  const waiting = new Map<number, FrameRequestCallback>();
  let held: boolean | undefined, skipped: boolean | undefined;
  globalThis.holdFrames = (on) => {
    if (held === undefined) {
      const { requestAnimationFrame: next, cancelAnimationFrame: cancel } = window;
      window.requestAnimationFrame = (frame) => {
        const id = next.call(window, (now) => {
          if (held) waiting.set(id, frame);
          else frame(now);
        });
        return id;
      };
      window.cancelAnimationFrame = (id) => {
        if (!waiting.delete(id)) cancel.call(window, id);
      };
    }
    held = on;
    if (on) return;
    const all = [...waiting.values()];
    waiting.clear();
    for (const frame of all) requestAnimationFrame(frame);
  };
  globalThis.skipFrames = (on) => {
    if (skipped === undefined) {
      const { finish } = GPUCommandEncoder.prototype,
        { submit } = GPUQueue.prototype,
        ofFrames = new WeakSet<GPUCommandBuffer>();
      GPUCommandEncoder.prototype.finish = function (descriptor) {
        const commands = finish.call(this, descriptor);
        if (this.label === 'frame') ofFrames.add(commands);
        return commands;
      };
      GPUQueue.prototype.submit = function (commands) {
        // Of a list, as the app gives it. An iterator would be garbage of every frame (checks/alloc.mts).
        const first = (commands as GPUCommandBuffer[])[0];
        if (skipped && first && ofFrames.has(first)) return undefined;
        return submit.call(this, commands);
      };
    }
    const { stellune } = globalThis as { stellune?: { renderer: object } };
    if (skipped && !on) (stellune?.renderer as { forget(): void } | undefined)?.forget();
    skipped = on;
  };
}

/** Until the app says that it is ready, or why it is not. */
async function ready(page: Page) {
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
    timeout: 300_000,
  });
  const error = await page.evaluate(() => document.body.dataset.error);
  if (error) throw new Error(error);
}
/** Opens the app and waits for its sky. A software GPU draws none of it before all of it is there: the frames until then
 *  hold up what they wait for. Without `draw` it draws nothing after that either, until the page is told to. The checks
 *  of the start itself open their page as a browser does. */
export async function openSky(page: Page, url: string, { draw = true } = {}) {
  const quick = process.env.STELLUNE_GPU === 'swiftshader',
    // For this opening. If the page opens itself again later, it does so as in a browser.
    script = quick ? await page.addInitScript(() => skipFrames(true)) : undefined;
  // Also when the page opens itself again. Not in the address, which the app hands on in its links.
  if (quick) await page.addInitScript(() => void (globalThis.skiesAhead = false));
  await page.goto(url);
  await ready(page);
  await script?.dispose();
  if (quick && draw) await drawAgain(page);
}
/** After skipped frames: the sky as the app draws it. */
export const drawAgain = (page: Page) =>
  page.evaluate(async () => {
    skipFrames(false);
    // The app has as many behind it when it says that it is ready.
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
  });

/** Brings back the way around the app (src/app/ui/presence.ts) and keeps it: the pointer stays at the top edge. */
export const wakeNav = async (page: Page) => {
  await page.mouse.move(2, 40);
  await page.mouse.move(2, 4);
};

/** Console noise that is not a failure. */
export const benign = (text: string) => text.includes('powerPreference option is currently ignored');
