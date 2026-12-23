// One frame of the app taken out whole: its light, the state of the eye, the uniform of the display and what the canvas
// got; and the display's passes run on it again with that light changed. For the checks of light-law.ts.
import type { Page } from 'playwright-core';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { Pipelines } from '../src/render/pipelines.ts';
import type { View } from '../src/render/projection.ts';
import type { Options } from '../src/render/state.ts';
import type { Sky } from '../src/astro/sky.ts';
import type { Seen } from './light-law.ts';

type Scope = {
  stellune: {
    renderer: RenderState & Inspected;
    readonly sky: Sky;
    state: { view: View; options: Options };
    show(query: string): Promise<void>;
  };
  float?: Promise<GPURenderPipeline>;
  frame?: Omit<Seen, 'whites'>;
  /** Lets the app draw again. It must not between a grab and its replays: the map of whites goes on with the eye. */
  resume?: () => void;
};
export interface Grabbed extends Seen {
  /** What the canvas got, RGB in 0…255, with its dither. */
  shown: Uint8Array;
}
/** What to change in the light of the frame. All that is not named stays. */
export interface Change {
  /** The share of the Moon's light that lies in the scene's target, and in the points'. */
  toScene?: number;
  toPoints?: number;
  /** Factor on the light of the Moon, of its disc and of what the eye scatters of it. */
  dim?: number;
  /** The Moon's flux as of a point where it stands, sent by the Moon or, with 'sun', by the Sun. */
  point?: 'moon' | 'sun';
}

/** Before the page's scripts: keeps a display pipeline that writes floats, not the canvas's 8 bits. */
export const prepare = (page: Page) =>
  page.addInitScript(() => {
    const own = GPUDevice.prototype.createRenderPipelineAsync;
    GPUDevice.prototype.createRenderPipelineAsync = function (d) {
      if (d.label === 'display')
        (window as unknown as Scope).float = own.call(this, {
          ...d,
          fragment: { ...d.fragment!, targets: [{ format: 'rgba32float' }] },
        });
      return own.call(this, d);
    };
  });

const floats = (base64: string) => {
  const bytes = Buffer.from(base64, 'base64');
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};

/** Shows a scene, lets the eye settle over `steps` frames of `dt` seconds from a new start, and takes the last one. */
export async function grab(page: Page, query: string, steps = 12, dt = 1): Promise<Grabbed> {
  await page.evaluate((q) => {
    (window as unknown as Scope).resume?.();
    return (window as unknown as Scope).stellune.show(q);
  }, query);
  // Until nothing has been asked of the network for half a second.
  for (let i = 0, same = 0, last = -1; i < 200 && same < 5; i++) {
    await page.waitForTimeout(100);
    const now = await page.evaluate(() => performance.getEntriesByType('resource').length);
    same = now === last ? same + 1 : 0;
    last = now;
  }
  const raw = await page.evaluate(
    async ({ steps, dt }) => {
      const scope = window as unknown as Scope,
        { renderer: r, sky, state } = scope.stellune,
        { device } = r,
        { queue } = device,
        { context, format, canvas } = r.surface,
        own = r.render,
        write = queue.writeBuffer;
      let uniform: number[] = [],
        target: GPUTexture | undefined;
      r.render = () => {};
      scope.resume = () => {
        r.render = own;
        scope.resume = undefined;
      };
      queue.writeBuffer = function (buffer: GPUBuffer, offset: number, data: GPUAllowSharedBufferSource, ...rest: []) {
        if (buffer.label === 'display')
          uniform = [...new Float32Array((ArrayBuffer.isView(data) ? data.buffer : data) as ArrayBuffer)];
        return write.call(this, buffer, offset, data as GPUAllowSharedBufferSource, ...rest);
      };
      const present = context.getCurrentTexture;
      context.getCurrentTexture = () =>
        (target ??= device.createTexture({
          size: [canvas.width, canvas.height],
          format,
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        }));
      const clock = r.display as unknown as { frameIndex: number };
      try {
        r.readapt();
        for (let i = 0; i < steps; i++) {
          clock.frameIndex = 7; // the dither
          own.call(r, sky, state.view, state.options, dt, 100, 1);
          await queue.onSubmittedWorkDone();
        }
        const { width, height } = target!,
          bytesPerRow = Math.ceil((4 * width) / 256) * 256;
        const buffer = device.createBuffer({
          size: bytesPerRow * height,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        });
        const encoder = device.createCommandEncoder();
        encoder.copyTextureToBuffer({ texture: target! }, { buffer, bytesPerRow }, [width, height]);
        queue.submit([encoder.finish()]);
        const [scene, points, lunar, adaptation, whites] = await Promise.all([
          r.readScene(0, 0, width, height, 'scene'),
          r.readScene(0, 0, width, height, 'points'),
          r.readScene(0, 0, width, height, 'lunar'),
          r.readAdaptation(),
          r.readWhites(),
          buffer.mapAsync(GPUMapMode.READ),
        ]);
        const pixels = new Uint8Array(buffer.getMappedRange()),
          shown = new Uint8Array(3 * width * height),
          swap = format.startsWith('bgra');
        for (let y = 0; y < height; y++)
          for (let x = 0; x < width; x++)
            for (let c = 0; c < 3; c++)
              shown[3 * (y * width + x) + c] = pixels[y * bytesPerRow + 4 * x + (swap ? 2 - c : c)]!;
        buffer.destroy();
        scope.frame = {
          width,
          height,
          uniform,
          state: [...adaptation],
          scene: scene.data,
          points: points.data,
          lunar: lunar.data,
        };
        const pack = (a: Float32Array | Uint8Array) => {
          const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
          let s = '';
          for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
          return btoa(s);
        };
        return {
          width,
          height,
          uniform,
          state: [...adaptation],
          whites: { ...whites, gains: [...whites.gains] },
          scene: pack(scene.data),
          points: pack(points.data),
          lunar: pack(lunar.data),
          shown: pack(shown),
        };
      } finally {
        queue.writeBuffer = write;
        context.getCurrentTexture = present;
        target?.destroy();
      }
    },
    { steps, dt },
  );
  return {
    ...raw,
    scene: floats(raw.scene),
    points: floats(raw.points),
    lunar: floats(raw.lunar),
    shown: new Uint8Array(Buffer.from(raw.shown, 'base64')),
  };
}

/** The passes of place.wgsl and display.wgsl on the frame last grabbed, its light changed: encoded RGB in codes, not rounded. */
export async function replay(page: Page, change: Change): Promise<Float32Array> {
  const packed = await page.evaluate(async (change) => {
    const scope = window as unknown as Scope,
      { renderer: r } = scope.stellune,
      { device } = r,
      { queue } = device,
      f = scope.frame!,
      { width, height } = f,
      display = r.display as unknown as { p: Pipelines; between: GPUSampler };
    const { p } = display,
      made: { destroy(): void }[] = [];
    const keep = <T extends { destroy(): void }>(x: T) => (made.push(x), x);
    const state = Float32Array.from(f.state as number[]),
      u = Float32Array.from(f.uniform as number[]);
    const { toScene = 0, toPoints = 0, dim = 1, point } = change;
    for (const i of [8, 9, 10, 48]) state[i]! *= dim;
    if (point) {
      // One place, no extent: all the samples at the centre of a disc drawn at its own size.
      u[43] = u[25]!;
      for (let i = 0; i < 24; i++) u.set([0, 0, 1 / 24], 64 + 4 * i);
      if (point === 'sun') {
        for (const [to, from] of [
          [4, 8],
          [5, 9],
          [6, 10],
          [7, 11],
          [47, 48],
        ] as const)
          state[to] = state[from]!;
        state[11] = 0;
        u.set(u.slice(20, 23), 16);
      } else state[7] = 0;
    }
    const unit = Math.min(1, 32768 / Math.max(state[0]! * u[27]!, 1e-30));
    const scene = Float32Array.from(f.scene),
      points = Float32Array.from(f.points),
      lunar = Float32Array.from(f.lunar);
    for (let i = 0; i < lunar.length; i++) {
      const light = lunar[i]! * dim;
      scene[i]! += toScene * light * state[13]!;
      points[i] = (points[i]! + toPoints * light * state[0]!) * unit;
      lunar[i] = (1 - toScene - toPoints) * light;
    }
    const texture = (data: Float32Array<ArrayBuffer>) => {
      const t = keep(
        device.createTexture({
          size: [width, height],
          format: 'rgba32float',
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        }),
      );
      queue.writeTexture({ texture: t }, data, { bytesPerRow: 16 * width }, [width, height]);
      return t.createView();
    };
    const buffer = (size: number, usage: number) => keep(device.createBuffer({ size, usage }));
    const { STORAGE, UNIFORM, COPY_DST, MAP_READ } = GPUBufferUsage;
    const eye = buffer(state.byteLength, STORAGE | COPY_DST),
      uniform = buffer(u.byteLength, UNIFORM | COPY_DST);
    queue.writeBuffer(eye, 0, state);
    queue.writeBuffer(uniform, 0, u);
    const [columns, rows] = [u[60]!, u[61]!],
      x = Math.ceil(columns / 8),
      y = Math.ceil(rows / 8),
      cells = columns * rows;
    const group = (layout: GPUBindGroupLayout, resources: (GPUBuffer | GPUTextureView | GPUSampler)[]) =>
      device.createBindGroup({
        layout,
        entries: resources.map((v, binding) => ({ binding, resource: v instanceof GPUBuffer ? { buffer: v } : v })),
      });
    const light = group(p.lightLayout, [uniform, texture(scene), eye, texture(points), texture(lunar)]);
    const own = [16 * cells, 16 * cells, 8 * cells, 32 * x * y, 32].map((size) => buffer(size, STORAGE));
    const place = group(p.placeLayout, own),
      seen = group(p.displayLayout, [r.targets!.whitesView, display.between, own[2]!]);
    const encoder = device.createCommandEncoder();
    for (const [pipeline, w, h] of [
      [p.placeLight, x, y],
      [p.placeTotal, 1, 1],
      [p.placeRows, x, y],
      [p.placeAsks, x, y],
    ] as const) {
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, light);
      pass.setBindGroup(1, place);
      pass.dispatchWorkgroups(w, h);
      pass.end();
    }
    const target = keep(
      device.createTexture({
        size: [width, height],
        format: 'rgba32float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      }),
    );
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }],
    });
    pass.setPipeline(await scope.float!);
    pass.setBindGroup(0, light);
    pass.setBindGroup(1, seen);
    pass.draw(3);
    pass.end();
    const bytesPerRow = Math.ceil((16 * width) / 256) * 256,
      staging = buffer(bytesPerRow * height, COPY_DST | MAP_READ);
    encoder.copyTextureToBuffer({ texture: target }, { buffer: staging, bytesPerRow }, [width, height]);
    queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const all = new Float32Array(staging.getMappedRange()),
      out = new Float32Array(3 * width * height);
    for (let j = 0; j < height; j++)
      for (let i = 0; i < width; i++)
        for (let c = 0; c < 3; c++) out[3 * (j * width + i) + c] = 255 * all[(j * bytesPerRow) / 4 + 4 * i + c]!;
    for (const m of made) m.destroy();
    const bytes = new Uint8Array(out.buffer);
    let s = '';
    for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(s);
  }, change);
  return floats(packed);
}
