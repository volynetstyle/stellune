// Intrusive GPU work counters. This page is isolated from timings and from the shipping shaders.
// Extend the indirect argument storage after its five live words. Do not change the draw itself.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { View } from '../src/render/projection.ts';
import type { Options } from '../src/render/state.ts';
import type { Sky } from '../src/astro/sky.ts';
import { benign, launchChrome, root, startServer } from './browser.mts';

let shader = readFileSync(root + 'src/render/shaders/points.wgsl', 'utf8');
function replace(needle: string, value: string) {
  assert.equal(shader.split(needle).length, 2, 'Work probe requires one ' + needle);
  shader = shader.replace(needle, value);
}
replace('drawArgs: array<atomic<u32>, 8>', 'drawArgs: array<atomic<u32>, 12>');
replace('fn project(dir: vec3f) -> Projected {', '$&\n  atomicAdd(&drawArgs[8], 1u);');
replace('fn modulate(p: Prepared, radius: f32, least: f32) -> Instance {', '$&\n  atomicAdd(&drawArgs[9], 1u);');
replace('let dir = starDirection(i);', 'atomicAdd(&drawArgs[10], 1u);\n    $&');

const { server, url } = await startServer(5203);
try {
  const browser = await launchChrome();
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
    });
    let loaded = false;
    await page.route('**/shaders/points.wgsl?*', (route) => {
      loaded = true;
      return route.fulfill({ contentType: 'application/javascript', body: 'export default ' + JSON.stringify(shader) });
    });
    await page.addInitScript(() => {
      const create = GPUDevice.prototype.createBuffer;
      GPUDevice.prototype.createBuffer = function (d) {
        return create.call(
          this,
          d.label === 'draw args' ? { ...d, size: 48, usage: d.usage | GPUBufferUsage.COPY_SRC } : d,
        );
      };
    });
    const query =
      't=2026-01-14T23:00:00Z&lat=-17&lon=0&h=0&look=Jupiter&fov=60&rate=0&presentation=native' +
      '&land=field&terrain=0&labels=0&eye=0&seeing=0&milkyway=0';
    await page.goto(url + '?' + query);
    await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
      timeout: 180000,
    });
    assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
    assert.ok(loaded);
    const result = await page.evaluate(async () => {
      const {
        renderer: r,
        state,
        sky,
      } = (
        window as unknown as {
          stellune: {
            renderer: RenderState & Inspected;
            state: { view: View; options: Options };
            sky: Sky;
          };
        }
      ).stellune;
      const device = r.device,
        queue = device.queue;
      const body = sky.planets.find((p) => p.name === 'jupiter')!;
      const args = r.points.drawArgs;
      if (args.size !== 48) throw Error('Missing counter storage');
      const zero = new Uint32Array(4);
      const { azimuth, elevation, fov } = state.view;
      const wide = { azimuth, elevation, fov };
      const zoom = (radius: number) => ({ ...wide, fov: 2 * Math.atan((body.angularRadius * 240) / radius) });
      // Collect synchronous writes, pass order and resource churn only inside the measured render call.
      const writes: Record<string, number> = {};
      const passes: string[] = [];
      const allocations: string[] = [];
      let measuring = false;
      const write = queue.writeBuffer.bind(queue);
      queue.writeBuffer = function (buffer, offset, data, start = 0, count) {
        if (measuring) {
          const stride = 'BYTES_PER_ELEMENT' in data ? Number(data.BYTES_PER_ELEMENT) : 1;
          const bytes = count === undefined ? data.byteLength - start * stride : count * stride;
          writes[buffer.label] = (writes[buffer.label] ?? 0) + bytes;
        }
        write(buffer, offset, data, start, count);
      };
      for (const method of ['createTexture', 'createBuffer', 'createBindGroup'] as const) {
        const create = device[method];
        Object.defineProperty(device, method, {
          value: (desc: GPUObjectDescriptorBase) => {
            if (measuring) allocations.push(method + ' ' + (desc.label ?? ''));
            return Reflect.apply(create, device, [desc]);
          },
        });
      }
      for (const method of ['beginComputePass', 'beginRenderPass'] as const) {
        const begin = GPUCommandEncoder.prototype[method];
        Object.defineProperty(GPUCommandEncoder.prototype, method, {
          value(this: GPUCommandEncoder, ...args: GPUObjectDescriptorBase[]) {
            if (measuring) passes.push(args[0]?.label ?? '');
            return Reflect.apply(begin, this, args);
          },
        });
      }
      // Issue the entire sequence before another application RAF can overwrite the test view.
      const step = (event: string, view: View, wall = 1, options = state.options, scale = 1) => {
        const before = r.frame.lighting.version;
        for (const key of Object.keys(writes)) delete writes[key];
        passes.length = allocations.length = 0;
        write(args, 32, zero);
        const geometry = r.points.geometryVersion;
        measuring = true;
        r.render(sky, view, options, 0, wall, scale);
        measuring = false;
        const staging = device.createBuffer({ size: 48, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        const encoder = device.createCommandEncoder();
        encoder.copyBufferToBuffer(args, 0, staging, 0, 48);
        queue.submit([encoder.finish()]);
        let selected = 0;
        for (let i = 0; i < r.stars.count; i++) selected += r.stars.groups[i]! >>> 24;
        const snapshot = {
          event,
          selected,
          lightingUpdates: r.frame.lighting.version - before,
          geometryUpdates: r.points.geometryVersion - geometry,
          skyVersion: r.skyMap.version,
          meter: r.meterVersion,
          width: r.view.width,
          height: r.view.height,
          passes: [...passes],
          writes: { ...writes },
          allocations: [...allocations],
        };
        return staging.mapAsync(GPUMapMode.READ).then(() => {
          const a = new Uint32Array(staging.getMappedRange());
          const counts = { emitted: a[1]!, prepared: a[4]!, projections: a[8]!, modulated: a[9]!, candidates: a[10]! };
          staging.unmap();
          staging.destroy();
          return { ...snapshot, ...counts };
        });
      };
      const fresh = { ...wide, azimuth: azimuth + 0.02 };
      void step('warm', fresh);
      const rows = await Promise.all([
        step('first', wide),
        step('paused', wide),
        step('wall', wide, 2),
        step('glare', wide, 2, { ...state.options, glare: !state.options.glare }),
        step('reset', wide),
        step('pan', { ...wide, azimuth: azimuth + 0.02 }),
        step('centre', wide),
        step('radius-12', zoom(12)),
        step('radius-24', zoom(24)),
        step('radius-48', zoom(48)),
        step('repeat', zoom(48)),
        step('outside', { ...zoom(48), azimuth: azimuth + 0.1 }),
        step('wide', wide),
        step('resize', wide, 1, state.options, 0.75),
        step('restore', wide),
        // The scene with all its sources, without them and with them again: one target, made once.
        ((r.scene.probe = 'all'), step('detail', fresh)),
        ((r.scene.probe = 'none'), step('plain', wide)),
        ((r.scene.probe = 'all'), step('detail again', fresh)),
      ]);
      r.scene.probe = undefined;
      // A frame from the prepared sources against one that projects them again, at the same clock, exposure and eye.
      const bright = { ...state.options, seeing: 2, refraction: state.options.refraction };
      const image = async (wall: number, again: boolean) => {
        r.render(sky, again ? fresh : wide, bright, 0, again ? wall : 1, 1);
        r.render(sky, wide, bright, 0, wall, 1);
        const { data } = await r.readScene(0, 0, 640, 480, 'points');
        return data;
      };
      r.render(sky, wide, bright, 0, 1, 1);
      const compared = [];
      for (const wall of [1.3, 2.7]) {
        const kept = await image(wall, false),
          made = await image(wall, true),
          twin = await image(wall, true),
          start = await image(1, true);
        let worst = 0,
          noise = 0,
          changed = 0,
          lit = 0;
        for (let i = 0; i < kept.length; i++) {
          const a = kept[i]!,
            b = made[i]!,
            peak = Math.max(a, b);
          if (peak < 1e-3) continue;
          lit++;
          worst = Math.max(worst, Math.abs(a - b) / peak);
          noise = Math.max(noise, Math.abs(b - twin[i]!) / peak);
          if (Math.abs(a - start[i]!) > 0.01 * peak) changed++;
        }
        compared.push({ wall, lit, worst, noise, changed });
      }
      return { rows, compared, adapter: device.adapterInfo.description };
    });
    assert.deepEqual(errors, []);
    const { rows } = result;
    mkdirSync(root + 'checks/out', { recursive: true });
    writeFileSync(root + 'checks/out/invalidation.json', JSON.stringify({ query, ...result }, null, 2));
    console.table(
      rows.map(
        ({ event, candidates, projections, prepared, modulated, emitted, geometryUpdates, lightingUpdates }) => ({
          event,
          candidates,
          projections,
          prepared,
          modulated,
          emitted,
          geometryUpdates,
          lightingUpdates,
        }),
      ),
    );
    console.table(result.compared);
    const still = ['paused', 'wall', 'glare', 'reset', 'repeat'];
    for (const row of rows) {
      assert.equal(row.lightingUpdates, 0, row.event);
      assert.equal(row.candidates, row.geometryUpdates ? row.selected : 0, row.event + ' dispatched catalogue rows');
      assert.equal(row.geometryUpdates, still.includes(row.event) ? 0 : 1, row.event + ' geometry');
      if (!row.geometryUpdates) assert.equal(row.projections, 0, row.event + ' projections');
      assert.ok(row.modulated > 0 || row.event === 'outside', row.event + ' modulated');
      assert.equal(row.passes.includes('cull stars'), !!row.geometryUpdates);
      assert.equal(row.passes.includes('modulate stars'), !row.geometryUpdates);
      assert.equal(row.passes.at(-1), 'display');
      if (!['resize', 'restore', 'detail'].includes(row.event)) assert.deepEqual(row.allocations, [], row.event);
      if (row.event !== 'detail')
        assert.ok(!row.allocations.some((a) => a.includes('lunar')), row.event + ' made a lunar target');
    }
    const event = (name: string) => rows.find((r) => r.event === name)!;
    assert.deepEqual(event('detail').allocations, [
      'createTexture lunar XYZ',
      'createBindGroup display',
      'createBindGroup meter',
      'createBindGroup meter',
    ]);
    for (const name of ['detail', 'plain', 'detail again']) assert.ok(event(name).passes.includes('scene'));
    assert.ok(event('first').candidates > 0);
    assert.equal(event('paused').modulated, event('first').modulated);
    assert.equal(event('paused').emitted, event('first').emitted);
    for (const c of result.compared) {
      assert.ok(c.lit > 100 && c.changed > 20, 'Scintillation must still act on prepared sources');
      // Overlapping sprites add in any order into half floats: eight of their steps. `noise` is two projected frames.
      assert.ok(c.worst < 1 / 128, 'Prepared sources differ from projected ones by ' + c.worst);
    }
    assert.ok(event('pan').passes.includes('scene'));
    assert.ok(!event('paused').passes.includes('scene'));
    assert.ok(!event('glare').passes.includes('scene'));
    assert.equal(event('resize').width, 480);
    assert.equal(event('restore').width, 640);
    assert.ok(event('resize').allocations.some((a) => a.startsWith('createTexture')));
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
