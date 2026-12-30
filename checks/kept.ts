// The tables of a place (src/render/atmosphere.ts) are most of a page's start on a software GPU, 13 to 40 s of it, and
// come out the same to the last bit for the same place. They are computed once and kept in .tmp/kept, which CI carries
// from run to run; the next page that asks for the same writes them from there.
//
// The page itself says what "the same" is: the browser and its GPU, the code of every program, every dispatch, what is
// bound to it, and every byte written into that. Whatever is changed in the app, the tables are then computed anew.
// Something that the page cannot tell, such as an input that the GPU has made, and they are computed each time.
// The checks whose subject they are compute them always, and compare what is kept with it (launchChrome({ fresh: true })).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Browser } from 'playwright-core';

const folder = new URL('../.tmp/kept/', import.meta.url);
/** Says that something kept is still in use: CI drops what no check has asked for (.github/checks.sh). */
export const used = (path: string | URL) => utimesSync(path, new Date(), new Date());

/** Gives every page of a browser what is kept, and keeps what it computes. With `fresh` it computes and compares. */
export async function withKept(browser: Browser, fresh: boolean): Promise<Browser> {
  mkdirSync(folder, { recursive: true });
  const differ: string[] = [];
  const server = createServer((request, response) => {
    const parts: Buffer[] = [];
    request.on('data', (part: Buffer) => parts.push(part));
    request.on('end', () => {
      const body = Buffer.concat(parts),
        [, what, name] = request.url!.split('/');
      response.setHeader('Access-Control-Allow-Origin', '*');
      response.setHeader('Access-Control-Expose-Headers', 'X-Name');
      if (what === 'find') {
        const key = createHash('sha256').update(browser.version()).update(process.arch).update(body).digest('hex'),
          file = new URL(key, folder);
        response.setHeader('X-Name', key);
        response.statusCode = existsSync(file) && !fresh ? 200 : 204;
        if (existsSync(file)) used(file);
        return response.end(response.statusCode === 200 ? readFileSync(file) : undefined);
      }
      const file = new URL(name!, folder);
      if (existsSync(file)) {
        if (!readFileSync(file).equals(body)) differ.push(name!);
      } else {
        // Several checks may run at once: a file is there whole or not at all.
        const part = new URL(`${name}.${process.pid}`, folder);
        writeFileSync(part, body);
        renameSync(part, file);
      }
      response.end();
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const { newContext, close } = browser;
  // Also the way of `browser.newPage`. The built site's own policy would keep its pages from this server.
  browser.newContext = async (options) => {
    const context = await newContext.call(browser, { bypassCSP: true, ...options });
    await context.addInitScript(keepTables, at);
    return context;
  };
  browser.close = async (options) => {
    await close.call(browser, options);
    server.close();
    if (differ.length) throw new Error(`the tables of a place came out differently from those kept: ${differ.join()}`);
  };
  return browser;
}

declare global {
  /** Gives the page the browser's own functions back, all but those that another script has put its own around. */
  var releaseTables: (() => void) | undefined;
}
/** Runs in every page before its own scripts. */
function keepTables(at: string) {
  if (!('GPUDevice' in window)) return;
  interface Writes {
    where: string;
    bytes: Uint8Array;
  }
  /** What is known of a buffer or a texture: how it was made, after how many submissions, and what the page wrote then. */
  interface Resource {
    made: string;
    born: number;
    /** The GPU can write to it. */
    stored: boolean;
    writes?: Writes[];
  }
  interface Encoded {
    device: GPUDevice;
    /** Whether the work begins or ends with it. */
    first: boolean;
    last: boolean;
    /** Commands with their arguments. Objects are named by their place in `things`. */
    commands: unknown[];
    things: object[];
  }
  const LABEL = /^atmosphere lookups(, first)?(, last)?$/,
    LARGEST = 1 << 20;
  const { fetch } = window,
    device = { ...pick(GPUDevice.prototype) },
    queue = { ...pick(GPUQueue.prototype) },
    encoder = { ...pick(GPUCommandEncoder.prototype) },
    pass = { ...pick(GPUComputePassEncoder.prototype) },
    { createView } = GPUTexture.prototype;
  function pick<T extends object>(prototype: T): T {
    return Object.fromEntries(
      Object.entries(Object.getOwnPropertyDescriptors(prototype))
        .filter(([, d]) => typeof d.value === 'function')
        .map(([name, d]) => [name, d.value]),
    ) as T;
  }
  const resources = new WeakMap<object, Resource>(),
    /** Views, bind groups, samplers and programs: what each is made of. */
    parts = new WeakMap<object, unknown[]>(),
    encoders = new WeakMap<object, Encoded>(),
    passes = new WeakMap<object, Encoded>(),
    tables = new WeakMap<object, Encoded>();
  let submissions = 0;
  /** The parts given so far, held back until the last of them: only then is it known what the tables are. */
  let held: { commands: GPUCommandBuffer[]; parts: Encoded[]; since: number } | undefined;

  const { STORAGE, COPY_DST } = GPUBufferUsage;
  GPUDevice.prototype.createBuffer = function (d) {
    const buffer = device.createBuffer.call(this, d);
    resources.set(buffer, {
      made: JSON.stringify([d.size, d.usage]),
      born: submissions,
      stored: (d.usage & STORAGE) > 0,
      writes: d.mappedAtCreation ? undefined : [],
    });
    return buffer;
  };
  GPUDevice.prototype.createTexture = function (d) {
    const stored = (d.usage & GPUTextureUsage.STORAGE_BINDING) > 0;
    const texture = device.createTexture.call(this, stored ? { ...d, usage: d.usage | GPUTextureUsage.COPY_DST } : d);
    const { width, height, depthOrArrayLayers, dimension, format, mipLevelCount } = texture;
    resources.set(texture, {
      made: JSON.stringify([width, height, depthOrArrayLayers, dimension, format, mipLevelCount, d.usage]),
      born: submissions,
      stored: stored || (d.usage & GPUTextureUsage.RENDER_ATTACHMENT) > 0,
      writes: [],
    });
    return texture;
  };
  /** Only what is written in the same breath as the thing is made is known. The rest changes from frame to frame. */
  const written = (thing: object, where: () => unknown[], bytes: () => Uint8Array) => {
    const r = resources.get(thing);
    if (!r?.writes) return;
    const own = r.born === submissions ? bytes() : undefined;
    if (own && own.byteLength <= LARGEST) r.writes.push({ where: JSON.stringify(where()), bytes: own.slice() });
    else r.writes = undefined;
  };
  const bytesOf = (data: BufferSource | SharedArrayBuffer) =>
    ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
  GPUQueue.prototype.writeBuffer = function (buffer, offset, data, start, size) {
    queue.writeBuffer.call(this, buffer, offset, data, start, size);
    written(
      buffer,
      () => [offset],
      () => {
        const unit = (data as Partial<Uint8Array>).BYTES_PER_ELEMENT ?? 1,
          from = (start ?? 0) * unit;
        return bytesOf(data).subarray(from, size === undefined ? undefined : from + size * unit);
      },
    );
  };
  GPUQueue.prototype.writeTexture = function (to, data, layout, size) {
    queue.writeTexture.call(this, to, data, layout, size);
    written(
      to.texture,
      () => [to.mipLevel, to.origin, to.aspect, layout, size],
      () => bytesOf(data),
    );
  };

  GPUDevice.prototype.createShaderModule = function (d) {
    const module = device.createShaderModule.call(this, d);
    parts.set(module, [d.code]);
    return module;
  };
  const program = (pipeline: GPUComputePipeline, { compute }: GPUComputePipelineDescriptor) => {
    parts.set(pipeline, [compute.module, compute.entryPoint, compute.constants]);
    return pipeline;
  };
  GPUDevice.prototype.createComputePipeline = function (d) {
    return program(device.createComputePipeline.call(this, d), d);
  };
  GPUDevice.prototype.createComputePipelineAsync = async function (d) {
    return program(await device.createComputePipelineAsync.call(this, d), d);
  };
  GPUDevice.prototype.createSampler = function (d) {
    const sampler = device.createSampler.call(this, d);
    parts.set(sampler, [d]);
    return sampler;
  };
  GPUTexture.prototype.createView = function (d) {
    const view = createView.call(this, d);
    parts.set(view, [this, d]);
    return view;
  };
  GPUDevice.prototype.createBindGroup = function (d) {
    const group = device.createBindGroup.call(this, d);
    parts.set(
      group,
      [...d.entries].map(({ binding, resource: r }) =>
        'buffer' in r ? [binding, r.buffer, r.offset, r.size] : [binding, r],
      ),
    );
    return group;
  };

  GPUDevice.prototype.createCommandEncoder = function (d) {
    const e = device.createCommandEncoder.call(this, d);
    const part = LABEL.exec(d?.label ?? '');
    if (part) encoders.set(e, { device: this, first: !!part[1], last: !!part[2], commands: [], things: [] });
    return e;
  };
  GPUCommandEncoder.prototype.beginComputePass = function (d) {
    const p = encoder.beginComputePass.call(this, d),
      own = encoders.get(this);
    if (own) passes.set(p, own);
    return p;
  };
  GPUComputePassEncoder.prototype.setPipeline = function (pipeline) {
    passes.get(this)?.commands.push(pipeline);
    pass.setPipeline.call(this, pipeline);
  };
  GPUComputePassEncoder.prototype.setBindGroup = function (...given: unknown[]) {
    passes.get(this)?.commands.push(given);
    return Reflect.apply(pass.setBindGroup, this, given) as undefined;
  };
  GPUComputePassEncoder.prototype.dispatchWorkgroups = function (x, y, z) {
    passes.get(this)?.commands.push([x, y, z]);
    pass.dispatchWorkgroups.call(this, x, y, z);
  };
  // Any other command would be one that nothing here knows of.
  for (const name of [
    'copyBufferToBuffer',
    'copyBufferToTexture',
    'copyTextureToBuffer',
    'copyTextureToTexture',
    'clearBuffer',
    'beginRenderPass',
  ] as const) {
    const own = encoder[name] as (...a: unknown[]) => unknown;
    (GPUCommandEncoder.prototype as unknown as Record<string, unknown>)[name] = function (
      this: object,
      ...given: unknown[]
    ) {
      encoders.delete(this);
      return Reflect.apply(own, this, given);
    };
  }
  GPUCommandEncoder.prototype.finish = function (d) {
    const commands = encoder.finish.call(this, d),
      own = encoders.get(this);
    if (own) tables.set(commands, own);
    return commands;
  };

  /** What the work is cut into depends on the time that the frames have left for it, and the tables do not: each point of
   *  their grid is computed by itself. So the portions of one pass (Order in lut.wgsl, its first word) count as the pass. */
  const joined = (portions: unknown[][]): unknown[][] => {
    const orderOf = (entries: unknown[] = []) =>
      (entries as [number, object][]).find(
        ([binding, r]) => binding === 1 && r instanceof GPUBuffer && r.size === 16 && resources.get(r)?.writes?.length,
      )?.[1];
    const wordsOf = (order: object) => new Uint32Array(resources.get(order)!.writes![0]!.bytes.slice().buffer);
    const read = (commands: unknown[]) => {
      if (commands.length !== 4) return undefined;
      const [pipeline, [, air], [, own], [x, y]] = commands as [object, [0, object], [1, object], number[]],
        entries = parts.get(own),
        order = orderOf(entries);
      if (!order || y !== 1) return undefined;
      const [first, ...words] = wordsOf(order);
      const same = [pipeline, air, ...words, ...entries!.flat().filter((e) => e !== order)];
      return { first: first!, count: x!, same };
    };
    const out: { commands: unknown[]; pass?: { first: number; count: number; same: unknown[] } }[] = [];
    for (const commands of portions) {
      const pass = read(commands),
        before = out.at(-1)?.pass;
      if (
        pass &&
        before?.first === 0 &&
        pass.first === before.count &&
        pass.same.length === before.same.length &&
        pass.same.every((s, i) => s === before.same[i])
      )
        before.count += pass.count;
      else out.push({ commands, pass });
    }
    return out.map(({ commands, pass }) => (pass ? [...commands.slice(0, 3), [pass.count, 1]] : commands));
  };

  /** In parts: a table is longer than a call may have arguments. */
  const base64 = (bytes: Uint8Array) => {
    let text = '';
    for (let i = 0; i < bytes.length; i += 1 << 14) text += String.fromCharCode(...bytes.subarray(i, i + (1 << 14)));
    return btoa(text);
  };
  /** All that the tables follow from, as text, or nothing if that is not all known. */
  const told = (commands: unknown[], things: object[], since: number): string | undefined => {
    const text: unknown[] = [],
      seen = new Map<object, number>();
    let whole = true;
    const say = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(say);
      if (typeof value !== 'object' || value === null) return value;
      const own = parts.get(value),
        r = resources.get(value);
      if (!own && !r) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, say(v)]));
      let n = seen.get(value);
      if (n === undefined) {
        seen.set(value, (n = seen.size));
        const at = text.push(undefined) - 1;
        if (r) {
          things.push(value);
          // The GPU may have written to it before.
          if (!r.writes || (r.stored && r.born !== since)) whole = false;
          text[at] = [r.made, r.writes?.map((w) => [w.where, base64(w.bytes)])];
        } else text[at] = say(own);
      }
      return { n };
    };
    const all = say(commands);
    return whole ? JSON.stringify([all, text]) : undefined;
  };
  const rowOf = (t: GPUTexture) => t.width * ({ rgba16float: 8, rgba32float: 16 } as Record<string, number>)[t.format]!;
  GPUQueue.prototype.submit = function (list) {
    const given = Array.isArray(list) ? (list as GPUCommandBuffer[]) : [...list],
      own = given.length === 1 ? tables.get(given[0]!) : undefined;
    if (!own) {
      submissions++;
      return queue.submit.call(this, given);
    }
    // The app gives up a place half way when another is asked for, and begins again with the first part.
    if (own.first) held = { commands: [], parts: [], since: submissions };
    if (!held) throw new Error('kept: the first part of the tables is missing');
    held.commands.push(...given);
    held.parts.push(own);
    if (!own.last) return undefined;
    const { commands: all, parts: whole, since } = held,
      things: object[] = [];
    held = undefined;
    const text = told(
      joined(whole.map(({ commands }) => commands)),
      things,
      since,
    );
    submissions++;
    const made = things.filter((t): t is GPUTexture => t instanceof GPUTexture && resources.get(t)!.stored);
    if (text === undefined || !made.length || made.some((t) => !(rowOf(t) % 256 === 0) || t.mipLevelCount > 1)) {
      console.warn('kept: the tables of a place follow from something that is not known here');
      return queue.submit.call(this, all);
    }
    const { adapterInfo: info } = own.device;
    const ask = new XMLHttpRequest();
    // This is inside of the app's own submission, which returns when the tables are on their way.
    ask.open('POST', at + '/find', false);
    ask.overrideMimeType('text/plain; charset=x-user-defined');
    ask.send(JSON.stringify([info.vendor, info.architecture, info.device, info.description]) + text);
    if (ask.status === 200) {
      const said = ask.responseText,
        data = new Uint8Array(said.length);
      for (let i = 0; i < data.length; i++) data[i] = said.charCodeAt(i);
      let offset = 0;
      for (const t of made) {
        const { width, height, depthOrArrayLayers } = t,
          bytesPerRow = rowOf(t);
        queue.writeTexture.call(this, { texture: t }, data, { offset, bytesPerRow, rowsPerImage: height }, [
          width,
          height,
          depthOrArrayLayers,
        ]);
        offset += bytesPerRow * height * depthOrArrayLayers;
      }
      // What was only on the way to them is empty. Nothing may use it any more.
      for (const t of things)
        if (t instanceof GPUBuffer && resources.get(t)!.stored) GPUBuffer.prototype.destroy.call(t);
      return undefined;
    }
    // One by one, as the app gives them: a single submission of half a minute has cost software GPUs the device.
    for (const one of all) queue.submit.call(this, [one]);
    void keep(this, own.device, made, ask.getResponseHeader('X-Name')!);
    return undefined;
  };
  const natives: [object, object][] = [
    [GPUDevice.prototype, device],
    [GPUQueue.prototype, queue],
    [GPUCommandEncoder.prototype, encoder],
    [GPUComputePassEncoder.prototype, pass],
    [GPUTexture.prototype, { createView }],
  ];
  const ours = new Set<unknown>(natives.flatMap(([prototype]) => Object.values(pick(prototype))));
  globalThis.releaseTables = () => {
    for (const [prototype, own] of natives)
      for (const [name, native] of Object.entries(own))
        if (ours.has(Reflect.get(prototype, name))) Reflect.set(prototype, name, native);
  };
  async function keep(to: GPUQueue, on: GPUDevice, made: GPUTexture[], name: string) {
    const size = made.reduce((sum, t) => sum + rowOf(t) * t.height * t.depthOrArrayLayers, 0),
      staging = device.createBuffer.call(on, { size, usage: GPUBufferUsage.MAP_READ | COPY_DST }),
      e = device.createCommandEncoder.call(on);
    let offset = 0;
    for (const t of made) {
      const { width, height, depthOrArrayLayers } = t,
        bytesPerRow = rowOf(t);
      encoder.copyTextureToBuffer.call(
        e,
        { texture: t },
        { buffer: staging, offset, bytesPerRow, rowsPerImage: height },
        [width, height, depthOrArrayLayers],
      );
      offset += bytesPerRow * height * depthOrArrayLayers;
    }
    queue.submit.call(to, [encoder.finish.call(e)]);
    // The page may leave before: then they are computed again.
    await staging.mapAsync(GPUMapMode.READ);
    await fetch.call(window, `${at}/keep/${name}`, { method: 'POST', body: staging.getMappedRange().slice(0) });
    staging.destroy();
  }
}
