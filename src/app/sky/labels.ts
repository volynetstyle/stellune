// The names over the sky. A name helps to find what is already in the scene and adds nothing to it: its place, colour
// and opacity follow from the picture around it (placement.ts, tint.ts), most important objects first.
import type { Sky } from '../../astro/sky.ts';
import {
  bodyId,
  bodyOf,
  direction,
  isStar,
  magnitude,
  objectName,
  record,
  STAR_FLAG,
  type Catalog,
  type ObjectId,
} from '../../astro/catalog.ts';
import { DEG, mulTransposeInto, type Vec3 } from '../../astro/vec.ts';
import { BACKDROP_HEIGHT, BACKDROP_WIDTH, measureInto } from '../../render/backdrop.ts';
import type { RenderState } from '../../render/frame.ts';
import { projectInto, unprojectInto } from '../../render/projection.ts';
import type { Options } from '../../render/state.ts';
import { movers } from './movers.ts';
import type { Overlays } from './overlays.ts';
import { createSpot, Layout, offsetInto, SECTORS, type Spot } from './placement.ts';
import { apart, Prominence } from './prominence.ts';
import { readyToWrite, Sprite, write, type Written } from './sprite.ts';
import { evidence, hueOf, inkInto, saturation, starHue, tint, type Colour } from './tint.ts';

/** Importance is weight, size and the contrast asked for; colour belongs to the object alone. */
interface Style {
  weight: number;
  size: number;
  contrast: number;
}
const SELECTED: Style = { weight: 500, size: 12, contrast: 6 };
const LUMINARY: Style = { weight: 500, size: 12, contrast: 5.5 };
const PLANET: Style = { weight: 450, size: 11, contrast: 5 };
const STAR: Style = { weight: 400, size: 11, contrast: 4 };
/** A star that has its name for being the brightest around. */
const NEAR_STAR: Style = { weight: 350, size: 11, contrast: 3.2 };
const ATLAS: Style = { weight: 350, size: 11, contrast: 3.5 };

/** The least evidence of an object that still has a name. */
const SEEN = 0.03;
/** The least opacity of a name that a finger can choose. */
const LEGIBLE = 0.15;
/** Aberration, a century of motion and the air's bending, for the stars that a view may hold, radians. */
const MARGIN = 0.02;
/** Seconds in which a name fades or slides most of the way. */
const EASE = 0.09;
const NEUTRAL: Colour = [1, 1, 1];
/** The encoded luma behind a name before the first reading. */
const UNREAD = 0.15;

/** One object's name, kept while the object stays in view. */
interface Label extends Written {
  readonly spot: Spot;
  readonly hue: Colour;
  /** The canvas of its own, if it has one. */
  readonly sprite?: Sprite;
  style?: Style;
  /** Device pixels per CSS pixel the text was measured at. */
  scale: number;
  /** Anchor, CSS pixels, its apparent direction when known, and the object's radius. */
  x: number;
  y: number;
  readonly at: Vec3;
  radius: number;
  area: boolean;
  placed: boolean;
  evidence: number;
  saturation: number;
  /** As drawn, easing toward the layout, as are `alpha` and `halo`. */
  sector: number;
  ring: number;
  slide: number;
  /** The layout it last took part in. */
  tick: number;
}
/** Names that are laid out and drawn together, and how many times they were. */
interface Layer {
  readonly names: Map<ObjectId, Label>;
  tick: number;
}
const layer = (): Layer => ({ names: new Map(), tick: 0 });

export class Labels {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly named: ArrayLike<ObjectId>;
  /** Rows of `named`, brightest first. */
  private order: number[] = [];
  /** Every star with a designation of its own: closer views name the brightest around. Made for the first of them. */
  private prominence?: Prominence;
  private readonly chosen: number[] = [];
  private readonly look: Vec3 = [0, 0, 0];
  /** The names of what stays among the stars: all on one canvas, drawn again when any of them changes. */
  private readonly resting = layer();
  /** The names of what goes its own way (movers.ts), each on a canvas of its own: for them the others are not drawn again. */
  private readonly going = layer();
  private readonly layers = [this.resting, this.going];
  /** The one that is being laid out. */
  private layer = this.resting;
  private readonly queue: Label[] = [];
  private queued = 0;
  private namesRevision = -1;
  private settling = false;
  private readonly layout: Layout;
  private renderer?: RenderState;
  private ratio = 1;
  private terrain = false;
  /** The eye, as `drawn` has it, and whether it has been read. */
  private adapted = Infinity;
  private cones = 1;
  /** The named stars' apparent directions (3 per star, NaN while unknown) and what they were computed for. */
  private readonly apparent: Float64Array;
  /** Their V, Infinity while unknown; like `order`, it changes with the resident tiles only. */
  private readonly brightness: Float64Array;
  private readonly apparentFor: { sky?: Sky; table?: unknown; refraction?: boolean; survey: number } = { survey: -1 };
  private readonly at: Vec3 = [0, 0, 0];
  private readonly ray: Vec3 = [0, 0, 0];
  private readonly xy: [number, number] = [0, 0];
  private readonly pair: [number, number] = [0, 0];
  /** What the labels were last drawn for: they are drawn again only when any of it changes, or while they ease. */
  private readonly drawn = {
    sky: undefined as Sky | undefined,
    table: undefined as unknown,
    azimuth: 0,
    elevation: 0,
    fov: 0,
    width: 0,
    height: 0,
    cssWidth: 0,
    cssHeight: 0,
    revision: -1,
    survey: -1,
    backdrop: -1,
    enabled: false,
    passing: false,
    adapted: NaN,
    cones: NaN,
    terrain: false,
    refraction: false,
    landscape: '',
  };
  constructor(
    private readonly catalog: Catalog,
    private readonly overlays: Overlays,
    private readonly canvas: HTMLCanvasElement,
  ) {
    this.ctx = canvas.getContext('2d')!;
    // Older packs have proper-name flags but leave the magnitude in each star's tile.
    this.named =
      catalog.labelStarIds ?? catalog.starId.filter((_, row) => (catalog.starFlags[row]! & STAR_FLAG.proper) !== 0);
    this.apparent = new Float64Array(3 * this.named.length);
    this.brightness = new Float64Array(this.named.length);
    this.layout = new Layout((x, y) => this.ground(x, y));
    // The name that the build has given the font of the page (astro.config.ts).
    this.family = getComputedStyle(canvas).fontFamily.split(',')[0]!;
    // Canvas text does not fetch a web font by itself. Names drawn before it arrives are measured again.
    void document.fonts.load(`400 11px ${this.family}`).then(
      () => {
        this.forgetAll();
      },
      () => {},
    );
  }

  /** The named stars' apparent directions: they change with the sky, the refraction and the resident tiles only. */
  private placed(sky: Sky, renderer: RenderState, refraction: boolean) {
    const f = this.apparentFor,
      table = renderer.refractionTable;
    const survey = this.catalog.survey.revision;
    if (f.sky === sky && f.table === table && f.refraction === refraction && f.survey === survey) return this.apparent;
    if (f.survey !== survey) {
      const v = this.brightness;
      for (let i = 0; i < v.length; i++) v[i] = magnitude(this.catalog, this.named[i]!) ?? Infinity;
      this.order = Array.from(v, (_, i) => i).sort((a, b) => (v[a]! < v[b]! ? -1 : v[a]! > v[b]! ? 1 : a - b));
    }
    for (let i = 0; i < this.named.length; i++) {
      const id = this.named[i]!;
      const bright = this.catalog.labelStarIds || this.brightness[i]! < 2;
      const at = bright ? direction(this.catalog, sky, id) : undefined;
      const a = at ? renderer.apparent(at, refraction) : undefined;
      for (let j = 0; j < 3; j++) this.apparent[3 * i + j] = a ? a[j]! : NaN;
    }
    f.sky = sky;
    f.table = table;
    f.refraction = refraction;
    f.survey = survey;
    return this.apparent;
  }

  private ground(x: number, y: number) {
    const r = this.renderer!;
    return r.hides(unprojectInto(this.ray, r.view, x * this.ratio, y * this.ratio), this.terrain);
  }

  /** The object's own colour, from its spectrum above the air. */
  private hue(id: ObjectId): Colour {
    const c = this.catalog,
      body = bodyOf(c, id);
    if (body) {
      const { sun, moon, planets } = this.renderer!.frame.lighting;
      const source = body === 'sun' ? sun : body === 'moon' ? moon : planets[id - bodyId(c, 'mercury')]!;
      return hueOf(source.irradiance);
    }
    const kelvin = isStar(c, id) ? record(c, id)?.[8] : undefined;
    return kelvin ? starHue(kelvin) : NEUTRAL;
  }

  /** Adds a name at a pixel of the canvas to this layout, once per object. */
  private add(
    id: ObjectId,
    x: number,
    y: number,
    at: Vec3 | undefined,
    radius: number,
    style: Style,
    seen: number,
    saturated: number,
    area = false,
  ) {
    const { names, tick } = this.layer;
    let l = names.get(id);
    if (l?.tick === tick) return;
    if (!l) {
      l = {
        spot: createSpot(),
        text: objectName(this.catalog, id),
        hue: this.hue(id),
        sprite: this.layer === this.going ? new Sprite(this.canvas) : undefined,
        font: '',
        scale: 0,
        x: 0,
        y: 0,
        at: [NaN, 0, 0],
        radius,
        area,
        placed: false,
        evidence: 0,
        saturation: -1,
        colour: '',
        sector: -1,
        ring: 0,
        slide: 0,
        alpha: 0,
        halo: 0,
        tick: 0,
      };
      names.set(id, l);
    }
    const fresh = l.tick === 0;
    l.tick = tick;
    l.x = x / this.ratio;
    l.y = y / this.ratio;
    if (at) {
      l.at[0] = at[0];
      l.at[1] = at[1];
      l.at[2] = at[2];
    } else unprojectInto(l.at, this.renderer!.view, x, y);
    l.radius = radius;
    l.area = area;
    l.evidence = seen;
    // In steps, so that the colour string is made only when it changes.
    const s = Math.round(40 * saturated) / 40;
    if (l.saturation !== s) {
      l.saturation = s;
      l.colour = tint(l.hue, s);
    }
    if (l.style !== style || l.scale !== this.ratio) {
      l.style = style;
      l.scale = this.ratio;
      this.setFont((l.font = `${style.weight} ${style.size * this.ratio}px ${this.family}, system-ui, sans-serif`));
      l.spot.halfWidth = this.ctx.measureText(l.text).width / this.ratio / 2 + 3;
      l.spot.halfHeight = style.size / 2 + 2;
    }
    if (fresh) this.measure(l);
    this.queue[this.queued++] = l;
  }
  /** The font of the page. */
  private readonly family: string;
  private fontSet = '';
  /** Setting a DOM canvas font resolves CSS: only when it changes. */
  private setFont(font: string) {
    if (this.fontSet !== font) this.ctx.font = this.fontSet = font;
  }

  /** The picture under each sector of a name, in the view the last reading was made in. */
  private measure(l: Label) {
    const { backdrop } = this.renderer!,
      { view } = backdrop,
      { spot, at } = l,
      p = this.xy,
      q = this.pair;
    if (!backdrop.version || Number.isNaN(at[0]) || !projectInto(p, view, at)) return;
    const scale = view.height / backdrop.cssHeight;
    const cx = BACKDROP_WIDTH / view.width,
      cy = BACKDROP_HEIGHT / view.height;
    let any = false,
      most = 0;
    for (let i = 0; i < SECTORS; i++) {
      offsetInto(q, spot, l.radius, i, 0, 0);
      const x = p[0] + q[0] * scale,
        y = p[1] + q[1] * scale,
        w = spot.halfWidth * scale,
        h = spot.halfHeight * scale;
      if (measureInto(q, backdrop.cells, (x - w) * cx, (y - h) * cy, (x + w) * cx, (y + h) * cy)) {
        spot.mean[i] = q[0];
        spot.deviation[i] = q[1];
        most = Math.max(most, q[0]);
        any = true;
      } else spot.mean[i] = NaN;
    }
    // A side that lay outside the picture is taken for the brightest one seen.
    for (let i = 0; i < SECTORS; i++)
      if (Number.isNaN(spot.mean[i]!)) {
        spot.mean[i] = most;
        spot.deviation[i] = 0;
      }
    spot.measured = any;
  }

  /** The names that are on screen now, and none that is fading away. */
  private each(what: (l: Label, id: ObjectId) => void) {
    for (const { names, tick } of this.layers)
      names.forEach((l, id) => l.tick === tick && l.sector >= 0 && l.alpha >= LEGIBLE && what(l, id));
  }

  /** The object whose name is nearest to a point of the image, CSS pixels, and how far it is from the text: what is on
   *  screen now, and nothing that is fading away. */
  hit(x: number, y: number, reach: number): { target: ObjectId; distance: number } | undefined {
    let hit: { target: ObjectId; distance: number } | undefined;
    const { pair } = this;
    this.each((l, target) => {
      offsetInto(pair, l.spot, l.radius, l.sector, l.ring, l.slide);
      const distance = Math.hypot(
        Math.max(0, Math.abs(x - l.x - pair[0]) - l.spot.halfWidth),
        Math.max(0, Math.abs(y - l.y - pair[1]) - l.spot.halfHeight),
      );
      if (distance <= (hit?.distance ?? reach)) hit = { target, distance };
    });
    return hit;
  }

  /** Checks: the names on screen, each with its box in CSS pixels. */
  shown() {
    const out: { target: ObjectId; text: string; box: [number, number, number, number]; star: boolean }[] = [];
    this.each((l, target) => {
      const [dx, dy] = offsetInto([0, 0], l.spot, l.radius, l.sector, l.ring, l.slide),
        { halfWidth: w, halfHeight: h } = l.spot;
      out.push({
        target,
        text: l.text,
        box: [l.x + dx - w, l.y + dy - h, l.x + dx + w, l.y + dy + h],
        star: isStar(this.catalog, target),
      });
    });
    return out;
  }

  /** The names that a closer view has room for: of the stars that are the brightest around (prominence.ts). True while
   *  there is more to learn of them. */
  private fill(sky: Sky, renderer: RenderState, refraction: boolean) {
    const { catalog: c, at, look } = this,
      { view } = renderer,
      { cssWidth, cssHeight } = renderer.surface;
    const distance = apart(view.fov, cssWidth, cssHeight, view.pixelAngle * this.ratio);
    if (distance === Infinity) return false;
    this.prominence ??= new Prominence(c.starId.length, (row, out) => {
      const r = c.survey.record(c.starId[row]!);
      if (!r) return undefined;
      out[0] = r[0]!;
      out[1] = r[1]!;
      out[2] = r[2]!;
      return r[7]!;
    });
    const learned = this.prominence.learn(c.survey.revision);
    mulTransposeInto(look, sky.gcrsToEnu, view.forward);
    for (const row of this.prominence.choose(this.chosen, look, view.corner + MARGIN, distance)) {
      const id = c.starId[row]!;
      // The brightest have theirs already.
      if (this.resting.names.get(id)?.tick === this.resting.tick) continue;
      const v = this.prominence.magnitude(row),
        d = direction(c, sky, id);
      if (!d || evidence(v, this.adapted, view.fov) < SEEN) continue;
      renderer.apparentInto(at, d, refraction);
      if (this.reaches(at, 0)) this.offer(id, at, NEAR_STAR, v, this.starRadius(this.xy[0], this.xy[1]));
    }
    return !learned;
  }

  /** `eye`: the adaptation state (adapt.wgsl), undefined until it is first read. */
  draw(
    sky: Sky,
    renderer: RenderState,
    options: Options,
    enabled: boolean,
    eye: Float32Array | undefined,
    now: number,
    dt: number,
  ) {
    const { canvas, overlays } = this,
      visible = enabled || !!overlays.enabled.size || overlays.selected !== undefined || overlays.passing(sky);
    if (canvas.hidden === visible) canvas.hidden = !visible;
    if (!visible) {
      this.forgetAll();
      // Nothing is marked any more, and nothing is there to be chosen by its mark.
      overlays.hits.length = 0;
      return;
    }
    renderer.look(now);
    this.drawResting(sky, renderer, options, enabled, eye, dt);
    this.drawGoing(sky, options.refraction, enabled, dt);
  }
  private forgetAll() {
    for (const { names } of this.layers) names.forEach((l, id) => this.drop(names, l, id));
    this.drawn.sky = undefined;
  }
  private drop(names: Layer['names'], l: Label, id: ObjectId) {
    l.sprite?.remove();
    names.delete(id);
  }

  /** All that stays among the stars, with the lines and marks: drawn again only when something of it has changed. */
  private drawResting(
    sky: Sky,
    renderer: RenderState,
    options: Options,
    enabled: boolean,
    eye: Float32Array | undefined,
    dt: number,
  ) {
    const { ctx, canvas, catalog: c, layout, resting } = this;
    const { canvas: image, cssWidth, cssHeight } = renderer.surface;
    const { view, backdrop } = renderer,
      d = this.drawn;
    const revision = this.overlays.revision,
      passing = this.overlays.passing(sky);
    // Steps too small to see do not draw the names again: 2 % of luminance, 2 % of the cones' share.
    const adapted = eye ? 10 ** (Math.round(100 * Math.log10(Math.max(eye[1]!, 1e-9))) / 100) : Infinity;
    const cones = eye ? Math.round(50 * eye[3]!) / 50 : 1;
    const survey = enabled ? c.survey.revision : -1;
    // At normal clock rates the sky moves by a fraction of a pixel per second.
    // Bound the drift by 16.5 arcseconds/s (diurnal rotation plus lunar motion).
    const drift = d.sky ? Math.abs(sky.instant.utcMs - d.sky.instant.utcMs) * ((16.5 * DEG) / 3600000) : Infinity;
    // The view that goes with an object turns by as little. Its two angles together are no less than its turn. A view
    // that a hand turns has the names go with it at every step.
    const turn = Math.abs(d.azimuth - view.azimuth) + Math.abs(d.elevation - view.elevation),
      follows = this.overlays.selected !== undefined;
    if (
      !this.settling &&
      d.revision === revision &&
      d.survey === survey &&
      d.backdrop === backdrop.version &&
      d.enabled === enabled &&
      d.passing === passing &&
      d.sky?.site === sky.site &&
      (turn === 0 || (follows && drift > 0)) &&
      (d.sky === sky || (drift > 0 && drift + turn < 0.25 * view.pixelAngle)) &&
      d.cssWidth === cssWidth &&
      d.cssHeight === cssHeight &&
      d.table === renderer.refractionTable &&
      d.fov === view.fov &&
      d.width === image.width &&
      d.height === image.height &&
      d.adapted === adapted &&
      d.cones === cones &&
      d.terrain === options.terrain &&
      d.refraction === options.refraction &&
      d.landscape === renderer.landscapeId
    )
      return;
    const read = d.backdrop !== backdrop.version;
    d.sky = sky;
    d.revision = revision;
    d.survey = survey;
    d.backdrop = backdrop.version;
    d.enabled = enabled;
    d.passing = passing;
    d.table = renderer.refractionTable;
    d.azimuth = view.azimuth;
    d.elevation = view.elevation;
    d.fov = view.fov;
    d.cssWidth = cssWidth;
    d.cssHeight = cssHeight;
    d.adapted = adapted;
    d.cones = cones;
    d.terrain = options.terrain;
    d.refraction = options.refraction;
    d.landscape = renderer.landscapeId;
    if (
      d.width !== image.width ||
      d.height !== image.height ||
      canvas.width !== image.width ||
      canvas.height !== image.height
    ) {
      // Resizing resets the context.
      canvas.width = d.width = image.width;
      canvas.height = d.height = image.height;
      readyToWrite(ctx);
      this.fontSet = '';
    }
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const ratio = canvas.width / cssWidth;
    this.renderer = renderer;
    this.ratio = ratio;
    this.terrain = options.terrain;
    this.adapted = adapted;
    this.cones = cones;
    if (this.namesRevision !== c.revision) {
      // Names may have changed, and a label keeps its own. The others stay as they are.
      for (const { names } of this.layers)
        names.forEach((l, id) => objectName(c, id) !== l.text && this.drop(names, l, id));
      this.namesRevision = c.revision;
    }
    if (read) for (const { names } of this.layers) names.forEach((l) => this.measure(l));
    this.begin(resting);
    layout.begin(cssWidth, cssHeight);
    this.overlays.draw(ctx, sky, renderer, options, ratio, this.family);

    const { names, selected } = this.overlays;
    const chosen = names.at(-1);
    if (chosen?.selected) {
      const v = magnitude(c, chosen.target, sky) ?? 0;
      const radius = Math.max(
        10,
        (this.radiusOf(chosen.target, sky) || (isStar(c, chosen.target) ? this.starRadius(chosen.x, chosen.y) : 0)) /
          ratio,
      );
      this.add(chosen.target, chosen.x, chosen.y, undefined, radius, SELECTED, 1, saturation(view.fov, cones, v));
      layout.avoid(chosen.x / ratio, chosen.y / ratio, radius + 2);
    }
    let learning = false;
    if (enabled) {
      const { bodies } = this.overlays,
        at = this.at;
      // The Moon, the Sun, then the planets.
      for (let i = 0; i < bodies.length; i++) {
        const id = bodies[i === 0 ? 1 : i === 1 ? 0 : i]!,
          place = renderer.frame.drawn(bodyOf(c, id))?.direction ?? direction(c, sky, id)!;
        renderer.apparentInto(at, place, options.refraction);
        const drawn = this.radiusOf(id, sky);
        if (this.reaches(at, drawn))
          this.offer(id, at, i < 2 ? LUMINARY : PLANET, i < 2 ? -5 : magnitude(c, id, sky)!, drawn);
      }
      const placed = this.placed(sky, renderer, options.refraction),
        { order } = this;
      const widest = renderer.points.starDiscs.central?.r ?? 0;
      for (let k = 0; k < order.length; k++) {
        const i = order[k]!;
        if (Number.isNaN(placed[3 * i]!)) continue;
        at[0] = placed[3 * i]!;
        at[1] = placed[3 * i + 1]!;
        at[2] = placed[3 * i + 2]!;
        if (!this.reaches(at, widest)) continue;
        const drawn = widest && this.starRadius(this.xy[0], this.xy[1]);
        if (drawn === widest || this.reaches(at, 0)) this.offer(this.named[i]!, at, STAR, this.brightness[i]!, drawn);
      }
      learning = this.fill(sky, renderer, options.refraction);
    }
    for (const n of names) {
      if (n.target === selected) continue;
      if (!n.area) layout.avoid(n.x / ratio, n.y / ratio, 5, 0.4);
      const v = magnitude(c, n.target, sky) ?? 6;
      this.add(n.target, n.x, n.y, undefined, n.area ? 0 : 4, ATLAS, 1, saturation(view.fov, cones, v), n.area);
    }

    this.settling = this.finish(dt) || learning;
    layout.keep();
    ctx.globalAlpha = 1;
  }

  /** What goes its own way, in every frame: it finds room among the names that are there, and none of them makes way for it. */
  private drawGoing(sky: Sky, refraction: boolean, enabled: boolean, dt: number) {
    const { at, going, overlays } = this,
      all = enabled ? movers(sky) : [];
    if (!all.length && !going.names.size) return;
    this.begin(going);
    this.layout.over();
    for (const { id, direction, magnitude } of all) {
      // The chosen one is marked and named with what rests: the view goes with it, and all of that is drawn again anyway.
      if (magnitude === undefined || id === overlays.selected) continue;
      this.renderer!.apparentInto(at, direction, refraction);
      if (this.reaches(at, 0)) this.offer(id, at, PLANET, magnitude, 0);
    }
    this.finish(dt);
  }

  private begin(layer: Layer) {
    this.layer = layer;
    layer.tick++;
    this.queued = 0;
  }
  /** Gives each name of this layout its place and draws it. True while one is on its way there. */
  private finish(dt: number) {
    for (let i = 0; i < this.queued; i++) {
      const l = this.queue[i]!;
      l.placed = this.layout.place(l.spot, l.x, l.y, l.radius, l.area);
    }
    this.layer.names.forEach(this.forget);
    const ease = dt > 0 ? 1 - Math.exp(-dt / EASE) : 1;
    let easing = false;
    for (let i = 0; i < this.queued; i++) easing = this.paint(this.queue[i]!, ease) || easing;
    return easing;
  }
  /** A name that is no longer wanted fades where its object is, as it came. */
  private readonly forget = (l: Label, id: ObjectId) => {
    const { names, tick } = this.layer;
    if (l.tick === tick) return;
    if (l.alpha <= 0 || Number.isNaN(l.at[0]) || !this.reaches(l.at, 0)) {
      this.drop(names, l, id);
      return;
    }
    l.x = this.xy[0] / this.ratio;
    l.y = this.xy[1] / this.ratio;
    l.placed = false;
    this.queue[this.queued++] = l;
  };

  /** The radius a body is drawn with, pixels; 0 for a point. */
  private radiusOf(id: ObjectId, sky: Sky) {
    const c = this.catalog,
      body = bodyOf(c, id),
      r = this.renderer!;
    const disc = r.frame.drawn(body);
    if (disc) return disc.angularRadius / r.view.pixelAngle;
    if (body) return sky.planets[id - bodyId(c, 'mercury')]!.angularRadius / r.view.pixelAngle;
    return 0;
  }

  /** The radius of the star's disc drawn at a pixel, pixels; 0 for a star that is a point. */
  private starRadius(x: number, y: number) {
    const star = this.renderer!.points.starDiscs.central;
    return star && Math.hypot(star.x - x, star.y - y) < 2 ? star.r : 0;
  }

  /** Whether an object at an apparent direction, `drawn` pixels in radius, is above the ground and in the image; its place into `xy`. */
  private reaches(at: Vec3, drawn: number) {
    const r = this.renderer!,
      p = this.xy,
      { canvas } = this;
    if (r.hides(at, this.terrain) || !projectInto(p, r.view, at)) return false;
    return !(p[0] < -drawn || p[1] < -drawn || p[0] > canvas.width + drawn || p[1] > canvas.height + drawn);
  }

  /** An object that reaches the image: something to keep clear of and, if there is evidence of it, a name. */
  private offer(id: ObjectId, at: Vec3, style: Style, v: number, drawn: number) {
    const { view } = this.renderer!,
      { canvas, ratio } = this,
      x = this.xy[0],
      y = this.xy[1];
    const radius = drawn / ratio,
      // At the horizon the air takes several magnitudes: a star rises long after its time, and its name with it.
      seen = style === LUMINARY ? 1 : evidence(v + this.renderer!.dimming(at[2]), this.adapted, view.fov);
    // The light of a bright star spreads over a few pixels.
    if (seen >= SEEN) {
      if (style === STAR || style === NEAR_STAR)
        this.layout.avoid(x / ratio, y / ratio, radius + 2 + Math.max(0, 2 - v), 0.6);
      else this.layout.avoid(x / ratio, y / ratio, radius + 2);
    }
    if (seen < SEEN) return;
    if (x < 0 || y < 0 || x > canvas.width || y > canvas.height) return;
    this.add(id, x, y, at, radius, style, seen, saturation(view.fov, this.cones, v) * seen);
  }

  /** Draws a name where it is now and moves it toward its place: along its sector, or out and in again elsewhere. True while it
   *  is not there yet. */
  private paint(l: Label, ease: number) {
    const { ratio, pair } = this,
      { spot, sprite } = l;
    let easing = false;
    if (l.placed && l.alpha < 0.05 && (l.sector !== spot.sector || l.ring !== spot.ring)) {
      l.sector = spot.sector;
      l.ring = spot.ring;
      l.slide = spot.slide;
    }
    const here = l.placed && l.sector === spot.sector && l.ring === spot.ring;
    let alpha = 0,
      halo = 0;
    if (here) {
      // One deviation above the mean: text has to read over the lighter parts of what is behind it.
      const sky = spot.measured ? Math.min(1, spot.mean[l.sector]! + spot.deviation[l.sector]!) : UNREAD;
      inkInto(pair, sky, l.style!.contrast);
      alpha = pair[0] * l.evidence;
      halo = pair[1] * l.evidence;
      l.slide += (spot.slide - l.slide) * ease;
      if (Math.abs(spot.slide - l.slide) < 0.02) l.slide = spot.slide;
      else easing = true;
    }
    l.alpha += (alpha - l.alpha) * ease;
    l.halo += (halo - l.halo) * ease;
    if (Math.abs(alpha - l.alpha) < 0.01) {
      l.alpha = alpha;
      l.halo = halo;
    } else easing = true;
    if (l.placed && !here) easing = true;
    if (l.sector < 0 || l.alpha <= 0) {
      sprite?.hide();
      return easing;
    }

    offsetInto(pair, spot, l.radius, l.sector, l.ring, l.slide);
    const x = (l.x + pair[0]) * ratio,
      y = (l.y + pair[1]) * ratio;
    if (sprite) sprite.draw(l, x, y, spot.halfWidth, spot.halfHeight, ratio);
    else {
      this.setFont(l.font);
      write(this.ctx, l, x, y, ratio);
    }
    return easing;
  }
}
