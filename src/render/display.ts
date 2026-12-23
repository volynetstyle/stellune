// The presentation surface owns the backing resolution and output colour space. The camera and
// exposure never depend on screen dimensions, browser zoom, or the display's colour gamut.
import { MOON_GLARE_SAMPLES } from '../physics/moon.ts';
import { dispatch, type Pipelines } from './pipelines.ts';
import { bindGroup, StructWriter, uniformBuffer } from './gpu.ts';
import { DIRTY, writeView, type FrameState, type Options } from './state.ts';
import type { Landscape } from './landscape.ts';
import type { StarDiscs } from './starDiscs.ts';
import type { GpuTimer } from './timer.ts';
import type { Sky } from '../astro/sky.ts';
import { angle, DEG, type Mat3 } from '../astro/vec.ts';
import { centrePixelAngle } from './projection.ts';

// W3C CSS Values §6.2, reference pixel at 96 dpi and 28 inches viewing distance.
const REFERENCE_PIXEL = 2 * Math.atan(0.5 / (96 * 28));
/** The state of the eye, 49 floats (shaders/adapt.wgsl). */
const ADAPTATION_BYTES = 196;

/** The pooling of light adaptation on the retina, σ in degrees (HDR-VDP-3, hdrvdp_local_adapt.m: see shaders/meter.wgsl). */
export const POOLING = 10 ** -0.781367;
/** The most cells of the finest grid of the field meter, of its three grids together, and of its sums over 8 × 8 cells. */
export const METER_CELLS = 262144,
  METER_GRIDS = 290000,
  METER_SUMS = 4096;
/** The side of a cell in σ, at most. With whole pixels in it the adapted luminance is within 5 % of every pixel's own sum. */
const METER_STEP = 0.42;
/** As much of the grid of the colours that the places of the retina adapt to (shaders/white.wgsl), and its step in σ. */
export const WHITE_CELLS = 65536,
  WHITE_GRIDS = 73000,
  WHITE_SUMS = 2048;
const WHITE_STEP = 0.84;
const NO_WHITES = [0, 0, 0, 0, 0, 0, 0, 0] as const;

/**
 * The grid the field of view is metered on. The retina sees the screen from the reference distance, so σ is a fixed
 * number of CSS pixels, whatever the zoom and the device. A cell takes whole target pixels, more of them on a screen
 * that would need more than METER_CELLS. `degrees` is its side on the retina.
 */
export function meterGrid(width: number, height: number, cssHeight: number) {
  const pixel = (REFERENCE_PIXEL / DEG) * (Math.max(1, cssHeight) / height);
  const cell = Math.max(
    1,
    Math.floor((METER_STEP * POOLING) / pixel),
    Math.ceil(Math.sqrt((width * height) / (0.9 * METER_CELLS))),
  );
  return { columns: Math.ceil(width / cell), rows: Math.ceil(height / cell), cell, degrees: cell * pixel };
}
type Grid = ReturnType<typeof meterGrid>;

/** The coarser grid of the colours. A cell takes `merged` × `merged` whole cells of the fine grid, which has read the frame. */
export function whiteGrid({ columns, rows, cell, degrees }: Grid) {
  const merged = Math.max(
    1,
    Math.floor((WHITE_STEP * POOLING) / degrees),
    Math.ceil(Math.sqrt((columns * rows) / (0.95 * WHITE_CELLS))),
  );
  return {
    columns: Math.ceil(columns / merged),
    rows: Math.ceil(rows / merged),
    cell: cell * merged,
    degrees: degrees * merged,
    merged,
  };
}

/** The texels that the map of whites takes at most on a target, at any size of its cells: no more than WHITE_CELLS are used. */
export const whitesSize = (width: number, height: number) =>
  [
    Math.min(width, Math.ceil(Math.sqrt((WHITE_CELLS * width) / height)) + 1),
    Math.min(height, Math.ceil(Math.sqrt((WHITE_CELLS * height) / width)) + 1),
  ] as const;

/** For placeAt in shaders/display.wgsl: the grid, then the line through the centres of the last two cells, slope x, y and offset x, y. */
export function whitePlane(
  width: number,
  height: number,
  { columns, rows, cell }: Pick<Grid, 'columns' | 'rows' | 'cell'>,
) {
  const tail = (size: number, cells: number) => {
    const before = (cells - 1.5) * cell,
      slope = 1 / (((cells - 1) * cell + size) / 2 - before);
    return [slope, cells - 2 - before * slope] as const;
  };
  const x = tail(width, columns),
    y = tail(height, rows);
  return [columns, rows, 1 / cell, 0, x[0], y[0], x[1], y[1]] as const;
}

/** The side of a cell of shaders/place.wgsl, CSS pixels: 0.52 σ of the pooling. And how many cells there are at most. */
const PLACE_SIDE = 4;
export const PLACE_CELLS = 524288;
/** The grid of the places that adapt on their own. A cell takes whole target pixels, at least two. */
export function placeGrid(width: number, height: number, cssHeight: number): Grid {
  const ratio = height / Math.max(1, cssHeight);
  let cell = Math.max(2, Math.round(PLACE_SIDE * ratio));
  while (Math.ceil(width / cell) * Math.ceil(height / cell) > PLACE_CELLS) cell++;
  return {
    columns: Math.ceil(width / cell),
    rows: Math.ceil(height / cell),
    cell,
    degrees: (cell * REFERENCE_PIXEL) / DEG / ratio,
  };
}

/** How much larger the centre of the frame is on the retina than it is in the sky, at the reference distance. */
export const magnification = (fov: number, cssHeight: number) =>
  REFERENCE_PIXEL / centrePixelAngle(fov, Math.max(1, cssHeight));

/**
 * The share of the naked eye's view that is still on the retina. The retina does not grow with the image: magnified M
 * times it holds 1/M² of the sky it held before. A view wider than the eye's own is the naked eye looking around.
 */
export const surroundingsSeen = (fov: number, cssHeight: number) => Math.min(1, magnification(fov, cssHeight) ** -2);

/** Keep the naked-eye diameter as a floor in CSS pixels. Optical close-ups
 * and solar contacts use the physical radius. Only the presentation changes. */
export function moonDisplayRadius(sky: Pick<Sky, 'moon' | 'sun'>, fov: number, cssHeight: number) {
  const alpha = sky.moon.angularRadius;
  const pixel = centrePixelAngle(fov, Math.max(1, cssHeight));
  const extra = alpha * Math.max(0, pixel / REFERENCE_PIXEL - 1);
  if (!extra) return alpha;
  // Avoid false eclipses and premature moonrise on small screens.
  const elevation = Math.asin(Math.min(1, Math.max(-1, sky.moon.direction[2])));
  const gap = Math.min(angle(sky.sun.direction, sky.moon.direction) - DEG, elevation);
  const t = Math.max(0, Math.min(1, gap / Math.max(DEG, 2 * extra)));
  return alpha + extra * t * t * (3 - 2 * t);
}

// D65 XYZ → linear display RGB, row-major. Keep the original sRGB matrix for SDR screens.
// Display P3 uses the same transfer function as sRGB (CSS Color 4, sample conversions).
export const XYZ_TO_SRGB: Mat3 = [
  [3.2404542, -1.5371385, -0.4985314],
  [-0.969266, 1.8760108, 0.041556],
  [0.0556434, -0.2040259, 1.0572252],
];
export const XYZ_TO_P3: Mat3 = [
  [446124 / 178915, -333277 / 357830, -72051 / 178915],
  [-14852 / 17905, 63121 / 35810, 423 / 17905],
  [11844 / 330415, -50337 / 660830, 316169 / 330415],
];

/** Fit both axes with one scale factor. Independently clipping the axes would stretch the sky. */
export function backingSize(width: number, height: number, limit: number) {
  const scale = Math.min(1, limit / Math.max(1, width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export class DisplaySurface {
  readonly context: GPUCanvasContext;
  readonly format = navigator.gpu.getPreferredCanvasFormat();
  private readonly gamut = matchMedia('(color-gamut: p3)');
  private wide = false;
  cssWidth = 0;
  cssHeight = 0;
  private pixelRatio = 0;
  private scale = 0;
  private native?: { width: number; height: number };
  private readonly observer: ResizeObserver;

  constructor(
    private readonly device: GPUDevice,
    readonly canvas: HTMLCanvasElement,
  ) {
    const context = canvas.getContext('webgpu');
    if (!context) throw new Error('Could not create a WebGPU canvas');
    this.context = context;
    this.configure();
    this.gamut.addEventListener('change', () => this.configure());
    this.observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      this.pixelRatio = window.devicePixelRatio || 1;
      const pixels = entry.devicePixelContentBoxSize?.[0];
      this.cssWidth = entry.contentRect.width;
      this.cssHeight = entry.contentRect.height;
      const width = this.cssWidth * this.pixelRatio;
      const height = this.cssHeight * this.pixelRatio;
      // Prefer the browser's pixel snapping. Under emulation or during a scale transition
      // the device box can still report the old pixel ratio.
      this.scale = 0;
      this.native =
        pixels && Math.abs(pixels.inlineSize - width) <= 1 && Math.abs(pixels.blockSize - height) <= 1
          ? { width: pixels.inlineSize, height: pixels.blockSize }
          : { width, height };
    });
    // Browser zoom may change the CSS box while keeping the same device pixels.
    this.observer.observe(canvas);
  }

  private configure() {
    // Only use P3 when the browser confirms the requested encoding. Keep the established
    // SDR tone curve even on HDR hardware: OS brightness and peak luminance are unknown.
    const config: GPUCanvasConfiguration = { device: this.device, format: this.format, alphaMode: 'opaque' };
    if (this.gamut.matches && this.context.getConfiguration) {
      try {
        this.context.configure({ ...config, colorSpace: 'display-p3' });
        if (this.context.getConfiguration()?.colorSpace === 'display-p3') {
          this.wide = true;
          return;
        }
      } catch {
        // Some browsers expose a wide-gamut screen without a P3 WebGPU swap chain.
      }
    }
    this.context.configure({ ...config, colorSpace: 'srgb' });
    this.wide = false;
  }

  get xyzToRgb() {
    return this.wide ? XYZ_TO_P3 : XYZ_TO_SRGB;
  }

  /** Resize only immediately before drawing. A resize after drawing clears the presented frame. */
  resize(scale = 1) {
    const ratio = window.devicePixelRatio || 1;
    const canvas = this.canvas;
    if (ratio !== this.pixelRatio) {
      this.pixelRatio = ratio;
      this.scale = 0;
      this.native = { width: this.cssWidth * ratio, height: this.cssHeight * ratio };
    }
    if (!this.native || this.scale === scale) return;
    const { width, height } = backingSize(
      this.native.width * scale,
      this.native.height * scale,
      this.device.limits.maxTextureDimension2D,
    );
    this.scale = scale;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
  }
}

/** What the mean of a star's disc shows before the tone curve: low enough to leave its lanes and cells apart. */
const STAR_KEY = 0.7;
const ramp = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** Whether any of the disc is in the image. */
const starShows = ({ x, y, r }: { x: number; y: number; r: number }, width: number, height: number) =>
  Math.hypot(x - Math.max(0, Math.min(width, x)), y - Math.max(0, Math.min(height, y))) < r;
/**
 * The tone of a view with a star's disc near its middle: the key that the meter's reading is shown at, which is the
 * disc's own luminance as the light it weighs by is nearly all the disc's; its weight, growing with the disc; and how much
 * of the eye's adaptation to the sky's colour is left as the field leaves the sky behind.
 */
export function starTone(
  star: StarDiscs['central'],
  fov: number,
  width: number,
  height: number,
): [number, number, number] {
  if (!star) return [0, 0, 1];
  return [
    STAR_KEY,
    starShows(star, width, height) ? ramp(0.02, 0.06, star.r / height) : 0,
    ramp(0.002, 0.02, fov / DEG),
  ];
}

interface MeterGroups {
  luminance: GPUBindGroup;
  colours: GPUBindGroup;
}

/** What shaders/place.wgsl works in, for as many cells and workgroups of them as a view has needed so far. */
interface Places {
  cells: number;
  groups: number;
  buffers: GPUBuffer[];
  compute: GPUBindGroup;
  /** With the map of whites of the targets in use. */
  display?: { whites: GPUTextureView; group: GPUBindGroup };
}

/**
 * The state of the whole eye is set before the frame is drawn, by what it saw in the last one. The white of its places,
 * the light they adapt to and the presentation read the newly drawn frame.
 */
export class Display {
  private readonly adaptWriter = new StructWriter(96);
  private readonly displayWriter = new StructWriter(256 + 16 * MOON_GLARE_SAMPLES);
  private readonly meterWriter = new StructWriter(64);
  private readonly meterUniform: GPUBuffer;
  private readonly whiteWriter = new StructWriter(32);
  private readonly whiteUniform: GPUBuffer;
  /** The uniform of the meter's coarser run, which finds the colours. */
  private readonly coloursUniform: GPUBuffer;
  private readonly between: GPUSampler;
  /** The map of whites that holds for the frame. The naked eye has none. */
  whites?: Grid;
  /** How many sums the meter left of the last frame, of its light and of its colours, and where those begin. */
  private fieldSums = 0;
  private whiteSums = 0;
  private whiteStart = 0;
  private readonly meterLight: GPUBuffer;
  private readonly meterLogs: GPUBuffer;
  private readonly meterRows: GPUBuffer;
  private readonly meterSums: GPUBuffer;
  /** The sums of the scene and of the Moon over the cells, for as long as the scene stands. */
  private readonly meterKept: GPUBuffer;
  private places?: Places;
  /** The cells of `places` in this frame. */
  private grid?: Grid;
  /** What a magnified frame gives to the next state of the eye (place.wgsl), and whether the last one has. */
  private readonly placeTotal: GPUBuffer;
  private placed = false;
  private readonly adaptUniform: GPUBuffer;
  private readonly displayUniform: GPUBuffer;
  readonly adaptation: GPUBuffer;
  private settledSky?: Sky;
  /** The observer the CAT02 gains were last metered for: mesopic, then the cones' half-chroma luminances. */
  private readonly observerKey = new Float64Array(3).fill(NaN);
  meterVersion = 0;
  private frameIndex = 0;
  resetAdaptation = true;
  private readonly pass: GPURenderPassDescriptor = {
    label: 'display',
    colorAttachments: [{ view: undefined!, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
  };

  constructor(
    private readonly device: GPUDevice,
    private readonly p: Pipelines,
    readonly surface: DisplaySurface,
  ) {
    this.adaptUniform = uniformBuffer(device, 'adapt params', this.adaptWriter.bytes);
    this.displayUniform = uniformBuffer(device, 'display', this.displayWriter.bytes);
    this.meterUniform = uniformBuffer(device, 'meter', this.meterWriter.bytes);
    this.meterLight = device.createBuffer({
      label: 'meter light',
      size: (METER_GRIDS + WHITE_GRIDS) * 16,
      usage: GPUBufferUsage.STORAGE,
    });
    this.meterRows = device.createBuffer({
      label: 'meter rows',
      size: METER_GRIDS * 32,
      usage: GPUBufferUsage.STORAGE,
    });
    this.meterLogs = device.createBuffer({
      label: 'meter retina',
      size: METER_CELLS * 16,
      usage: GPUBufferUsage.STORAGE,
    });
    this.meterSums = device.createBuffer({
      label: 'meter sums',
      size: (METER_SUMS + WHITE_SUMS) * 32,
      usage: GPUBufferUsage.STORAGE,
    });
    this.meterKept = device.createBuffer({
      label: 'meter kept',
      size: (METER_CELLS + WHITE_CELLS) * 16,
      usage: GPUBufferUsage.STORAGE,
    });
    this.adaptation = device.createBuffer({
      label: 'adaptation',
      size: ADAPTATION_BYTES,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    this.placeTotal = device.createBuffer({ label: 'place total', size: 32, usage: GPUBufferUsage.STORAGE });
    this.coloursUniform = uniformBuffer(device, 'meter of colours', this.meterWriter.bytes);
    this.whiteUniform = uniformBuffer(device, 'white', this.whiteWriter.bytes);
    this.between = device.createSampler({ label: 'between texels', magFilter: 'linear', minFilter: 'linear' });
  }

  /** All the light of a frame (shaders/light.wgsl). */
  bind(hdr: GPUTextureView, points: GPUTextureView, lunar: GPUTextureView) {
    return bindGroup(this.device, 'light', this.p.lightLayout, [
      this.displayUniform,
      hdr,
      this.adaptation,
      points,
      lunar,
    ]);
  }

  bindWhites(whites: GPUTextureView) {
    return bindGroup(this.device, 'white', this.p.whiteLayout, [
      this.whiteUniform,
      this.adaptation,
      this.meterLogs,
      whites,
    ]);
  }

  bindAdapt(sky: GPUTextureView, landscape: Landscape, uniform: GPUBuffer, harmonics: GPUBuffer) {
    return bindGroup(this.device, 'adapt', this.p.adaptLayout, [
      this.adaptUniform,
      sky,
      this.adaptation,
      landscape.horizon,
      uniform,
      this.meterSums,
      harmonics,
      this.placeTotal,
    ]);
  }

  /** For the luminance and for the colours of the places. */
  bindMeter(hdr: GPUTextureView, points: GPUTextureView, lunar: GPUTextureView): MeterGroups {
    const of = (uniform: GPUBuffer) =>
      bindGroup(this.device, 'meter', this.p.meterLayout, [
        uniform,
        hdr,
        points,
        this.adaptation,
        this.meterLight,
        this.meterSums,
        this.meterRows,
        this.meterLogs,
        lunar,
        this.between,
        this.meterKept,
      ]);
    return { luminance: of(this.meterUniform), colours: of(this.coloursUniform) };
  }

  /**
   * Meters the frame just drawn, after the units it was drawn in: for the white that each of its places gets now, and for
   * the state of the whole eye in the next frame. The naked eye has the sky instead (adapt.wgsl). Without the Moon one run
   * serves both. `drawn`: the scene was drawn in this frame, as it is whenever the view, the targets or the size of a CSS
   * pixel change, and so for every other grid. Otherwise its pixels and the Moon's are not read again.
   */
  meter(
    encoder: GPUCommandEncoder,
    groups: MeterGroups,
    places: GPUBindGroup,
    view: FrameState['view'],
    options: Options,
    lunar: boolean,
    radiance: number,
    drawn: boolean,
    timer?: GpuTimer,
  ) {
    const css = this.surface.cssHeight,
      p = this.p;
    if (surroundingsSeen(view.fov, css) === 1) {
      this.fieldSums = this.whiteSums = 0;
      this.whites = undefined;
      return;
    }
    const fine = meterGrid(view.width, view.height, css),
      white = whiteGrid(fine);
    const write = (
      uniform: GPUBuffer,
      { columns, rows, cell, degrees }: Grid,
      moon: number,
      start: number,
      light: number,
      merged: number,
    ) =>
      this.device.queue.writeBuffer(
        uniform,
        0,
        this.meterWriter
          .reset()
          .uint(columns)
          .uint(rows)
          .uint(cell)
          .float(radiance)
          .float(degrees)
          .float(POOLING)
          .float(moon)
          .uint(start)
          .uint(light)
          .uint(merged)
          .uint(fine.columns)
          .uint(fine.rows)
          .uint(drawn ? 1 : 0)
          .end(),
      );
    write(this.meterUniform, fine, 0, 0, 0, 1);
    const run = (pipeline: GPUComputePipeline, grid: Grid, group: GPUBindGroup) =>
      dispatch(
        encoder,
        pipeline,
        Math.ceil(grid.columns / 8),
        Math.ceil(grid.rows / 8),
        group,
        undefined,
        timer?.pass(pipeline.label),
      );
    run(p.meterLight, fine, groups.luminance);
    if (lunar) {
      write(this.coloursUniform, white, 1, 2 * METER_SUMS, METER_GRIDS, white.merged);
      run(p.meterMerge, white, groups.colours);
    }
    this.whiteSums = this.fieldSums = this.meterField(encoder, groups.luminance, fine, '', timer);
    this.whiteStart = 0;
    if (lunar) {
      this.whiteSums = this.meterField(encoder, groups.colours, white, ' of colours', timer);
      this.whiteStart = 2 * METER_SUMS;
    }
    // From the light that the last run has left for each of its cells, and the state of the whole eye.
    const cones = options.observer.coneHalf,
      source = lunar ? white : fine;
    this.device.queue.writeBuffer(
      this.whiteUniform,
      0,
      this.whiteWriter
        .reset()
        .uint(white.columns)
        .uint(white.rows)
        .uint(source.columns)
        .uint(source.rows)
        .uint(lunar ? 1 : white.merged)
        .float(options.mesopic ? 1 : 0)
        .vec2(cones[0], cones[1])
        .end(),
    );
    run(p.whitePlaces, white, places);
    this.whites = white;
  }

  /** From the light of the finest grid to what each cell adapts to, left in `meterLogs`. Returns how many sums there are of it. */
  private meterField(
    encoder: GPUCommandEncoder,
    group: GPUBindGroup,
    { columns, rows }: Grid,
    of: string,
    timer?: GpuTimer,
  ) {
    const x = Math.ceil(columns / 8),
      y = Math.ceil(rows / 8),
      p = this.p;
    const run = (pipeline: GPUComputePipeline, w: number, h: number, grids = 1) =>
      dispatch(encoder, pipeline, w, h, group, undefined, timer?.pass(pipeline.label + of), grids);
    const coarse = [Math.ceil(x / 4), Math.ceil(y / 4), 2] as const;
    run(p.meterCoarse, ...coarse);
    run(p.opticsRows, x, y, 3);
    run(p.opticsColumns, ...coarse);
    run(p.retina, x, y);
    run(p.pool, x, y);
    run(p.meterField, x, y);
    return x * y;
  }

  private placesOf(cells: number, groups: number): Places {
    const old = this.places;
    if (old && old.cells >= cells && old.groups >= groups) return old;
    for (const buffer of old?.buffers ?? []) buffer.destroy();
    cells = Math.max(cells, old?.cells ?? 0);
    groups = Math.max(groups, old?.groups ?? 0);
    const buffer = (label: string, size: number) =>
      this.device.createBuffer({ label, size, usage: GPUBufferUsage.STORAGE });
    const buffers = [
      buffer('place light', 16 * cells),
      buffer('place rows', 16 * cells),
      buffer('places', 8 * cells),
      buffer('place sums', 32 * groups),
    ];
    const compute = bindGroup(this.device, 'place', this.p.placeLayout, [...buffers, this.placeTotal]);
    return (this.places = { cells, groups, buffers, compute });
  }

  /** What each place of the frame just drawn adapts to: `present` shows it by that, and the eye's next state takes its sum. */
  place(encoder: GPUCommandEncoder, light: GPUBindGroup, view: FrameState['view'], timer?: GpuTimer) {
    const css = this.surface.cssHeight,
      p = this.p,
      grid = (this.grid = placeGrid(view.width, view.height, css)),
      x = Math.ceil(grid.columns / 8),
      y = Math.ceil(grid.rows / 8),
      { compute } = this.placesOf(grid.columns * grid.rows, x * y);
    const run = (pipeline: GPUComputePipeline, w: number, h: number) =>
      dispatch(encoder, pipeline, w, h, light, compute, timer?.pass(pipeline.label));
    run(p.placeLight, x, y);
    this.placed = surroundingsSeen(view.fov, css) < 1;
    if (this.placed) run(p.placeTotal, 1, 1);
    run(p.placeRows, x, y);
    run(p.placeAsks, x, y);
  }
  /** The second group of the display's passes: what `place` has left, and the whites. */
  placesShown(whites: GPUTextureView) {
    const places = this.places!;
    if (places.display?.whites !== whites)
      places.display = {
        whites,
        group: bindGroup(this.device, 'display', this.p.displayLayout, [whites, this.between, places.buffers[2]!]),
      };
    return places.display.group;
  }

  /** A stationary hemisphere needs no new reading. In an eyepiece the eye follows every frame. */
  changes(sky: Sky, options: Options, fov: number) {
    // The CAT02 gains also follow the observer's calibration and mesopic switch.
    const key = this.observerKey,
      cones = options.observer.coneHalf,
      mesopic = options.mesopic ? 1 : 0;
    const observerChanged = key[0] !== mesopic || key[1] !== cones[0] || key[2] !== cones[1];
    key[0] = mesopic;
    key[1] = cones[0];
    key[2] = cones[1];
    return observerChanged || this.settledSky !== sky || surroundingsSeen(fov, this.surface.cssHeight) < 1
      ? DIRTY.ADAPT
      : 0;
  }

  adapt(
    encoder: GPUCommandEncoder,
    atmosphere: GPUBindGroup,
    group: GPUBindGroup,
    frame: FrameState,
    sky: Sky,
    options: Options,
    L: Landscape,
    dt: number,
    dirty: number,
    timer?: GpuTimer,
  ) {
    const { sunApparent, moonApparent, view } = frame;
    const lit = options.terrain ? 1 : 0,
      sunUp = sunApparent[2] > 0;
    const refresh = (dirty & DIRTY.SCENE) !== 0;
    const cones = options.observer.coneHalf;
    const surroundings = surroundingsSeen(view.fov, this.surface.cssHeight);
    // A fresh start has no last frame.
    const metered = surroundings < 1 && !this.resetAdaptation;
    const a = this.adaptWriter.reset();
    a.vec3(sunApparent)
      .float(Math.min(dt, 1))
      .vec3(moonApparent)
      .float(sunUp ? 0 : 1)
      .vec4(L.top, L.north, L.bins, lit);
    a.float(this.resetAdaptation ? 1 : 0)
      .float(surroundings)
      .float(refresh ? 1 : 0)
      .float(metered && this.placed ? 1 : 0);
    a.vec2(cones[0], cones[1])
      .float(options.mesopic ? 1 : 0)
      .uint(metered ? this.fieldSums : 0);
    a.uint(metered ? this.whiteSums : 0).uint(this.whiteStart);
    this.device.queue.writeBuffer(this.adaptUniform, 0, a.end());
    this.settledSky = this.resetAdaptation && surroundings === 1 ? sky : undefined;
    this.resetAdaptation = false;
    dispatch(encoder, this.p.adapt, 1, 1, atmosphere, group, timer?.pass(this.p.adapt.label));
    this.meterVersion++;
  }

  present(
    encoder: GPUCommandEncoder,
    light: GPUBindGroup,
    whites: GPUTextureView,
    frame: FrameState,
    options: Options,
    lunar: boolean,
    points: { readonly radiance: number; readonly starDiscs: StarDiscs },
    timer?: GpuTimer,
  ) {
    const { radiance, starDiscs } = points;
    const { lighting: inputs, sunApparent, moonApparent, moonRadius, view } = frame;
    const cones = options.observer.coneHalf;
    const dw = writeView(this.displayWriter.reset(), view).float(
      import.meta.env.DEV && options.emissionProbe === 'D' ? -(options.emissionGain ?? 1000) : options.glare ? 1 : 0,
    );
    dw.vec3(sunApparent)
      .float(this.frameIndex++ % 4096)
      .vec3(moonApparent)
      .float(options.mesopic ? 1 : 0);
    dw.vec4(options.chromatic ? 1 : 0, inputs.moon.angularRadius, lunar ? 1 : 0, radiance).mat3(this.surface.xyzToRgb);
    dw.vec3(inputs.moonBrightAxis).float(moonRadius);
    const white = options.observer.scotopicWhite;
    dw.vec4(white[0], white[1], cones[0], cones[1]);
    const [key, weight, colour] = starTone(starDiscs.central, view.fov, view.width, view.height);
    dw.vec4(key, weight, colour, surroundingsSeen(view.fov, this.surface.cssHeight));
    const plane = this.whites ? whitePlane(view.width, view.height, this.whites) : NO_WHITES;
    dw.vec4(plane[0], plane[1], plane[2], plane[3]).vec4(plane[4], plane[5], plane[6], plane[7]);
    const { columns, rows, cell, degrees } = this.grid!;
    dw.vec4(columns, rows, cell, POOLING / degrees);
    const glare = inputs.moonGlare;
    for (let i = 0; i < glare.length; i++) dw.vec3(glare[i]!).float(0);
    this.device.queue.writeBuffer(this.displayUniform, 0, dw.end());
    const display = this.pass;
    (display.colorAttachments as GPURenderPassColorAttachment[])[0]!.view = this.surface.context
      .getCurrentTexture()
      .createView();
    if (import.meta.env.DEV) display.timestampWrites = timer?.pass('display');
    const pass = encoder.beginRenderPass(display);
    pass.setPipeline(this.p.display);
    pass.setBindGroup(0, light);
    pass.setBindGroup(1, this.placesShown(whites));
    pass.draw(3);
    pass.end();
  }

  private meterBuffer?: GPUBuffer;

  /** Reads the adaptation state (adapt.wgsl, all of its floats): exposure, adapted photopic and scotopic luminance, MES2 m, … */
  async readAdaptation(): Promise<Float32Array> {
    // Keep one spare for the next sample. Simultaneous diagnostic reads own
    // separate buffers until their copies finish.
    const buffer =
      this.meterBuffer ??
      this.device.createBuffer({
        size: ADAPTATION_BYTES,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      });
    this.meterBuffer = undefined;
    const encoder = this.device.createCommandEncoder();
    encoder.copyBufferToBuffer(this.adaptation, 0, buffer, 0, ADAPTATION_BYTES);
    this.device.queue.submit([encoder.finish()]);
    try {
      await buffer.mapAsync(GPUMapMode.READ);
      return new Float32Array(buffer.getMappedRange()).slice();
    } finally {
      buffer.unmap();
      if (this.meterBuffer) buffer.destroy();
      else this.meterBuffer = buffer;
    }
  }
}

// Calibration of the observer's display mapping: parameters to calibrate, read by display.wgsl and adapt.wgsl.
// The semantic contract (spec/semantics.ts, eye.colour) fixes the invariants of the mapping, not these values.

export interface ObserverCalibration {
  /**
   * Chromaticity x, y given to what the cones no longer carry (rod vision). The default is the blue shift of
   * Jensen et al. (2001), a convention of painters and film (Thompson, Shirley & Ferwerda 2002), not a measurement.
   */
  readonly scotopicWhite: readonly [number, number];
  /**
   * Photopic luminance of a stimulus (cd/m²) at which the cones keep half its chroma, for warm (red–yellow) and
   * cool (green–blue) hues. Provisional, after Shin, Yaguchi & Shioiri (2004): their chips lose chroma below about
   * 0.1 lx (reds, yellows) and 1 lx (greens, blues), about 0.01 and 0.1 cd/m² at a reflectance of 0.3.
   */
  readonly coneHalf: readonly [number, number];
}

export const DEFAULT_OBSERVER: ObserverCalibration = { scotopicWhite: [0.285, 0.3], coneHalf: [0.01, 0.1] };

/** `scotopic=x,y` and `cone=warm,cool` (cd/m²) override the defaults, for calibration. */
export function observerFrom(query: URLSearchParams, fallback = DEFAULT_OBSERVER): ObserverCalibration {
  const pair = (key: string, valid: (a: number, b: number) => boolean, otherwise: readonly [number, number]) => {
    const parts = query.get(key)?.split(',').map(Number);
    return parts?.length === 2 && valid(parts[0]!, parts[1]!) ? ([parts[0]!, parts[1]!] as const) : otherwise;
  };
  return {
    scotopicWhite: pair('scotopic', (x, y) => x > 0 && y > 0 && x + y < 1, fallback.scotopicWhite),
    coneHalf: pair('cone', (w, c) => w > 0 && c > 0 && Number.isFinite(w) && Number.isFinite(c), fallback.coneHalf),
  };
}
