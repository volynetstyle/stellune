// For the checks and the dev server only (src/app/main.ts loads debug.ts under import.meta.env.DEV, so production builds
// leave it out): reading the renderer's targets back, and GPU pass timings for the benchmark. It reaches into the
// renderer's internals on purpose; nothing in the app depends on it.
import type { RenderState } from './frame.ts';
import { pointsScale } from './points.ts';
import { GpuTimer } from './timer.ts';

type Target = 'scene' | 'points' | 'mask' | 'lunar';

/** Half floats by their bits: a target read back holds a million of them. */
const HALF = Float32Array.from({ length: 2 ** 16 }, (_, h) => {
  const sign = h & 0x8000 ? -1 : 1,
    exponent = (h >> 10) & 0x1f,
    mantissa = h & 0x3ff;
  if (exponent === 0) return sign * mantissa * 2 ** -24;
  if (exponent === 31) return mantissa ? NaN : sign * Infinity;
  return sign * (1 + mantissa / 1024) * 2 ** (exponent - 15);
});

export interface Inspected {
  /**
   * A rectangle of a target as RGBA floats, rows top to bottom, from the last frame: the scene (XYZV ×
   * adaptation[13]), the stars and planets (`points`, XYZV × adaptation[0], its unit's scale divided out:
   * points.ts), the `mask` (sky visibility and the absolute XYZ of the sunlit Moon, cd/m²) or the `lunar` light (absolute
   * XYZV; zero without the Moon).
   */
  readScene(
    x: number,
    y: number,
    w: number,
    h: number,
    target?: Target,
  ): Promise<{ width: number; height: number; data: Float32Array }>;
  /** One column of the sky map (XYZV per row). */
  readColumn(u: number): Promise<Float32Array>;
  /** The white of every place of a magnified view (shaders/white.wgsl): three CAT02 gains and a 1 for each cell of
   *  `cell` target pixels; none while one state serves the whole view. */
  readWhites(): Promise<{ columns: number; rows: number; cell: number; gains: Float32Array }>;
  /** Times every pass from now on (benchmarks); needs the 'timestamp-query' feature, which only dev builds request. */
  enableTimer(): boolean;
}

/** The renderer with the readbacks and the timer added: what the checks see as `stellune.renderer`. */
export function inspect(r: RenderState): RenderState & Inspected {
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
      const radiance = r.points.radiance;
      const exposure = target === 'points' ? r.readAdaptation() : undefined;
      // The mask in R, then the lunar XYZ from a target of its own, which a view without the Moon does not have.
      const lunar = (target === 'mask' || target === 'lunar') && r.scene.lunar ? t.lunar : undefined;
      const texture = target === 'points' ? t.points : target === 'mask' || target === 'lunar' ? lunar : t.hdr;
      const read = async (source: GPUTexture, stride: number) =>
        new Uint16Array(
          await readBack(stride * h, (e, buffer) =>
            e.copyTextureToBuffer({ texture: source, origin: [x, y] }, { buffer, bytesPerRow: stride }, [w, h]),
          ),
        );
      const maskStride = Math.ceil((w * 2) / 256) * 256;
      const [halves, mask] = await Promise.all([
        texture && read(texture, bytesPerRow),
        target === 'mask' ? read(t.mask, maskStride) : undefined,
      ]);
      const unit = exposure ? 1 / pointsScale((await exposure)[0]!, radiance) : 1;
      const data = new Float32Array(w * h * 4);
      for (let row = 0; row < h; row++) {
        for (let i = 0; i < w * 4; i++) {
          const from = mask ? i - 1 : i;
          const half =
            mask && i % 4 === 0
              ? mask[(row * maskStride) / 2 + i / 4]!
              : halves
                ? halves[(row * bytesPerRow) / 2 + from]!
                : 0;
          data[row * w * 4 + i] = HALF[half]! * unit;
        }
      }
      return { width: w, height: h, data };
    },
    async readColumn(u) {
      const texture = r.skyMap.live.texture;
      const x = Math.max(0, Math.min(texture.width - 1, Math.floor(u * texture.width)));
      const all = new Float32Array(
        await readBack(256 * texture.height, (e, buffer) => {
          // Photometry can request directions outside the current view.
          const column = Uint32Array.from({ length: 32 }, (_, row) => row * 64 + (x >> 3));
          r.skyMap.fillLive(e, r.atmosphere.group, column);
          e.copyTextureToBuffer({ texture, origin: [x, 0] }, { buffer, bytesPerRow: 256 }, [1, texture.height]);
        }),
      );
      // One rgba32float texel per 256-byte row.
      const out = new Float32Array(texture.height * 4);
      for (let y = 0; y < texture.height; y++) out.set(all.subarray(y * 64, y * 64 + 4), y * 4);
      return out;
    },
    async readWhites() {
      const grid = r.display.whites,
        texture = r.targets?.whites;
      if (!grid || !texture) return { columns: 0, rows: 0, cell: 0, gains: new Float32Array() };
      const { columns, rows, cell } = grid,
        bytesPerRow = Math.ceil((columns * 8) / 256) * 256;
      const halves = new Uint16Array(
        await readBack(bytesPerRow * rows, (e, buffer) =>
          e.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [columns, rows]),
        ),
      );
      const gains = Float32Array.from(
        { length: 4 * columns * rows },
        (_, i) => 1 + HALF[halves[(Math.floor(i / (4 * columns)) * bytesPerRow) / 2 + (i % (4 * columns))]!]!,
      );
      return { columns, rows, cell, gains };
    },
    enableTimer() {
      if (GpuTimer.supported(r.device)) r.timer ??= new GpuTimer(r.device);
      return !!r.timer;
    },
  };
  return Object.assign(r, tools);
}
