// How the pixels of a view fall by the land's coverage, in several builds: what the scene pass must do for each of them.
//   node --experimental-transform-types checks/cover.mts <name>=<checkout> … [--size 1920x1080]
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { launchChrome } from './browser.mts';

const i = process.argv.indexOf('--size'),
  [width, height] = (i < 0 ? '1920x1080' : process.argv[i + 1]!).split('x').map(Number) as [number, number];
const VIEWS: Record<string, string> = {
  night: 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120',
  day: 't=2026-06-21T09:30:00Z&az=180&el=10&fov=70',
};
// The class of a pixel in place of its colour. Every replacement must be found once.
const EDITS: [string, string][] = [
  ['if (dir.z > sin(frame.landscape.x) + 2.0 * frame.pixelAngle) { return Ground(vec4f(0.0), 0.0); }', 'if (dir.z > sin(frame.landscape.x) + 2.0 * frame.pixelAngle) { return Ground(vec4f(0.0), -3.0); }'],
  ['bins - 1u)] + 2.0 * frame.pixelAngle) {\\n    return Ground(vec4f(0.0), 0.0);', 'bins - 1u)] + 2.0 * frame.pixelAngle) {\\n    return Ground(vec4f(0.0), -2.0);'],
  ['return Observed(min(colour * adaptation[3].y, vec4f(65000.0)), skyMask, lunarLight);',
   'return Observed(vec4f(select(select(select(select(4.0, 3.0, ground.cover < 1.0), 2.0, ground.cover == 0.0), 1.0, ground.cover == -2.0), 0.0, ground.cover == -3.0), select(0.0, 1e3 * (1.0 - ground.cover), ground.cover > 0.0), 0.0, 1.0) + 1e-30 * colour, skyMask, lunarLight);'],
];
/** In every level of the texture: the texels well under the land's opaque edge, those of them that are not wholly covered, the least coverage. */
async function wholeness() {
  const { renderer: r } = (window as any).stellune,
    { device, landscape: L } = r,
    n = L.opaque.length;
  const module = device.createShaderModule({
    code: `
    struct Land { top: f32, bins: u32, a: u32, b: u32 };
    @group(0) @binding(0) var t: texture_2d<f32>;
    @group(0) @binding(1) var<storage, read> opaque: array<f32>;
    @group(0) @binding(2) var<storage, read_write> found: array<atomic<u32>, 3>;
    @group(0) @binding(3) var<uniform> land: Land;
    @compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
      let size = textureDimensions(t);
      if (any(id.xy >= size)) { return; }
      let row = (land.top + 1.57079633) / f32(size.y);
      let e = land.top - (f32(id.y) - 2.0) * row;
      let first = i32(floor((f32(id.x) - 1.0) / f32(size.x) * f32(land.bins)));
      let last = i32(floor((f32(id.x) + 2.0) / f32(size.x) * f32(land.bins)));
      for (var i = first; i <= last; i++) { if (e >= opaque[(i + i32(land.bins)) % i32(land.bins)]) { return; } }
      atomicAdd(&found[0], 1u);
      let cover = textureLoad(t, id.xy, 0).a;
      if (cover < 1.0) { atomicAdd(&found[1], 1u); }
      atomicMin(&found[2], u32(cover * 65535.0));
    }`,
  });
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
  const S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
  const opaque = device.createBuffer({ size: 4 * n, usage: S }),
    land = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(opaque, 0, L.opaque);
  device.queue.writeBuffer(land, 0, Float32Array.of(L.top));
  device.queue.writeBuffer(land, 4, Uint32Array.of(n));
  const out = [];
  for (let level = 0; level < L.texture.mipLevelCount && level < 8; level++) {
    const found = device.createBuffer({ size: 12, usage: S | GPUBufferUsage.COPY_SRC }),
      read = device.createBuffer({ size: 12, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(found, 0, Uint32Array.of(0, 0, 65535));
    const encoder = device.createCommandEncoder(),
      pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [L.texture.createView({ baseMipLevel: level, mipLevelCount: 1 }), { buffer: opaque }, { buffer: found }, { buffer: land }].map((resource, binding) => ({ binding, resource })),
    }));
    pass.dispatchWorkgroups(Math.ceil((L.texture.width >> level) / 8), Math.ceil((L.texture.height >> level) / 8));
    pass.end();
    encoder.copyBufferToBuffer(found, 0, read, 0, 12);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const [all, less, least] = new Uint32Array(read.getMappedRange());
    out.push(`${level}: ${less} of ${all}, least ${(least! / 257).toFixed(2)}`);
  }
  return out.join(' | ');
}
const browser = await launchChrome();
let port = 5800;
for (const [name, dir] of process.argv.slice(2).filter((a) => /^[\w-]+=/.test(a)).map((a) => a.split('=') as [string, string])) {
  const path = resolve(dir),
    server = await createServer({
      root: path,
      configFile: path + '/vite.config.ts',
      logLevel: 'error',
      cacheDir: path + '/.tmp/vite-cover',
      server: { port: port++, strictPort: false, watch: null, fs: { strict: false } },
    });
  await server.listen();
  for (const [view, query] of Object.entries(VIEWS).slice(0, process.argv.includes('--quick') ? 1 : 2)) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    let edited = 0;
    await page.route(/scene\.wgsl/, async (route) => {
      const response = await route.fetch();
      let body = await response.text();
      for (const [from, to] of EDITS) {
        if (body.split(from).length !== 2) continue;
        body = body.replace(from, to);
        edited++;
      }
      await route.fulfill({ response, body });
    });
    await page.goto(`${server.resolvedUrls!.local[0]!}sky/?${query}&rate=0&labels=0&presentation=native`);
    await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180_000 });
    const error = await page.evaluate(() => document.body.dataset.error);
    if (error || edited !== EDITS.length) throw Error(`${name}: ${error ?? `${edited} edits of ${EDITS.length}`}`);
    const seen = await page.evaluate(async () => {
      const { renderer: r } = (window as any).stellune,
        { width, height } = r.view,
        { data } = await r.readScene(0, 0, width, height);
      const classes = [0, 0, 0, 0, 0],
        steps = [0, 0, 0, 0];
      for (let k = 0; k < width * height; k++) {
        const c = Math.round(data[4 * k]);
        classes[c]++;
        // How far from whole: under a thousandth, up to 1.5 steps of 1/255, up to 10 of them, more.
        if (c === 3) steps[data[4 * k + 1] < 1 ? 0 : data[4 * k + 1] < 5.9 ? 1 : data[4 * k + 1] < 39 ? 2 : 3]++;
      }
      const all = width * height;
      return { classes: classes.map((v) => +((100 * v) / all).toFixed(2)), steps: steps.map((v) => +((100 * v) / all).toFixed(3)), levels: r.landscape.texture.mipLevelCount, format: r.landscape.format };
    });
    const [above, over, clear, partly, whole] = seen.classes;
    console.log(`${name.padEnd(9)} ${view.padEnd(18)} sky ${(above! + over!).toFixed(2)} %, land sampled and clear ${clear}, partly ${partly} (by < 0.001: ${seen.steps[0]}, one step: ${seen.steps[1]}, ten: ${seen.steps[2]}, more: ${seen.steps[3]}), whole ${whole}   ${seen.format}, ${seen.levels} levels`);
    if (view === 'night') console.log(name.padEnd(9), 'texels that must be whole, and are not, by level:', await page.evaluate(wholeness));
    await page.close();
  }
  await server.close();
}
await browser.close();
