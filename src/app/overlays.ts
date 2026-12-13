import { footprint, type LayerIndex, type Segment } from '../astro/atlas.ts';
import { direction, magnitude, type Layer, type SkyObject } from '../astro/objects.ts';
import type { Catalogue, Registry } from '../astro/registry.ts';
import type { Sky } from '../astro/sky.ts';
import { DEG, dot, mul, transpose, type Vec3 } from '../astro/vec.ts';
import { centrePixelAngle, projectionK, viewBasis, type View } from '../render/projection.ts';
import type { Renderer, Options } from '../render/renderer.ts';

const CATALOGUE: Record<Layer, Catalogue> = {
  deep: 'deep-sky',
  hosts: 'exoplanets',
  figures: 'constellations',
  lines: 'constellations',
  bounds: 'constellations',
};

/** The atlas layers and the selected object, drawn over the sky. */
export class Overlays {
  readonly enabled = new Set<Layer>();
  private directions = new WeakMap<Vec3, Vec3>();
  private readonly outlines = new WeakMap<SkyObject, Vec3[]>();
  private lastSky?: Sky;
  private lastTable?: unknown;
  private changes = 0;
  selected?: SkyObject;
  hits: { x: number; y: number; target: SkyObject }[] = [];

  constructor(private readonly registry: Registry) {
    for (const box of document.querySelectorAll<HTMLInputElement>('[data-layer]')) {
      const layer = box.dataset.layer as Layer;
      box.onchange = () => {
        if (box.checked) {
          this.enabled.add(layer);
          void this.load(layer);
        } else this.enabled.delete(layer);
        this.changes++;
      };
    }
  }
  /** The Sun, the Moon and the planets. */
  get bodies() {
    return this.registry.bodies;
  }
  /** Changes whenever what the overlay shows may have changed. */
  get revision() {
    return this.changes + this.registry.revision;
  }
  load(layer: Layer) {
    return this.registry.load(CATALOGUE[layer]).catch(() => {
      document.getElementById('catalogStatus')!.textContent = 'Some catalogues are offline. Toggle a layer to retry.';
    });
  }
  select(target?: SkyObject) {
    this.selected = target;
    this.changes++;
  }

  draw(ctx: CanvasRenderingContext2D, sky: Sky, renderer: Renderer, view: View, options: Options, ratio: number) {
    this.hits.length = 0;
    if (!this.enabled.size && !this.selected) return;
    const { atlas } = this.registry;
    const w = ctx.canvas.width,
      h = ctx.canvas.height;
    const { forward, right, up } = viewBasis(view),
      k = projectionK(view.fov),
      pixel = centrePixelAngle(view.fov, h);
    const cone = k * Math.atan((Math.hypot(w, h) * pixel * 0.5) / k);
    const inv = transpose(sky.gcrsToEnu);
    const look = mul(inv, forward),
      side = mul(inv, right),
      top = mul(inv, up);
    const extent = (size: number) => Math.sin(Math.min(Math.PI / 2, k * Math.atan((size * pixel) / 2 / k))) + 0.065;
    const width = extent(w),
      height = extent(h);
    const table = options.refraction ? renderer.refractionTable : undefined;
    if (this.lastSky !== sky || this.lastTable !== table) {
      this.lastSky = sky;
      this.lastTable = table;
      this.directions = new WeakMap();
    }
    const horizon = Math.sin(renderer.refractionTable?.horizonApparent ?? 0);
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
    const project = (u: Vec3) => {
      let d = this.directions.get(u);
      if (!d) {
        d = renderer.apparent(mul(sky.gcrsToEnu, u), options.refraction);
        this.directions.set(u, d);
      }
      return point(d);
    };
    // Bucket centres are other members, so the bound is the full width of a
    // HEALPix order-3 pixel plus the 2° segment length and atmospheric bending.
    const each = <T>(index: LayerIndex<T>, at: (item: T) => Vec3, fn: (item: T) => void) => {
      const min = Math.cos(Math.min(Math.PI, cone + 0.32)),
        limit = Math.cos(Math.min(Math.PI, cone + 0.095));
      for (const { center, items } of index.list) {
        if (dot(center, look) < min || dot(center, sky.gcrsToEnu[2]) < horizon - 0.32) continue;
        for (const item of items) {
          const u = at(item);
          if (
            dot(u, look) >= limit &&
            dot(u, sky.gcrsToEnu[2]) >= horizon - 0.095 &&
            Math.abs(dot(u, side)) <= width &&
            Math.abs(dot(u, top)) <= height
          )
            fn(item);
        }
      }
    };
    ctx.save();
    ctx.lineWidth = ratio;
    for (const layer of ['bounds', 'lines'] as const) {
      if (!this.enabled.has(layer)) continue;
      ctx.strokeStyle = layer === 'bounds' ? '#94b9df54' : '#a6d4ff91';
      ctx.beginPath();
      each(
        atlas[layer],
        (s: Segment) => s.a,
        ({ a, b }) => {
          const start = project(a),
            end = project(b);
          if (!start || !end) return;
          ctx.moveTo(start.x, start.y);
          ctx.lineTo(end.x, end.y);
        },
      );
      ctx.stroke();
    }
    const occupied = new Set<number>();
    const bonus = Math.max(0, Math.log2((65 * DEG) / view.fov)) * 2.5;
    const render = (target: SkyObject, layer: Layer | undefined, selected = false) => {
      const m = magnitude(target, sky);
      if (!selected && layer !== 'figures' && (m ?? 11) > (layer === 'hosts' ? 7 : 6) + bonus) return;
      const p = point(renderer.apparent(direction(sky, target), options.refraction));
      const accent = selected ? '#ffe3a2' : layer === 'hosts' ? '#8ae1cb' : layer === 'deep' ? '#e7bc8d' : '#b4d0ef';
      ctx.strokeStyle = ctx.fillStyle = accent;
      const shape = target.morphology,
        at = target.position;
      if (shape && at.kind === 'icrs' && (selected || view.fov < 30 * DEG) && (shape.major * DEG) / 60 > pixel * ratio * 5) {
        let outline = this.outlines.get(target);
        if (!outline) this.outlines.set(target, (outline = footprint(at.u, shape.major, shape.minor, shape.pa ?? 0)));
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
      if (layer !== 'figures' || selected) {
        ctx.beginPath();
        ctx.arc(x, y, (selected ? 10 : layer === 'hosts' ? 3 : 4) * ratio, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (selected || layer === 'figures' || (view.fov < 10 * DEG && this.hits.length <= 10)) {
        ctx.fillText(target.name, x + ratio * (selected ? 14 : 7), y);
      }
    };
    const position = (o: SkyObject) => (o.position.kind === 'icrs' ? o.position.u : look);
    for (const layer of ['figures', 'deep', 'hosts'] as const) {
      if (this.enabled.has(layer))
        each(atlas.points[layer], position, (t) => {
          if (t !== this.selected) render(t, layer);
        });
    }
    if (this.selected) render(this.selected, this.selected.layer, true);
    ctx.restore();
  }
}
