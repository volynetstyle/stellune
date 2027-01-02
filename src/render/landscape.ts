// A landscape (public/data/landscapes/<id>, tools/build-landscape.mts): albedo and coverage of the ground in every
// direction, and its horizon. Built on the GPU at load: the AVIF is decoded by the browser, its mip chain is filtered
// in linear light, and every level is encoded to BC7, or to ASTC on phones (8192 × 2304–3072: 24–32 MiB resident with
// mips). A device with neither keeps RGBA8 at half resolution (the same size).
import { DEG, type Vec3 } from '../astro/vec.ts';
import { parseJson } from '../asset.ts';
import { readAsset } from '../network.ts';
import { root, type RootId } from '../roots.ts';
import { astcTables } from './astc.ts';
import { bindGroup, COPY_COST, copyImageInParts } from './gpu.ts';
import { bitmapOffThread } from './decode.ts';
import { inTurns, UNATTENDED, type Pace, type Parts } from './turns.ts';
import astcSource from './shaders/astc.wgsl?raw';
import landscapeSource from './shaders/landscape.wgsl?raw';

interface Meta {
  width: number;
  height: number;
  top: number;
  north: number;
  horizon: number[];
  opaque?: number[];
  source: { title: string; author: string; license: string; url: string };
}

export interface Landscape {
  readonly id: string;
  readonly texture: GPUTexture;
  /** Per azimuth bin from north toward east: [0, n) the horizon elevation (rad); [n, 2n) the sine of the highest
   *  elevation covered in the bin and its two neighbours, for skipping the texture above it. */
  readonly horizon: GPUBuffer;
  readonly bins: number;
  /** Elevation of the top edge of the texture, rad. */
  readonly top: number;
  /** Azimuth of the left edge of column 0, rad from north toward east. */
  readonly north: number;
  /** Resident bytes of the texture with its mips. */
  readonly bytes: number;
  readonly format: GPUTextureFormat;
  readonly credit: string;
  readonly elevations: Float32Array;
  /** The highest of them: above it there is nothing but sky, though the texture may go on. */
  readonly highest: number;
  /** Per bin of azimuth from `north`: the elevation (rad) below which the ground covers everything. Empty: nothing is known. */
  readonly opaque: Float32Array;
}

/** A level horizon and neutral ground while the selected landscape loads. */
export function flatLandscape(device: GPUDevice): Landscape {
  const format = 'rgba8unorm-srgb';
  const texture = device.createTexture({
    label: 'neutral ground',
    size: [1, 1],
    format,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture({ texture }, new Uint8Array([110, 110, 110, 255]), {}, [1, 1]);
  const horizon = device.createBuffer({ label: 'level horizon', size: 8, usage: GPUBufferUsage.STORAGE });
  return {
    id: '',
    texture,
    horizon,
    bins: 1,
    top: 0,
    north: 0,
    bytes: 4,
    format,
    credit: '',
    elevations: new Float32Array(1),
    highest: 0,
    opaque: new Float32Array(0),
  };
}

/** Block compression on the GPU, 4 × 4 texels in 16 bytes. The first that the device has. `cost`: what a workgroup takes, in
 *  units of the work between frames (turns.ts). SwiftShader on an ARM runner, 2026-12-30: 0.133 and 0.062 ms, a unit 8. */
const CODECS = [
  {
    feature: 'texture-compression-bc',
    format: 'bc7-rgba-unorm-srgb',
    source: landscapeSource,
    tables: undefined,
    cost: 0.017,
  },
  {
    feature: 'texture-compression-astc',
    format: 'astc-4x4-unorm-srgb',
    source: astcSource,
    tables: astcTables,
    cost: 0.008,
  },
] as const;

const levelCount = (width: number, height: number) => Math.floor(Math.log2(Math.max(width, height))) + 1;
/** Compressed levels, down to 16 texels for the whole turn. Smaller ones are nearly all padding of their blocks, and
 *  with 8 × anisotropy only the pixel at the nadir would ask for them. */
const blockLevelCount = (width: number) => Math.floor(Math.log2(width)) - 3;

/** Passes that make each mip level from the one above it, or from a part of it that begins at row `start`. */
async function mipPasses(device: GPUDevice, temporary: GPUBuffer[]) {
  const module = device.createShaderModule({ label: 'landscape mips', code: landscapeSource });
  const pipeline = await device.createRenderPipelineAsync({
    label: 'landscape mips',
    layout: 'auto',
    vertex: { module, entryPoint: 'fullscreen' },
    fragment: { module, entryPoint: 'downsample', targets: [{ format: 'rgba8unorm-srgb' }] },
  });
  return (
    encoder: GPUCommandEncoder,
    source: GPUTextureView,
    target: GPUTextureView,
    width: number,
    rows: number,
    start = 0,
  ) => {
    const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM, mappedAtCreation: true });
    temporary.push(uniform);
    new Uint32Array(uniform.getMappedRange())[0] = start;
    uniform.unmap();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        { view: target, loadOp: start ? 'load' : 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] },
      ],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup(device, 'landscape mip', pipeline.getBindGroupLayout(0), [source, uniform]));
    pass.setScissorRect(0, start / 2, width, rows);
    pass.draw(3);
    pass.end();
  };
}
const levelView = (texture: GPUTexture, baseMipLevel: number, format?: GPUTextureFormat) =>
  texture.createView({ baseMipLevel, mipLevelCount: 1, ...(format ? { format } : {}) });

/** The image with its mips as RGBA8. */
async function upload(device: GPUDevice, image: ImageBitmap, signal: AbortSignal, pace?: Pace) {
  const { width, height } = image,
    levels = levelCount(width, height),
    T = GPUTextureUsage;
  const texture = device.createTexture({
    label: 'landscape',
    size: [width, height],
    format: 'rgba8unorm-srgb',
    mipLevelCount: levels,
    usage: T.TEXTURE_BINDING | T.COPY_DST | T.RENDER_ATTACHMENT,
  });
  const temporary: GPUBuffer[] = [];
  let bytes = width * height * 4;
  try {
    await copyImageInParts(device, image, { texture, premultipliedAlpha: false }, width, height, signal, pace);
    const mip = await mipPasses(device, temporary);
    signal.throwIfAborted();
    const encoder = device.createCommandEncoder({ label: 'landscape' });
    for (let m = 1; m < levels; m++) {
      const w = Math.max(1, width >> m),
        h = Math.max(1, height >> m);
      mip(encoder, levelView(texture, m - 1), levelView(texture, m), w, h);
      bytes += w * h * 4;
    }
    device.queue.submit([encoder.finish()]);
    return { texture, bytes };
  } catch (error) {
    texture.destroy();
    throw error;
  } finally {
    for (const buffer of temporary) buffer.destroy();
  }
}

/** Rows of the image on the GPU at a time: 2 MB of it, instead of 120 for the whole with its mips. */
const BAND = 64;
/** Workgroups compressed at a time at most: 8 × 8 blocks each, 1 MB of them. */
const PORTION = 1024;

/**
 * The image with its mips as compressed blocks. The GPU takes the image in bands, and each of them and of the levels under it
 * by columns, so that a portion is as small as `pace` asks. So the sky is drawn meanwhile, and a slow GPU is never given
 * more work than its watchdog allows.
 */
async function compress(
  device: GPUDevice,
  image: ImageBitmap,
  codec: (typeof CODECS)[number],
  signal: AbortSignal,
  pace?: Pace,
) {
  const { width, height } = image,
    levels = blockLevelCount(width),
    { format, cost } = codec,
    { queue } = device;
  const T = GPUTextureUsage,
    B = GPUBufferUsage,
    usage = T.TEXTURE_BINDING | T.COPY_DST | T.RENDER_ATTACHMENT;
  const source = { format: 'rgba8unorm-srgb', viewFormats: ['rgba8unorm'], usage } as const;
  const texture = device.createTexture({
    label: 'landscape',
    size: [width, height],
    format,
    mipLevelCount: levels,
    usage: T.TEXTURE_BINDING | T.COPY_DST,
  });
  const band = device.createTexture({ ...source, label: 'landscape band', size: [width, Math.min(BAND, height)] });
  // The levels below the first.
  const chain = device.createTexture({
    ...source,
    label: 'landscape (staging)',
    size: [width / 2, height / 2],
    mipLevelCount: levels - 1,
  });
  const temporary: GPUBuffer[] = [];
  const buffer = (label: string, size: number, usage: number) => {
    const b = device.createBuffer({ label, size, usage });
    temporary.push(b);
    return b;
  };
  try {
    const module = device.createShaderModule({ label: format, code: codec.source });
    const [mip, encode] = await Promise.all([
      mipPasses(device, temporary),
      device.createComputePipelineAsync({
        label: format,
        layout: 'auto',
        compute: { module, entryPoint: 'encodeBlocks' },
      }),
    ]);
    const layout = encode.getBindGroupLayout(0),
      blocks = buffer('landscape blocks', PORTION * 64 * 16, B.STORAGE | B.COPY_SRC),
      part = buffer('landscape part', 16, B.UNIFORM | B.COPY_DST);
    const tables = codec.tables?.();
    const tableBuffer = tables && buffer('ASTC tables', tables.byteLength, B.STORAGE | B.COPY_DST);
    if (tableBuffer) queue.writeBuffer(tableBuffer, 0, tables);
    let bytes = 0;
    /** One level, or `rows` of it that begin at row `y`, with the units that are left. */
    function* put(
      units: number,
      view: GPUTextureView,
      mipLevel: number,
      rows: number,
      y = 0,
    ): Generator<number, number, number> {
      const bx = Math.ceil(Math.max(1, width >> mipLevel) / 4),
        by = Math.ceil(rows / 4),
        tall = Math.ceil(by / 8),
        wide = Math.ceil(bx / 8);
      const entries = [view, blocks, part, ...(tableBuffer ? [tableBuffer] : [])],
        group = bindGroup(device, format, layout, entries);
      for (let x = 0; x < wide;) {
        // Two columns fill a row of the buffer: 256 bytes.
        const fit = Math.min(units / cost, PORTION) / tall,
          columns = Math.min(wide - x, Math.max(2, 2 * Math.floor(fit / 2))),
          bytesPerRow = 256 * Math.ceil(columns / 2),
          blocksWide = Math.min(bx - 8 * x, 8 * columns);
        queue.writeBuffer(part, 0, Uint32Array.of(bytesPerRow / 16, 8 * x, 0, 0));
        const encoder = device.createCommandEncoder({ label: 'landscape blocks' }),
          pass = encoder.beginComputePass({ label: `${format} ${mipLevel}` });
        pass.setPipeline(encode);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(columns, tall);
        pass.end();
        encoder.copyBufferToTexture(
          { buffer: blocks, bytesPerRow, rowsPerImage: by },
          { texture, mipLevel, origin: [32 * x, y] },
          [4 * blocksWide, 4 * by],
        );
        queue.submit([encoder.finish()]);
        bytes += blocksWide * by * 16;
        x += columns;
        units = yield columns * tall * cost;
      }
      return units;
    }
    function* parts(): Parts {
      let units = yield 0;
      const level = (m: number) => levelView(chain, m - 1);
      const shrink = (from: GPUTextureView, m: number, rows: number, y = 0) => {
        const encoder = device.createCommandEncoder({ label: 'landscape mip' });
        mip(encoder, from, level(m), Math.max(1, width >> m), rows, y);
        queue.submit([encoder.finish()]);
      };
      const whole = levelView(band, 0),
        stored = levelView(band, 0, 'rgba8unorm');
      for (let y = 0; y < height; y += BAND) {
        const rows = Math.min(BAND, height - y);
        queue.copyExternalImageToTexture(
          { source: image, origin: [0, y] },
          { texture: band, premultipliedAlpha: false },
          [width, rows],
        );
        shrink(whole, 1, rows / 2, y);
        units = yield 4 * width * rows * COPY_COST;
        units = yield* put(units, stored, 0, rows, y);
      }
      for (let m = 1; m < levels; m++) {
        const rows = Math.max(1, height >> m);
        if (m > 1) shrink(level(m - 1), m, rows);
        units = yield* put(units, levelView(chain, m - 1, 'rgba8unorm'), m, rows);
      }
    }
    // Whoever measures what the frames leave may give it all of that.
    const most = pace ? Infinity : UNATTENDED;
    await inTurns(parts(), { most, rest: () => queue.onSubmittedWorkDone(), signal, pace });
    return { texture, bytes };
  } catch (error) {
    texture.destroy();
    throw error;
  } finally {
    band.destroy();
    chain.destroy();
    for (const b of temporary) b.destroy();
  }
}

type IdOf<File> = File extends `data/landscapes/${infer Id}.avif` ? Id : never;

/** With `pace` the GPU does its part of the work between the frames. */
export async function loadLandscape(
  device: GPUDevice,
  id: IdOf<RootId>,
  signal: AbortSignal,
  pace?: Pace,
): Promise<Landscape> {
  const files = new AbortController();
  const fetchSignal = AbortSignal.any([signal, files.signal]);
  const [meta, blob] = await Promise.all([
    readAsset(root(`data/landscapes/${id}.json`), fetchSignal, 15).then(parseJson<Meta>),
    readAsset(root(`data/landscapes/${id}.avif`), fetchSignal, 15).then(
      (bytes) => new Blob([bytes], { type: 'image/avif' }),
    ),
  ]).finally(() => files.abort());
  const codec = CODECS.find(({ feature }) => device.features.has(feature));
  const image = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' } as const;
  const half = () =>
    bitmapOffThread(
      blob,
      {
        ...image,
        resizeWidth: meta.width / 2,
        resizeHeight: meta.height / 2,
        resizeQuality: 'high',
      },
      signal,
    );
  const bitmap = codec
    ? await bitmapOffThread(blob, image, signal).catch((error: Error) => {
        signal.throwIfAborted();
        // Some devices have no memory for an image of 23 megapixels.
        console.warn(`${id} at half resolution: ${error.message}`);
        return half();
      })
    : await half();
  const { texture, bytes } = await (
    codec ? compress(device, bitmap, codec, signal, pace) : upload(device, bitmap, signal, pace)
  ).finally(() => bitmap.close());

  // The horizon: elevations for visibility, and the dilated sines that bound where the texture can be covered.
  const n = meta.horizon.length;
  const table = new Float32Array(2 * n);
  for (let b = 0; b < n; b++) {
    table[b] = meta.horizon[b]! * DEG;
    table[n + b] = Math.sin(
      Math.max(meta.horizon[(b + n - 1) % n]!, meta.horizon[b]!, meta.horizon[(b + 1) % n]!) * DEG,
    );
  }
  const horizon = device.createBuffer({
    label: 'landscape horizon',
    size: table.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(horizon, 0, table);
  const elevations = table.subarray(0, n);
  const { title, author, license, url } = meta.source;
  return {
    id,
    texture,
    horizon,
    bins: n,
    top: meta.top * DEG,
    north: meta.north * DEG,
    bytes,
    format: texture.format,
    credit: `${title} by ${author}, ${license}${url ? ` (${url})` : ''}`,
    elevations,
    highest: Math.max(...elevations),
    opaque: Float32Array.from(meta.opaque ?? [], (e) => e * DEG),
  };
}

type Skyline = Pick<Landscape, 'elevations' | 'bins'>;
/** How high it stands at the azimuth of a direction, radians, in the same bins as on the GPU. */
export function skylineAt({ elevations, bins }: Skyline, dir: Vec3): number {
  let az = Math.atan2(dir[0], dir[1]);
  if (az < 0) az += 2 * Math.PI;
  return elevations[Math.min(bins - 1, Math.floor((az / (2 * Math.PI)) * bins))]!;
}
/** Visibility in apparent ENU directions. */
export const landscapeHides = (skyline: Skyline, dir: Vec3): boolean =>
  Math.asin(Math.max(-1, Math.min(1, dir[2]))) < skylineAt(skyline, dir);

export function destroyLandscape({ texture, horizon }: Landscape) {
  texture.destroy();
  horizon.destroy();
}
