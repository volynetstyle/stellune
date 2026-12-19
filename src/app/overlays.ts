import { footprint, type LineLayer, type PointLayer } from '../astro/atlas.ts';
import {
  bodyIds,
  bodyOf,
  direction,
  layerOf,
  loadAtlas,
  magnitude,
  observedBody,
  position,
  shape,
  type Catalog,
  type Layer,
  type ObjectId,
} from '../astro/catalog.ts';
import type { Sky } from '../astro/sky.ts';
import { DEG, dot, mul, transpose, type Vec3 } from '../astro/vec.ts';
import type { Options } from '../render/state.ts';
import type { RenderState } from '../render/frame.ts';

const extent = (size: number, k: number, pixel: number) =>
  Math.sin(Math.min(Math.PI / 2, k * Math.atan((size * pixel) / 2 / k))) + 0.065;

/** A name the atlas asks for, at a pixel of the canvas; labels.ts finds its place. */
export interface AtlasName { target: ObjectId; x: number; y: number; area: boolean; selected: boolean }

/** The atlas layers and the selected object, drawn over the sky. */
export class Overlays {
  readonly enabled = new Set<Layer>();
  /** Apparent directions of the line layers' vertices in the sky they were made for. */
  private seen = {
    sky: undefined as Sky | undefined,
    table: undefined as unknown,
    lines: new Map<LineLayer, (Vec3 | undefined)[]>(),
  };
  private readonly outlines = new Map<ObjectId, Vec3[]>();
  private changes = 0;
  selected?: ObjectId;
  hits: { x: number; y: number; target: ObjectId }[] = [];
  /** What the last draw() marked and wants named, the selected object last. */
  readonly names: AtlasName[] = [];

  constructor(private readonly catalog: Catalog) {
    for (const box of document.querySelectorAll<HTMLInputElement>('[data-layer]')) {
      const layer = box.dataset.layer as Layer;
      box.onchange = () => {
        if (box.checked) {
          this.enabled.add(layer);
          void this.load();
        } else this.enabled.delete(layer);
        this.changes++;
      };
    }
  }
  /** The Sun, the Moon and the planets. */
  get bodies() {
    return bodyIds(this.catalog);
  }
  /** Changes whenever what the overlay shows may have changed. */
  get revision() {
    return this.changes + this.catalog.revision + this.catalog.survey.identifications;
  }
  async load() {
    try {
      return await loadAtlas(this.catalog);
    } catch {
      document.getElementById('catalogStatus')!.textContent = 'Some catalogues are offline. Toggle a layer to retry.';
    }
  }
  select(target?: ObjectId) {
    this.selected = target;
    this.changes++;
  }

  draw(ctx: CanvasRenderingContext2D, sky: Sky, renderer: RenderState, options: Options, ratio: number) {
    this.hits.length = this.names.length = 0;
    if (!this.enabled.size && this.selected === undefined) return;
    const { catalog: c } = this;
    const atlas = c.atlas;
    const view = renderer.view;
    const { width: w, height: h, forward, right, up, k, pixelAngle: pixel, corner: cone } = view;
    const inv = transpose(sky.gcrsToEnu);
    const look = mul(inv, forward),
      side = mul(inv, right),
      top = mul(inv, up);

    const width = extent(w, k, pixel),
      height = extent(h, k, pixel);
    const table = options.refraction ? renderer.refractionTable : undefined;
    if (this.seen.sky !== sky || this.seen.table !== table) this.seen = { sky, table, lines: new Map() };
    const horizon = renderer.frame.horizonSin;
    const point = (d: Vec3) => {
      if (d[2] < horizon || (options.terrain && renderer.terrainHides(d))) return;
      const c = dot(d, forward),
        x = dot(d, right),
        y = dot(d, up);
      if (k === 1 && c <= 0) return;
      if (k === 1) return { x: w / 2 + x / (c * pixel), y: h / 2 - y / (c * pixel) };
      const r = Math.sqrt(x * x + y * y);
      const theta = Math.atan2(r, c);
      if (theta >= k * Math.PI * 0.4995) return;
      const f = r > 0 ? (k * Math.tan(theta / k)) / r : 1;
      return { x: w / 2 + (x * f) / pixel, y: h / 2 - (y * f) / pixel };
    };
    const project = (u: Vec3) => point(renderer.apparent(mul(sky.gcrsToEnu, u), options.refraction));
    const at = (v: Float64Array, i: number): Vec3 => [v[3 * i]!, v[3 * i + 1]!, v[3 * i + 2]!];
    // Bucket centres are other members, so the bound is the full width of a
    // HEALPix order-3 pixel plus the 2° segment length and atmospheric bending.
    const each = (layer: PointLayer | LineLayer, place: (i: number) => Vec3, fn: (i: number) => void) => {
      const min = Math.cos(Math.min(Math.PI, cone + 0.32)),
        limit = Math.cos(Math.min(Math.PI, cone + 0.095));
      for (let b = 0; b + 1 < layer.start.length; b++) {
        const center = at(layer.centre, b);
        if (dot(center, look) < min || dot(center, sky.gcrsToEnu[2]) < horizon - 0.32) continue;
        for (let i = layer.start[b]!; i < layer.start[b + 1]!; i++) {
          const u = place(i);
          if (
            dot(u, look) >= limit &&
            dot(u, sky.gcrsToEnu[2]) >= horizon - 0.095 &&
            Math.abs(dot(u, side)) <= width &&
            Math.abs(dot(u, top)) <= height
          )
            fn(i);
        }
      }
    };
    ctx.save();
    ctx.lineWidth = ratio;
    if (atlas)
      for (const name of ['bounds', 'lines'] as const) {
        if (!this.enabled.has(name)) continue;
        const layer = atlas[name];
        let seen = this.seen.lines.get(layer);
        if (!seen) this.seen.lines.set(layer, (seen = []));
        const vertex = (v: number) => {
          if (!(v in seen)) seen[v] = renderer.apparent(mul(sky.gcrsToEnu, at(layer.vertex, v)), options.refraction);
          return point(seen[v]!);
        };
        ctx.strokeStyle = name === 'bounds' ? '#94b9df54' : '#a6d4ff91';
        ctx.beginPath();
        each(
          layer,
          (i) => at(layer.vertex, layer.a[i]!),
          (i) => {
            const start = vertex(layer.a[i]!),
              end = vertex(layer.b[i]!);
            if (!start || !end) return;
            ctx.moveTo(start.x, start.y);
            ctx.lineTo(end.x, end.y);
          },
        );
        ctx.stroke();
      }
    const occupied = new Set<number>();
    const bonus = Math.max(0, Math.log2((65 * DEG) / view.fov)) * 2.5;
    const render = (target: ObjectId, layer: Layer | undefined, selected = false) => {
      const m = magnitude(c, target, sky);
      if (!selected && layer !== 'figures' && (m ?? 11) > (layer === 'hosts' ? 7 : 6) + bonus) return;
      // A star whose tile is not resident has no place yet.
      const d = direction(c, sky, target);
      if (!d) return;
      const p = point(renderer.apparent(d, options.refraction));
      const accent = selected ? '#ffe3a2' : layer === 'hosts' ? '#8ae1cb' : layer === 'deep' ? '#e7bc8d' : '#b4d0ef';
      ctx.strokeStyle = ctx.fillStyle = accent;
      const s = shape(c, target),
        u = position(c, target);
      if (s && u && (selected || view.fov < 30 * DEG) && (s.major * DEG) / 60 > pixel * ratio * 5) {
        let outline = this.outlines.get(target);
        if (!outline) this.outlines.set(target, (outline = footprint(u, s.major, s.minor, s.pa ?? 0)));
        ctx.beginPath();
        let move = true;
        for (const u of outline) {
          const v = project(u);
          if (!v) {
            move = true;
            continue;
          }
          if (move) ctx.moveTo(v.x, v.y);
          else ctx.lineTo(v.x, v.y);
          move = false;
        }
        ctx.stroke();
      }
      if (!p || p.x < 0 || p.y < 0 || p.x > w || p.y > h) return;
      const { x, y } = p;
      const cell = Math.floor(x / (ratio * 26)) + 4096 * Math.floor(y / (ratio * 24));
      if (!selected && occupied.has(cell)) return;
      occupied.add(cell);
      this.hits.push({ x: x / ratio, y: y / ratio, target });
      // A disc larger than the ring marks itself.
      const disc = bodyOf(c, target) === 'moon' ? renderer.frame.moonRadius : (observedBody(c, sky, target)?.angularRadius ?? 0);
      if ((layer !== 'figures' || selected) && disc <= 10 * ratio * pixel) {
        ctx.beginPath();
        ctx.arc(x, y, (selected ? 10 : layer === 'hosts' ? 3 : 4) * ratio, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (selected || layer === 'figures' || (view.fov < 10 * DEG && this.hits.length <= 10)) {
        this.names.push({ target, x, y, area: layer === 'figures', selected });
      }
    };
    if (atlas)
      for (const layer of ['figures', 'deep', 'hosts'] as const) {
        if (!this.enabled.has(layer)) continue;
        const index = atlas[layer];
        each(
          index,
          (i) => at(index.direction, i),
          (i) => {
            const t = index.object[i]!;
            if (t !== this.selected) render(t, layer);
          },
        );
      }
    if (this.selected !== undefined) render(this.selected, layerOf(c, this.selected), true);
    ctx.restore();
  }
}
