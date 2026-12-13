// For the checks and the dev server only (src/app/main.ts imports it under import.meta.env.DEV, so production builds
// leave it out): reading the renderer's targets back, and GPU pass timings for the benchmark. It reaches into the
// renderer's internals on purpose; nothing in the app depends on it.
import type { Renderer } from './renderer.ts';
import { pointsScale } from './pointScale.ts';
import { GpuTimer } from './timer.ts';

type Target = 'scene' | 'points' | 'mask';

/** The renderer's own state these readbacks need. */
interface Internals {
  device: GPUDevice;
  targets?: { width: number; height: number; hdr: GPUTexture; mask: GPUTexture; points: GPUTexture };
  pointsRadiance: number;
  live: { texture: GPUTexture };
  skyState: { built?: unknown };
  fillSky(encoder: GPUCommandEncoder, writer: unknown, snap: unknown, tiles?: Uint32Array, count?: number): void;
  timer?: GpuTimer;
}

export interface Inspected {
  /**
   * A rectangle of a target as RGBA floats, rows top to bottom, from the last frame: the scene (XYZV ×
   * adaptation[13]), the stars and planets (`points`, XYZV × adaptation[0], its unit's scale divided out:
   * pointScale.ts) or the `mask` (sky visibility and the absolute XYZ of the sunlit Moon, cd/m²).
   */
  readScene(x: number, y: number, w: number, h: number, target?: Target): Promise<{ width: number; height: number; data: Float32Array }>;
  /** One column of the sky map (XYZV per row). */
  readColumn(u: number): Promise<Float32Array>;
  /** Times every pass from now on (benchmarks); needs the 'timestamp-query' feature, which only dev builds request. */
  enableTimer(): boolean;
}

/** The renderer with the readbacks and the timer added: what the checks see as `stellune.renderer`. */
export function inspect(renderer: Renderer): Renderer & Inspected {
  const r = renderer as unknown as Internals;
  const readBack = async (size: number, copy: (encoder: GPUCommandEncoder, buffer: GPUBuffer) => void) => {
    const staging = r.device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const encoder = r.device.createCommandEncoder();
    copy(encoder, staging);
    r.device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const bytes = staging.getMappedRange().slice(0);
    staging.destroy();
    return bytes;
  };
  const tools: Inspected = {
    async readScene(x, y, w, h, target = 'scene') {
      const t = r.targets;
      if (!t) throw new Error('no frame yet');
      x = Math.max(0, Math.min(t.width - 1, Math.floor(x)));
      y = Math.max(0, Math.min(t.height - 1, Math.floor(y)));
      w = Math.max(1, Math.min(t.width - x, Math.floor(w)));
      h = Math.max(1, Math.min(t.height - y, Math.floor(h)));
      const bytesPerRow = Math.ceil((w * 8) / 256) * 256;
      // The points target's unit, as display.wgsl divides it out: the exposure and bound of the frame it holds, both
      // taken with the copy, before another frame can be drawn.
      const radiance = r.pointsRadiance;
      const exposure = target === 'points' ? renderer.readAdaptation() : undefined;
      const texture = target === 'points' ? t.points : target === 'mask' ? t.mask : t.hdr;
      const halves = new Uint16Array(
        await readBack(bytesPerRow * h, (e, buffer) => e.copyTextureToBuffer({ texture, origin: [x, y] }, { buffer, bytesPerRow }, [w, h])),
      );
      const unit = exposure ? 1 / pointsScale((await exposure)[0]!, radiance) : 1;
      const data = new Float32Array(w * h * 4);
      for (let row = 0; row < h; row++) {
        for (let i = 0; i < w * 4; i++) data[row * w * 4 + i] = halfToFloat(halves[(row * bytesPerRow) / 2 + i]!) * unit;
      }
      return { width: w, height: h, data };
    },
    async readColumn(u) {
      const texture = r.live.texture;
      const x = Math.max(0, Math.min(texture.width - 1, Math.floor(u * texture.width)));
      const all = new Float32Array(
        await readBack(256 * texture.height, (e, buffer) => {
          // Photometry can request directions outside the current view.
          const column = Uint32Array.from({ length: 32 }, (_, row) => row * 64 + (x >> 3));
          if (r.skyState.built) r.fillSky(e, r.live, r.skyState.built, column, column.length);
          e.copyTextureToBuffer({ texture, origin: [x, 0] }, { buffer, bytesPerRow: 256 }, [1, texture.height]);
        }),
      );
      // One rgba32float texel per 256-byte row.
      const out = new Float32Array(texture.height * 4);
      for (let y = 0; y < texture.height; y++) out.set(all.subarray(y * 64, y * 64 + 4), y * 4);
      return out;
    },
    enableTimer() {
      if (GpuTimer.supported(r.device)) r.timer ??= new GpuTimer(r.device);
      return !!r.timer;
    },
  };
  return Object.assign(renderer, tools);
}

function halfToFloat(h: number) {
  const sign = h & 0x8000 ? -1 : 1,
    exponent = (h >> 10) & 0x1f,
    mantissa = h & 0x3ff;
  if (exponent === 0) return sign * mantissa * 2 ** -24;
  if (exponent === 31) return mantissa ? NaN : sign * Infinity;
  return sign * (1 + mantissa / 1024) * 2 ** (exponent - 15);
}
