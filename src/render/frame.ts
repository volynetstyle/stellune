// The WebGPU renderer, built around an observer who never moves. Work is done when its causes change:
//   once:                                  the landscape texture (src/render/landscape.ts);
//   per place (site, weather, eye height): atmosphere lookups, refraction table;
//   when the Sun or Moon moves:            the skies around its height (once each), visible sky tiles, the hemisphere meter;
//   when the view changes:                 newly visible tiles, visible catalogue cells, scene;
//   per frame:                             temporal adaptation when needed, scintillation, display dithering.
// What no frame waits for is given to the GPU after the frames, in portions (prepare): the skies that will be needed next,
// the tables of another place, a landscape, the maps. What has come so shows in the next frame, and the last one gives way
// to it by and by (fade.ts).
import type { SkyScene } from '../astro/scene.ts';
import { enuBasis } from '../astro/earth.ts';
import type { Sky } from '../astro/sky.ts';
import { mul, transpose, type Vec3 } from '../astro/vec.ts';
import type { PlanetName } from '../astro/bodies.ts';
import type { AlbedoMap } from '../physics/moon.ts';
import type { PlacePhysics } from '../physics/place.ts';
import type { StarSurvey } from '../astro/survey.ts';
import { Atmosphere, type FirstSkies, type Preparation, type PreparedAir } from './atmosphere.ts';
import { Backdrop } from './backdrop.ts';
import {
  discLift,
  discScale,
  Display,
  DisplaySurface,
  raiseInto,
  risenInto,
  surroundingsSeen,
  whitesSize,
} from './display.ts';
import { Fade } from './fade.ts';
import { destroyLandscape, flatLandscape, landscapeHides, skylineAt, type Landscape } from './landscape.ts';
import { createPipelines, HDR_FORMAT, MASK_FORMAT, type Pipelines } from './pipelines.ts';
import type { PlanetAsset } from './planetMaps.ts';
import { Points, pointShows, spriteMargin, twinkles } from './points.ts';
import { projectInto, projectionK, rhoEdge, viewBasis, type View } from './projection.ts';
import { destroyStarlight, Scene, type Starlight } from './scene.ts';
import { foresees, SkyMap, sourcesAt } from './sky.ts';
import { AT_ONCE, EVERYWHERE, NEXT } from './skyTable.ts';
import {
  FrameState,
  DIRTY,
  downstream,
  seeingLeft,
  updateLighting,
  type DrawnDisc,
  type LightingState,
  type Place,
  type Options,
  type Source,
} from './state.ts';
import type { GpuTimer } from './timer.ts';
import { Turns, type Pace } from './turns.ts';

const FRAME: GPUCommandEncoderDescriptor = { label: 'frame' };
/** Milliseconds between two readings of the picture behind the interface. */
const LOOK_EVERY = 500;
/** The pieces of skies made ahead after a frame where nobody keeps a budget (spare): as the frames of a check, which are
 *  not to be told from one another by them. */
const AHEAD = 9;
const UNIFORM_MOON: AlbedoMap = { width: 1, height: 1, luminance: new Float32Array([1]) };

interface Targets {
  width: number;
  height: number;
  hdr: GPUTexture;
  mask: GPUTexture;
  points: GPUTexture;
  /** The light of the Moon's disc, made when a view first holds a disc (RenderState.detailPass). */
  lunar?: GPUTexture;
  hdrView: GPUTextureView;
  maskView: GPUTextureView;
  pointsView: GPUTextureView;
  pointsDraw: GPUBindGroup;
  meter: ReturnType<Display['bindMeter']>;
  /** The white of every place of a magnified view (shaders/white.wgsl). */
  whites: GPUTexture;
  whitesView: GPUTextureView;
  places: GPUBindGroup;
  sky: { cull: GPUBindGroup; adapt: GPUBindGroup; scene: GPUBindGroup };
  display: GPUBindGroup;
  scenePass: GPURenderPassDescriptor;
  detailPass?: GPURenderPassDescriptor;
  pointsPass: GPURenderPassDescriptor;
}

const clear = (view: GPUTextureView): GPURenderPassColorAttachment => ({
  view,
  loadOp: 'clear',
  storeOp: 'store',
  clearValue: [0, 0, 0, 0],
});

/** The per-canvas resources and the order in which passes consume them. */
export class RenderState {
  readonly skyMap: SkyMap;
  private readonly skyView: GPUTextureView;
  readonly scene: Scene;
  readonly display: Display;
  readonly points: Points;
  readonly backdrop: Backdrop;
  readonly fade: Fade;
  /** Whether the last picture gives way to one that shows something new. A check draws every frame for itself, and sees
   *  nothing of the one before. */
  fades = false;
  /** Since the last frame something has come that the next one shows. */
  private arrived = false;
  private readonly looked = { at: -Infinity, scene: -1, meter: -1 };
  /** Grows whenever the scene is drawn again. */
  sceneVersion = 0;
  readonly frame = new FrameState();
  targets?: Targets;
  declare timer?: GpuTimer;
  private readonly submit: GPUCommandBuffer[] = [];
  private dirty = 0;
  private viewChanged = false;
  private refracted = false;
  private cssHeight = 0;
  /** How much larger than they are the discs of the Sun and the Moon are drawn. */
  private discScale = 1;
  /** The landscape that they were last placed over; none if it is not shown. */
  private discGround?: Landscape;
  private moonMap = UNIFORM_MOON;
  private landscape: Landscape;
  /** The ground and the horizon that the sky map's tiles were last chosen for. */
  private readonly before = { ground: undefined as Landscape | undefined, horizonSin: NaN };
  /** Bound to the display pass where the Moon has not been in view. */
  private readonly noMoon: GPUTextureView;
  /** The version of the atmosphere whose textures are bound (skyBindings). */
  private boundAir = 0;
  /** The device is gone, and with it everything here (src/app/runtime/recover.ts). */
  lost = false;
  /** Every program is compiled, also those that the first frame does without. */
  compiled = false;
  /** How much work the GPU may be given with a frame beyond the frame, in pieces of skies (skyTable.ts), by whoever
   *  measures its time (src/app/runtime/presentation.ts). */
  spare = Infinity;
  /** Other places in preparation. */
  private places = 0;
  /** The work that others have for the GPU between the frames. */
  private readonly turns = new Turns(() => this.device.queue.onSubmittedWorkDone());

  private constructor(
    readonly device: GPUDevice,
    readonly surface: DisplaySurface,
    readonly atmosphere: Atmosphere,
    survey: StarSurvey,
    sources: SkyScene,
    p: Pipelines,
  ) {
    this.skyMap = new SkyMap(device, p);
    this.skyView = this.skyMap.texture.createView();
    this.scene = new Scene(device, p, sources);
    this.landscape = flatLandscape(device);
    this.noMoon = device
      .createTexture({ label: 'no Moon', size: [1, 1], format: HDR_FORMAT, usage: GPUTextureUsage.TEXTURE_BINDING })
      .createView();
    this.points = new Points(device, p, survey, this.frame.lighting.planets.length, sources.points);
    this.display = new Display(device, p, surface);
    this.backdrop = new Backdrop(device, p);
    this.fade = new Fade(device, p, this.display);
    void device.lost.then(() => (this.lost = true));
    void p.complete.catch((error: Error) => console.error(error.message)).then(() => (this.compiled = true));
    // The GPU refuses a frame without an exception, and says so a moment later.
    device.addEventListener('uncapturederror', () => this.forget());
  }

  /** All that waits for no data: the programs, and the atmosphere, whose tables can be made before the other programs
   *  are compiled. `fov` is that of the first view, and `kept` says whether the light of any place is on the device. */
  static begin(device: GPUDevice, canvas: HTMLCanvasElement, fov = 0, kept = Promise.resolve(false)) {
    const surface = new DisplaySurface(device, canvas),
      { air, all } = createPipelines(device, surface.format, surroundingsSeen(fov, canvas.clientHeight) < 1, kept);
    return { surface, atmosphere: air.then((p) => new Atmosphere(device, p)), pipelines: all };
  }
  static async create(
    device: GPUDevice,
    canvas: HTMLCanvasElement,
    survey: StarSurvey,
    sources: SkyScene,
    begun = RenderState.begin(device, canvas),
  ) {
    const [atmosphere, pipelines] = await Promise.all([begun.atmosphere, begun.pipelines]);
    return new RenderState(device, begun.surface, atmosphere, survey, sources, pipelines);
  }

  get view() {
    return this.frame.view;
  }
  get stars() {
    return this.points.stars;
  }
  get refractionTable() {
    return this.atmosphere.refraction;
  }
  get meterVersion() {
    return this.display.meterVersion;
  }
  readAdaptation() {
    return this.display.readAdaptation();
  }
  /** Whether anything waits for the state of the eye to be read (readAdaptation): a view so narrow that it depends on that which
   *  stars are asked for, or a light of which nobody knows whether it shows. */
  get wonders() {
    return this.points.wonders(this.view.corner) || (this.unsure && !this.display.eye);
  }
  /** Whether a star or planet of the last frame can be seen to twinkle. */
  async twinkles() {
    const [exposure, adapted] = await this.readAdaptation();
    return twinkles(this.points.twinkling, exposure!, adapted!);
  }
  invalidateSky() {
    this.dirty |= DIRTY.SKY_MAP;
  }
  /** The eye starts anew in the next frame. */
  readapt() {
    this.display.readapt();
  }

  /**
   * A new place or weather: everything that depends on it is rebuilt now. `physics` may come from a worker
   * (placePhysics in src/render/decode.worker.ts); without it it is computed here, with the same result.
   */
  setPlace(place: Place, physics?: PlacePhysics) {
    this.atmosphere.set(place, physics, import.meta.env.DEV ? this.timer : undefined);
    this.newAir();
  }
  /** As setPlace(), in two steps: the place changes as a whole with commit(), and what cannot be made rejects before.
   *  The work goes between the frames, if somebody measures the time that they leave, and the first frame in the new air
   *  has its skies. */
  async preparePlace(place: Place, physics?: PlacePhysics, how?: Preparation): Promise<PreparedAir> {
    const { skyMap, frame } = this,
      { lighting } = frame,
      { sky } = lighting;
    /** The sources in the sky of the other place: from that of this one to the Earth's axes, and from these to it. The
     *  Moon is up to 2° elsewhere, for it is near. */
    const near = ({ site }: Sky) => {
      const from = transpose(enuBasis(site)),
        to = enuBasis(place.site);
      return sourcesAt([lighting.sun.direction, lighting.moonlight].map((d) => mul(to, mul(from, d))));
    };
    const skies: FirstSkies | undefined =
      sky && foresees()
        ? {
            p: skyMap.p,
            refraction: this.refracted,
            quarters: skyMap.quarters,
            near: () => near(lighting.sky ?? sky),
            // In fast time the frames after the first go through all heights at once.
            turns: () => (skyMap.swift ? EVERYWHERE : AT_ONCE),
          }
        : undefined;
    const timer = import.meta.env.DEV ? this.timer : undefined;
    this.places++;
    try {
      return this.received(await this.atmosphere.check(place, physics, { between: this.pace, skies, ...how }, timer));
    } finally {
      this.places--;
    }
  }

  /** For whoever has work for the GPU that no frame waits for: gives it between the frames, if somebody measures the time that
   *  they leave. */
  get pace(): Pace | undefined {
    return this.spare < Infinity ? this.turns.pace : undefined;
  }

  /** After a frame: gives the GPU what no frame waits for, as far as `spare` goes, and tells how much it was given beyond
   *  the frame. First what the next frames will need, then what others wait for, then the rest of the skies. */
  prepare() {
    try {
      return this.give();
    } catch (error) {
      this.forget();
      throw error;
    }
  }
  private give() {
    const { skyMap, spare, turns } = this,
      kept = spare < Infinity;
    let given = skyMap.made;
    const ahead = (to?: number) => {
      given += skyMap.ahead(kept ? spare - given : AHEAD, to);
    };
    if (turns.any) ahead(NEXT);
    given += turns.give(spare - given);
    if (given < spare) ahead();
    return given;
  }
  /** Whether somebody waits for the work after the frames: for another place or a landscape. A map is hardly any work. */
  get awaited() {
    return this.places > 0 || this.turns.held;
  }
  /** Whether anything is left for prepare(): the work of others, or skies that no frame has needed yet. */
  get preparing() {
    return this.places > 0 || this.turns.any || this.skyMap.unfinished;
  }
  /** Whether the picture is not yet that of the sky alone: something has come, and the last picture still gives way to it. */
  get fading() {
    return this.fades && (this.arrived || this.fade.share > 0);
  }
  /** Air made by this renderer's own atmosphere: with commit() the next frame is drawn through it. */
  received({ commit, discard }: PreparedAir): PreparedAir {
    return {
      discard,
      commit: () => {
        commit();
        this.newAir();
      },
    };
  }
  private newAir() {
    this.dirty |= DIRTY.ATMOSPHERE;
    this.skyMap.renew();
    this.readapt();
    this.arrived = true;
  }

  /**
   * A frame did not reach the GPU. What it was to make, from the tiles of the sky to the eye's state, counts as made all
   * the same, and frames after it may have built on that. The next one makes everything again.
   */
  private forget() {
    this.dirty |= DIRTY.ATMOSPHERE; // the sky map anew, and all that follows from it
    this.skyMap.forget();
    this.before.horizonSin = NaN;
    this.stars.forget();
    this.scene.forget();
    this.backdrop.forget();
    this.fade.forget();
    this.boundAir = 0;
    this.readapt();
  }

  /** The apparent direction of a source at a true direction (refraction inverse); unchanged below the visible horizon. */
  apparent(direction: Vec3, enabled = true): Vec3 {
    return this.apparentInto([0, 0, 0], direction, enabled);
  }
  /** The sine of the lowest elevation that is seen, with the air's bending or without. */
  horizonSin(refraction: boolean) {
    const { horizonSin, geometricHorizonSin } = this.atmosphere.state;
    return refraction ? horizonSin : geometricHorizonSin;
  }
  /** What the air leaves in a band of what is seen at the sine of an elevation. */
  transmission(sine: number, band: number) {
    return this.atmosphere.transmission(sine, band);
  }
  /** How many magnitudes more than at the zenith the air takes at the sine of an elevation, where the eye sees best (542 nm). */
  dimming(sine: number) {
    return 2.5 * Math.log10(this.transmission(1, 6) / Math.max(this.transmission(sine, 6), 1e-30));
  }
  /** Where the picture has the disc of the Sun or the Moon. */
  private placeDisc(disc: DrawnDisc, { direction, angularRadius }: Source, { terrain, refraction }: Options) {
    const { atmosphere, landscape } = this,
      horizon = Math.asin(this.frame.horizonSin),
      // Bodies rise over the level that the broad skyline of a landscape lies on (tools/landscape/level.mts), not over each tree.
      skyline = atmosphere.airless(terrain ? Math.max(0, horizon) : horizon, refraction);
    disc.angularRadius = angularRadius * this.discScale;
    disc.lift = discLift(Math.asin(direction[2]) - skyline, angularRadius, disc.angularRadius);
    raiseInto(disc.direction, direction, disc.lift);
    atmosphere.apparentInto(disc.direction, refraction, disc.apparent, true);
    const upper = atmosphere.seenAt(Math.asin(disc.direction[2]) + disc.angularRadius, refraction),
      ground = terrain ? Math.max(horizon, skylineAt(landscape, disc.apparent)) : horizon;
    risenInto(disc.risen, disc.apparent, upper, ground);
  }
  /** apparent() into `out`. */
  apparentInto(out: Vec3, direction: Vec3, enabled: boolean): Vec3 {
    return this.atmosphere.apparentInto(direction, enabled, out);
  }

  private target(label: string, width: number, height: number, format: GPUTextureFormat) {
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC;
    return this.device.createTexture({ label, size: [width, height], format, usage });
  }

  /** The scene's pass with the lunar target, which a view without a disc does not pay for. */
  private detailPass(t: Targets): GPURenderPassDescriptor {
    if (t.detailPass) return t.detailPass;
    t.lunar = this.target('lunar XYZ', t.width, t.height, HDR_FORMAT);
    const view = t.lunar.createView();
    t.display = this.display.bind(t.hdrView, t.pointsView, view, t.whitesView);
    t.meter = this.display.bindMeter(t.hdrView, t.pointsView, view);
    return (t.detailPass = { label: 'scene', colorAttachments: [clear(t.hdrView), clear(t.maskView), clear(view)] });
  }

  private ensureTargets(width: number, height: number): Targets {
    if (this.targets && this.targets.width === width && this.targets.height === height) return this.targets;
    this.targets?.hdr.destroy();
    this.targets?.mask.destroy();
    this.targets?.points.destroy();
    this.targets?.lunar?.destroy();
    this.targets?.whites.destroy();
    this.fade.forget();
    const hdr = this.target('hdr', width, height, HDR_FORMAT);
    const mask = this.target('sky mask', width, height, MASK_FORMAT);
    const points = this.target('points', width, height, HDR_FORMAT);
    const hdrView = hdr.createView(),
      maskView = mask.createView(),
      pointsView = points.createView();
    const whites = this.device.createTexture({
      label: 'whites',
      size: whitesSize(width, height),
      format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
    });
    const whitesView = whites.createView();
    this.targets = {
      width,
      height,
      hdr,
      mask,
      points,
      hdrView,
      maskView,
      pointsView,
      sky: this.skyBindings(),
      meter: this.display.bindMeter(hdrView, pointsView, this.noMoon),
      whites,
      whitesView,
      places: this.display.bindWhites(whitesView),
      pointsDraw: this.points.bindDraw(maskView),
      display: this.display.bind(hdrView, pointsView, this.noMoon, whitesView),
      scenePass: { label: 'scene', colorAttachments: [clear(hdrView), clear(maskView)] },
      pointsPass: { label: 'points', colorAttachments: [clear(pointsView)] },
    };
    return this.targets;
  }

  /** What reads the sky map. */
  private skyBindings(): Targets['sky'] {
    const { atmosphere, display, landscape, points, scene, skyView } = this;
    return {
      adapt: display.bindAdapt(skyView, landscape, scene.uniform),
      scene: scene.bind(skyView, atmosphere, display.adaptation, landscape),
      cull: points.bindCull(skyView, atmosphere.refractionTexture.createView(), display.adaptation),
    };
  }

  /** Another landscape: the old one is freed after the frames that use it, and the scene is drawn again. */
  setLandscape(landscape: Landscape) {
    if (landscape === this.landscape) return;
    const old = this.landscape;
    this.landscape = landscape;
    const t = this.targets;
    if (t) {
      t.sky.adapt = this.display.bindAdapt(this.skyView, landscape, this.scene.uniform);
      this.rebindScene();
    }
    this.dirty |= DIRTY.LIGHTING;
    this.arrived = true;
    void this.device.queue.onSubmittedWorkDone().then(() => destroyLandscape(old));
  }

  setMilkyWay(light: Starlight) {
    destroyStarlight(this.scene.replaceMilkyWay(light));
    this.rebindScene();
    this.dirty |= DIRTY.SCENE;
    this.arrived = true;
  }

  setMoonAlbedo(texture: GPUTexture, map: AlbedoMap) {
    this.scene.replaceMoonAlbedo(texture).destroy();
    this.rebindScene();
    this.moonMap = map;
    this.dirty |= DIRTY.SKY_MAP;
    this.arrived = true;
  }

  /** The map of a planet's surface, once the programs that draw it are there (points.maps.compile). */
  setPlanetMap(name: PlanetName, asset: PlanetAsset) {
    this.points.maps.set(name, asset);
    this.arrived = true;
  }

  private rebindScene() {
    const { atmosphere, display, landscape, scene, skyView, targets } = this;
    if (targets) targets.sky.scene = scene.bind(skyView, atmosphere, display.adaptation, landscape);
  }

  get landscapeId() {
    return this.landscape.id;
  }

  /** The view's basis and projection constants, recomputed when the view or the target changes. */
  private updateView(view: View, width: number, height: number, seeing: number, planets: LightingState['planets']) {
    const v = this.view;
    this.viewChanged = false;
    const projectionChanged = v.fov !== view.fov || v.width !== width || v.height !== height;
    const turned = v.azimuth !== view.azimuth || v.elevation !== view.elevation;
    const newBodies = this.points.bodiesVersion !== this.frame.lighting.version;
    if (!projectionChanged && !turned && !newBodies && v.seeing === seeing) return v;

    if (projectionChanged) {
      v.k = projectionK(view.fov);
      v.edge = rhoEdge(view.fov);
      v.pixelAngle = (2 * v.edge) / height;
      v.corner = v.k * Math.atan((v.pixelAngle * Math.hypot(width, height)) / (2 * v.k));
      v.fov = view.fov;
      v.width = width;
      v.height = height;
    }
    if (turned) {
      const { forward, right, up } = viewBasis(view);
      v.forward = forward;
      v.right = right;
      v.up = up;
      v.azimuth = view.azimuth;
      v.elevation = view.elevation;
    }
    if (projectionChanged || turned) v.highestSin = Math.sin(Math.min(Math.PI / 2, v.elevation + v.corner));

    let radius = v.radius;
    if (newBodies) {
      radius = 0;
      for (let i = 0; i < planets.length; i++) radius = Math.max(radius, planets[i]!.angularRadius);
    }
    const oldMargin = v.margin;
    if (projectionChanged || v.seeing !== seeing || v.radius !== radius) {
      v.margin = spriteMargin(width, height, v.pixelAngle, seeing, radius);
      v.seeing = seeing;
      v.radius = radius;
    }
    if (projectionChanged || v.margin !== oldMargin) {
      const x = width / 2 + v.margin,
        y = height / 2 + v.margin,
        scale = v.pixelAngle / v.k;
      v.starCone = v.k * Math.atan((v.pixelAngle * Math.hypot(x, y)) / v.k);
      v.starX = v.k * Math.atan(x * scale);
      v.starY = v.k * Math.atan(y * scale);
    } else if (!turned) return v;
    this.viewChanged = true;
    return v;
  }

  /** `scale` is a coarser grid of pixels for the checks. The app always draws the display's own. */
  render(sky: Sky, view: View, options: Options, dt: number, time: number, scale = 1) {
    try {
      this.draw(sky, view, options, dt, time, scale);
    } catch (error) {
      this.forget();
      throw error;
    }
  }

  private draw(sky: Sky, view: View, options: Options, dt: number, time: number, scale: number) {
    const { device, atmosphere, display, frame, points, scene, skyMap, landscape } = this;
    if (!atmosphere.version) throw new Error('setPlace first');
    const timer = import.meta.env.DEV ? this.timer : undefined;
    const inputs = frame.lighting;
    if (inputs.sky !== sky || inputs.moonPending || inputs.moonPhotometry?.albedo !== this.moonMap)
      updateLighting(inputs, sky, this.moonMap);
    this.surface.resize(scale);
    const { canvas, cssHeight } = this.surface;
    const targets = this.ensureTargets(canvas.width, canvas.height),
      shown = targets.display;
    if (this.boundAir !== atmosphere.version) {
      targets.sky = this.skyBindings();
      this.boundAir = atmosphere.version;
    }
    const v = this.updateView(
      view,
      targets.width,
      targets.height,
      Math.hypot(options.seeing * seeingLeft(options, view.fov), options.instrument ?? 0),
      inputs.planets,
    );
    const newBodies = points.bodiesVersion !== inputs.version;
    // A frame that changes nothing for the discs leaves them where they are, and makes nothing on the heap for them.
    let placed = true;
    if (newBodies || this.dirty & DIRTY.ATMOSPHERE || this.refracted !== options.refraction) {
      placed = false;
      this.refracted = options.refraction;
      atmosphere.apparentInto(inputs.sun.direction, options.refraction, frame.sunApparent, true);
      atmosphere.apparentInto(inputs.moon.direction, options.refraction, frame.moonApparent, true);
      frame.horizonSin = this.horizonSin(options.refraction);
    }
    if (newBodies || this.viewChanged || this.cssHeight !== cssHeight) {
      this.cssHeight = cssHeight;
      const scale = discScale(sky, view.fov, cssHeight);
      if (scale !== this.discScale) placed = false;
      this.discScale = scale;
    }
    const under = options.terrain ? this.landscape : undefined;
    if (!placed || under !== this.discGround) {
      this.discGround = under;
      this.placeDisc(frame.sunDrawn, inputs.sun, options);
      this.placeDisc(frame.moonDrawn, inputs.moon, options);
    }

    const encoder = device.createCommandEncoder(FRAME);
    let dirty = downstream(this.dirty);
    this.dirty = 0;
    if (dirty & DIRTY.SKY_MAP) skyMap.invalidate();
    const ground = options.terrain ? landscape : undefined,
      before = this.before;
    const uncovered = this.viewChanged || before.ground !== ground || before.horizonSin !== frame.horizonSin;
    if (uncovered) {
      skyMap.setVisible(v, ground, frame.horizonSin);
      before.ground = ground;
      before.horizonSin = frame.horizonSin;
    }
    const sunUp = frame.sunApparent[2] > 0;
    skyMap.update(encoder, atmosphere, inputs, sunUp, options.refraction, uncovered, timer, this.spare);
    const bindings = targets.sky;
    // By day nobody sees the stars, however they come.
    points.stars.smooth = this.fades && !sunUp;
    points.choose(sky, v, atmosphere, options, frame.horizonSin, dt, display.eye);
    dirty |= scene.changes(
      frame,
      options,
      cssHeight,
      this.viewChanged,
      skyMap.version,
      points.stars.drawnShare,
      points.stars.faintLight,
    );
    if (display.resetAdaptation) dirty |= DIRTY.LIGHTING;
    // Scintillation and dithering advance even while simulation time is paused.
    dirty = downstream(dirty | DIRTY.STARS | display.changes(sky, options, v.fov));
    if (newBodies || dirty & DIRTY.SCENE) scene.write(frame, options, atmosphere, landscape, time);
    if (dirty & DIRTY.ADAPT)
      display.adapt(encoder, atmosphere.group, bindings.adapt, frame, sky, options, landscape, dt, dirty, timer);
    if (dirty & DIRTY.SCENE) {
      this.sceneVersion++;
      scene.draw(
        encoder,
        scene.discInView ? this.detailPass(targets) : targets.scenePass,
        bindings.scene,
        atmosphere,
        frame,
        options,
        skyMap.version,
        cssHeight,
        timer,
      );
    }
    points.draw(
      encoder,
      atmosphere.group,
      bindings.cull,
      targets.pointsDraw,
      targets.pointsPass,
      sky,
      inputs,
      v,
      atmosphere,
      options,
      frame.horizonSin,
      time,
      skyMap.version,
      timer,
    );
    const over = this.fades ? this.soften(shown, targets, sky, options, dt) : undefined;
    this.arrived = false;
    display.meter(
      encoder,
      targets.meter,
      targets.places,
      v,
      options,
      scene.lunar,
      points.radiance,
      (dirty & DIRTY.SCENE) !== 0,
      timer,
    );
    display.present(encoder, targets.display, frame, options, scene.lunar, points, timer, over);
    const measured = this.backdrop.draw(encoder, targets.display, v, cssHeight);
    const collect = import.meta.env.DEV ? this.timer?.finish(encoder) : undefined;
    const submit = this.submit;
    submit[0] = encoder.finish();
    device.queue.submit(submit);
    if (measured) this.backdrop.collect();
    if (import.meta.env.DEV) collect?.();
  }

  /** The last picture over this one, if this one shows something that was not there: `shown` is what the last one was made of,
   *  which nothing has written to yet. */
  private soften(shown: GPUBindGroup, targets: Targets, sky: Sky, options: Options, dt: number) {
    const { fade, view } = this,
      above = view.elevation - view.corner > (options.terrain ? Math.max(0, this.landscape.highest) : 0);
    if (this.arrived) fade.keep(shown, targets.width, targets.height);
    return fade.next(view, sky.gcrsToEnu, above, dt);
  }

  /** Reads the picture back again (backdrop.ts) once it has changed, and not more than twice a second, whoever asks. */
  look(now: number) {
    const { looked } = this,
      same = looked.scene === this.sceneVersion && looked.meter === this.meterVersion;
    if (same || now - looked.at < LOOK_EVERY || !this.backdrop.request()) return;
    looked.at = now;
    looked.scene = this.sceneVersion;
    looked.meter = this.meterVersion;
  }

  /** Whether nothing of the sky is seen in a direction (apparent, ENU): it is under the horizon of the last frame, or
   *  behind the landscape where one is shown. Whoever marks, names or chooses an object asks here. */
  hides(dir: Vec3, terrain: boolean): boolean {
    return dir[2] < this.frame.horizonSin || (terrain && landscapeHides(this.landscape, dir));
  }

  private unsure = false;
  private readonly through: Vec3 = [0, 0, 0];
  private readonly pixel: [number, number] = [0, 0];
  /** Whether the picture shows a point of light: its direction without the air, ENU, and its V outside it. One that is not in the
   *  picture yet counts within `ahead` radians of its edge. Before the eye was read nobody knows whether it is too faint, and it
   *  shows. */
  shows(direction: Vec3, v: number, ahead = 0): boolean {
    const { view, through, pixel } = this,
      { eye } = this.display;
    this.apparentInto(through, direction, this.refracted);
    if (this.hides(through, !!this.before.ground) || !projectInto(pixel, view, through)) return false;
    const reach = view.margin + ahead / view.pixelAngle;
    if (!(Math.abs(pixel[0] - view.width / 2) < view.width / 2 + reach)) return false;
    if (!(Math.abs(pixel[1] - view.height / 2) < view.height / 2 + reach)) return false;
    this.unsure = !eye;
    return !eye || pointShows(v, view.pixelAngle, view.seeing, eye[0]!, eye[0]! * eye[1]!);
  }
}
