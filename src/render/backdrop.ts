// What lies behind the labels: the frame as displayed, reduced on the GPU to a small grid of luma means and deviations
// and read back. Made only when asked for, at most one at a time; a page without labels never compiles it.
// It answers for the view it was made in, so a caller projects with `view`, not with the current one.
import type { Pipelines } from './pipelines.ts';
import type { Projection } from './projection.ts';

/** As BACKDROP in display.wgsl. Each row is 512 bytes, a multiple of the 256 that copies require. */
export const BACKDROP_WIDTH = 128,
  BACKDROP_HEIGHT = 64;

/** Mean and deviation (encoded luma, 0…1) of a box of the grid, in cells; RGBA8 cells holding the same two in R and G. */
export function measureInto(out: [number, number], cells: Uint8Array, x0: number, y0: number, x1: number, y1: number) {
  const left = Math.max(0, Math.floor(x0)),
    right = Math.min(BACKDROP_WIDTH, Math.max(Math.ceil(x1), Math.floor(x0) + 1));
  const top = Math.max(0, Math.floor(y0)),
    bottom = Math.min(BACKDROP_HEIGHT, Math.max(Math.ceil(y1), Math.floor(y0) + 1));
  let n = 0,
    sum = 0,
    squares = 0;
  for (let y = top; y < bottom; y++)
    for (let x = left; x < right; x++) {
      const i = 4 * (y * BACKDROP_WIDTH + x),
        mean = cells[i]! / 255,
        deviation = cells[i + 1]! / 255;
      n++;
      sum += mean;
      squares += mean * mean + deviation * deviation;
    }
  if (!n) return false;
  out[0] = sum / n;
  out[1] = Math.sqrt(Math.max(0, squares / n - out[0] ** 2));
  return true;
}

export class Backdrop {
  readonly cells = new Uint8Array(4 * BACKDROP_WIDTH * BACKDROP_HEIGHT);
  /** The view the cells show; `height` pixels of it are `cssHeight` CSS pixels. */
  readonly view: Projection = {
    forward: [0, 1, 0],
    right: [1, 0, 0],
    up: [0, 0, 1],
    k: 1,
    edge: 1,
    width: 1,
    height: 1,
  };
  cssHeight = 1;
  /** Grows with every grid read. */
  version = 0;
  private wanted = false;
  private busy = false;
  /** A frame with a grid is being made. */
  private drawn = false;
  private pipeline?: GPURenderPipeline;
  private texture?: GPUTexture;
  private buffer?: GPUBuffer;
  private pass?: GPURenderPassDescriptor;
  private readonly next: Projection = { ...this.view };
  private nextCssHeight = 1;

  constructor(
    private readonly device: GPUDevice,
    private readonly p: Pipelines,
  ) {}

  /** Asks for the next frame's grid; false while the last one is still on its way. */
  request() {
    if (this.busy) return false;
    if (!this.pipeline) {
      this.busy = true;
      // Labels do without a grid: a failure leaves this busy for good.
      this.p.createBackdrop().then(
        (pipeline) => {
          this.pipeline = pipeline;
          this.busy = false;
        },
        (error) => console.warn('No label backdrop:', error),
      );
      return false;
    }
    this.wanted = true;
    return true;
  }

  /** Adds the grid of this frame, if asked for. `light` and `places`: what the display pass reads. */
  draw(encoder: GPUCommandEncoder, light: GPUBindGroup, places: GPUBindGroup, view: Projection, cssHeight: number) {
    if (!this.wanted || !this.pipeline) return false;
    this.wanted = false;
    this.busy = this.drawn = true;
    const size = [BACKDROP_WIDTH, BACKDROP_HEIGHT] as const,
      bytes = this.cells.byteLength;
    this.texture ??= this.device.createTexture({
      label: 'backdrop',
      size,
      format: 'rgba8unorm',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    this.buffer ??= this.device.createBuffer({
      label: 'backdrop',
      size: bytes,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    this.pass ??= {
      label: 'backdrop',
      colorAttachments: [{ view: this.texture.createView(), loadOp: 'clear', storeOp: 'store' }],
    };
    const { next } = this;
    for (let i = 0; i < 3; i++) {
      next.forward[i] = view.forward[i]!;
      next.right[i] = view.right[i]!;
      next.up[i] = view.up[i]!;
    }
    next.k = view.k;
    next.edge = view.edge;
    next.width = view.width;
    next.height = view.height;
    this.nextCssHeight = cssHeight;
    const pass = encoder.beginRenderPass(this.pass);
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, light);
    pass.setBindGroup(1, places);
    pass.draw(3);
    pass.end();
    encoder.copyTextureToBuffer(
      { texture: this.texture },
      { buffer: this.buffer, bytesPerRow: 4 * BACKDROP_WIDTH },
      size,
    );
    return true;
  }

  /** The frame was not submitted: its grid is still to be made. */
  forget() {
    if (!this.drawn) return;
    this.drawn = this.busy = false;
    this.wanted = true;
  }

  /** After the frame's submission, when draw() added a grid to it. */
  collect() {
    const buffer = this.buffer!;
    this.drawn = false;
    buffer.mapAsync(GPUMapMode.READ).then(
      () => {
        this.cells.set(new Uint8Array(buffer.getMappedRange()));
        buffer.unmap();
        Object.assign(this.view, this.next, {
          forward: [...this.next.forward],
          right: [...this.next.right],
          up: [...this.next.up],
        });
        this.cssHeight = this.nextCssHeight;
        this.version++;
        this.busy = false;
      },
      () => {
        /* The device is lost. */
      },
    );
  }
}
