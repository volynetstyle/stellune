// A landscape (public/data/landscapes/<id>, tools/build-landscape.mts): albedo and coverage of the ground in every
// direction, and its horizon. Built on the GPU at load: the AVIF is decoded by the browser, its mip chain is filtered
// in linear light, and every level is encoded to BC7 where the device has it (8192 × 2560–2816: 27–29 MiB resident
// with mips). Without BC7 the texture is kept as RGBA8 at half resolution (the same size).
import { DEG, type Vec3 } from '../astro/vec.ts';
import { bindGroup, copyImageInParts } from './gpu.ts';
import { bitmapOffThread } from './decode.ts';
import landscapeSource from './shaders/landscape.wgsl?raw';

const base = import.meta.env.BASE_URL;

interface Meta {
  width: number; height: number; top: number; north: number; horizon: number[];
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
}

/** `gpu` may still be starting: the files are fetched first. */
export async function loadLandscape(gpu: GPUDevice | Promise<GPUDevice>, id: string): Promise<Landscape> {
  const fetchOk = async (url: string) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return r;
  };
  const [meta, blob, device] = await Promise.all([
    fetchOk(`${base}data/landscapes/${id}.json`).then((r) => r.json() as Promise<Meta>),
    fetchOk(`${base}data/landscapes/${id}.avif`).then((r) => r.blob()),
    gpu,
  ]);
  const compressed = device.features.has('texture-compression-bc');
  const scale = compressed ? 1 : 2;
  const width = meta.width / scale, height = meta.height / scale;
  const image = await bitmapOffThread(blob, {
    colorSpaceConversion: 'none', premultiplyAlpha: 'none',
    ...(scale > 1 ? { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' as const } : {}),
  });
  const levels = Math.floor(Math.log2(Math.max(width, height))) + 1;
  const T = GPUTextureUsage;
  const staging = device.createTexture({
    label: compressed ? 'landscape (staging)' : 'landscape', size: [width, height], format: 'rgba8unorm-srgb', mipLevelCount: levels,
    viewFormats: ['rgba8unorm'], usage: T.TEXTURE_BINDING | T.COPY_DST | T.RENDER_ATTACHMENT,
  });
  await copyImageInParts(device, image, { texture: staging, premultipliedAlpha: false }, width, height);
  image.close();

  const module = device.createShaderModule({ label: 'landscape', code: landscapeSource });
  const encoder = device.createCommandEncoder({ label: 'landscape' });
  const downsample = await device.createRenderPipelineAsync({
    label: 'landscape mips', layout: 'auto',
    vertex: { module, entryPoint: 'fullscreen' },
    fragment: { module, entryPoint: 'downsample', targets: [{ format: 'rgba8unorm-srgb' }] },
  });
  const level = (m: number, format?: GPUTextureFormat) =>
    staging.createView({ baseMipLevel: m, mipLevelCount: 1, ...(format ? { format } : {}) });
  for (let m = 1; m < levels; m++) {
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view: level(m), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    pass.setPipeline(downsample);
    pass.setBindGroup(0, bindGroup(device, 'landscape mip', downsample.getBindGroupLayout(0), [level(m - 1)]));
    pass.draw(3);
    pass.end();
  }

  let texture = staging, bytes = 0;
  if (compressed) {
    texture = device.createTexture({
      label: 'landscape', size: [width, height], format: 'bc7-rgba-unorm-srgb', mipLevelCount: levels, usage: T.TEXTURE_BINDING | T.COPY_DST,
    });
    const encode = await device.createComputePipelineAsync({ label: 'landscape BC7', layout: 'auto', compute: { module, entryPoint: 'encodeBlocks' } });
    const rowBlocks = (m: number) => Math.ceil(Math.ceil(Math.max(1, width >> m) / 4) / 16) * 16; // 256-byte rows
    const blocks = device.createBuffer({
      label: 'landscape blocks', size: rowBlocks(0) * 16 * Math.ceil(height / 4), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const uniforms = Array.from({ length: levels }, (_, m) => {
      const u = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM, mappedAtCreation: true });
      new Uint32Array(u.getMappedRange()).set([rowBlocks(m), 0, 0, 0]);
      u.unmap();
      return u;
    });
    for (let m = 0; m < levels; m++) {
      const bx = Math.ceil(Math.max(1, width >> m) / 4), by = Math.ceil(Math.max(1, height >> m) / 4);
      const pass = encoder.beginComputePass({ label: `landscape BC7 ${m}` });
      pass.setPipeline(encode);
      pass.setBindGroup(0, bindGroup(device, 'landscape BC7', encode.getBindGroupLayout(0), [level(m, 'rgba8unorm'), blocks, uniforms[m]!]));
      pass.dispatchWorkgroups(Math.ceil(bx / 8), Math.ceil(by / 8));
      pass.end();
      // Later passes overwrite the buffer only after this copy has read it (commands run in order).
      encoder.copyBufferToTexture({ buffer: blocks, bytesPerRow: rowBlocks(m) * 16, rowsPerImage: by }, { texture, mipLevel: m }, [bx * 4, by * 4]);
      bytes += bx * by * 16;
    }
    device.queue.submit([encoder.finish()]);
    staging.destroy();
    blocks.destroy();
    for (const u of uniforms) u.destroy();
  } else {
    device.queue.submit([encoder.finish()]);
    for (let m = 0; m < levels; m++) bytes += Math.max(1, width >> m) * Math.max(1, height >> m) * 4;
  }

  // The horizon: elevations for visibility, and the dilated sines that bound where the texture can be covered.
  const n = meta.horizon.length;
  const table = new Float32Array(2 * n);
  for (let b = 0; b < n; b++) {
    table[b] = meta.horizon[b]! * DEG;
    table[n + b] = Math.sin(Math.max(meta.horizon[(b + n - 1) % n]!, meta.horizon[b]!, meta.horizon[(b + 1) % n]!) * DEG);
  }
  const horizon = device.createBuffer({ label: 'landscape horizon', size: table.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(horizon, 0, table);
  const elevations = table.subarray(0, n);
  const { title, author, license, url } = meta.source;
  return {
    id, texture, horizon, bins: n, top: meta.top * DEG, north: meta.north * DEG, bytes, format: texture.format,
    credit: `${title} by ${author}, ${license}${url ? ` (${url})` : ''}`,
    elevations,
  };
}

/** Visibility in apparent ENU directions, in the same azimuth bins as the GPU. */
export function landscapeHides({ elevations, bins }: Pick<Landscape, 'elevations' | 'bins'>, dir: Vec3): boolean {
  let az = Math.atan2(dir[0], dir[1]);
  if (az < 0) az += 2 * Math.PI;
  return Math.asin(Math.max(-1, Math.min(1, dir[2]))) < elevations[Math.min(bins - 1, Math.floor((az / (2 * Math.PI)) * bins))]!;
}

export function destroyLandscape({ texture, horizon }: Landscape) {
  texture.destroy();
  horizon.destroy();
}
