// Every landscape texture as the GPU samples it, against the file it was built from (public/data/landscapes/<id>.avif):
// the BC7 or ASTC blocks encoded at load (src/render/shaders/) are decoded by the hardware and compared,
// level 0, in the stored 8-bit sRGB values. Also reports the load time and the resident size.
//   node --experimental-strip-types checks/landscape.mts [astc] [--shard=1/2]
// With `astc` the page gets what a phone has. It needs a GPU that reads ASTC, such as SwiftShader.
import assert from 'node:assert/strict';
import { LANDSCAPES, type LandscapeId } from '../src/app/landscapes.ts';
import { benign, launchChrome, openSky, startServer } from './browser.mts';
import { named, shard } from './shard.ts';

// Colour, over covered texels. This measures BC7 against the file, an intermediate: it tracks the encoder, not the
// fidelity to the source. When the files moved from 4:2:0 WebP to 4:4:4 AVIF (more accurate against the builders' own
// pixels), this figure fell (Rogland 40.5 → 38.8 dB) while BC7 against those pixels rose (Rogland 34.2 → 34.8 dB,
// Grand-Barachois 40.4 → 40.7): full-resolution chroma is harder for BC7's one colour line per partition, and still
// closer to the source in the end. Do not raise it back to 40 without re-measuring against the source.
const MIN_PSNR_DB = 38.5;
const MAX_COVER_RMS = 8; // coverage, 8-bit steps, over partly covered texels (the outline against the sky)
const MAX_COVER_ERROR = 40; // coverage, any texel: 3-bit coverage indices (BC7 mode 4) leave up to ~1/14 of a block's range,
// more where the colour wins mode 5 or 6
// Coverage of 255 and of 0 has no error at all: 254 lets the Sun's disc through the ground.
// Spaichingen’s spruces stand to 47° over the camera: its band is the tallest, 8192 × 3328, 34.7 MiB with mips.
const MAX_BYTES = 36 * 2 ** 20;

const [textures] = named;
const { server, url } = await startServer(5187);
const browser = await launchChrome();
const errors: string[] = [];
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  let opened = false;
  for (const id of shard(LANDSCAPES)) {
    const started = Date.now();
    if (!opened)
      await openSky(
        page,
        `${url}?t=2026-06-21T09:30:00Z&az=180&el=-30&fov=60&labels=0&rate=0&land=${id}${textures ? '&textures=' + textures : ''}`,
      );
    else
      await page.evaluate((id) => {
        (window as unknown as { stellune: { state: { land: LandscapeId } } }).stellune.state.land = id;
        holdFrames(false);
      }, id);
    opened = true;
    await page.waitForFunction(
      (id) =>
        document.body.dataset.error ||
        (window as unknown as { stellune: { renderer: { landscapeId: string } } }).stellune.renderer.landscapeId === id,
      id,
      { timeout: 300_000 },
    );
    assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
    const ready = Date.now() - started;

    const result = await page.evaluate(async (id) => {
      holdFrames(true);
      type L = { id: string; texture: GPUTexture; format: string; bytes: number };
      const { renderer } = (window as unknown as { stellune: { renderer: { device: GPUDevice; landscape: L } } })
        .stellune;
      const { device, landscape } = renderer;
      if (landscape.id !== id) throw new Error(`landscape ${landscape.id}, asked for ${id}`);
      const blob = await (await fetch(`/data/landscapes/${id}.avif`)).blob();
      const image = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      const [w, h] = [landscape.texture.width, landscape.texture.height];
      if (image.width !== w || image.height !== h)
        return {
          format: landscape.format,
          bytes: landscape.bytes,
          skipped: `texture ${w}×${h}, file ${image.width}×${image.height}`,
        };
      const reference = device.createTexture({
        size: [w, h],
        format: 'rgba8unorm-srgb',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
      });
      device.queue.copyExternalImageToTexture({ source: image }, { texture: reference, premultipliedAlpha: false }, [
        w,
        h,
      ]);
      const module = device.createShaderModule({
        code: `
        @group(0) @binding(0) var a: texture_2d<f32>;
        @group(0) @binding(1) var b: texture_2d<f32>;
        @group(0) @binding(2) var<storage, read_write> sums: array<array<vec4f, 2>>;
        fn encode(c: vec3f) -> vec3f {
          return round(255.0 * select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, 12.92 * c, c <= vec3f(0.0031308)));
        }
        var<workgroup> partial: array<array<vec4f, 2>, 64>;
        @compute @workgroup_size(64)
        fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
          let size = textureDimensions(a);
          // Squared colour error over covered texels, their channel count, max coverage error, max colour error;
          // squared coverage error over partly covered texels, their count, wholly covered or clear texels that are so no more.
          var acc = vec4f(0.0);
          var edge = vec4f(0.0);
          let y = wg.x;
          for (var x = li; x < size.x; x += 64u) {
            let p = textureLoad(a, vec2u(x, y), 0);
            let q = textureLoad(b, vec2u(x, y), 0);
            let d = encode(p.rgb) - encode(q.rgb);
            if (q.a > 0.999) { acc.x += dot(d, d); acc.y += 3.0; acc.w = max(acc.w, max(abs(d.x), max(abs(d.y), abs(d.z)))); }
            let da = abs(round(p.a * 255.0) - round(q.a * 255.0));
            acc.z = max(acc.z, da);
            if (q.a > 0.001 && q.a < 0.999) { edge += vec4f(da * da, 1.0, 0.0, 0.0); }
            else if (p.a != round(q.a)) { edge.z += 1.0; }
          }
          partial[li] = array<vec4f, 2>(acc, edge);
          workgroupBarrier();
          if (li == 0u) {
            var s = vec4f(0.0);
            var e = vec4f(0.0);
            for (var i = 0u; i < 64u; i++) {
              s = vec4f(s.xy + partial[i][0].xy, max(s.z, partial[i][0].z), max(s.w, partial[i][0].w));
              e += partial[i][1];
            }
            sums[y] = array<vec4f, 2>(s, e);
          }
        }`,
      });
      const pipeline = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' } });
      const sums = device.createBuffer({ size: h * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
      const staging = device.createBuffer({ size: h * 32, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(
        0,
        device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: landscape.texture.createView({ baseMipLevel: 0, mipLevelCount: 1 }) },
            { binding: 1, resource: reference.createView() },
            { binding: 2, resource: { buffer: sums } },
          ],
        }),
      );
      pass.dispatchWorkgroups(h);
      pass.end();
      encoder.copyBufferToBuffer(sums, 0, staging, 0, h * 32);
      device.queue.submit([encoder.finish()]);
      await staging.mapAsync(GPUMapMode.READ);
      const rows = new Float32Array(staging.getMappedRange().slice(0));
      let squared = 0,
        count = 0,
        cover = 0,
        colour = 0,
        edgeSquared = 0,
        edges = 0,
        lost = 0;
      for (let y = 0; y < h; y++) {
        squared += rows[8 * y]!;
        count += rows[8 * y + 1]!;
        cover = Math.max(cover, rows[8 * y + 2]!);
        colour = Math.max(colour, rows[8 * y + 3]!);
        edgeSquared += rows[8 * y + 4]!;
        edges += rows[8 * y + 5]!;
        lost += rows[8 * y + 6]!;
      }
      reference.destroy();
      sums.destroy();
      staging.destroy();
      image.close();
      return {
        format: landscape.format,
        bytes: landscape.bytes,
        psnr: 10 * Math.log10((255 * 255) / (squared / count)),
        cover,
        colour,
        coverRms: Math.sqrt(edgeSquared / Math.max(edges, 1)),
        edges,
        lost,
      };
    }, id);
    console.log(`${id}: ${result.format}, ${(result.bytes / 2 ** 20).toFixed(1)} MiB resident, ready in ${ready} ms`);
    assert.ok(!textures || result.format.startsWith(textures), `${result.format}, asked for ${textures}`);
    if ('skipped' in result) console.log(`  not compared: ${result.skipped}`);
    else {
      console.log(
        `  colour PSNR ${result.psnr!.toFixed(2)} dB (worst texel ${result.colour} steps); coverage rms ${result.coverRms!.toFixed(2)} ` +
          `steps over ${result.edges} partly covered texels, worst ${result.cover} steps; ${result.lost} texels no longer wholly covered or clear`,
      );
      assert.ok(result.psnr! >= MIN_PSNR_DB, `colour PSNR ${result.psnr} dB < ${MIN_PSNR_DB}`);
      assert.ok(result.coverRms! <= MAX_COVER_RMS, `coverage rms ${result.coverRms} > ${MAX_COVER_RMS}`);
      assert.equal(result.lost, 0);
      assert.ok(result.cover! <= MAX_COVER_ERROR, `coverage error ${result.cover} > ${MAX_COVER_ERROR}`);
    }
    assert.ok(result.bytes <= MAX_BYTES, `${result.bytes} bytes resident > ${MAX_BYTES}`);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
console.log('ok');
