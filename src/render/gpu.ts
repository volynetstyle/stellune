// WebGPU plumbing: the device, shader modules with readable errors, compact bind group layouts and a writer for
// WGSL host-shareable structs.

export async function createDevice(): Promise<GPUDevice> {
  if (!('gpu' in navigator)) throw new Error('WebGPU is not available in this browser');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('No WebGPU adapter');
  const features = (['timestamp-query', 'texture-compression-bc'] as GPUFeatureName[]).filter((f) => adapter.features.has(f));
  const device = await adapter.requestDevice({
    label: 'stellune',
    requiredFeatures: features,
    requiredLimits: {
      maxStorageBufferBindingSize: Math.min(adapter.limits.maxStorageBufferBindingSize, 256 << 20),
      maxBufferSize: Math.min(adapter.limits.maxBufferSize, 256 << 20),
    },
  });
  device.lost.then((info) =>
    console.error(`WebGPU device lost after ${(performance.now() / 1000).toFixed(1)} s: ${info.reason} ${info.message}`));
  device.addEventListener('uncapturederror', (e) => console.error((e as GPUUncapturedErrorEvent).error.message));
  return device;
}

/** A shader module from concatenated sources; compilation errors are thrown with the offending source lines. */
export async function shaderModule(device: GPUDevice, label: string, ...sources: string[]): Promise<GPUShaderModule> {
  const code = sources.join('\n');
  const module = device.createShaderModule({ label, code });
  const info = await module.getCompilationInfo();
  const errors = info.messages.filter((m) => m.type === 'error');
  for (const m of info.messages.filter((m) => m.type === 'warning')) console.warn(`${label}:${m.lineNum}: ${m.message}`);
  if (errors.length) {
    const lines = code.split('\n');
    const text = errors.map((m) => `${label}:${m.lineNum}:${m.linePos} ${m.message}\n  ${lines[m.lineNum - 1] ?? ''}`).join('\n');
    throw new Error(`WGSL compilation failed\n${text}`);
  }
  return module;
}

const C = 4, F = 2, V = 1; // GPUShaderStage.COMPUTE, FRAGMENT, VERTEX (constants are not available in Node)
type Stage = 'c' | 'f' | 'v' | 'cf' | 'cfv' | 'fv';
const stages = (s: Stage) => (s.includes('c') ? C : 0) | (s.includes('f') ? F : 0) | (s.includes('v') ? V : 0);

/**
 * Layout entries in a short form, in binding order:
 *   'uniform' | 'storage' (read-only) | 'storage-rw' | 'texture' (float) | 'texture-unfilterable' | 'texture-array'
 *   | 'texture-array-unfilterable' | 'texture-3d' | 'texture-3d-unfilterable' | 'sampler' | `write:${format}` (2d)
 *   | `write-array:${format}` | `write-3d:${format}`. The binding is the index unless given as a third element.
 */
export type EntryKind = string;
export function bindGroupLayout(
  device: GPUDevice, label: string, entries: ([EntryKind, Stage] | [EntryKind, Stage, number])[],
): GPUBindGroupLayout {
  return device.createBindGroupLayout({
    label,
    entries: entries.map(([kind, stage, explicit], index): GPUBindGroupLayoutEntry => {
      const visibility = stages(stage);
      const binding = explicit ?? index;
      switch (kind) {
        case 'uniform': return { binding, visibility, buffer: { type: 'uniform' } };
        case 'storage': return { binding, visibility, buffer: { type: 'read-only-storage' } };
        case 'storage-rw': return { binding, visibility, buffer: { type: 'storage' } };
        case 'texture': return { binding, visibility, texture: { sampleType: 'float' } };
        case 'texture-unfilterable': return { binding, visibility, texture: { sampleType: 'unfilterable-float' } };
        case 'texture-array': return { binding, visibility, texture: { sampleType: 'float', viewDimension: '2d-array' } };
        case 'texture-array-unfilterable':
          return { binding, visibility, texture: { sampleType: 'unfilterable-float', viewDimension: '2d-array' } };
        case 'texture-3d': return { binding, visibility, texture: { sampleType: 'float', viewDimension: '3d' } };
        case 'texture-3d-unfilterable':
          return { binding, visibility, texture: { sampleType: 'unfilterable-float', viewDimension: '3d' } };
        case 'sampler': return { binding, visibility, sampler: { type: 'filtering' } };
      }
      const [mode, format] = kind.split(':') as [string, GPUTextureFormat];
      if (mode === 'write') return { binding, visibility, storageTexture: { access: 'write-only', format } };
      if (mode === 'write-array') return { binding, visibility, storageTexture: { access: 'write-only', format, viewDimension: '2d-array' } };
      if (mode === 'write-3d') return { binding, visibility, storageTexture: { access: 'write-only', format, viewDimension: '3d' } };
      throw new Error(`Unknown layout entry ${kind}`);
    }),
  });
}

export type Resource = GPUBuffer | GPUTextureView | GPUSampler;
/** A bind group from resources in binding order, or from [binding, resource] pairs. */
export function bindGroup(
  device: GPUDevice, label: string, layout: GPUBindGroupLayout, resources: (Resource | [number, Resource])[],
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
  reset() { this.at = 0; return this; }
  private align(words: number) { this.at = Math.ceil(this.at / words) * words; }
  float(x: number) { this.f32[this.at++] = x; return this; }
  uint(x: number) { this.u32[this.at++] = x >>> 0; return this; }
  vec2(x: number, y: number) { this.align(2); this.f32[this.at++] = x; this.f32[this.at++] = y; return this; }
  vec3(v: readonly number[]) { this.align(4); for (let i = 0; i < 3; i++) this.f32[this.at++] = v[i]!; return this; }
  vec4(x: number, y: number, z: number, w: number) {
    this.align(4);
    this.f32[this.at++] = x; this.f32[this.at++] = y; this.f32[this.at++] = z; this.f32[this.at++] = w;
    return this;
  }
  /** 16 floats (struct S16). */
  s16(v: ArrayLike<number>) { this.align(4); for (let i = 0; i < 16; i++) this.f32[this.at++] = v[i]!; return this; }
  /** A row-major Mat3 as WGSL mat3x3f (column-major, columns padded to vec4). */
  mat3(m: readonly (readonly number[])[]) {
    this.align(4);
    for (let c = 0; c < 3; c++) {
      for (let r = 0; r < 3; r++) this.f32[this.at++] = m[r]![c]!;
      this.at++;
    }
    return this;
  }
  /** Ends the struct: pads to its 16-byte alignment and checks the size. */
  end() {
    this.align(4);
    if (this.at * 4 !== this.bytes) throw new Error(`Struct size ${this.at * 4} ≠ ${this.bytes}`);
    return this.f32.buffer as ArrayBuffer;
  }
}

export function uniformBuffer(device: GPUDevice, label: string, bytes: number) {
  return device.createBuffer({ label, size: bytes, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
}

/** A 2d texture with a full mip chain from an image (a URL or its bytes), each level resampled by the browser (high quality). */
export async function imageTexture(device: GPUDevice, label: string, image: string | Blob, format: GPUTextureFormat): Promise<GPUTexture> {
  const blob = typeof image === 'string' ? await (await fetch(image)).blob() : image;
  const base = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
  const levels = Math.floor(Math.log2(Math.max(base.width, base.height))) + 1;
  const texture = device.createTexture({
    label,
    size: [base.width, base.height],
    format,
    mipLevelCount: levels,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
  });
  for (let level = 0; level < levels; level++) {
    const width = Math.max(1, base.width >> level), height = Math.max(1, base.height >> level);
    const bitmap = level === 0 ? base : await createImageBitmap(base, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
    device.queue.copyExternalImageToTexture({ source: bitmap }, { texture, mipLevel: level }, [width, height]);
    if (bitmap !== base) bitmap.close();
  }
  base.close();
  return texture;
}
