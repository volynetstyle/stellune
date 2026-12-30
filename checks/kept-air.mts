// The light of a place kept on the device (src/app/runtime/keptAir.ts): the tables made of it are those that were
// computed, to the last bit, and take one part in place of fifteen. A damaged copy is not believed, other air is not
// taken for this one, and a browser that keeps nothing loses nothing.
import assert from 'node:assert/strict';
import type { BrowserContext } from 'playwright-core';
import type { RenderState } from '../src/render/frame.ts';
import { launchChrome, openSky, startServer } from './browser.mts';

interface Scope {
  stellune: { renderer: RenderState };
  passes: string[];
  programs: string[];
}
const CACHE = 'stellune.air',
  SKY = '?t=2026-06-21T09:30:00Z&az=180&el=10&fov=70&rate=0&air=kept';
const { server, url } = await startServer(5247);
// The tables are the subject: none are taken from those of the checks (checks/kept.ts).
const browser = await launchChrome({ kept: false });

async function open(context: BrowserContext, query = SKY) {
  const page = await context.newPage();
  await openSky(page, url + query);
  const seen = await page.evaluate(async () => {
    const { stellune, passes, programs } = window as unknown as Scope,
      { device, atmosphere } = stellune.renderer;
    const { resources } = (atmosphere as unknown as { air: { resources: (GPUBuffer | GPUTexture)[] } }).air;
    const tables: string[] = [];
    for (const label of ['multiple scattering density', 'ground irradiance']) {
      const texture = resources.find((r) => r.label === label) as GPUTexture,
        { width, height, depthOrArrayLayers } = texture,
        bytesPerRow = Math.ceil((width * 8) / 256) * 256;
      const buffer = device.createBuffer({
        size: bytesPerRow * height * depthOrArrayLayers,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow, rowsPerImage: height }, [
        width,
        height,
        depthOrArrayLayers,
      ]);
      device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ);
      const digest = await crypto.subtle.digest('SHA-256', buffer.getMappedRange().slice(0));
      buffer.destroy();
      tables.push([...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join(''));
    }
    return { tables, passes: passes.length, orders: programs.some((name) => name.endsWith('order of scattering')) };
  });
  return { page, ...seen };
}
/** What is kept: the address of each, and whether it is whole. */
const entries = (context: BrowserContext) =>
  context.pages()[0]!.evaluate(async (name) => {
    const cache = await caches.open(name);
    return Promise.all(
      (await cache.keys()).map(async (request) => {
        const response = (await cache.match(request))!,
          digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await response.clone().arrayBuffer()));
        const sum = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
        return { url: request.url, whole: sum === response.headers.get('X-Sha256') };
      }),
    );
  }, CACHE);
/** Until so many places are kept, all of them whole. */
async function kept(context: BrowserContext, count: number) {
  for (const until = Date.now() + 120_000; Date.now() < until; await new Promise((r) => setTimeout(r, 500))) {
    const all = await entries(context);
    if (all.length === count && all.every(({ whole }) => whole)) return;
  }
  assert.fail(`${count} places are not kept: ${JSON.stringify(await entries(context))}`);
}
const context = async () => {
  const c = await browser.newContext({ viewport: { width: 320, height: 200 }, deviceScaleFactor: 1 });
  await c.addInitScript(() => {
    const scope = window as unknown as Scope;
    scope.passes = [];
    scope.programs = [];
    if (!('GPUDevice' in window)) return;
    const { createCommandEncoder, createComputePipelineAsync } = GPUDevice.prototype;
    GPUDevice.prototype.createCommandEncoder = function (d) {
      if (d?.label?.startsWith('atmosphere lookups')) scope.passes.push(d.label);
      return createCommandEncoder.call(this, d);
    };
    GPUDevice.prototype.createComputePipelineAsync = function (d) {
      scope.programs.push(d.label ?? '');
      return createComputePipelineAsync.call(this, d);
    };
  });
  return c;
};

try {
  const device = await context();
  const first = await open(device);
  assert.ok(first.passes > 7, 'the first opening computes the tables');
  await kept(device, 1);

  const again = await open(device);
  assert.equal(again.passes, 1, 'the second makes them of what is kept');
  assert.deepEqual(again.tables, first.tables, 'the same tables to the last bit');
  assert.ok(again.orders, 'the program of the next place is compiled all the same');

  // One bit of the copy is turned.
  await again.page.evaluate(async (name) => {
    const cache = await caches.open(name),
      [request] = await cache.keys(),
      response = (await cache.match(request!))!,
      bytes = new Uint8Array(await response.arrayBuffer());
    bytes[bytes.length >> 1]! ^= 1;
    await cache.put(request!, new Response(bytes, { headers: response.headers }));
  }, CACHE);
  const damaged = await open(device);
  assert.equal(damaged.passes, first.passes, 'a damaged copy is not believed');
  assert.deepEqual(damaged.tables, first.tables);
  await kept(device, 1);

  const other = await open(device, SKY + '&ozone=200');
  assert.equal(other.passes, first.passes, 'other air is computed');
  assert.notDeepEqual(other.tables, first.tables);
  await kept(device, 2);
  await device.close();

  const refusing = await context();
  await refusing.addInitScript(() => {
    CacheStorage.prototype.open = () => Promise.reject(new DOMException('No room', 'QuotaExceededError'));
  });
  const none = await open(refusing);
  assert.equal(none.passes, first.passes);
  assert.deepEqual(none.tables, first.tables, 'a browser that keeps nothing shows the same');
  console.log(`The kept light of a place gives its tables to the last bit, in 1 part in place of ${first.passes}`);
} finally {
  await browser.close();
  await server.close();
}
