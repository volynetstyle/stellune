import type { Sky } from '../astro/sky.ts';
import { direction, magnitude, objectName, objectType, STAR_FLAG, type Catalog, type ObjectId } from '../astro/catalog.ts';
import { DEG, type Vec3 } from '../astro/vec.ts';
import { moonDisplayRadius } from '../render/display.ts';
import type { RenderState } from '../render/frame.ts';
import { centrePixelAngle, projection, projectInto } from '../render/projection.ts';
import type { Overlays } from './overlays.ts';
import { state } from './settings.ts';

/** How visible a name is to an eye adapted to `adapted` cd/m², fading out as it reaches `limit`. */
const fade = (limit: number, adapted: number) => Math.max(0, Math.min(1, Math.log10(limit / Math.max(adapted, 1e-9))));

export class Labels {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly named: readonly ObjectId[];
  /** The labels' names, for the catalogue revision they were read at. */
  private readonly names = new Map<ObjectId, string>();
  private namesRevision = -1;
  /** The named stars' apparent directions (3 per star, NaN while unknown) and what they were computed for. */
  private apparent = new Float64Array(0);
  private apparentFor: { sky?: Sky; table?: unknown; refraction?: boolean; survey: number } = { survey: -1 };
  private readonly at: Vec3 = [0, 0, 0];
  private readonly xy: [number, number] = [0, 0];
  /** What the labels were last drawn for: they are drawn again only when any of it changes. */
  private drawn = {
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
    starAlpha: 0,
    planetAlpha: 0,
    terrain: false,
    refraction: false,
    landscape: '',
  };
  constructor(
    private readonly catalog: Catalog,
    private readonly overlays: Overlays,
    private readonly canvas: HTMLCanvasElement,
    named?: readonly ObjectId[],
  ) {
    this.ctx = canvas.getContext('2d')!;
    // Older packs have proper-name flags but leave the magnitude in each star's tile.
    this.named = named ?? Array.from(catalog.starId.filter((_, row) => (catalog.starFlags[row]! & STAR_FLAG.proper) !== 0));
  }
  /** The named stars' apparent directions: they change with the sky, the refraction and the resident tiles only. */
  private placed(sky: Sky, renderer: RenderState) {
    const f = this.apparentFor,
      table = renderer.refractionTable,
      refraction = state.options.refraction;
    const survey = this.catalog.survey.revision;
    if (f.sky === sky && f.table === table && f.refraction === refraction && f.survey === survey) return this.apparent;
    if (this.apparent.length !== 3 * this.named.length) this.apparent = new Float64Array(3 * this.named.length);
    for (let i = 0; i < this.named.length; i++) {
      const id = this.named[i]!;
      const bright = this.catalog.labelStarIds || (magnitude(this.catalog, id) ?? Infinity) < 2;
      const at = bright ? direction(this.catalog, sky, id) : undefined;
      const a = at ? renderer.apparent(at, refraction) : undefined;
      for (let j = 0; j < 3; j++) this.apparent[3 * i + j] = a ? a[j]! : NaN;
    }
    this.apparentFor = { sky, table, refraction, survey };
    return this.apparent;
  }
  /** Names fade as the adapted eye stops seeing the objects: stars by 3 cd/m², planets by 300 cd/m². */
  draw(sky: Sky, renderer: RenderState, enabled: boolean, adapted: number) {
    const { ctx, canvas } = this;
    const { canvas: image, cssWidth, cssHeight } = renderer.surface;
    const visible = enabled || !!this.overlays.enabled.size || this.overlays.selected !== undefined;
    if (canvas.hidden === visible) canvas.hidden = !visible;
    if (!visible) {
      this.drawn.sky = undefined;
      return;
    }
    const revision = this.overlays.revision;
    const starAlpha = enabled ? fade(3, adapted) * 0.55 : -1,
      planetAlpha = enabled ? fade(300, adapted) * 0.75 : -1;
    const survey = starAlpha > 0.02 ? this.catalog.survey.revision : -1;
    const { view, options } = state,
      d = this.drawn;
    // At normal clock rates the sky moves by a fraction of a pixel per second.
    // Bound the drift by 16.5 arcseconds/s (diurnal rotation plus lunar motion).
    const drift = d.sky ? Math.abs(sky.instant.utcMs - d.sky.instant.utcMs) * ((16.5 * DEG) / 3600000) : Infinity;
    if (
      d.revision === revision &&
      d.survey === survey &&
      d.sky?.site === sky.site &&
      drift < 0.25 * centrePixelAngle(view.fov, image.height) &&
      d.cssWidth === cssWidth &&
      d.cssHeight === cssHeight &&
      d.table === renderer.refractionTable &&
      d.azimuth === view.azimuth &&
      d.elevation === view.elevation &&
      d.fov === view.fov &&
      d.width === image.width &&
      d.height === image.height &&
      d.starAlpha === starAlpha &&
      d.planetAlpha === planetAlpha &&
      d.terrain === options.terrain &&
      d.refraction === options.refraction &&
      d.landscape === renderer.landscapeId
    )
      return;
    const resize = canvas.width !== image.width || canvas.height !== image.height;
    this.drawn = {
      sky,
      revision,
      survey,
      table: renderer.refractionTable,
      azimuth: view.azimuth,
      elevation: view.elevation,
      fov: view.fov,
      width: image.width,
      height: image.height,
      cssWidth,
      cssHeight,
      starAlpha,
      planetAlpha,
      terrain: options.terrain,
      refraction: options.refraction,
      landscape: renderer.landscapeId,
    };
    if (canvas.width !== image.width) canvas.width = image.width;
    if (canvas.height !== image.height) canvas.height = image.height;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const ratio = canvas.width / cssWidth;
    // Setting a DOM canvas font resolves CSS. Do it only for a new scale
    // or after changing the backing size (which resets the context).
    if (resize || d.cssWidth !== cssWidth) {
      ctx.font = `${11 * ratio}px system-ui, sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.direction = 'ltr';
    }
    this.overlays.draw(ctx, sky, renderer, view, options, ratio);
    if (!enabled) return;
    const horizon = Math.sin(renderer.refractionTable?.horizonApparent ?? 0);
    const camera = projection(state.view, canvas.width, canvas.height),
      p = this.xy;
    /** Draws a name beside an apparent direction. */
    const place = (apparent: Vec3, text: string, colour: string, offset = 8) => {
      if (apparent[2] < horizon || (state.options.terrain && renderer.terrainHides(apparent))) return;
      if (!projectInto(p, camera, apparent) || p[0] < 0 || p[1] < 0 || p[0] > canvas.width || p[1] > canvas.height)
        return;
      ctx.fillStyle = colour;
      ctx.fillText(text, p[0] + offset * ratio, p[1]);
    };
    const put = (dir: Vec3, text: string, colour: string, offset = 8) =>
      place(renderer.apparent(dir, state.options.refraction), text, colour, offset);
    const c = this.catalog;
    if (this.namesRevision !== c.revision) {
      this.names.clear();
      this.namesRevision = c.revision;
    }
    const name = (o: ObjectId) => {
      let text = this.names.get(o);
      if (text === undefined) this.names.set(o, (text = objectName(c, o)));
      return text;
    };
    if (starAlpha > 0.02) {
      const placed = this.placed(sky, renderer),
        at = this.at,
        colour = `rgba(190, 200, 220, ${starAlpha})`;
      for (let i = 0; i < this.named.length; i++) {
        const o = this.named[i]!;
        if (this.overlays.selected === o || Number.isNaN(placed[3 * i])) continue;
        ((at[0] = placed[3 * i]!), (at[1] = placed[3 * i + 1]!), (at[2] = placed[3 * i + 2]!));
        place(at, name(o), colour);
      }
    }
    if (planetAlpha > 0.02) {
      const colour = `rgba(255, 220, 170, ${planetAlpha})`;
      for (const o of this.overlays.bodies)
        if (objectType(c, o) === 'Planet') put(direction(c, sky, o)!, name(o), colour);
    }
    const moonOffset =
      moonDisplayRadius(sky, state.view.fov, cssHeight) / centrePixelAngle(state.view.fov, canvas.height) / ratio + 8;
    put(sky.moon.direction, 'Moon', 'rgba(220, 225, 235, 0.75)', moonOffset);
  }
}
