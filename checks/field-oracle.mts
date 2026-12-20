// The surface kernel of the points pass (surface.wgsl) against an independent Float64 integral, without projection,
// exposure or storage: shapes from below a pixel to far larger than the view, phases to a thin crescent, an oblate
// Uranus, a banded Jupiter with a vortex, and solar granulation. The detail of the last two is synthetic: it tests the
// operator and says nothing about those bodies. Also reads the host-shared records back field by field.
//   node --experimental-transform-types checks/field-oracle.mts [case name part] [--shard=1/4]
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { launchChrome, root, startServer } from './browser.mts';
import { named, shard } from './shard.ts';
import { around, profile, samples, whole, type Scene } from './surface-oracle.ts';
import { FIXTURES } from './surface-fixtures.ts';
import { tolerance } from '../spec/semantics.ts';
import { BODY_BYTES, packTerms, TERM_FLOATS, writeBody } from '../src/render/bodies.ts';
import { StructWriter } from '../src/render/gpu.ts';
import { createShape, shapeInto, type Surface } from '../src/physics/surface.ts';
import { cross, dot, unit, type Mat3, type Vec3 } from '../src/astro/vec.ts';

const read = (name: string) =>
  readFileSync(root + 'src/render/shaders/' + name + '.wgsl', 'utf8').replaceAll('\r\n', '\n');
let kernel = read('surface');
const counted = (needle: string, add: string) => {
  assert.equal(kernel.split(needle).length, 2, 'One ' + needle);
  kernel = kernel.replace(needle, needle + add);
};
counted('fn surfaceLight(l: Light, u: f32, v: f32, w: f32) -> f32 {', '\n  lightCount++;');
counted('    let k = surfaceTerms[i].geometry;', '\n    termCount++;');
counted('    let c = surfaceTerms[i].geometry;', '\n    termCount++;');
const shared = ['common', 'atmosphere', 'points'].map(read).join('\n');
const probe = (kernel: string) =>
  'var<private> lightCount = 0u;\nvar<private> termCount = 0u;\n' +
  shared +
  kernel +
  `
struct Case { axes: vec4f, profile: vec4f };
struct Query { d: vec2f, body: u32, pad: u32 };
@group(2) @binding(0) var<storage, read> cases: array<Case>;
@group(2) @binding(1) var<storage, read> queries: array<Query>;
@group(2) @binding(2) var<storage, read_write> result: array<vec4f>;
@compute @workgroup_size(64) fn probe(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x + 65535u * 64u * id.y;
  if (i >= arrayLength(&queries)) { return; }
  let q = queries[i];
  let c = cases[q.body];
  let s = c.profile.x;
  let reach = c.profile.y;
  let edge = moffat(reach * reach, s);
  let k = 1.0 + reach * reach / s;
  let scale = 1.0 / (1.0 - 1.0 / (k * k) - edge * PI * reach * reach);
  result[i] = vec4f(scale * surfacePixel(q.d, Seen(c.axes.xy, c.axes.zw, s, reach, edge, q.body)).y, f32(lightCount), f32(termCount), 0.0);
}`;
const LAYOUT =
  shared +
  `
@group(2) @binding(0) var<storage, read_write> words: array<f32>;
@compute @workgroup_size(1) fn probe() {
  for (var i = 0u; i < arrayLength(&bodies); i++) {
    let b = bodies[i];
    var v = array<f32, 54>(b.direction.x, b.direction.y, b.direction.z, b.angularRadius,
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      b.axisU.x, b.axisU.y, b.axisU.z, b.inverseIntegral, b.axisV.x, b.axisV.y, b.axisV.z, b.intrinsicFwhm,
      b.frameU.x, b.frameU.z, b.sunU, b.frameV.y, b.oblateness, b.frameW.z, b.sunW, b.limb.x, b.limb.z, b.versine,
      b.moments.x, b.moments.y, b.moments.z, f32(b.terms.x), f32(b.terms.y), f32(b.terms.z), f32(b.terms.w),
      b.response.x, b.response.y, b.response.z, b.response.w, b.cells.x, b.cells.y, b.cells.z, f32(b.cellSeed), f32(b.twinkle));
    for (var k = 0u; k < 16u; k++) { v[4u + k] = sBand(b.irradiance, k); }
    for (var k = 0u; k < 54u; k++) { words[i * 54u + k] = v[k]; }
  }
}`;

interface Case {
  name: string;
  scene: Scene;
  mode: 'whole' | 'local';
  points: [number, number][];
}
const cases: Case[] = [];
const wanted = named[0] ?? '';
const rotated = (a: number): [Vec3, Vec3] => [
  [Math.cos(a), 0, Math.sin(a)],
  [-Math.sin(a), 0, Math.cos(a)],
];
const DIRECTION: Vec3 = [0, 1, 0];
/** Body axes whose pole leans `tilt` from the sky plane toward the observer and `roll` on the sky. */
function pose(tilt: number, roll: number, spin = 0): Mat3 {
  const z = unit([Math.cos(tilt) * Math.sin(roll), -Math.sin(tilt), Math.cos(tilt) * Math.cos(roll)]);
  const a = unit(cross(Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], z)),
    b = cross(z, a);
  const c = Math.cos(spin),
    s = Math.sin(spin);
  return [[0, 1, 2].map((i) => c * a[i]! + s * b[i]!) as Vec3, [0, 1, 2].map((i) => c * b[i]! - s * a[i]!) as Vec3, z];
}
const sunAt = (phase: number, angle: number): Vec3 => [
  Math.sin(phase) * Math.cos(angle),
  -Math.cos(phase),
  Math.sin(phase) * Math.sin(angle),
];

/** Whether a surface has detail far too fine for a quadrature over the disc. The profile's neighbourhood is sampled instead. */
const fine = (s?: Surface) => !!s && (s.waves.some((w) => Math.hypot(...w.k) > 200) || (s.cells?.frequency ?? 0) > 10);

function add(
  name: string,
  r: number,
  phase: number,
  options: {
    fwhm?: number;
    angle?: number;
    flat?: number;
    tilt?: number;
    roll?: number;
    spin?: number;
    surface?: Surface;
    offset?: [number, number];
    camera?: number;
    reach?: number;
  } = {},
) {
  if (!name.includes(wanted)) return;
  const alpha = 0.9807295883503098 * (options.fwhm ?? 1.6),
    angle = options.angle ?? 0.4;
  const [right, up] = rotated(options.camera ?? 0);
  const reach = options.reach ?? Math.min(128, Math.max(24, 12 * alpha));
  const scene: Scene = {
    direction: DIRECTION,
    right,
    up,
    toSun: sunAt((phase * Math.PI) / 180, angle),
    enuToBody: pose(options.tilt ?? 0.4, options.roll ?? 0.3, options.spin ?? 0),
    flat: options.flat ?? 1,
    surface: options.surface,
    r,
    alpha,
    reach,
  };
  const [ox, oy] = options.offset ?? [0.2, 0.35];
  const points: [number, number][] = [];
  const mode = r / alpha <= 14 ? 'whole' : 'local';
  if (mode === 'whole') {
    // Every pixel out to where the profile still holds ~0.1 %, thinned on large discs.
    const extent = Math.ceil(Math.min(r + 5 * alpha, r + reach)),
      step = Math.max(1, Math.ceil(extent / (fine(options.surface) ? 5 : 14)));
    for (let y = -extent; y <= extent; y += step)
      for (let x = -extent; x <= extent; x += step) points.push([x + ox, y + oy]);
  } else {
    // Across both limbs and the terminator along three lines, dense within the profile, and over the interior.
    for (const a of [angle, angle + 1.1, angle - 2.2])
      for (const place of [-1, -0.8, -0.5, -0.2, 0, 0.3, 0.6, 0.85, 0.95, 1, -Math.cos((phase * Math.PI) / 180)])
        for (const step of [-4, -1.5, -0.4, 0, 0.6, 2]) {
          const d = place * r + step * alpha;
          points.push([d * Math.cos(a) + ox, d * Math.sin(a) + oy]);
        }
  }
  // A pixel of cells costs the reference a hundred times a pixel of waves.
  cases.push({ name, scene, mode, points: options.surface?.cells ? points.filter((_, i) => i % 3 === 0) : points });
}

// One operator from a point to a disc far larger than its profile, at every phase.
for (const r of [0.05, 0.09, 0.1, 0.35, 0.7, 1, 3, 12])
  for (const phase of [0, 30, 90, 150, 175, 179]) add(`sphere r=${r} phase=${phase}`, r, phase);
for (const r of [0.3, 5, 40]) add(`uniform r=${r}`, r, 0, { surface: FIXTURES.uniform });
for (const r of [64, 512, 3000]) for (const phase of [0, 90, 150, 175]) add(`sphere r=${r} phase=${phase}`, r, phase);
for (const r of [2, 12, 60]) for (const fwhm of [4, 20]) add(`seeing ${fwhm} r=${r}`, r, 60, { fwhm, reach: 128 });
for (const angle of [0, Math.PI / 2, (17 * Math.PI) / 180, (73 * Math.PI) / 180, Math.PI])
  add(`light ${((angle * 180) / Math.PI).toFixed(0)}`, 6, 110, { angle });
for (const r of [0.7, 4, 12, 64, 600])
  for (const tilt of [0, 0.75, 1.5]) add(`uranus r=${r} tilt=${tilt}`, r, 2.5, { tilt, flat: 24973 / 25559 });
// Far flatter than any planet, to show that the flattening is exercised.
for (const r of [2, 12, 64]) add(`flattened r=${r}`, r, 80, { flat: 0.7, tilt: 0.3 });
for (const r of [2, 5, 7, 15, 64, 600])
  add(`jupiter r=${r}`, r, 8, {
    flat: 66854 / 71492,
    tilt: 0.05,
    spin: FIXTURES.vortexSpin,
    surface: FIXTURES.jupiter,
  });
for (const r of [3, 15, 300, 1500, 6000]) add(`granulation r=${r}`, r, 0, { surface: FIXTURES.sun, spin: 0.3 });

for (const r of [12, 60, 100, 160, 300, 1000, 4000]) add(`cells r=${r}`, r, 0, { surface: FIXTURES.cells, spin: 0.3 });
for (const r of [2, 5, 12, 60, 400]) add(`giant cells r=${r}`, r, 0, { surface: FIXTURES.giant, spin: 0.3 });

const selected = shard(cases);
cases.splice(0, cases.length, ...selected);

// ---- packing
const sentinel = createShape();
Object.assign(sentinel, {
  axisU: [1, 2, 3],
  axisV: [4, 5, 6],
  frameU: [7, 8, 9],
  frameV: [10, 11, 12],
  frameW: [13, 14, 15],
  sunU: 16,
  sunW: 17,
  versine: 18,
  oblateness: 19,
  inverseIntegral: 20,
  centreU: 21,
  centreV: 22,
  variance: 23,
});
const probeSurface: Surface = {
  id: 'sentinel',
  limb: [24, 25, 26],
  waves: [
    { k: [1, 0, 0], amplitude: 0.1, phase: 0 },
    { k: [2, 0, 0], amplitude: 0.1, phase: 0 },
  ],
  spots: [{ centre: [1, 0, 0], east: 0.1, north: 0.1, amplitude: 0.1 }],
  response: [1.5, 1, 2, 2.5],
  cells: { frequency: 41, contrast: 0.125, seed: 43, cycle: 4 },
};
const bands = Array.from({ length: 16 }, (_, i) => 100 + i);
const expected: number[] = [];
const packed = new StructWriter(3 * BODY_BYTES);
for (const k of [1, 0, 2]) {
  const shape = k ? { ...sentinel, sunU: 16 * k } : undefined;
  writeBody(
    packed,
    [27 * k, 28, 29],
    30,
    bands.map((v) => v + k),
    31,
    shape,
    k ? probeSurface : undefined,
    k ? 5 * k : 0,
    k,
    50 + k,
  );
  expected.push(
    27 * k,
    28,
    29,
    30,
    ...bands.map((v) => v + k),
    ...(k
      ? [
          1,
          2,
          3,
          20,
          4,
          5,
          6,
          31,
          7,
          9,
          16 * k,
          11,
          19,
          15,
          17,
          24,
          26,
          18,
          21,
          22,
          23,
          5 * k,
          2,
          1,
          1,
          1.5,
          1,
          2,
          2.5,
          41,
          0.125,
          k / 4,
          43,
        ]
      : [0, 0, 0, 0, 0, 0, 0, 31, ...Array(17).fill(0), 1, 1, 1, 1, 0, 0, 0, 0]),
    50 + k,
  );
}

const bodies = new StructWriter(BODY_BYTES * cases.length);
const terms = new Float32Array(
  TERM_FLOATS *
    Math.max(
      1,
      cases.reduce((n, c) => n + (c.scene.surface?.waves.length ?? 0) + (c.scene.surface?.spots.length ?? 0), 0),
    ),
);
const views = new Float32Array(8 * cases.length);
const queries = new Float32Array(4 * cases.reduce((n, c) => n + c.points.length, 0));
const words = new Uint32Array(queries.buffer);
let term = 0,
  query = 0;
for (const [i, { scene, points }] of cases.entries()) {
  const shape = shapeInto(createShape(), scene.direction, scene.toSun, scene.enuToBody, scene.flat, scene.surface);
  writeBody(bodies, scene.direction, 0, bands, 0, shape, scene.surface, term);
  if (scene.surface) {
    packTerms(terms, term, scene.surface, 0);
    term += scene.surface.waves.length + scene.surface.spots.length;
  }
  const screen = (a: Vec3) => [dot(a, scene.right) * scene.r, dot(a, scene.up) * scene.r];
  views.set([...screen(shape.axisU), ...screen(shape.axisV), scene.alpha ** 2, scene.reach, 0, 0], 8 * i);
  for (const [x, y] of points) {
    queries.set([x, y], 4 * query);
    words[4 * query++ + 2] = i;
  }
}

/** The expected pixels of a case and how far a coarser quadrature is from them. */
function integrate({ scene, mode, points }: Case) {
  const unresolved = fine(scene.surface);
  // Fine zero-mean detail integrates to below its amplitude over its frequency: leave it out of the total.
  const smooth: Scene = unresolved
    ? {
        ...scene,
        surface: {
          ...scene.surface!,
          cells: undefined,
          waves: scene.surface!.waves.filter((w) => Math.hypot(...w.k) <= 200),
        },
      }
    : scene;
  const K = profile(scene.alpha, scene.reach),
    thin = !scene.surface && 1 - dot(scene.toSun, scene.direction) < 0.1 && scene.r < 1000;
  const test = (a: number[], b: number[]) =>
    a.reduce((s, v, i) => s + Math.abs(v - b[i]!), 0) / b.reduce((s, v) => s + v, 0);
  if (mode === 'whole' && !unresolved) {
    // Nodes closer than the profile is wide.
    const n = Math.max(scene.surface ? 96 : 56, Math.ceil((14 * scene.r) / scene.alpha));
    const coarse = samples(scene, (n * 0.7) | 0),
      dense = samples(scene, n);
    const reference = points.map(([x, y]) => whole(dense.light, K, x, y));
    return {
      reference,
      convergence: test(
        points.map(([x, y]) => whole(coarse.light, K, x, y)),
        reference,
      ),
    };
  }
  const total = samples(smooth, 80).total,
    n = scene.surface?.cells ? 240 : unresolved ? 700 : thin ? 1600 : 500;
  const reference = points.map(([x, y]) => around(scene, total, x, y, n));
  const coarse = points.filter((_, i) => i % 9 === 0).map(([x, y]) => around(scene, total, x, y, (n * 0.7) | 0));
  return {
    reference,
    convergence: test(
      coarse,
      reference.filter((_, i) => i % 9 === 0),
    ),
  };
}

function compare({ name, mode, points, scene }: Case, reference: number[], values: number[], at: number) {
  let a = 0,
    b = 0,
    delta = 0,
    ax = 0,
    ay = 0,
    bx = 0,
    by = 0,
    lights = 0,
    evaluated = 0;
  for (const [i, [x, y]] of points.entries()) {
    const value = values[4 * (at + i)]!,
      ref = reference[i]!;
    if (!Number.isFinite(value)) failures.push(`${name}: ${value} at ${x}, ${y}`);
    a += value;
    b += ref;
    delta += Math.abs(value - ref);
    ax += x * value;
    ay += y * value;
    bx += x * ref;
    by += y * ref;
    lights = Math.max(lights, values[4 * (at + i) + 1]!);
    evaluated = Math.max(evaluated, values[4 * (at + i) + 2]!);
  }
  const row = {
    name,
    flux: Math.abs(a / b - 1),
    l1: delta / b,
    shift: mode === 'whole' ? Math.hypot(ax / a - bx / b, ay / a - by / b) : 0,
    lights,
    terms: evaluated,
  };
  const limits = scene.surface?.cells ? CELL_LIMITS : LIMITS;
  return { ...row, missed: (['flux', 'l1', 'shift'] as const).filter((k) => row[k] > limits[k]) };
}

const LIMITS = {
  l1: tolerance('display.surface.image'),
  flux: tolerance('display.surface.image', 'flux'),
  shift: tolerance('display.surface.image', 'shift'),
};
const CELL_LIMITS = {
  l1: tolerance('display.surface.image', 'cells'),
  flux: tolerance('display.surface.image', 'cellsFlux'),
  shift: tolerance('display.surface.image', 'cellsShift'),
};
const CONTROLS = [
  [
    'wrong gain',
    'sphere r=3 phase=90',
    'bodies[b].inverseIntegral / area',
    '1.01 * bodies[b].inverseIntegral / area',
    'flux',
  ],
  [
    'limb moved by 0.1 px',
    'sphere r=3 phase=90',
    'let start = v * shear - x;',
    'let start = v * shear - x + 0.1;',
    'shift',
  ],
  ['round Uranus', 'flattened r=12', 'bodies[b].oblateness,', '0.0,', 'l1'],
  ['detail at the limb', 'jupiter r=64', 'h * (1.0 - versine)', 'h * (versine - 1.0)', 'l1'],
  ['cells at the pixel alone', 'cells r=160', 'const CELL_RING: f32 = 1.5;', 'const CELL_RING: f32 = 0.01;', 'l1'],
  ['unfiltered fine band', 'granulation r=300', 'kept = dot(SHARES,', 'kept = 1.0 + 0.0 * dot(SHARES,', 'l1'],
] as const;

const { server, url } = await startServer(5209);
const browser = await launchChrome();
const failures: string[] = [],
  rows: Record<string, unknown>[] = [],
  controls: Record<string, unknown>[] = [];
try {
  const page = await browser.newPage();
  await page.route('**/blank', (route) => route.fulfill({ contentType: 'text/html', body: '<body></body>' }));
  await page.goto(url + 'blank');
  const run = (
    code: string,
    buffers: [group: number, binding: number, data: number[], bytes: number][],
    count: number,
  ) =>
    page.evaluate(
      async ({ code, buffers, count }) => {
        const adapter = await navigator.gpu.requestAdapter(),
          device = await adapter!.requestDevice();
        const module = device.createShaderModule({ code });
        const errors = (await module.getCompilationInfo()).messages.filter((m) => m.type === 'error');
        if (errors.length) throw Error(errors.map((m) => m.lineNum + ': ' + m.message).join('\n'));
        const pipeline = await device.createComputePipelineAsync({
          layout: 'auto',
          compute: { module, entryPoint: 'probe' },
        });
        const B = GPUBufferUsage,
          groups = new Map<number, GPUBindGroupEntry[]>();
        let output: GPUBuffer | undefined;
        for (const [group, binding, data, bytes] of buffers) {
          const buffer = device.createBuffer({ size: bytes, usage: B.STORAGE | B.COPY_DST | B.COPY_SRC });
          if (data.length) device.queue.writeBuffer(buffer, 0, new Uint8Array(data));
          else output = buffer;
          (groups.get(group) ?? groups.set(group, []).get(group)!).push({ binding, resource: { buffer } });
        }
        const encoder = device.createCommandEncoder(),
          pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        for (const [group, entries] of groups)
          pass.setBindGroup(group, device.createBindGroup({ layout: pipeline.getBindGroupLayout(group), entries }));
        // Group 0 is unused. An automatic layout still wants it bound.
        for (let i = 0; i < 3; i++)
          if (!groups.has(i))
            pass.setBindGroup(i, device.createBindGroup({ layout: pipeline.getBindGroupLayout(i), entries: [] }));
        pass.dispatchWorkgroups(count);
        pass.end();
        const staging = device.createBuffer({ size: output!.size, usage: B.COPY_DST | B.MAP_READ });
        encoder.copyBufferToBuffer(output!, 0, staging, 0, output!.size);
        device.queue.submit([encoder.finish()]);
        await staging.mapAsync(GPUMapMode.READ);
        return Array.from(new Float32Array(staging.getMappedRange()));
      },
      { code, buffers, count },
    );
  const bytes = (a: ArrayBufferView | ArrayBuffer) =>
    Array.from(a instanceof ArrayBuffer ? new Uint8Array(a) : new Uint8Array(a.buffer, a.byteOffset, a.byteLength));

  const layout = await run(
    LAYOUT,
    [
      [1, 2, bytes(packed.end()), packed.bytes],
      [2, 0, [], 4 * expected.length],
    ],
    1,
  );
  assert.deepEqual(layout, expected, 'Body layout');
  console.log('packing: 3 records of', BODY_BYTES, 'bytes read back,', expected.length, 'fields');

  const evaluate = (kernel: string) =>
    run(
      probe(kernel),
      [
        [1, 2, bytes(bodies.end()), bodies.bytes],
        [1, 10, bytes(terms), terms.byteLength],
        [2, 0, bytes(views), views.byteLength],
        [2, 1, bytes(queries), queries.byteLength],
        [2, 2, [], 16 * query],
      ],
      Math.ceil(query / 64),
    );
  const gpu = await evaluate(kernel);
  assert.deepEqual(await evaluate(kernel), gpu, 'The same samples on the same device');
  let at = 0;
  const judged: { name: string; from: number; assess(values: number[]): ReturnType<typeof compare> }[] = [];
  for (const c of cases) {
    const { name, points } = c,
      { reference, convergence } = integrate(c),
      from = at;
    at += points.length;
    const assess = (values: number[]) => compare(c, reference, values, from);
    judged.push({ name, from, assess });
    const row = { ...assess(gpu), convergence };
    rows.push(row);
    const missed = [
      ...row.missed,
      convergence > 0.002 && 'unconverged',
      row.lights > (c.scene.surface?.cells ? 73 : 61) && 'work',
    ].filter(Boolean);
    if (missed.length) failures.push(`${name}: ${missed.join(', ')}`);
    console.log(
      `${name.padEnd(26)} flux ${(100 * row.flux).toFixed(3)}%  L1 ${(100 * row.l1).toFixed(3)}%  shift ${row.shift.toFixed(4)}  reference ±${(100 * convergence).toFixed(3)}%  evaluations ${row.lights} + ${row.terms} terms${missed.length ? '  MISSED ' + missed.join(', ') : ''}`,
    );
  }
  // Wrong kernels must compile, draw and miss their target.
  for (const [name, at, before, after, metric] of CONTROLS) {
    const judge = judged.find((j) => j.name === at);
    if (!judge) continue;
    assert.equal(kernel.split(before).length, 2, 'Control must match once: ' + name);
    const row = judge.assess(await evaluate(kernel.replace(before, after)));
    const detected = row.missed.includes(metric);
    console.log(detected ? 'detected' : 'SURVIVED', name.padEnd(24), metric, row[metric], 'at', at);
    if (!detected) failures.push('control survived: ' + name);
    controls.push({ control: name, at, metric, detected, value: row[metric] });
  }
} finally {
  await browser.close();
  await server.close();
}
mkdirSync(root + 'checks/out', { recursive: true });
writeFileSync(root + 'checks/out/field-oracle.json', JSON.stringify({ rows, controls }, null, 1));
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('ok:', rows.length, 'cases,', controls.length, 'controls');
