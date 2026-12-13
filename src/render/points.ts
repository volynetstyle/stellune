// The stars and planets on the GPU (points.wgsl): the survey's stars that the view needs (src/render/starTiles.ts),
// the planets of this instant, the cull pass that places, refracts and tests each one and writes the instances and
// the indirect draw, and the points pass that draws them into the points target (src/render/pointScale.ts).
import { PLANETS } from '../astro/bodies.ts';
import type { Sky } from '../astro/sky.ts';
import type { Vec3 } from '../astro/vec.ts';
import type { StarSurvey } from '../astro/survey.ts';
import { StructWriter, uniformBuffer } from './gpu.ts';
import { dispatch, type Pipelines } from './pipelines.ts';
import { pointRadianceBound } from './pointScale.ts';
import { POOL, StarTiles } from './starTiles.ts';
import { writeView, type LightingState, type ViewState } from './state.ts';
import type { PlaceState } from './atmosphere.ts';
import type { GpuTimer } from './timer.ts';

export const MAX_BODIES = PLANETS.length;
const EMPTY_DRAW = new Uint32Array([6, 0, 0, 0]);

/** What the points pass needs of the frame's options. */
export interface PointOptions {
  refraction: boolean;
  eye: boolean;
  seeing: number;
  darkSkyLimit: number;
}

/** The view's half-extent across `size` pixels and the sprite margin, as the sine of its angle from the centre. */
function extent(v: ViewState, size: number, maxBend: number) {
  return Math.sin(Math.min(Math.PI / 2, v.k * Math.atan(v.pixelAngle * (size / 2 + v.margin) / v.k) + maxBend + 1e-4));
}

export class Points {
  readonly uniform: GPUBuffer;
  readonly bodies: GPUBuffer;
  readonly instances: GPUBuffer;
  readonly drawArgs: GPUBuffer;
  /** The survey's stars on the GPU, and the groups of them the cull pass is dispatched over. */
  readonly stars: StarTiles;
  readonly starGroups: GPUBuffer;
  private readonly writer = new StructWriter(208);
  private readonly bodyWriter = new StructWriter(96 * MAX_BODIES);
  /** The lighting version the bodies buffer holds. */
  bodiesVersion = -1;
  /** The points target's radiance bound (pointScale.ts) of the last frame drawn: adaptation reads that frame. */
  radiance = 0;
  /** The screen the stars are selected for, filled each frame. */
  private readonly clip = { right: [1, 0, 0] as Vec3, up: [0, 1, 0] as Vec3, x: 0, y: 0 };

  constructor(private readonly device: GPUDevice, private readonly p: Pipelines, survey: StarSurvey) {
    const B = GPUBufferUsage;
    this.uniform = uniformBuffer(device, 'point frame', this.writer.bytes);
    this.bodies = device.createBuffer({ label: 'bodies', size: 96 * MAX_BODIES, usage: B.STORAGE | B.COPY_DST });
    this.instances = device.createBuffer({ label: 'instances', size: 48 * (POOL + MAX_BODIES), usage: B.STORAGE });
    this.drawArgs = device.createBuffer({ label: 'draw args', size: 16, usage: B.STORAGE | B.INDIRECT | B.COPY_DST });
    this.stars = new StarTiles(device, survey);
    this.starGroups = device.createBuffer({
      label: 'visible star groups', size: this.stars.groups.byteLength, usage: B.STORAGE | B.COPY_DST,
    });
  }

  /** Culls on the GPU and draws indirect into `pass` (the points target). */
  draw(
    encoder: GPUCommandEncoder, atmosphere: GPUBindGroup, cull: GPUBindGroup, draw: GPUBindGroup, pass: GPURenderPassDescriptor,
    sky: Sky, l: LightingState, v: ViewState, place: PlaceState, options: PointOptions, horizonSin: number, time: number,
    timer?: GpuTimer,
  ) {
    const { device } = this;
    const planets = l.planets;
    if (this.bodiesVersion !== l.version) {
      const bw = this.bodyWriter.reset();
      for (const b of planets)
        bw.vec3(b.direction).float(b.angularRadius).s16(b.irradiance).vec3(b.toSun).float(b.phase);
      device.queue.writeBuffer(this.bodies, 0, bw.end());
      this.bodiesVersion = l.version;
    }
    const refraction = options.refraction;
    const pw = writeView(this.writer.reset(), v).float(time);
    pw.mat3(sky.gcrsToEnu).vec3(sky.observerAu).float(sky.yearsSinceJ2000).vec3(sky.beta).uint(POOL);
    pw.uint(planets.length)
      .uint(options.eye ? 0 : 1)
      .float(options.seeing)
      .float(options.darkSkyLimit);
    // Conservative cone to the farthest corner, including the sprite margin and
    // maximum atmospheric bending. Reject stars before refraction and projection.
    const maxBend = refraction ? place.maxBending : 0;
    const margin = v.margin;
    const corner = v.pixelAngle * Math.hypot(v.width / 2 + margin, v.height / 2 + margin);
    const cone = v.k * Math.atan(corner / v.k) + maxBend + 1e-4;
    pw.float(horizonSin)
      .float(refraction ? 1 : 0)
      .vec2(horizonSin - maxBend - 1e-4, Math.cos(Math.min(Math.PI, cone)));
    this.radiance = pointRadianceBound(v.pixelAngle, options.seeing, sky.planets, v.forward, cone);
    pw.vec3(sky.observer.fromSun).float(sky.observer.deflection).float(this.radiance);
    device.queue.writeBuffer(this.uniform, 0, pw.end());
    device.queue.writeBuffer(this.drawArgs, 0, EMPTY_DRAW);
    const floor = horizonSin - maxBend - 1e-4;
    // sin(theta)/rho decreases radially for k in [1,2]. The largest lateral
    // component on each axis occurs on that axis, capped at the hemisphere.
    const clip = this.clip;
    clip.right = v.right;
    clip.up = v.up;
    clip.x = extent(v, v.width, maxBend);
    clip.y = extent(v, v.height, maxBend);
    const changed = this.stars.select(sky.gcrsToEnu, v.forward, cone, floor, clip);
    if (changed && this.stars.count) {
      device.queue.writeBuffer(this.starGroups, 0, this.stars.groups, 0, this.stars.count);
    }
    dispatch(encoder, this.p.cull, 1 + this.stars.count, 1, atmosphere, cull, timer?.pass(this.p.cull.label));
    if (import.meta.env.DEV) pass.timestampWrites = timer?.pass('points');
    const points = encoder.beginRenderPass(pass);
    points.setPipeline(this.p.points);
    points.setBindGroup(0, atmosphere);
    points.setBindGroup(1, draw);
    points.drawIndirect(this.drawArgs, 0);
    points.end();
  }
}
