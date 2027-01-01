// WebGPU plumbing: the device, shader modules with readable errors, uploads in parts, and a writer for
// WGSL host-shareable structs.
import { inTurns, type Pace, type Parts } from './turns.ts';

/** What to do on a device without WebGPU. `present` when the browser has it and the graphics driver does not. */
export function needed(userAgent: string, present: boolean) {
  const need = 'The sky is drawn with WebGPU, which ';
  // An iPad calls itself a Mac. Safari on either needs the same release.
  if (/iPhone|iPad|Macintosh.*Version\//.test(userAgent))
    return need + 'Safari has since version 26. Please update the system.';
  if (/Android/.test(userAgent)) {
    return (
      need +
      (/Firefox/.test(userAgent)
        ? 'Firefox for Android does not offer here. Please open this page in Chrome.'
        : 'Chrome offers on Android 12 or newer with a recent graphics processor.')
    );
  }
  return (
    need +
    (present
      ? 'this browser offers, but not for this graphics processor or driver. Please update the driver.'
      : 'this browser does not offer here. Please use a recent Chrome, Edge, Firefox or Safari.')
  );
}

export async function createDevice(): Promise<GPUDevice> {
  // The page has asked for it before its scripts were there (src/pages/sky.astro). One adapter gives one device.
  const page = globalThis as { stelluneAdapter?: Promise<GPUAdapter | null> },
    early = page.stelluneAdapter;
  delete page.stelluneAdapter;
  const adapter = await (early ?? navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }));
  if (!adapter) throw new Error(needed(navigator.userAgent, !!navigator.gpu));
  // Timestamps are for the benchmark (src/render/inspect.ts): production builds do not ask for them.
  const wanted: GPUFeatureName[] = ['texture-compression-bc', 'texture-compression-astc'];
  if (import.meta.env.DEV) {
    wanted.push('timestamp-query');
    // ?textures=astc or none: what a phone has, for the checks.
    const textures = new URLSearchParams(location.search).get('textures');
    if (textures) wanted.splice(0, textures === 'astc' ? 1 : 2);
  }
  const features = wanted.filter((f) => adapter.features.has(f));
  const device = await adapter.requestDevice({
    label: 'stellune',
    requiredFeatures: features,
    requiredLimits: {
      maxStorageBufferBindingSize: Math.min(adapter.limits.maxStorageBufferBindingSize, 256 << 20),
      maxBufferSize: Math.min(adapter.limits.maxBufferSize, 256 << 20),
    },
  });
  void device.lost.then((info) =>
    console.error(
      `WebGPU device lost after ${(performance.now() / 1000).toFixed(1)} s: ${info.reason} ${info.message}`,
    ),
  );
  device.addEventListener('uncapturederror', (e) => console.error((e as GPUUncapturedErrorEvent).error.message));
  return device;
}

/**
 * A shader module from concatenated sources. The dev server throws compilation errors with the offending source lines
 * and logs warnings; a production build leaves that to the pipeline (an invalid module fails it), without the extra
 * round trip per module.
 */
export async function shaderModule(device: GPUDevice, label: string, ...sources: string[]): Promise<GPUShaderModule> {
  const code = sources.join('\n');
  const module = device.createShaderModule({ label, code });
  if (!import.meta.env.DEV) return module;
  const info = await module.getCompilationInfo();
  const errors = info.messages.filter((m) => m.type === 'error');
  for (const m of info.messages.filter((m) => m.type === 'warning'))
    console.warn(`${label}:${m.lineNum}: ${m.message}`);
  if (errors.length) {
    const lines = code.split('\n');
    const text = errors
      .map((m) => `${label}:${m.lineNum}:${m.linePos} ${m.message}\n  ${lines[m.lineNum - 1] ?? ''}`)
      .join('\n');
    throw new Error(`WGSL compilation failed\n${text}`);
  }
  return module;
}

export type Resource = GPUBuffer | GPUTextureView | GPUSampler;
/** A bind group from resources in binding order, or from [binding, resource] pairs. */
export function bindGroup(
  device: GPUDevice,
  label: string,
  layout: GPUBindGroupLayout,
  resources: (Resource | [number, Resource])[],
): GPUBindGroup {
  return device.createBindGroup({
    label,
    layout,
    entries: resources.map((item, index) => {
      const [binding, r] = Array.isArray(item) ? item : [index, item];
      return { binding, resource: r instanceof GPUBuffer ? { buffer: r } : r };
    }),
  });
}

/** Sequential writer of a WGSL struct in the uniform/storage layout: vec3 and S16 align to 16, mat3x3 is 3 padded columns. */
export class StructWriter {
  readonly f32: Float32Array;
  readonly u32: Uint32Array;
  private at = 0; // in 4-byte words
  constructor(readonly bytes: number) {
    const buffer = new ArrayBuffer(bytes);
    this.f32 = new Float32Array(buffer);
    this.u32 = new Uint32Array(buffer);
  }
  reset() {
    this.at = 0;
    return this;
  }
  private align(words: number) {
    this.at = Math.ceil(this.at / words) * words;
  }
  float(x: number) {
    this.f32[this.at++] = x;
    return this;
  }
  uint(x: number) {
    this.u32[this.at++] = x >>> 0;
    return this;
  }
  vec2(x: number, y: number) {
    this.align(2);
    this.f32[this.at++] = x;
    this.f32[this.at++] = y;
    return this;
  }
  vec3(v: readonly number[]) {
    this.align(4);
    for (let i = 0; i < 3; i++) this.f32[this.at++] = v[i]!;
    return this;
  }
  vec4(x: number, y: number, z: number, w: number) {
    this.align(4);
    this.f32[this.at++] = x;
    this.f32[this.at++] = y;
    this.f32[this.at++] = z;
    this.f32[this.at++] = w;
    return this;
  }
  /** 16 floats (struct S16). */
  s16(v: ArrayLike<number>) {
    this.align(4);
    for (let i = 0; i < 16; i++) this.f32[this.at++] = v[i]!;
    return this;
  }
  /** A row-major Mat3 as WGSL mat3x3f (column-major, columns padded to vec4). */
  mat3(m: readonly (readonly number[])[]) {
    this.align(4);
    for (let c = 0; c < 3; c++) {
      for (let r = 0; r < 3; r++) this.f32[this.at++] = m[r]![c]!;
      this.at++;
    }
    return this;
  }
  /** Ends the struct: pads to its 16-byte alignment and checks the size, of which `spare` bytes at the end may be left out. */
  end(spare = 0) {
    this.align(4);
    const size = this.bytes - spare;
    if (this.at * 4 !== size) throw new Error(`Struct size ${this.at * 4} ≠ ${size}`);
    return this.f32.buffer as ArrayBuffer;
  }
}

export function uniformBuffer(device: GPUDevice, label: string, bytes: number) {
  return device.createBuffer({ label, size: bytes, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
}

/**
 * Lets the page handle input between the parts of a long upload: scheduler.yield where there is one, otherwise a
 * message (not a timer, which hidden tabs hold back for up to a second).
 */
export function yieldToMain(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (scheduler?.yield) return scheduler.yield();
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(0);
  });
}

/**
 * A part of an upload, in bytes. One call that copies a whole large image blocks the main thread for its full length
 * (the first one ~140 ms for a 23-megapixel landscape at a phone's speed); bands of 4 MB take a few ms each.
 */
const UPLOAD_PART = 4 << 20;
/** The same after a frame, which has work for that thread as well. */
const PACED_PART = 2 << 20;
/** What a byte takes on the GPU, in units of the work between frames (turns.ts): of an image with the mip that is made of it,
 *  and of numbers that are written as they are. SwiftShader on an ARM runner, 2026-12-30: 6.4 and 1.1 ms for a megabyte,
 *  a unit 7.9. */
export const COPY_COST = 0.8 / 2 ** 20;
const WRITE_COST = 0.14 / 2 ** 20;

const partBytes = (pace?: Pace) => (pace ? PACED_PART : UPLOAD_PART);
/** A part after a frame that leaves time for it, or one after another with the page's input between them. */
const uploadInTurns = (parts: Parts, cost: number, signal?: AbortSignal, pace?: Pace) =>
  inTurns(parts, { most: partBytes(pace) * cost, rest: yieldToMain, signal, pace });
/** So many rows make a part. */
const partRows = (bytesPerRow: number, pace?: Pace) => Math.max(1, Math.floor(partBytes(pace) / bytesPerRow));

/** copyExternalImageToTexture in bands of rows: the same texels as one copy. */
export async function copyImageInParts(
  device: GPUDevice,
  source: ImageBitmap,
  destination: GPUCopyExternalImageDestInfo,
  width: number,
  height: number,
  signal?: AbortSignal,
  pace?: Pace,
) {
  const most = partRows(width * 4, pace);
  function* parts(): Parts {
    yield 0;
    for (let y = 0; y < height; y += most) {
      const rows = Math.min(most, height - y);
      device.queue.copyExternalImageToTexture({ source, origin: [0, y] }, { ...destination, origin: [0, y] }, [
        width,
        rows,
      ]);
      yield rows * width * 4 * COPY_COST;
    }
  }
  await uploadInTurns(parts(), COPY_COST, signal, pace);
}

/** writeTexture of a chain of mip levels (tightly packed rows) in bands of rows. */
export async function writeLevelsInParts(
  device: GPUDevice,
  texture: GPUTexture,
  levels: readonly { width: number; height: number; data: Uint16Array<ArrayBuffer> | Uint8Array<ArrayBuffer> }[],
  texelBytes: number,
  signal?: AbortSignal,
  pace?: Pace,
  layer = 0,
) {
  function* parts(): Parts {
    yield 0;
    for (const [mipLevel, { width, height, data }] of levels.entries()) {
      const bytesPerRow = width * texelBytes,
        most = partRows(bytesPerRow, pace);
      for (let y = 0; y < height; y += most) {
        const rows = Math.min(most, height - y),
          layout = { offset: y * bytesPerRow, bytesPerRow };
        device.queue.writeTexture({ texture, mipLevel, origin: [0, y, layer] }, data, layout, [width, rows]);
        yield rows * bytesPerRow * WRITE_COST;
      }
    }
  }
  await uploadInTurns(parts(), WRITE_COST, signal, pace);
}
