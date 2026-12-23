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

/** `fresh`: the tables of a place are the subject here, and none are taken from those kept (checks/kept.ts). */
export async function launchChrome({ fresh = false } = {}): Promise<Browser> {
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
  const browser = await chromium.launch({ channel, headless: true, args });
  const { newContext } = browser;
  // Also the way of `browser.newPage`.
  browser.newContext = async (options) => {
    const context = await newContext.call(browser, options);
    await context.addInitScript(frames);
    return context;
  };
  return software ? withKept(browser, fresh) : browser;
}

declare global {
  /** Keeps the frames back that a page draws by itself, or lets them come again. On a software GPU each of them takes
   *  every core from what is computed meanwhile: the check's own frames, a model in Float64. */
  var holdFrames: (on: boolean) => void;
}
/** Runs in every page before its own scripts. A page that holds nothing keeps the browser's own function. */
function frames() {
  const waiting: FrameRequestCallback[] = [];
  let held: boolean | undefined;
  globalThis.holdFrames = (on) => {
    if (held === undefined) {
      const { requestAnimationFrame: next } = window;
      window.requestAnimationFrame = (frame) =>
        next.call(window, (now) => {
          if (held) waiting.push(frame);
          else frame(now);
        });
    }
    held = on;
    if (!on) waiting.splice(0).forEach((frame) => requestAnimationFrame(frame));
  };
}

/** Brings back the way around the app (src/app/presence.ts) and keeps it: the pointer stays at the top edge. */
export const wakeNav = async (page: Page) => {
  await page.mouse.move(2, 40);
  await page.mouse.move(2, 4);
};

/** Console noise that is not a failure. */
export const benign = (text: string) => text.includes('powerPreference option is currently ignored');
