import { latest } from 'quant-dom';
import { computed, peek, read, set, signal } from 'reflex-quant';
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
} from '../../astro/catalog.ts';
import { horizontal } from '../../astro/earth.ts';
import { starDirection, type Sky } from '../../astro/sky.ts';
import { angle, DEG, mul, transpose, type Vec3 } from '../../astro/vec.ts';
import type { RenderState } from '../../render/frame.ts';
import { centrePixelAngle, project, unproject } from '../../render/projection.ts';
import { describe } from './describe.ts';
import { article, type Article } from './encyclopedia.ts';
import { onTap } from '../input/pointer.ts';
import { airFact, bodyFacts, sameFacts, type Fact } from './observed.ts';
import type { Overlays } from '../sky/overlays.ts';
import { standing, state } from '../state/settings.ts';
import { open, selected } from '../state/shown.ts';

/** Picking and tracking: every way of choosing an object ends in select(). The card (src/app/ui/card.tsx) shows what is said
 *  of it here. Each text is worked out from what it reads, and again only once that has changed: a sky at rest costs
 *  nothing. */
export class Finder {
  /** The sky of the last frame. */
  private readonly sky = signal<Sky | undefined>(undefined);
  /** Grows with what the catalogue holds. It is no signal itself: a frame brings it here. */
  private readonly known = signal(0);

  /** The last tracked object: what the card holds, also while it fades. */
  readonly shown = computed<ObjectId | undefined>((last) => read(selected) ?? last);
  readonly relations = computed<readonly Relation[]>(() => {
    const id = read(this.shown);
    return id === undefined ? [] : relations(this.catalog, id);
  });
  readonly title = this.said((id) => {
    read(this.known);
    return objectName(this.catalog, id);
  }, '');
  readonly details = this.said((id) => {
    read(this.known);
    const { catalog: c } = this,
      source = provenance(c, id),
      // Only a body's own facts change with the sky.
      sky = bodyOf(c, id) ? read(this.sky) : undefined;
    return [...describe(c, id, sky, region(c, id)), source ? 'Source · ' + source : ''].filter(Boolean).join('\n');
  }, '');
  /** Where it is seen. A star has no place until its tile is here. */
  private readonly at = this.said<ReturnType<typeof horizontal> | undefined>((id) => {
    const sky = read(this.sky);
    read(this.known);
    // The air that bends its light.
    read(standing);
    const at = sky && direction(this.catalog, sky, id);
    return at && horizontal(this.renderer.apparent(at, state.options.refraction));
  }, undefined);
  readonly altitude = this.said(() => {
    const elevation = read(this.at)?.elevation;
    if (elevation === undefined) return '';
    return `${elevation < 0 ? 'Below horizon' : 'Altitude'} · ${(elevation / DEG).toFixed(2)}°`;
  }, '');
  /** What Stellune sees of it now. */
  readonly seen = this.said<readonly Fact[]>((id, last) => {
    const { catalog: c, renderer } = this,
      sky = read(this.sky),
      at = read(this.at);
    // The air that its light goes through.
    read(standing);
    if (!sky || !at) return [];
    const facts = bodyFacts(c, id, sky),
      sine = Math.sin(at.elevation);
    if (sine >= renderer.horizonSin(state.options.refraction))
      facts.push(airFact((band) => renderer.transmission(sine, band)));
    return sameFacts(facts, last) ? last : facts;
  }, []);
  readonly article = signal<{ id: ObjectId; article: Article } | undefined>(undefined);

  constructor(
    private readonly catalog: Catalog,
    private readonly overlays: Overlays,
    private readonly renderer: RenderState,
  ) {
    this.bindPointer(renderer.surface.canvas);
    latest(
      () => {
        const id = read(selected);
        if (id === undefined || peek(this.article)?.id === id) return;
        return article(objectName(catalog, id)).then((found) => found && { id, article: found });
      },
      (found) => found && set(this.article, found),
    );
  }

  /** Something said of the tracked object. Without one it stays as it was, for the card to fade with, and reads nothing. */
  private said<T>(say: (id: ObjectId, last: T) => T, first: T) {
    return computed<T>((last) => {
      const id = read(selected);
      return id === undefined ? last : say(id, last);
    }, first);
  }

  private learn() {
    const { revision, survey } = this.catalog;
    set(this.known, revision + survey.revision + survey.identifications);
  }

  clear() {
    set(selected, undefined);
  }

  select(id: ObjectId) {
    open();
    this.learn();
    set(selected, id);
    void enrich(this.catalog, id).then(() => this.learn());
  }

  /** Selects a relation of the tracked object, once what it needs is fetched. */
  follow(id: ObjectId) {
    const from = peek(selected);
    void ensure(this.catalog, id).then(() => {
      if (peek(selected) === from) this.select(id);
    });
  }

  /** Once a frame: tells the card of its sky, and keeps the tracked object in the middle of the view. */
  track(sky: Sky) {
    this.learn();
    set(this.sky, sky);
    if (peek(selected) === undefined) return;
    const at = peek(this.at);
    if (!at) return;
    state.view.azimuth = at.azimuth;
    state.view.elevation = at.elevation;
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
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 0) this.clear();
    });
    onTap(canvas, (e, down) => {
      // A touch that stops the gliding sky chooses nothing in it (src/app/input/controls.ts).
      const sky = peek(this.sky);
      if (down.defaultPrevented || !sky) return;
      const hit = this.pick(sky, e.clientX, e.clientY, e.pointerType === 'touch' ? 18 : 10);
      if (hit !== undefined) this.select(hit);
    });
  }
}
