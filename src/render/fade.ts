// The picture changes at once where something has come that nobody saw coming: a landscape, the map of the Milky Way or of the
// Moon, the stars of a tile, the air of another place. The last picture then stays over the new one and gives way to it.
// The new one is drawn as always, and what is left at the end is that and nothing else. The observer never moves, so while
// the camera turns the last picture is still right in every direction it holds: it is turned with the ground, or with the
// sky where a view holds nothing else.
import { identity, matmulInto, matmulTransposedInto, type Mat3 } from '../astro/vec.ts';
import type { Display } from './display.ts';
import { bindGroup, StructWriter, uniformBuffer } from './gpu.ts';
import type { Pipelines } from './pipelines.ts';
import type { Projection } from './projection.ts';

/** In this time, s, the share of the last picture falls to 1/e. It falls at once and then ever slower, so that a change that
 *  comes in many parts goes on all the while: with a slow beginning each part would hold up those before it. */
export const FADE_TIME = 0.2;
/** The time that a frame may count for, s, and the first one of a change, before which nobody has seen any of it. */
const LONGEST = 1 / 20,
  FIRST = 1 / 60;
/** A share under half a step of the display. */
const GONE = 1 / 512;
/** So little motion, pixels, is none: the last picture is then read as it is, texel by texel. */
const STILL = 0.02;
/** The most of the last picture's edge that is faded out as the view leaves it, in half heights. */
const FEATHER = 0.05;
/** A sky that has turned so far at once, in half heights, is that of another place or time: the ground still stands there. */
const ELSEWHERE = 1;
/** Between two pictures kept because of stars, s: their tiles come one after another. */
const APART = 0.1;

/** What is left of the last picture `dt` seconds after `share` of it. */
export function shareAfter(share: number, dt: number, first: boolean) {
  const left = share * Math.exp(-Math.min(dt, first ? FIRST : LONGEST) / FADE_TIME);
  return left < GONE ? 0 : left;
}

/** Where a picture was taken: the axes of the camera (right, up, forward) on the ground and among the stars, and the
 *  projection. */
export interface Sight {
  readonly ground: Mat3;
  readonly stars: Mat3;
  edge: number;
  k: number;
}
export const createSight = (): Sight => ({ ground: identity(), stars: identity(), edge: 1, k: 1 });
const axes = identity();
export function sightInto(out: Sight, { right, up, forward, edge, k }: Projection, gcrsToEnu: Mat3) {
  axes[0] = right;
  axes[1] = up;
  axes[2] = forward;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out.ground[r]![c] = axes[r]![c]!;
  matmulInto(out.stars, axes, gcrsToEnu);
  out.edge = edge;
  out.k = k;
  return out;
}
/** From the camera's axes in one sight to those in another, for what moves with the stars or stands on the ground. */
export const turnInto = (out: Mat3, now: Sight, last: Sight, withStars: boolean) =>
  withStars ? matmulTransposedInto(out, last.stars, now.stars) : matmulTransposedInto(out, last.ground, now.ground);
/** About how far the picture has moved between two sights where it has most, in half heights. */
export function moved(turn: Mat3, now: Sight, last: Sight, aspect: number) {
  const centre = turn[2][2] > 0 ? Math.hypot(turn[0][2], turn[1][2]) / now.edge : Infinity,
    around = Math.abs(turn[0][1]) + Math.abs(turn[0][0] - 1);
  return centre + Math.hypot(1, aspect) * (around + Math.abs(last.edge / now.edge - 1));
}

interface Picture {
  readonly texture: GPUTexture;
  readonly view: GPUTextureView;
  readonly group: GPUBindGroup;
}

export class Fade {
  /** What is left of the last picture, 1 to 0. */
  share = 0;
  /** No frame has been drawn under it yet. */
  private first = false;
  /** It turns with the stars, and not with the ground. */
  private withStars = false;
  /** Since the last picture was kept, s. */
  private age = Infinity;
  private pipeline?: GPURenderPipeline;
  private begun = false;
  private readonly writer = new StructWriter(80);
  /** Made with the first picture that is kept. */
  private uniform?: GPUBuffer;
  private between?: GPUSampler;
  /** The last picture, and room for that which follows it while it is still seen. */
  private pictures: Picture[] = [];
  /** Where the last frame was taken, if there was one, and where the picture kept. */
  private seen: Sight = createSight();
  private kept: Sight = createSight();
  private any = false;
  private readonly turn = identity();

  constructor(
    private readonly device: GPUDevice,
    private readonly p: Pipelines,
    private readonly display: Display,
  ) {}

  /** Has its program compiled. Until then, and without it, the picture changes at once. */
  private begin() {
    if (this.begun) return;
    this.begun = true;
    this.p.createFade().then(
      (pipeline) => (this.pipeline = pipeline),
      (error) => console.warn('Pictures change at once:', error),
    );
  }

  /** A picture was kept a moment ago. The next one does better to wait for more. */
  get fresh() {
    return this.age < APART;
  }

  /** The target has changed, or the last frame has not reached it. */
  forget() {
    this.any = false;
    this.age = Infinity;
    this.end();
  }
  private end() {
    this.share = 0;
    for (const { texture } of this.pictures) texture.destroy();
    this.pictures = [];
  }

  private picture(width: number, height: number): Picture {
    const { device } = this;
    this.uniform ??= uniformBuffer(device, 'fade', this.writer.bytes);
    this.between ??= device.createSampler({ label: 'last picture', magFilter: 'linear', minFilter: 'linear' });
    const texture = device.createTexture({
      label: 'last picture',
      size: [width, height],
      format: this.display.surface.format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    const view = texture.createView();
    const layout = this.pipeline!.getBindGroupLayout(0),
      group = bindGroup(device, 'fade', layout, [this.uniform, view, this.between]);
    return { texture, view, group };
  }

  /**
   * The next frame shows something new: keeps the last one as it was on screen. `group` is what its display pass has read.
   * It is made again from that, for a canvas cannot be read back: so before anything of the next frame goes to the GPU, and
   * before the display's uniform is written.
   */
  keep(group: GPUBindGroup, width: number, height: number) {
    if (!this.any || !this.pipeline) return;
    const [last, room] = this.pictures,
      next = room ?? this.picture(width, height);
    const encoder = this.device.createCommandEncoder({ label: 'last picture' });
    this.display.again(encoder, next.view, group, last && this.share ? this.over : undefined);
    this.device.queue.submit([encoder.finish()]);
    this.pictures = last ? [next, last] : [next];
    [this.kept, this.seen] = [this.seen, this.kept];
    this.share = 1;
    this.first = true;
    this.age = 0;
  }

  /**
   * Every frame, after keep() if there was anything new, `dt` seconds after the frame before: what the display pass draws
   * over its picture, if anything of the last one is left. `above`: the view holds nothing of the ground.
   */
  next(view: Projection, gcrsToEnu: Mat3, above: boolean, dt: number) {
    this.begin();
    const now = sightInto(this.seen, view, gcrsToEnu),
      { kept, turn, writer } = this;
    this.any = true;
    this.age += dt;
    if (!this.share) return undefined;
    const aspect = view.width / view.height;
    if (this.first) this.withStars = above && moved(turnInto(turn, now, kept, true), now, kept, aspect) < ELSEWHERE;
    this.share = shareAfter(this.share, dt, this.first);
    this.first = false;
    if (!this.share) {
      this.end();
      return undefined;
    }
    const far = moved(turnInto(turn, now, kept, this.withStars), now, kept, aspect);
    writer.reset().mat3(turn).vec2(view.width, view.height).float(now.edge).float(now.k).float(kept.edge).float(kept.k);
    writer.float(this.share).float((far * view.height) / 2 < STILL ? 0 : Math.min(FEATHER, far));
    this.device.queue.writeBuffer(this.uniform!, 0, writer.end());
    return this.over;
  }

  private readonly over = (pass: GPURenderPassEncoder) => {
    pass.setPipeline(this.pipeline!);
    pass.setBindGroup(0, this.pictures[0]!.group);
    pass.draw(3);
  };
}
