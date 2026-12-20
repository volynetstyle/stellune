import { effect, peek, read, set, signal } from 'reflex-quant';
import {
  bodyIds,
  bodyOf,
  direction,
  enrich,
  ensure,
  objectName,
  observedBody,
  provenance,
  region,
  relations,
  type Catalog,
  type ObjectId,
  type Relation,
} from '../astro/catalog.ts';
import { horizontal } from '../astro/earth.ts';
import { starDirection, type Sky } from '../astro/sky.ts';
import { angle, DEG, mul, transpose, type Vec3 } from '../astro/vec.ts';
import type { RenderState } from '../render/frame.ts';
import { centrePixelAngle, project, unproject } from '../render/projection.ts';
import { describe } from './describe.ts';
import { article, type Article } from './encyclopedia.ts';
import { TAP } from './gesture.ts';
import { airFact, bodyFacts, sameFacts, type Fact } from './observed.ts';
import type { Overlays } from './overlays.ts';
import { standing, state } from './settings.ts';
import { open } from './shown.ts';

/** Picking and tracking: every way of choosing an object ends in select(). The card (src/app/card.tsx) shows the signals. */
export class Finder {
  /** The tracked object. */
  readonly selected = signal<ObjectId | undefined>(undefined);
  /** The last tracked object: what the card holds, also while it fades. */
  readonly shown = signal<ObjectId | undefined>(undefined);
  readonly title = signal('');
  readonly details = signal('');
  readonly altitude = signal('');
  readonly relations = signal<readonly Relation[]>([]);
  /** What Stellune sees of it now. */
  readonly seen = signal<readonly Fact[]>([]);
  readonly article = signal<{ id: ObjectId; article: Article } | undefined>(undefined);

  private sky?: Sky;
  /** What the title and the details were written from. */
  private written: { id?: ObjectId; revision?: number; sky?: Sky } = {};
  /** The object's constellation, once the boundaries are loaded. */
  private place?: { id: ObjectId; revision: number; region?: string };
  private air: { key: string; site?: unknown; atmosphere?: unknown; fact?: Fact } = { key: '' };

  constructor(
    private readonly catalog: Catalog,
    private readonly overlays: Overlays,
    private readonly renderer: RenderState,
  ) {
    this.bindPointer(renderer.surface.canvas);
    effect(() => {
      const id = read(this.selected);
      if (id === undefined || peek(this.article)?.id === id) return;
      let wanted = true;
      void article(objectName(catalog, id)).then((found) => {
        if (wanted && found) set(this.article, { id, article: found });
      });
      return () => {
        wanted = false;
      };
    });
  }

  clear() {
    if (peek(this.selected) === undefined) return;
    set(this.selected, undefined);
    this.overlays.select();
  }

  select(id: ObjectId) {
    open();
    if (peek(this.shown) !== id) {
      set(this.seen, []);
      set(this.altitude, '');
      set(this.relations, relations(this.catalog, id));
    }
    set(this.shown, id);
    this.describe(id);
    set(this.selected, id);
    this.overlays.select(id);
    void enrich(this.catalog, id).then(() => {
      if (peek(this.selected) === id) this.describe(id);
    });
  }

  /** Selects a relation of the tracked object, once what it needs is fetched. */
  follow(id: ObjectId) {
    const from = peek(this.selected);
    void ensure(this.catalog, id).then(() => {
      if (peek(this.selected) === from) this.select(id);
    });
  }

  /** Once a frame: keeps the tracked object in the middle of the view and its card up to date. */
  track(sky: Sky) {
    this.sky = sky;
    const id = peek(this.selected);
    if (id === undefined) return;
    this.describe(id);
    const { catalog: c, renderer } = this;
    const at = direction(c, sky, id);
    if (!at) return;
    const { azimuth, elevation } = horizontal(renderer.apparent(at, state.options.refraction));
    state.view.azimuth = azimuth;
    state.view.elevation = elevation;
    set(this.altitude, `${elevation < 0 ? 'Below horizon' : 'Altitude'} · ${(elevation / DEG).toFixed(2)}°`);
    const facts = bodyFacts(c, id, sky);
    const air = Math.sin(elevation) >= renderer.frame.horizonSin ? this.throughAir(elevation) : undefined;
    if (air) facts.push(air);
    if (!sameFacts(facts, peek(this.seen))) set(this.seen, facts);
  }

  /** The beam is integrated again only when the elevation has moved by 10⁻⁴ rad or the air has changed. */
  private throughAir(elevation: number) {
    const key = elevation.toFixed(4),
      place = peek(standing),
      { site, atmosphere } = place,
      { air } = this;
    if (air.key !== key || air.site !== site || air.atmosphere !== atmosphere)
      this.air = { key, site, atmosphere, fact: airFact(place, elevation) };
    return this.air.fact;
  }

  /** The title and the details, when what they are written from has changed: the catalogue, or a body's sky. */
  private describe(id: ObjectId) {
    const { catalog: c, written } = this;
    const revision = this.overlays.revision + c.survey.revision,
      sky = bodyOf(c, id) && this.sky;
    if (written.id === id && written.revision === revision && written.sky === sky) return;
    this.written = { id, revision, sky };
    if (this.place?.id !== id || this.place.revision !== c.revision)
      this.place = { id, revision: c.revision, region: region(c, id) };
    const source = provenance(c, id);
    set(this.title, objectName(c, id));
    set(
      this.details,
      [...describe(c, id, this.sky, this.place.region), source ? 'Source · ' + source : ''].filter(Boolean).join('\n'),
    );
  }

  /** The body whose disc is under a pixel, the nearest if one covers another; nothing behind the ground. */
  private discAt(sky: Sky, x: number, y: number) {
    const { catalog: c, renderer } = this,
      { cssWidth, cssHeight } = renderer.surface;
    const ray = unproject(x, y, state.view, cssWidth, cssHeight);
    if (ray[2] < renderer.frame.horizonSin || (state.options.terrain && renderer.terrainHides(ray))) return undefined;
    let hit: ObjectId | undefined,
      nearest = Infinity;
    for (const id of bodyIds(c)) {
      const body = observedBody(c, sky, id)!;
      const radius = bodyOf(c, id) === 'moon' ? renderer.frame.moonRadius : body.angularRadius;
      if (
        body.distanceKm < nearest &&
        angle(ray, renderer.apparent(body.direction, state.options.refraction)) <= radius
      ) {
        nearest = body.distanceKm;
        hit = id;
      }
    }
    return hit;
  }

  /** The object at a tap. */
  private pick(sky: Sky, x: number, y: number, reach: number): ObjectId | undefined {
    const { catalog: c, renderer } = this;
    const disc = this.discAt(sky, x, y);
    if (disc !== undefined) return disc;
    const { cssWidth: w, cssHeight: h } = renderer.surface;
    let best = reach;
    let hit: ObjectId | undefined;
    for (const mark of this.overlays.hits) {
      const distance = Math.hypot(mark.x - x, mark.y - y);
      if (distance < best) {
        best = distance;
        hit = mark.target;
      }
    }
    if (hit !== undefined) return hit;
    const test = (dir: Vec3, penalty: number) => {
      const apparent = renderer.apparent(dir, state.options.refraction);
      if (apparent[2] < Math.sin(renderer.refractionTable?.horizonApparent ?? 0)) return false;
      const p = project(apparent, state.view, w, h);
      if (!p) return false;
      const distance = Math.hypot(p[0] - x, p[1] - y) + penalty;
      if (distance >= best || (state.options.terrain && renderer.terrainHides(apparent))) return false;
      best = distance;
      return true;
    };
    for (const body of bodyIds(c)) if (test(direction(c, sky, body)!, 0)) hit = body;
    const limit = state.options.eye ? state.options.darkSkyLimit + 0.5 : Infinity;
    const ray = mul(transpose(sky.gcrsToEnu), unproject(x, y, state.view, w, h));
    const near = Math.cos(Math.min(Math.PI, best * centrePixelAngle(state.view.fov, h) + 0.055));
    // The same records the GPU drew: the stars of the survey tiles in the dispatched groups.
    renderer.stars.visit((r, row, id) => {
      const o = row * 9;
      if (r[o]! * ray[0] + r[o + 1]! * ray[1] + r[o + 2]! * ray[2] < near) return;
      const m = r[o + 7]!;
      if (m > limit || Math.max(0, m) * 0.48 >= best) return;
      const at = starDirection(sky, [r[o]!, r[o + 1]!, r[o + 2]!], [r[o + 3]!, r[o + 4]!, r[o + 5]!], r[o + 6]!);
      if (test(at, Math.max(0, m) * 0.48)) hit = id;
    });
    return hit;
  }

  // Pick from exactly the groups dispatched to the GPU. This runs only on a
  // tap, after drag and multi-touch recognition, with cached CSS dimensions.
  private bindPointer(canvas: HTMLCanvasElement) {
    let down: PointerEvent | undefined;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      // A touch that stops the gliding sky chooses nothing in it (src/app/controls.ts).
      down = e.isPrimary && !e.defaultPrevented ? e : undefined;
      this.clear();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (down && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > TAP) down = undefined;
    });
    canvas.addEventListener('pointercancel', () => {
      down = undefined;
    });
    canvas.addEventListener('pointerup', (e) => {
      if (!down || down.pointerId !== e.pointerId || !this.sky) return;
      down = undefined;
      const hit = this.pick(this.sky, e.clientX, e.clientY, e.pointerType === 'touch' ? 18 : 10);
      if (hit !== undefined) this.select(hit);
    });
  }
}
