// A control centre: glass tiles on a grid that takes the columns its container has room for. A hand can resize, remove
// and restore them. At rest nothing runs here: no frames, timers or measuring. While something moves, a frame writes
// only the tiles that moved, and reads nothing back from the page.
//
// The glass is made from what lies under it, and the rims are added to it. So nothing from .control-center to the page
// may isolate them (opacity, filter, mask, and for the rims also z-index, transform or contain).
import './control-center.css';
import { clamp, fit, mix, pack, PITCH, radius, Reach, span, type Box, type Fit, type Size, type Slot } from './grid.ts';
import { Spring, type Law } from './spring.ts';

/** What a tile shows. */
export interface Face {
  /** Fills the tile. */
  el: HTMLElement;
  /** Places its parts for a size on the way from one to another. Called only when that has changed. */
  draw?(w: number, h: number, held: boolean): void;
  /** Whether the tiles are being arranged. */
  edit?(on: boolean): void;
}
export interface TileSpec {
  id: string;
  name: string;
  /** The sizes it can take, the first at first. */
  sizes: readonly [Size, ...Size[]];
  face: Face;
}
export type Layout = { id: string; size: Size }[];
export interface Options {
  tiles: readonly TileSpec[];
  /** The most columns, however wide the container is. */
  columns?: number;
  /** Which tiles there are and how large, as `layout` once told. */
  layout?: Layout;
  /** Whether it opens with the tiles being arranged. */
  edit?: boolean;
  /** After someone has changed the arrangement. */
  onchange?: (layout: Layout) => void;
}

const SVG = 'http://www.w3.org/2000/svg';
/** Between the edge of the light and the glass. */
const RIM = 4;
/** One breath of the rims, ms. */
const BREATH = 550;
const BREATHING = [1, 0.52, 1].map((opacity) => ({ opacity, easing: 'cubic-bezier(0.37, 0, 0.63, 1)' }));
/** Seconds that light stays where a tile has left. */
const LINGER = 0.4;
const FREE: Law = { k: 210, damping: 0.78 },
  HELD: Law = { k: 2600, damping: 1 },
  LIGHT: Law = { k: 260, damping: 1 };

const calm = matchMedia('(prefers-reduced-motion: reduce)');
let instances = 0;

/** A rounded rectangle that is written only when it has changed. */
class Shape {
  readonly el = document.createElementNS(SVG, 'rect');
  private x = NaN;
  private y = NaN;
  private w = NaN;
  private h = NaN;
  constructor(
    parent: Element,
    private readonly inset: number,
  ) {
    parent.append(this.el);
  }
  draw({ x, y, w, h }: Spring) {
    const { el, inset } = this;
    if (x.now !== this.x) el.setAttribute('x', String((this.x = x.now) + inset));
    if (y.now !== this.y) el.setAttribute('y', String((this.y = y.now) + inset));
    if (w.now === this.w && h.now === this.h) return;
    this.w = w.now;
    this.h = h.now;
    el.setAttribute('width', String(Math.max(0, this.w - 2 * inset)));
    el.setAttribute('height', String(Math.max(0, this.h - 2 * inset)));
    el.setAttribute('rx', String(Math.max(0, radius(this.w, this.h) - inset)));
  }
}
interface Light {
  at: Spring;
  shape: Shape;
}

class Tile {
  size: Size;
  at!: Spring;
  light!: Light;
  hole!: Shape;
  lift = 0;
  readonly unit = document.createElement('div');
  readonly minus: HTMLButtonElement;
  readonly grip: HTMLButtonElement;
  private readonly shadow = document.createElement('div');
  private x = NaN;
  private y = NaN;
  private w = NaN;
  private h = NaN;
  private lifted = NaN;
  private held = false;

  constructor(readonly spec: TileSpec) {
    this.size = spec.sizes[0];
    this.minus = edge('minus', 'Remove ' + spec.name);
    this.grip = edge('grip', 'Resize ' + spec.name);
    this.unit.className = 'cc-unit';
    this.unit.dataset.tile = spec.id;
    this.shadow.className = 'cc-shadow';
    spec.face.el.classList.add('cc-tile');
    this.unit.append(this.shadow, spec.face.el, this.minus);
    if (spec.sizes.length > 1) this.unit.append(this.grip);
  }
  draw(held: boolean) {
    const { style } = this.unit,
      x = this.at.x.now,
      y = this.at.y.now,
      w = this.at.w.now,
      h = this.at.h.now;
    if (x !== this.x || y !== this.y) {
      this.x = x;
      this.y = y;
      style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)`;
    }
    const sized = w !== this.w || h !== this.h;
    if (sized) {
      this.w = w;
      this.h = h;
      style.width = w.toFixed(2) + 'px';
      style.height = h.toFixed(2) + 'px';
      style.setProperty('--r', (radius(w, h) - RIM).toFixed(2) + 'px');
      // The button sits on the corner's curve, which is flatter on a larger tile.
      const corner = w > span(1) + 30 ? mix(13.7, 11, clamp((span(2) - h) / PITCH)) : 15;
      style.setProperty('--corner', (corner - 16).toFixed(2) + 'px');
    }
    if (sized || held !== this.held) this.spec.face.draw?.(w, h, held);
    this.held = held;
    if (this.lift !== this.lifted) this.shadow.style.opacity = (this.lifted = this.lift).toFixed(3);
  }
}

function edge(kind: 'minus' | 'grip', name: string) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `cc-edge cc-${kind}`;
  button.setAttribute('aria-label', name);
  button.append(document.createElement('i'));
  // The hand's target is wider than the arc, but stays off what is in the tile.
  if (kind === 'grip') button.append(document.createElement('b'));
  return button;
}
const small = (b: Box): Box => ({ x: b.x + b.w / 2, y: b.y + b.h / 2, w: 0, h: 0 });

export class ControlCenter {
  /** To be put into any container; its width decides the columns and the scale. */
  readonly el = document.createElement('div');
  private readonly stage = document.createElement('div');
  private readonly plates: SVGSVGElement;
  private readonly shapes: SVGGElement;
  private readonly holes: SVGGElement;
  private readonly blur: SVGFEGaussianBlurElement;
  private readonly goo: string;
  private readonly again = document.createElement('button');
  private readonly all: Tile[];
  private tiles: Tile[];
  private slots = new Map<Tile, Slot>();
  private ghosts: (Light & { left: number })[] = [];
  private grid: Fit | undefined;
  private drag: { tile: Tile; reach: Reach; w: number; h: number } | undefined;
  private breath: Animation | undefined;
  private timers: number[] = [];
  private frame = 0;
  private last = 0;
  private flow = 0;
  private arranging: boolean;
  private readonly width = new ResizeObserver((entries) => this.fit(entries.at(-1)!.contentRect.width));

  constructor(private readonly options: Options) {
    const { el, stage, again } = this,
      n = ++instances;
    el.className = 'control-center';
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', 'Controls');
    stage.className = 'cc-stage';
    this.goo = `url(#cc-goo-${n})`;
    // The light under the tiles: shapes that flow into one another while they move, without what the glass covers.
    stage.innerHTML = `<svg class="cc-plates" aria-hidden="true">
      <filter id="cc-goo-${n}" filterUnits="userSpaceOnUse" x="-40" y="-40" color-interpolation-filters="sRGB">
        <feGaussianBlur stdDeviation="0"/>
        <feColorMatrix values="0 0 0 0 .243  0 0 0 0 .243  0 0 0 0 .243  0 0 0 24 -11.5"/>
      </filter>
      <mask id="cc-cut-${n}" maskUnits="userSpaceOnUse" x="-40" y="-40"><rect x="-40" y="-40" fill="#fff"/><g></g></mask>
      <g mask="url(#cc-cut-${n})"><g class="cc-shapes" fill="#3e3e3e"></g></g></svg>`;
    this.plates = stage.querySelector('svg')!;
    this.shapes = stage.querySelector('.cc-shapes')!;
    this.holes = stage.querySelector('mask > g')!;
    this.blur = stage.querySelector('feGaussianBlur')!;
    again.type = 'button';
    again.className = 'cc-restore';
    again.textContent = 'Restore';
    again.hidden = true;
    again.onclick = () => this.restore();
    el.append(stage, again);

    this.all = options.tiles.map((spec) => new Tile(spec));
    this.tiles = [...this.all];
    if (options.layout) {
      const { layout } = options;
      this.tiles = this.all.filter((t) => {
        const kept = layout.find((l) => l.id === t.spec.id);
        t.size = t.spec.sizes.find((s) => s[0] === kept?.size[0] && s[1] === kept.size[1]) ?? t.size;
        return kept;
      });
    }
    for (const t of this.all) this.listen(t);
    this.arranging = options.edit ?? false;
    this.showEdit();
    this.width.observe(el);
  }

  /** Whether the tiles are being arranged. */
  get edit() {
    return this.arranging;
  }
  set edit(on: boolean) {
    if (on === this.arranging) return;
    if (!on) this.release();
    this.arranging = on;
    this.showEdit();
  }
  get layout(): Layout {
    return this.tiles.map((t) => ({ id: t.spec.id, size: t.size }));
  }
  restore() {
    this.release();
    this.tiles = [...this.all];
    if (this.grid) this.start();
    this.changed();
  }
  dispose() {
    this.width.disconnect();
    cancelAnimationFrame(this.frame);
    this.timers.forEach(clearTimeout);
    this.el.remove();
  }

  // ---------------------------------------------------------------- a hand
  /** Takes a tile by its corner; then `pull` and `release`. */
  grab(id: string) {
    const tile = this.tiles.find((t) => t.spec.id === id);
    if (!tile || !this.slots.has(tile)) return;
    this.release();
    this.drag = { tile, reach: new Reach(tile.spec.sizes), w: tile.at.w.now, h: tile.at.h.now };
    for (const t of this.all) {
      t.unit.classList.toggle('cc-top', t === tile);
      t.grip.classList.toggle('cc-held', t === tile);
    }
    this.timers.forEach(clearTimeout);
    this.stage.classList.add('cc-no-minus', 'cc-no-grip');
    this.breath?.cancel();
    // The rims breathe while something is held: on the compositor, not in the frames here.
    if (!calm.matches)
      this.breath = this.plates.animate(BREATHING, {
        duration: BREATH,
        iterations: Infinity,
      });
    this.wake();
  }
  /** The size the hand asks for, in the units of the design. */
  pull(w: number, h: number) {
    const { drag } = this;
    if (!drag) return;
    drag.w = drag.reach.width(w);
    drag.h = drag.reach.height(h);
    const size = drag.reach.nearest(w, h, drag.tile.size);
    if (size !== drag.tile.size) {
      drag.tile.size = size;
      this.relayout(drag.tile);
    }
    this.wake();
  }
  release() {
    const { drag, breath } = this;
    if (!drag) return;
    this.drag = undefined;
    drag.tile.at.aim(this.slots.get(drag.tile)!);
    // They finish the breath they are in.
    breath?.effect?.updateTiming({ iterations: Math.max(1, Math.ceil(Number(breath.currentTime ?? 0) / BREATH)) });
    this.timers = [
      window.setTimeout(() => this.showEdges('minus'), 120),
      window.setTimeout(() => {
        drag.tile.grip.classList.remove('cc-held');
        this.showEdges('grip');
      }, 450),
    ];
    this.wake();
    this.changed();
  }
  private listen(tile: Tile) {
    const { grip, minus, spec } = tile;
    minus.onclick = () => this.remove(tile);
    grip.onpointerdown = (e) => {
      if (e.button || this.drag) return;
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      // The only measuring: how many pixels of the screen a unit of the design has.
      const unit = this.stage.getBoundingClientRect().width / span(this.grid!.columns) || 1,
        w = tile.at.w.now,
        h = tile.at.h.now,
        { clientX, clientY, pointerId } = e;
      this.grab(spec.id);
      grip.onpointermove = (m) => {
        if (m.pointerId === pointerId) this.pull(w + (m.clientX - clientX) / unit, h + (m.clientY - clientY) / unit);
      };
      grip.onlostpointercapture = () => {
        grip.onpointermove = grip.onlostpointercapture = null;
        this.release();
      };
    };
    grip.onkeydown = (e) => {
      const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Enter: 1, ' ': 1 }[e.key];
      if (!by || this.drag) return;
      e.preventDefault();
      const { length } = spec.sizes;
      tile.size = spec.sizes[(spec.sizes.indexOf(tile.size) + by + length) % length]!;
      this.relayout(tile);
      this.changed();
    };
  }
  private remove(tile: Tile) {
    this.release();
    const slot = this.slots.get(tile),
      at = this.tiles.indexOf(tile);
    if (!slot || at < 0) return;
    const focused = tile.minus.matches(':focus-visible');
    this.leave(tile, small(slot));
    tile.hole.el.remove();
    tile.unit.remove();
    this.tiles.splice(at, 1);
    this.relayout();
    if (focused) (this.tiles[Math.min(at, this.tiles.length - 1)]?.minus ?? this.again).focus();
    this.changed();
  }
  private changed() {
    this.options.onchange?.(this.layout);
  }

  private showEdit() {
    for (const t of this.all) t.spec.face.edit?.(this.arranging);
    this.stage.classList.toggle('cc-edit', this.arranging);
    this.showEdges('minus');
    this.showEdges('grip');
  }
  private showEdges(kind: 'minus' | 'grip') {
    this.stage.classList.toggle('cc-no-' + kind, !this.arranging || !!this.drag);
  }

  // ---------------------------------------------------------------- places
  private fit(width: number) {
    // Not shown, or not in the page.
    if (!width) return;
    const before = this.grid,
      grid = (this.grid = fit(width, this.options.columns));
    if (grid.scale !== before?.scale) this.stage.style.zoom = String(grid.scale);
    if (grid.columns === before?.columns) return;
    this.stage.style.width = span(grid.columns) + 'px';
    if (before) this.relayout();
    else this.start();
  }
  /** Every tile in its place at once. */
  private start() {
    this.slots = pack(this.tiles, this.grid!.columns);
    this.shapes.replaceChildren();
    this.holes.replaceChildren();
    this.ghosts = [];
    for (const [t, slot] of this.slots) {
      t.at = new Spring(slot);
      t.light = this.lit(slot);
      t.hole = new Shape(this.holes, RIM);
      t.lift = 0;
    }
    this.stage.append(...this.tiles.map((t) => t.unit));
    this.bound();
    this.draw();
  }
  private lit(at: Box): Light {
    return { at: new Spring(at), shape: new Shape(this.shapes, 0) };
  }
  /** The light under a tile does not travel: it stays until the new shape has flowed over it. */
  private leave(tile: Tile, to?: Box) {
    if (to) tile.light.at.aim(to);
    this.ghosts.push({ ...tile.light, left: LINGER });
  }
  private relayout(resized?: Tile) {
    if (!this.grid) return;
    const before = this.slots,
      after = (this.slots = pack(this.tiles, this.grid.columns));
    const cells = (slots: Map<Tile, Slot>) => new Set([...slots.values()].flatMap((s) => s.cells));
    const had = cells(before),
      has = cells(after);
    for (const [t, slot] of after) {
      const old = before.get(t)!;
      if (t !== this.drag?.tile) t.at.aim(slot);
      if ((old.x !== slot.x || old.y !== slot.y) && t !== resized) {
        this.leave(t, old.cells.every((c) => has.has(c)) ? undefined : small(old));
        t.light = this.lit(slot.cells.every((c) => had.has(c)) ? slot : small(slot));
      }
      t.light.at.aim(slot);
    }
    this.bound();
    this.wake();
  }
  private bound() {
    const h = Math.max(0, ...[...this.slots.values()].map((s) => s.y + s.h)),
      // While tiles leave the lowest row, its light is still there.
      room = Math.max(h, parseFloat(this.stage.style.height) || 0) + 80,
      wide = span(this.grid!.columns) + 80;
    for (const el of this.plates.querySelectorAll('filter, mask, mask > rect')) {
      el.setAttribute('width', String(wide));
      el.setAttribute('height', String(room));
    }
    this.stage.style.height = h + 'px';
    this.again.hidden = this.tiles.length === this.all.length;
  }

  // ---------------------------------------------------------------- frames
  private wake() {
    if (this.frame || !this.grid) return;
    this.last = performance.now();
    this.stage.classList.add('cc-moving');
    this.frame = requestAnimationFrame(this.step);
  }
  private readonly step = (now: number) => {
    const dt = clamp((now - this.last) / 1000, 0, 0.05),
      still = calm.matches,
      { drag } = this;
    this.last = now;
    let moving = false,
      flowing = this.ghosts.length > 0;
    if (drag) {
      drag.tile.at.w.to = drag.w;
      drag.tile.at.h.to = drag.h;
    }
    for (const t of this.tiles) {
      const held = drag?.tile === t;
      if (still) {
        t.at.rest();
        t.light.at.rest();
      } else {
        moving = t.at.step(dt, held ? HELD : FREE) || moving;
        flowing = t.light.at.step(dt, LIGHT) || flowing;
      }
      const up = held || t.at.away > 6 ? 1 : 0;
      t.lift += (up - t.lift) * (still ? 1 : 1 - Math.exp(-dt * 11));
      if (Math.abs(up - t.lift) > 0.01) moving = true;
      else t.lift = up;
    }
    this.ghosts = this.ghosts.filter((g) => {
      g.at.step(dt, LIGHT);
      g.left -= dt;
      if (g.left > 0 && !still) return true;
      g.shape.el.remove();
      return false;
    });
    this.melt(flowing && !still ? 5.5 : 0, dt);
    this.draw();
    if (moving || flowing || this.flow) this.frame = requestAnimationFrame(this.step);
    else {
      this.frame = 0;
      this.stage.classList.remove('cc-moving');
    }
  };
  /** The blur that makes the light flow, there only while it does. */
  private melt(to: number, dt: number) {
    const before = this.flow;
    this.flow += (to - before) * (1 - Math.exp(-dt * 16));
    if (!to && this.flow < 0.2) this.flow = 0;
    if (this.flow === before) return;
    if (this.flow) this.blur.setAttribute('stdDeviation', this.flow.toFixed(2));
    if (!before) this.shapes.setAttribute('filter', this.goo);
    else if (!this.flow) this.shapes.removeAttribute('filter');
  }
  private draw() {
    for (const t of this.tiles) {
      t.draw(this.drag?.tile === t);
      t.hole.draw(t.at);
      t.light.shape.draw(t.light.at);
    }
    for (const g of this.ghosts) g.shape.draw(g.at);
  }
}
