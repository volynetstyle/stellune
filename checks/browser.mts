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

export function launchChrome(): Promise<Browser> {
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
  return chromium.launch({ channel: 'chrome', headless: true, args });
}

/** Brings back the way around the app (src/app/presence.ts) and keeps it: the pointer stays at the top edge. */
export const wakeNav = async (page: Page) => {
  await page.mouse.move(2, 40);
  await page.mouse.move(2, 4);
};

/** Console noise that is not a failure. */
export const benign = (text: string) => text.includes('powerPreference option is currently ignored');
