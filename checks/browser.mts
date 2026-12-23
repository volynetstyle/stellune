// Shared by the checks: a Vite server on the working tree and Chrome with WebGPU.
// STELLUNE_GPU=swiftshader runs WebGPU on the CPU (CI runners without a GPU); the default uses the real GPU.
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';

export const root = fileURLToPath(new URL('..', import.meta.url));

export async function startServer(port: number): Promise<{ server: ViteDevServer; url: string }> {
  const server = await createServer({ root, logLevel: 'error', server: { port, strictPort: false } });
  await server.listen();
  return { server, url: server.resolvedUrls!.local[0]! + 'sky/' };
}

export async function launchChrome(): Promise<Browser> {
  const browser = await launch();
  return process.env.STELLUNE_PROFILE ? (await import('../lab/ci/profile.mts')).profiled(browser) : browser;
}
function launch(): Promise<Browser> {
  const kind = process.env.STELLUNE_GPU ?? '',
    linux = process.platform === 'linux';
  const software = kind === 'swiftshader';
  const on: Record<string, string[]> = {
    // WebGPU on SwiftShader Vulkan. On Linux without a GPU the compositor must also run ANGLE on SwiftShader, or
    // the canvas swap chain's shared image cannot be created and the device is lost on the first
    // getCurrentTexture ("A valid external Instance reference no longer exists"). On Windows that ANGLE
    // backend hides the WebGPU adapter, and the D3D compositor presents the swap chain as it is.
    swiftshader: [
      '--use-webgpu-adapter=swiftshader',
      '--use-vulkan=swiftshader',
      ...(linux ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--disable-vulkan-surface']),
      '--enable-features=Vulkan,CDPScreenshotNewSurface',
    ],
    // Mesa's Vulkan on the CPU: LLVM and vectors as wide as the processor's.
    lavapipe: [
      '--use-vulkan=native',
      '--use-angle=vulkan',
      '--disable-vulkan-surface',
      '--no-sandbox',
      '--enable-features=Vulkan,CDPScreenshotNewSurface',
    ],
    // A copy of Chrome whose SwiftShader is lavapipe (lab/ci/lavapipe.sh).
    copy: [
      '--use-webgpu-adapter=swiftshader',
      '--use-vulkan=swiftshader',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--no-sandbox',
      '--enable-features=Vulkan,CDPScreenshotNewSurface',
    ],
    metal: ['--use-angle=metal'],
    warp: ['--use-angle=d3d11-warp'],
  };
  const args = [
    '--enable-unsafe-webgpu',
    '--enable-webgpu-developer-features', // unquantized timestamp queries
    '--ignore-gpu-blocklist',
    '--force-color-profile=srgb',
    ...(on[kind] ?? (linux ? ['--enable-features=Vulkan,CDPScreenshotNewSurface'] : [])),
    // On a CPU one dispatch (terrain, a full sky map) takes seconds: the GPU watchdog would kill the GPU process.
    ...(kind ? ['--disable-gpu-watchdog', '--disable-gpu-process-crash-limit'] : []),
    ...(process.env.STELLUNE_CHROME_LOG ? ['--enable-logging=stderr', '--v=0'] : []),
  ];
  void software;
  const own = process.env.STELLUNE_CHROMIUM; // Playwright's Chromium: Google Chrome has no build for Linux on ARM
  const at = process.env.STELLUNE_CHROME_PATH;
  return chromium.launch({ ...(at ? { executablePath: at } : { channel: own ? 'chromium' : 'chrome' }), headless: true, args });
}

/** Brings back the way around the app (src/app/presence.ts) and keeps it: the pointer stays at the top edge. */
export const wakeNav = async (page: Page) => {
  await page.mouse.move(2, 40);
  await page.mouse.move(2, 4);
};

/** Console noise that is not a failure. */
export const benign = (text: string) => text.includes('powerPreference option is currently ignored');
