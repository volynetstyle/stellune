// Put before the app's scripts. Reads the layers of the sky as they are made and sends them to the server.
export function probe() {
  if (!('gpu' in navigator) || !location.pathname.endsWith('/sky/')) return;
  const T = GPUTextureUsage, B = GPUBufferUsage, textures = {}, buffers = {}, names = new WeakMap(), waiting = [];
  let device, sampled = false;
  const send = (name, bytes) => fetch('/probe/' + encodeURIComponent(name), { method: 'POST', body: bytes });
  const say = (text) => send('log', String(text));
  addEventListener('error', (e) => say(e.message)); addEventListener('unhandledrejection', (e) => say(e.reason));
  const D = GPUDevice.prototype, { createTexture, createBuffer, createCommandEncoder } = D, { submit } = GPUQueue.prototype,
    { destroy } = GPUBuffer.prototype, { finish } = GPUCommandEncoder.prototype;
  D.createTexture = function (d) { device = this; const t = createTexture.call(this, { ...d, usage: d.usage | T.COPY_SRC }); if (d.label) textures[d.label === 'sky map' && textures['sky map'] ? 'sky map b' : d.label] = t; return t; };
  D.createBuffer = function (d) { const field = /^light field/.test(d.label ?? ''); const b = createBuffer.call(this, field ? { ...d, usage: d.usage | B.COPY_SRC } : d); if (field) buffers[d.label] = b; return b; };
  GPUBuffer.prototype.destroy = function () { if (!/^light field/.test(this.label)) destroy.call(this); };
  const { createShaderModule, createComputePipelineAsync, createBindGroup } = D, groups = {}; let lut, layout;
  D.createShaderModule = function (d) { if (d.label === 'lut') lut ??= d.code; return createShaderModule.call(this, d); };
  D.createComputePipelineAsync = function (d) { if (d.label === 'scattering order') layout = d.layout; return createComputePipelineAsync.call(this, d); };
  D.createBindGroup = function (d) { const g = createBindGroup.call(this, d); if (d.label) groups[d.label] ??= g; return g; };
  D.createCommandEncoder = function (d) { const e = createCommandEncoder.call(this, d); names.set(e, d?.label); return e; };
  GPUCommandEncoder.prototype.finish = function (d) { const c = finish.call(this, d); names.set(c, names.get(this)); return c; };
  /** Copies into one buffer and sends it once mapped. */
  const read = (name, size, record) => {
    const staging = createBuffer.call(device, { size, usage: B.MAP_READ | B.COPY_DST }), e = createCommandEncoder.call(device);
    record(e, staging); submit.call(device.queue, [finish.call(e)]);
    waiting.push(staging.mapAsync(GPUMapMode.READ).then(async () => { const bytes = staging.getMappedRange().slice(0); destroy.call(staging); await send(name, bytes); }).catch((x) => say(name + ': ' + x)));
  };
  const texture = (name, t, bytes, layers = 1) => { const row = Math.ceil((t.width * bytes) / 256) * 256; read(name, row * t.height * layers, (e, buffer) => e.copyTextureToBuffer({ texture: t }, { buffer, bytesPerRow: row, rowsPerImage: t.height }, [t.width, t.height, layers])); };
  const YS = [2, 10, 16, 24], ZS = Array.from({ length: 16 }, (_, i) => i * 8 + 1);
  const density = (name, t) => read(name, 8192 * YS.length * ZS.length, (e, buffer) => { let at = 0; for (const z of ZS) for (const y of YS) { e.copyTextureToBuffer({ texture: t, origin: [0, y, z] }, { buffer, offset: at, bytesPerRow: 8192 }, [1024, 1, 1]); at += 8192; } });
  const field = (name, b) => read(name, 64 * 2944, (e, buffer) => { for (let i = 0; i < 64; i++) e.copyBufferToBuffer(b, ((i * 97 + 13) % 2048) * 2944, buffer, i * 2944, 2944); });
  GPUQueue.prototype.submit = function (list) {
    list = [...list]; submit.call(this, list);
    for (const c of list) {
      const part = /^atmosphere lookups (\d) of 8/.exec(names.get(c) ?? '')?.[1]; if (!part || sampled) continue;
      const k = Number(part);
      if (k === 1) for (const n of ['profile', 'rays', 'refraction']) texture('input ' + n, textures[n], n === 'refraction' ? 8 : 16), k === 1;
      if (k === 1) texture('input sunlight', textures.sunlight, 8, 4);
      // 1 order 1, 2 density 2, 3 order 2, 4 density 3, 5 order 3, 6 density 4, 7 order 4, 8 density of the sum
      if (k % 2) { const n = (k + 1) / 2; field(`${k} order ${n} field`, buffers[n % 2 ? 'light field odd' : 'light field even']); field(`${k} order ${n} sum`, buffers['light field sum']); }
      else { density(`${k} density`, textures['multiple scattering density']); texture(`${k} ground`, textures['ground irradiance'], 8, 4); }
      if (k === 8) { sampled = true; waiting.push(variants().catch((x) => say(x))); }
    }
  };
  const variants = async () => {
    lut = await (await fetch('/probe-old/')).text();
    const put = (code, a, b) => { const out = code.replace(a, () => b); if (out === code) say('NOT REPLACED ' + a); return out; };
    const dump = (e) => put(lut, 'fieldOut[index] = c;', `fieldOut[index] = ${e};`);
    const table = (node) => `legendre[(layer * 4u + ${node}u) * SH_K + min(j, 44u)]`, mu = (node) => `fieldMu[layer * 4u + ${node}u]`;
    const into = `
fn legendreInto(node: u32, x: f32) {
  let s = sqrt(max(0.0, (1.0 - x) * (1.0 + x)));
  var pmm = 0.5 / sqrt(PI);
  for (var m = 0u; m <= SH_L; m++) {
    if (m > 0u) { pmm *= -sqrt(f32(2u * m + 1u) / f32(2u * m)) * s; }
    let scale = select(1.0, sqrt(2.0), m > 0u);
    legendre[node * SH_K + shIndex(m, m)] = pmm * scale;
    if (m < SH_L) {
      var p2 = pmm; var p1 = sqrt(f32(2u * m + 3u)) * x * pmm;
      legendre[node * SH_K + shIndex(m + 1u, m)] = p1 * scale;
      for (var l = m + 2u; l <= SH_L; l++) {
        let l2 = f32(l * l); let k2 = f32((l - 1u) * (l - 1u)); let m2 = f32(m * m);
        let next = sqrt((4.0 * l2 - 1.0) / (l2 - m2)) * (x * p1 - sqrt((k2 - m2) / (4.0 * k2 - 1.0)) * p2);
        legendre[node * SH_K + shIndex(l, m)] = next * scale; p2 = p1; p1 = next;
      }
    }
  }
}`;
    const programs = {
      'old 1': lut, 'old 2': lut + '\n',
      'old legendre 1': dump(`select(vec4f(${[0, 1, 2, 3].map(table)}), vec4f(${[0, 1, 2, 3].map(mu)}), j == 45u)`),
      'old fourier 1': dump('select(vec4f(0.0), fourier[min(layer * 36u + j, 143u)], j < 36u)'),
      'old radiance 1': dump('select(vec4f(0.0), fieldRadiance[min(layer * 46u + j, 127u)], layer * 46u + j < 128u)'),
      'old both barriers': lut.replaceAll('workgroupBarrier();', 'storageBarrier(); workgroupBarrier();'),
      'old into': put(lut, /let p = legendreAll\(fieldMu\[j\]\);\s*for \([^{]*\{[^}]*\}/, 'legendreInto(j, fieldMu[j]);') + into,
    };
    for (const [name, code] of Object.entries(programs)) {
      device.pushErrorScope('validation');
      const pipeline = device.createComputePipeline({ layout, compute: { module: createShaderModule.call(device, { code }), entryPoint: 'scatteringOrder' } });
      const e = createCommandEncoder.call(device), pass = e.beginComputePass(); pass.setPipeline(pipeline); pass.setBindGroup(0, groups.atmosphere); pass.setBindGroup(1, groups['scattering order']); pass.dispatchWorkgroups(128, 4); pass.end(); submit.call(device.queue, [finish.call(e)]);
      read('v ' + name, 64 * 2944, (e, buffer) => e.copyBufferToBuffer(buffers['light field odd'], 64 * 2944, buffer, 0, 64 * 2944));
      waiting.push(device.popErrorScope().then((x) => x && say(name + ' REFUSED ' + x.message)));
    }
  };
  /** Each place read three ways in one shader: the filter, eight loads mixed in f32, and the nearest texel as it is. */
  const samples = () => {
    const own = textures['multiple scattering density'], ground = textures['ground irradiance'], sun = textures.sunlight;
    const copy = (t, dimension) => { const c = createTexture.call(device, { size: [t.width, t.height, t.depthOrArrayLayers], dimension, format: t.format, usage: T.TEXTURE_BINDING | T.COPY_DST }), e = createCommandEncoder.call(device); e.copyTextureToTexture({ texture: t }, { texture: c }, [t.width, t.height, t.depthOrArrayLayers]); submit.call(device.queue, [finish.call(e)]); return c; };
    const common = `@group(0) @binding(1) var s: sampler; @group(0) @binding(2) var<storage, read_write> out: array<vec4f>;
fn rand(i: u32, k: u32) -> f32 { var h = i * 747796405u + k * 2891336453u + 12345u; h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u; h = (h >> 22u) ^ h; return f32(h >> 8u) / 16777216.0; }`;
    const three = `@group(0) @binding(0) var t: texture_3d<f32>; ${common}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) g: vec3u) { let i = g.x;
  let p = vec3f(1.0, 1.0, 1.0) * vec3f(rand(i, 0u) * 1022.0, rand(i, 1u) * 30.0, rand(i, 2u) * 126.0); let b = floor(p); let f = p - b; let q = vec3u(b);
  var m = vec4f(0.0);
  for (var k = 0u; k < 8u; k++) { let o = vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u); let w = mix(1.0 - f, f, vec3f(o)); m += textureLoad(t, q + o, 0) * (w.x * w.y * w.z); }
  out[i * 4u] = textureSampleLevel(t, s, (p + 0.5) / vec3f(1024.0, 32.0, 128.0), 0.0); out[i * 4u + 1u] = m; out[i * 4u + 2u] = textureLoad(t, q, 0); out[i * 4u + 3u] = vec4f(p, 0.0); }`;
    const two = `@group(0) @binding(0) var t: texture_2d_array<f32>; ${common}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) g: vec3u) { let i = g.x; let n = vec2f(textureDimensions(t)); let l = i % 4u;
  let p = vec2f(rand(i, 0u), rand(i, 1u)) * max(n - 1.001, vec2f(0.0)); let b = floor(p); let f = p - b; let q = vec2u(b); let r = vec2u(min(b + 1.0, n - 1.0));
  let m = mix(mix(textureLoad(t, q, l, 0), textureLoad(t, vec2u(r.x, q.y), l, 0), f.x), mix(textureLoad(t, vec2u(q.x, r.y), l, 0), textureLoad(t, r, l, 0), f.x), f.y);
  out[i * 4u] = textureSampleLevel(t, s, (p + 0.5) / n, l, 0.0); out[i * 4u + 1u] = m; out[i * 4u + 2u] = textureLoad(t, q, l, 0); out[i * 4u + 3u] = vec4f(p, f32(l), 0.0); }`;
    const s = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    const N = 4096;
    const ask = (name, code, view) => {
      const pipeline = device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code }) } });
      const out = createBuffer.call(device, { size: N * 64, usage: B.STORAGE | B.COPY_SRC });
      const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: view }, { binding: 1, resource: s }, { binding: 2, resource: { buffer: out } }] });
      const e = createCommandEncoder.call(device), pass = e.beginComputePass(); pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(N / 64); pass.end(); submit.call(device.queue, [finish.call(e)]);
      read(name, N * 64, (e, buffer) => e.copyBufferToBuffer(out, 0, buffer, 0, N * 64));
    };
    const array = (t) => t.createView({ dimension: '2d-array' });
    ask('sampled density', three, own.createView()); ask('sampled density copy', three, copy(own, '3d').createView());
    ask('sampled ground', two, array(ground)); ask('sampled ground copy', two, array(copy(ground, '2d')));
    ask('sampled sunlight', two, array(sun));
  };
  const until = setInterval(() => {
    if (!document.body?.dataset.ready && !document.body?.dataset.error) return;
    clearInterval(until);
    setTimeout(async () => {
      try { if (document.body.dataset.error) say(document.body.dataset.error); await say('textures: ' + Object.keys(textures).join(', ')); texture('sky map', textures['sky map'], 16); texture('sky map b', textures['sky map b'], 16); await say(`hdr ${textures.hdr.width} ${textures.hdr.height}`); texture('hdr', textures.hdr, 8); }
      catch (e) { say(e); }
      while (waiting.length) await waiting.shift();
      await send('done', '');
    }, 3000);
  }, 200);
}
