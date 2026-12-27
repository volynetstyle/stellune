// Nothing on screen depends on the tiles of the sky map that are not made: those out of view, and those behind the ground
// (behindGround in src/render/sky.ts). A frame is drawn with the whole map and again with 10²⁰ cd/m² in every texel of
// them. The scene, the mask and the eye have to be equal in every bit, and the stars in every pixel but for the order in
// which they are blended. Then the tiles that are made get the same, and the picture and the stars have to break:
// otherwise the test would see nothing. The map is the same for all the views and made once. That the app makes the
// tiles it lists, and no others, is seen in one of them.
//   node --experimental-strip-types checks/hidden.mts [astc] [--shard=1/2]
// With `astc` the page gets the ground that a phone has, as in checks/landscape.mts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LANDSCAPES, type LandscapeId } from '../src/app/places/landscapes.ts';
import { benign, launchChrome, openSky, root, startServer } from './browser.mts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { Sky } from '../src/astro/sky.ts';
import type { Options } from '../src/render/state.ts';
import { named, shard } from './shard.ts';

/** Vertical field and elevation, degrees: level, down, up, to the nadir, and near the outline. */
const VIEWS = [
  [60, 0],
  [60, -35],
  [120, 10],
  [180, -40],
  [100, -90],
  [15, 4],
  [3, 1],
] as const;
const AZIMUTHS = [0, 95, 250];
/** Openings in the ground under the horizon, where a photograph has any: how many to look at, and through what fields. */
const OPENINGS = 4,
  OPENING_FIELDS = [3, 40];
const SIZES = [
  [640, 360],
  [240, 520],
] as const;
/** How far two draws of the same stars may differ in a pixel, as a part of it: they are added in any order, in half floats. */
const STARS = 0.01;

const [textures] = named;
const { server, url } = await startServer(5189);
const browser = await launchChrome();
const errors: string[] = [];
interface Runtime {
  renderer: RenderState & Inspected;
  sky: Sky;
  state: { options: Options; land: LandscapeId };
}
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  let opened = false;
  for (const id of shard(LANDSCAPES)) {
    const ground = JSON.parse(readFileSync(`${root}public/data/landscapes/${id}.json`, 'utf8')) as {
      north: number;
      opaque: number[];
    };
    const openings = ground.opaque.flatMap((elevation, b, all) =>
      elevation < -1 ? [[elevation, ground.north + ((b + 0.5) * 360) / all.length] as const] : [],
    );
    const views = [
      ...VIEWS.flatMap(([fov, elevation]) => AZIMUTHS.map((azimuth) => [fov, elevation, azimuth] as const)),
      ...openings
        .filter((_, i) => i % Math.ceil(openings.length / OPENINGS) === 0)
        .flatMap((at) => OPENING_FIELDS.map((fov) => [fov, ...at] as const)),
    ];
    // A clear night: the sky is dark, stars stand down to the horizon, and the eye's contrast of each reads the map (a camera's does not).
    if (!opened)
      await openSky(
        page,
        `${url}?t=2026-08-12T22:30:00Z&az=0&el=0&fov=60&eye=1&labels=0&rate=0&land=${id}${textures ? '&textures=' + textures : ''}`,
        { draw: false },
      );
    else
      await page.evaluate((id) => {
        (window as unknown as { stellune: Runtime }).stellune.state.land = id;
        skipFrames(true);
        holdFrames(false);
      }, id);
    opened = true;
    await page.waitForFunction(
      (id) =>
        document.body.dataset.error ||
        (window as unknown as { stellune: Runtime }).stellune.renderer.landscapeId === id,
      id,
      { timeout: 300_000 },
    );
    assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
    let skipped = 0,
      seen = 0,
      stars = 0,
      broken = 0,
      dimmed = 0,
      cases = 0;
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(
        ([w, h]) => {
          const v = (window as unknown as { stellune: Runtime }).stellune.renderer.view;
          return Math.abs(v.width / v.height - w! / h!) < 0.01;
        },
        [width, height] as const,
      );
      const { asListed, results } = await page.evaluate(
        async ({ views, look }) => {
          const { renderer: r, sky, state } = (window as unknown as { stellune: Runtime }).stellune;
          holdFrames(true);
          skipFrames(false);
          const { SKY_SIZE, TILE_COUNT, visibleTiles } = (await import(
            '/src/render/' + 'sky.ts'
          )) as typeof import('../src/render/sky.ts');
          const { device } = r,
            DEG = Math.PI / 180;
          const module = device.createShaderModule({
            code: `
          @group(0) @binding(0) var out: texture_storage_2d<rgba32float, write>;
          @group(0) @binding(1) var<storage, read> tiles: array<u32>;
          @group(0) @binding(2) var whole: texture_2d<f32>;
          @compute @workgroup_size(8, 8)
          fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) id: vec3u) {
            let p = vec2u(tiles[group.x] % 64u, tiles[group.x] / 64u) * 8u + id.xy;
            // The eye's own texels (skymap.wgsl) belong to no tile.
            if (p.y < 128u && p.x % 8u == 4u && p.y % 4u == 2u) { return; }
            let light = bitcast<f32>(tiles[arrayLength(&tiles) - 1u]);
            textureStore(out, p, select(vec4f(light), textureLoad(whole, p, 0), light == 0.0));
          }`,
          });
          const pipeline = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' } });
          const list = device.createBuffer({
            size: 4 * TILE_COUNT + 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
          });
          const [width, height] = SKY_SIZE;
          /** The map with every tile made. */
          const whole = device.createTexture({
            size: [width, height],
            format: 'rgba32float',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
          });
          const every = Array.from({ length: TILE_COUNT }, (_, tile) => tile);
          /** This light in every texel of these tiles; without it, what the map has there. */
          const fill = (tiles: number[], luminance = 0) => {
            if (!tiles.length) return;
            device.queue.writeBuffer(list, 0, new Uint32Array(tiles));
            device.queue.writeBuffer(list, 4 * TILE_COUNT, new Float32Array([luminance]));
            const encoder = device.createCommandEncoder(),
              pass = encoder.beginComputePass();
            pass.setPipeline(pipeline);
            pass.setBindGroup(
              0,
              device.createBindGroup({
                layout: pipeline.getBindGroupLayout(0),
                entries: [
                  { binding: 0, resource: r.skyMap.live.texture.createView() },
                  { binding: 1, resource: { buffer: list } },
                  { binding: 2, resource: whole.createView() },
                ],
              }),
            );
            pass.dispatchWorkgroups(tiles.length);
            pass.end();
            device.queue.submit([encoder.finish()]);
          };
          const makeAll = () => {
            const encoder = device.createCommandEncoder();
            r.skyMap.fillLive(encoder, r.atmosphere.group, Uint32Array.from(every));
            encoder.copyTextureToTexture({ texture: r.skyMap.live.texture }, { texture: whole }, [width, height]);
            device.queue.submit([encoder.finish()]);
          };
          /** Which tiles of a map are those of the whole one, and in which nothing else than `luminance` is. */
          const compare = async (luminance: number) => {
            const bytesPerRow = 16 * width,
              texels = async (texture: GPUTexture) => {
                const buffer = device.createBuffer({
                  size: bytesPerRow * height,
                  usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
                });
                const encoder = device.createCommandEncoder();
                encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [width, height]);
                device.queue.submit([encoder.finish()]);
                await buffer.mapAsync(GPUMapMode.READ);
                const values = new Float32Array(buffer.getMappedRange().slice(0));
                buffer.destroy();
                return values;
              };
            const [live, all] = await Promise.all([texels(r.skyMap.live.texture), texels(whole)]);
            const made: number[] = [],
              untouched: number[] = [];
            for (const tile of every) {
              let equal = true,
                empty = true;
              for (let y = 8 * (tile >> 6), row = y; y < row + 8; y++)
                for (let x = 8 * (tile % 64), column = x; x < column + 8; x++) {
                  if (y < 128 && x % 8 === 4 && y % 4 === 2) continue;
                  for (let i = 4 * (y * width + x), end = i + 4; i < end; i++) {
                    equal &&= Object.is(live[i], all[i]);
                    empty &&= live[i] === luminance;
                  }
                }
              if (equal) made.push(tile);
              if (empty) untouched.push(tile);
            }
            return { made, untouched };
          };
          const internals = r.skyMap as unknown as { visible: Uint32Array; visibleCount: number };
          const { geometry } = r.points as unknown as { geometry: { sky: number } };
          const results = [];
          type Frame = Awaited<ReturnType<typeof read>>;
          /** All that a frame holds, copied before the next one is drawn. */
          const read = async () => {
            const { width, height } = r.view,
              all = async (target: 'scene' | 'mask' | 'points') =>
                (await r.readScene(0, 0, width, height, target)).data;
            const [scene, mask, points, eye] = await Promise.all([
              all('scene'),
              all('mask'),
              all('points'),
              r.readAdaptation(),
            ]);
            return { scene, mask, points, eye };
          };
          const differ = (a: Float32Array, b: Float32Array) => {
            let n = 0;
            for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) n++;
            return n;
          };
          const light = ({ points }: Frame) => points.reduce((sum, v) => sum + v, 0);
          const show = ([fov, elevation, azimuth]: (typeof views)[number]) => {
            r.readapt();
            // Project the stars again: otherwise they keep the background they were prepared with.
            geometry.sky = -1;
            r.render(
              sky,
              { fov: fov * DEG, elevation: elevation * DEG, azimuth: azimuth * DEG },
              state.options,
              0,
              10,
              1,
            );
          };
          const listed = () => Array.from(internals.visible.subarray(0, internals.visibleCount));
          show(views[0]!);
          makeAll();
          let asListed = true;
          if (look) {
            // A map of nothing but what the app makes for a view.
            fill(every, -1);
            r.invalidateSky();
            show(views[0]!);
            const { made, untouched } = await compare(-1);
            asListed =
              made.length > 0 &&
              made.length + untouched.length === TILE_COUNT &&
              made.join() ===
                listed()
                  .sort((a, b) => a - b)
                  .join();
            makeAll();
          }
          for (const at of views) {
            const [fov, elevation, azimuth] = at,
              draw = () => show(at);
            fill(every);
            draw();
            // Until the stars of this view have arrived from the network.
            while (r.stars.pending) {
              await device.queue.onSubmittedWorkDone();
              await new Promise((done) => setTimeout(done, 20));
              draw();
            }
            const first = read();
            const made = listed(),
              makes = new Set(made);
            const inView = visibleTiles(r.view, new Uint32Array(TILE_COUNT));
            fill(
              every.filter((tile) => !makes.has(tile)),
              1e20,
            );
            draw();
            const second = read();
            fill(made, 1e20);
            draw();
            const [before, after, wrong] = await Promise.all([first, second, read()]);
            // Half floats are coarse near zero: a pixel counts from 10⁻⁵ of the brightest.
            const least = 1e-5 * before.points.reduce((most, v) => Math.max(most, v), 0);
            const stars = before.points.reduce((most, v, i) => {
              const all = Math.max(v, after.points[i]!);
              return all > least ? Math.max(most, Math.abs(v - after.points[i]!) / all) : most;
            }, 0);
            results.push({
              view: `${fov}° at ${elevation}°, azimuth ${azimuth.toFixed(1)}°`,
              inView,
              made: made.length,
              light: light(before),
              stars,
              scene: differ(before.scene, after.scene),
              mask: differ(before.mask, after.mask),
              eye: differ(before.eye, after.eye),
              broken: differ(before.scene, wrong.scene),
              // Before a bright sky the eye has no threshold that a star passes.
              dimmed: light(wrong) < 0.5 * light(before),
            });
          }
          fill(every);
          list.destroy();
          whole.destroy();
          holdFrames(false);
          return { asListed, results };
        },
        { views, look: !cases },
      );
      assert.ok(asListed, `${id}: the tiles that are made are not those listed`);
      for (const row of results) {
        const name = `${id}, ${width} × ${height}, ${row.view}`;
        assert.equal(
          row.scene + row.mask + row.eye,
          0,
          `${name}: ${row.scene} values of the scene, ${row.mask} of the mask and ${row.eye} of the eye read a tile that is not made`,
        );
        assert.ok(
          row.stars < STARS,
          `${name}: a star changes by ${row.stars} of its light with a tile that is not made`,
        );
        cases++;
        stars = Math.max(stars, row.stars);
        seen += row.inView;
        skipped += row.inView - row.made;
        broken += row.broken > 0 ? 1 : 0;
        dimmed += row.dimmed ? 1 : 0;
      }
    }
    console.log(
      `${id}: ${cases} views equal, stars within ${(100 * stars).toFixed(2)} %; ${((100 * skipped) / seen).toFixed(0)} % of the tiles in view are behind the ground; the tiles made change ${broken} views, and the stars in ${dimmed}`,
    );
    assert.ok(skipped > 0 && broken >= cases / 2 && dimmed >= cases / 4, 'the test saw nothing');
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
console.log('ok');
