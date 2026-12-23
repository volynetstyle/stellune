import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchChrome, root, startServer } from './browser.mts';
import { dropFrames } from './measure.mts';

const { server, url } = await startServer(5204);
const browser = await launchChrome();
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  if (process.env.STELLUNE_GPU === 'swiftshader') await page.addInitScript(dropFrames);
  await page.addInitScript(() => {
    const events: { label: string; bytes: number; kind: string }[] = [];
    let live = 0,
      peak = 0,
      uploads = 0,
      groups = 0;
    const account = (resource: GPUTexture | GPUBuffer, bytes: number) => {
      const label = resource.label;
      events.push({ label, bytes, kind: 'create' });
      live += bytes;
      peak = Math.max(peak, live);
      const destroy = resource.destroy.bind(resource);
      resource.destroy = () => {
        if (bytes) events.push({ label, bytes, kind: 'destroy' });
        live -= bytes;
        bytes = 0;
        destroy();
      };
      return resource;
    };
    const d = GPUDevice.prototype,
      texture = d.createTexture,
      buffer = d.createBuffer,
      bind = d.createBindGroup;
    d.createTexture = function (desc) {
      const t = texture.call(this, desc);
      let bytes = 0;
      const bc = t.format.startsWith('bc7');
      const match = /^(rgba|rg|r)(8|16|32)/.exec(t.format);
      if (!match && !bc) throw Error('Unknown texture format ' + t.format);
      for (let i = 0; i < t.mipLevelCount; i++) {
        const w = Math.max(1, t.width >> i),
          h = Math.max(1, t.height >> i);
        const layers = t.dimension === '3d' ? Math.max(1, t.depthOrArrayLayers >> i) : t.depthOrArrayLayers;
        bytes +=
          layers *
          t.sampleCount *
          (bc ? 16 * Math.ceil(w / 4) * Math.ceil(h / 4) : (w * h * match![1]!.length * Number(match![2])) / 8);
      }
      return account(t, bytes) as GPUTexture;
    };
    d.createBuffer = function (desc) {
      return account(buffer.call(this, desc), desc.size) as GPUBuffer;
    };
    d.createBindGroup = function (desc) {
      groups++;
      return bind.call(this, desc);
    };
    const q = GPUQueue.prototype,
      write = q.writeBuffer;
    q.writeBuffer = function (b, offset, data, start = 0, count) {
      const unit = 'BYTES_PER_ELEMENT' in data ? Number(data.BYTES_PER_ELEMENT) : 1;
      uploads += count === undefined ? data.byteLength - start * unit : count * unit;
      write.call(this, b, offset, data, start, count);
    };
    Object.assign(window, { ledger: () => ({ live, peak, uploads, groups, events: events.splice(0) }) });
  });
  await page.goto(
    url + '?presentation=native&look=Jupiter&t=2026-01-14T23:00:00Z&lat=-17&lon=0&rate=0&labels=0&fov=0.05',
  );
  await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 120000 });
  await page.evaluate(() => Object.assign(window, { drop: true }));
  const snapshots = (count = 1) =>
    page.evaluate(async (count) => {
      const result = [];
      for (let n = 0; n < count; n++) {
        for (let i = 0; i < 30; i++) await new Promise(requestAnimationFrame);
        result.push(
          (
            window as unknown as {
              ledger(): { live: number; peak: number; uploads: number; groups: number; events: unknown[] };
            }
          ).ledger(),
        );
      }
      return result;
    }, count);
  const [warm, steady] = await snapshots(2);
  assert.ok(warm && steady);
  await page.setViewportSize({ width: 1440, height: 810 });
  const resize = (await snapshots())[0]!;
  await page.setViewportSize({ width: 1920, height: 1080 });
  const restore = (await snapshots())[0]!;
  mkdirSync(root + 'checks/out', { recursive: true });
  writeFileSync(root + 'checks/out/resources.json', JSON.stringify({ warm, steady, resize, restore }, null, 2));
  console.log({
    live: steady.live,
    peak: restore.peak,
    uploads: steady.uploads - warm.uploads,
    bindings: steady.groups - warm.groups,
    churn: steady.events.length,
    restored: restore.live,
  });
  assert.ok(warm.live > 0 && resize.live < steady.live);
  assert.equal(steady.groups, warm.groups);
  assert.equal(steady.events.length, 0);
  assert.equal(restore.live, steady.live);
} finally {
  await browser.close();
  await server.close();
}
