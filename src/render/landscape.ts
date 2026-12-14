// A landscape (public/data/landscapes/<id>, tools/build-landscape.mts): albedo and coverage of the ground in every
// direction, and its horizon. Built on the GPU at load: the AVIF is decoded by the browser, its mip chain is filtered
// in linear light, and every level is encoded to BC7 where the device has it (8192 × 2560–2816: 27–29 MiB resident
// with mips). Without BC7 the texture is kept as RGBA8 at half resolution (the same size).
import { DEG, type Vec3 } from '../astro/vec.ts';
import { readAsset } from '../network.ts';
import { bindGroup, copyImageInParts } from './gpu.ts';
import { bitmapOffThread } from './decode.ts';
import landscapeSource from './shaders/landscape.wgsl?raw';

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

/** A level horizon and neutral ground while the selected landscape loads. */
export function flatLandscape(device: GPUDevice): Landscape {
  const format = 'rgba8unorm-srgb';
  const texture = device.createTexture({
    label: 'neutral ground', size: [1, 1], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture({ texture }, new Uint8Array([110, 110, 110, 255]), {}, [1, 1]);
  const horizon = device.createBuffer({ label: 'level horizon', size: 8, usage: GPUBufferUsage.STORAGE });
  return { id: '', texture, horizon, bins: 1, top: 0, north: 0, bytes: 4, format, credit: '', elevations: new Float32Array(1) };
}

export async function loadLandscape(device: GPUDevice, id: string, signal: AbortSignal): Promise<Landscape> {
  const files = new AbortController();
  const fetchSignal = AbortSignal.any([signal, files.signal]);
  const path = `data/landscapes/${id}`;
  const [meta, blob] = await Promise.all([
    readAsset(path + '.json', (r) => r.json() as Promise<Meta>, 15, fetchSignal),
    readAsset(path + '.avif', (r) => r.blob(), 15, fetchSignal),
  ]).finally(() => files.abort());
  const compressed = device.features.has('texture-compression-bc');
  const scale = compressed ? 1 : 2;
  const width = meta.width / scale, height = meta.height / scale;
  const image = await bitmapOffThread(blob, {
    colorSpaceConversion: 'none', premultiplyAlpha: 'none',
    ...(scale > 1 ? { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' as const } : {}),
  }, signal);
  const levels = Math.floor(Math.log2(Math.max(width, height))) + 1;
  const T = GPUTextureUsage;
  const staging = device.createTexture({
    label: compressed ? 'landscape (staging)' : 'landscape', size: [width, height], format: 'rgba8unorm-srgb', mipLevelCount: levels,
    viewFormats: ['rgba8unorm'], usage: T.TEXTURE_BINDING | T.COPY_DST | T.RENDER_ATTACHMENT,
  });
  let texture = staging, bytes = 0;
  const temporary: GPUBuffer[] = [];
  try {
    await copyImageInParts(device, image, { texture: staging, premultipliedAlpha: false }, width, height, signal)
      .finally(() => image.close());

    const module = device.createShaderModule({ label: 'landscape', code: landscapeSource });
    const encoder = device.createCommandEncoder({ label: 'landscape' });
    const downsample = await device.createRenderPipelineAsync({
      label: 'landscape mips', layout: 'auto',
      vertex: { module, entryPoint: 'fullscreen' },
      fragment: { module, entryPoint: 'downsample', targets: [{ format: 'rgba8unorm-srgb' }] },
    });
    signal.throwIfAborted();
    const level = (m: number, format?: GPUTextureFormat) =>
      staging.createView({ baseMipLevel: m, mipLevelCount: 1, ...(format ? { format } : {}) });
    for (let m = 1; m < levels; m++) {
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view: level(m), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
      pass.setPipeline(downsample);
      pass.setBindGroup(0, bindGroup(device, 'landscape mip', downsample.getBindGroupLayout(0), [level(m - 1)]));
      pass.draw(3);
      pass.end();
    }

    if (compressed) {
      const encode = await device.createComputePipelineAsync({ label: 'landscape BC7', layout: 'auto', compute: { module, entryPoint: 'encodeBlocks' } });
      signal.throwIfAborted();
      texture = device.createTexture({
        label: 'landscape', size: [width, height], format: 'bc7-rgba-unorm-srgb', mipLevelCount: levels, usage: T.TEXTURE_BINDING | T.COPY_DST,
      });
      const rowBlocks = (m: number) => Math.ceil(Math.ceil(Math.max(1, width >> m) / 4) / 16) * 16; // 256-byte rows
      const blocks = device.createBuffer({
        label: 'landscape blocks', size: rowBlocks(0) * 16 * Math.ceil(height / 4), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
      });
      temporary.push(blocks);
      const uniforms = Array.from({ length: levels }, (_, m) => {
        const u = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM, mappedAtCreation: true });
        temporary.push(u);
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
    } else {
      device.queue.submit([encoder.finish()]);
      for (let m = 0; m < levels; m++) bytes += Math.max(1, width >> m) * Math.max(1, height >> m) * 4;
    }
  } catch (error) {
    texture.destroy();
    throw error;
  } finally {
    if (texture !== staging) staging.destroy();
    for (const buffer of temporary) buffer.destroy();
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
