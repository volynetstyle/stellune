// Native linear detector checks. --survey records gaps without treating draft goals as frozen limits.
// --mutate changes only the WGSL that the page's programs are made of. No files or recorded A inputs change.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Browser, Page } from 'playwright-core';
import { SCALE_TARGETS } from '../spec/scale.ts';
import { tolerance } from '../spec/semantics.ts';
import type { Sky } from '../src/astro/sky.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { Options, Place } from '../src/render/state.ts';
import type { View } from '../src/render/projection.ts';
import { benign, launchChrome, root, startServer } from './browser.mts';
import { compareLinear, rectilinear, reduce2, type LinearImage } from './linear-image.ts';
import { directBeam } from './direct-beam.ts';

const faulty = process.argv.includes('--mutate');
const survey = process.argv.includes('--survey');
assert(!(survey && faulty), 'Run the survey and mutation controls separately');
const targets = {
  Jupiter: 't=2026-01-14T23:00:00Z&lat=-17',
  Venus: 't=2026-11-20T04:30:00Z&lat=0',
};
type Target = keyof typeof targets;
const sources = Object.fromEntries(
  (['points', 'surface'] as const).map((name) => [
    name,
    readFileSync(root + 'src/render/shaders/' + name + '.wgsl', 'utf8'),
  ]),
) as Record<'points' | 'surface', string>;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const width = 640,
  height = 640;
const aperture = 312; // The largest disc and a 128 px profile around it on the coarse grid, with a guard band.
const beamLimit = tolerance('observation.beam');
const errors: string[] = [];

declare global {
  /** Makes the programs anew whose code has the module `source`, with `faulty` in its place, and draws with these from
   *  now on. All others are the app's own again. Says how many there are. */
  var mutate: (source: string, faulty: string) => Promise<number>;
}
/** Runs before the app's own scripts, and remembers how it makes its programs. */
function programs() {
  type Program = GPUComputePipeline | GPURenderPipeline;
  const { createShaderModule, createComputePipelineAsync, createRenderPipelineAsync } = GPUDevice.prototype,
    made: { program: Program; device: GPUDevice; code: string; again(module: GPUShaderModule): Promise<Program> }[] =
      [],
    codes = new WeakMap<GPUShaderModule, string>(),
    changed = new Map<Program, Program>();
  GPUDevice.prototype.createShaderModule = function (d) {
    const module = createShaderModule.call(this, d);
    codes.set(module, d.code);
    return module;
  };
  GPUDevice.prototype.createComputePipelineAsync = async function (d) {
    const again = (module: GPUShaderModule) =>
      createComputePipelineAsync.call(this, { ...d, compute: { ...d.compute, module } });
    const program = await again(d.compute.module);
    made.push({ program, device: this, code: codes.get(d.compute.module)!, again });
    return program;
  };
  GPUDevice.prototype.createRenderPipelineAsync = async function (d) {
    const again = (module: GPUShaderModule) =>
      createRenderPipelineAsync.call(this, {
        ...d,
        vertex: { ...d.vertex, module },
        fragment: { ...d.fragment!, module },
      });
    const program = await again(d.vertex.module);
    made.push({ program, device: this, code: codes.get(d.vertex.module)!, again });
    return program;
  };
  for (const pass of [GPUComputePassEncoder.prototype, GPURenderPassEncoder.prototype]) {
    const { setPipeline } = pass as { setPipeline(program: Program): undefined };
    pass.setPipeline = function (program: Program) {
      return setPipeline.call(this as never, changed.get(program) ?? program);
    };
  }
  globalThis.mutate = async (source, faulty) => {
    changed.clear();
    const modules = new Map<string, GPUShaderModule>();
    for (const { program, device, code, again } of made) {
      const parts = code.split(source);
      if (parts.length === 1) continue;
      if (parts.length > 2) throw new Error('A module is in a program twice');
      let module = modules.get(code);
      if (!module) {
        modules.set(code, (module = createShaderModule.call(device, { code: parts.join(faulty) })));
        const { messages } = await module.getCompilationInfo();
        const wrong = messages.find((m) => m.type === 'error');
        if (wrong) throw new Error(`The faulty module does not compile: ${wrong.message}`);
      }
      changed.set(program, await again(module));
    }
    return changed.size;
  };
}

async function openPage(browser: Browser, url: string) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  if (faulty) await page.addInitScript(programs);
  await page.goto(url + '?' + queryOf('Jupiter') + '&presentation=native&seeing=0');
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
    timeout: 180000,
  });
  assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
  return page;
}
const queryOf = (target: Target) =>
  targets[target] +
  '&look=' +
  target +
  '&lon=0&h=0&terrain=0&land=field&milkyway=0&labels=0' +
  '&glare=0&eye=0&rate=0&fov=5';

async function openProbe(page: Page, target: Target) {
  const query = queryOf(target);
  await page.evaluate((q) => {
    holdFrames(false);
    const { renderer, show } = (window as unknown as { stellune: Runtime }).stellune;
    renderer.points.probe = undefined;
    return show(q);
  }, query);
  const info = await page.evaluate((target) => {
    // From here on only the frames of the samples are drawn.
    holdFrames(true);
    const { renderer: r, sky, state } = (window as unknown as { stellune: Runtime }).stellune;
    const index = sky.planets.findIndex((p) => p.name === target.toLowerCase());
    const body = r.frame.lighting.planets[index]!;
    r.points.probe = { body: index };
    const device = r.device.adapterInfo;
    return {
      queryTime: sky.instant.utcMs,
      adapter: [device.vendor, device.architecture, device.description].join(' '),
      alpha: body.angularRadius,
      view: { ...state.view },
      flux: Array.from(body.irradiance),
      mu: r.apparent(body.direction)[2],
      place: JSON.parse(JSON.stringify(state.place)) as Place,
    };
  }, target);
  const beam = directBeam(info.place, info.mu, info.flux);
  assert.ok(beam.every((v) => Number.isFinite(v) && v > 0));

  async function sample(radius: number, offset: number, factor: 1 | 2) {
    // Both grids image the same patch. Instrument width is set directly for the test because the
    // interactive control is capped at 5 arcsec. Two coarse pixels keep both grids above the PSF floor.
    const pitch = info.alpha / radius;
    const fov = 2 * Math.atan((pitch * height) / 4);
    const instrument = 2 * pitch * 206265;
    const shot = await page.evaluate(
      async ({ fov, pitch, instrument, offset, factor, side, centre }) => {
        const { renderer: r, sky, state } = (window as unknown as { stellune: Runtime }).stellune;
        const view = {
          fov,
          azimuth: centre.azimuth + (offset * pitch) / Math.cos(centre.elevation),
          elevation: centre.elevation + (offset * pitch) / 2,
        };
        // Queue both copies in the same JS turn as submission. A later RAF cannot change their units.
        r.readapt();
        r.render(sky, view, { ...state.options, instrument }, 0, 123.456, factor / 2);
        const { width, height } = r.targets!;
        const [image, meter] = await Promise.all([
          r.readScene((width - side) / 2, (height - side) / 2, side, side, 'points'),
          r.readAdaptation(),
        ]);
        // Discard only empty borders. Keep the optical axis at the centre.
        let half = 1;
        for (let i = 0; i < image.data.length; i++)
          if (image.data[i] !== 0) {
            const p = i >> 2;
            half = Math.max(
              half,
              Math.ceil(Math.abs((p % side) + 0.5 - side / 2)),
              Math.ceil(Math.abs(Math.floor(p / side) + 0.5 - side / 2)),
            );
          }
        if (half >= side / 2) throw Error('Source touches aperture edge');
        const cropped = new Float32Array(16 * half * half);
        for (let y = 0; y < 2 * half; y++) {
          const k = 4 * ((side / 2 - half + y) * side + side / 2 - half);
          cropped.set(image.data.subarray(k, k + half * 8), y * half * 8);
        }
        return { width, height, exposure: meter[0]!, pixels: cropped, half, time: sky.instant.utcMs };
      },
      { fov, pitch, instrument, offset, factor, side: aperture * factor, centre: info.view },
    );
    assert.equal(shot.time, info.queryTime);
    assert.deepEqual([shot.width, shot.height], [(width * factor) / 2, (height * factor) / 2]);
    assert.ok(fov <= Math.PI / 3, 'Rectilinear solid angles required');
    const crop = rectilinear(shot.half * 2, shot.half * 2, pitch / factor, shot.exposure, shot.pixels);
    const image = {
      width: aperture * factor,
      height: aperture * factor,
      channels: 4,
      q: new Float64Array(4 * (aperture * factor) ** 2),
    };
    const side = image.width;
    for (let y = 0; y < crop.height; y++) {
      const k = 4 * ((side / 2 - shot.half + y) * side + side / 2 - shot.half);
      image.q.set(crop.q.subarray(y * crop.width * 4, (y + 1) * crop.width * 4), k);
    }
    return { image, fov, instrument, exposure: shot.exposure };
  }
  return { sample, beam, query, info };
}

interface Runtime {
  renderer: RenderState & Inspected;
  sky: Sky;
  state: { view: View; options: Options; place: Place };
  show(query: string): Promise<void>;
}

function absoluteBeam(image: LinearImage, expected: ArrayLike<number>) {
  const total = [0, 0, 0, 0];
  for (let i = 0; i < image.q.length; i++) total[i % 4]! += image.q[i]!;
  return Math.max(...total.map((v, c) => Math.abs(v / expected[c]! - 1)));
}

function assess(actual: LinearImage, reference: LinearImage) {
  const metrics = compareLinear(actual, reference);
  const { flux, l1, shift } = metrics;
  assert.ok(flux !== null && l1 !== null && shift !== null, 'Expected two bright images');
  const missed = (['flux', 'l1', 'shift'] as const).filter((k) => metrics[k]! > SCALE_TARGETS[k]);
  return { ...metrics, missed };
}

async function scale(page: Page, target: Target) {
  const { sample, beam, query, info } = await openProbe(page, target);
  const rows = [];
  // Two opposite detector edges through the same source must partition its beam.
  // Vertical rotation keeps the horizontal tangent fixed, even for a crescent.
  const halves = await page.evaluate(
    async ({ alpha, centre }) => {
      const { renderer: r, sky, state } = (window as unknown as { stellune: Runtime }).stellune;
      const pitch = alpha / 24;
      const half = Math.atan(160 * pitch);
      const parts = [];
      for (const sign of [-1, 1]) {
        r.readapt();
        r.render(
          sky,
          { ...centre, elevation: centre.elevation + sign * half, fov: 2 * half },
          { ...state.options, instrument: 2 * pitch * 206265 },
          0,
          123.456,
          0.5,
        );
        const [shot, meter] = await Promise.all([r.readScene(0, 0, 320, 320, 'points'), r.readAdaptation()]);
        const sum = [0, 0, 0, 0];
        // Midpoint solid angle. The relative quadrature error is O(pitch²).
        for (let p = 0; p < 320 * 320; p++) {
          const x = ((p % 320) - 159.5) * pitch,
            y = (Math.floor(p / 320) - 159.5) * pitch;
          const omega = pitch ** 2 / (1 + x * x + y * y) ** 1.5;
          for (let c = 0; c < 4; c++) sum[c]! += (shot.data[4 * p + c]! * omega) / meter[0]!;
        }
        parts.push(sum);
      }
      return parts;
    },
    { alpha: info.alpha, centre: info.view },
  );
  for (const part of halves) assert.ok(part.every((v, i) => v > 0 && v < beam[i]!));
  const clipped = beam.map((v, i) => Math.abs((halves[0]![i]! + halves[1]![i]!) / v - 1));
  console.log(target, 'split beam residual', Math.max(...clipped));
  assert.ok(
    clipped.every((v) => v <= beamLimit),
    'Clipped disc must retain only its visible flux',
  );
  for (const radius of [0.25, 0.35, 0.5, 0.69, 0.7, 0.71, 1, 3, 12, 24])
    for (const offset of [0, 0.5]) {
      const [low, high] = await Promise.all([sample(radius, offset, 1), sample(radius, offset, 2)]);
      const { fov, instrument } = low;
      const metrics = assess(low.image, reduce2(high.image));
      const beamError = Math.max(absoluteBeam(low.image, beam), absoluteBeam(high.image, beam));
      rows.push({
        radius,
        offset,
        fov,
        instrument,
        lowExposure: low.exposure,
        highExposure: high.exposure,
        ...metrics,
        beamError,
      });
    }
  const gaps = rows.filter((r) => r.missed.length).length;
  const worst = Math.max(...rows.map((r) => r.beamError));
  console.log(target, 'draft misses', gaps, '/', rows.length, 'worst absolute beam error', worst);
  return { target, query, info, rows, gaps, worst };
}

// Mutants must compile and draw. Failing to load a module or seeing a blank frame never counts as detection.
const mutations = [
  ['uniform gain', 'surface', 12, 'in.flux * (max(', 'in.flux * (1.02 * max(', 'beam'],
  ['lost scotopic response', 'surface', 12, 'return in.flux *', 'return (in.flux * vec4f(1, 1, 1, 0.9)) *', 'beam'],
  [
    'half-pixel translation',
    'surface',
    12,
    'in.position.xy - in.profile.xy',
    'in.position.xy - in.profile.xy - vec2f(0.5, 0)',
    'shift',
  ],
  [
    'reversed illumination',
    'surface',
    12,
    'onScreen(bodies[index].axisU, direction)',
    '-onScreen(bodies[index].axisU, direction)',
    'shift',
  ],
  ['broadened PSF', 'points', 0.25, 'MOFFAT_ALPHA * fwhm;', 'MOFFAT_ALPHA * fwhm * 1.3;', 'l1'],
  ['shrunk disc', 'points', 12, 'angularRadius * sqrt(', '0.9 * angularRadius * sqrt(', 'l1'],
  [
    'disc-only flux loss',
    'surface',
    12,
    'bodies[b].inverseIntegral / area',
    '0.96 * bodies[b].inverseIntegral / area',
    'flux',
  ],
] as const;

async function mutationControls(browser: Browser, url: string) {
  const target = 'Venus';
  const page = await openPage(browser, url);
  const baseline = await openProbe(page, target);
  const clean = new Map<number, LinearImage>();
  for (const radius of new Set(mutations.map((m) => m[2]))) {
    const { image } = await baseline.sample(radius, 0, 1);
    const residual = absoluteBeam(image, baseline.beam);
    assert.ok(residual <= beamLimit, `Invalid unmodified control at ${radius} px: beam error ${residual}`);
    clean.set(radius, image);
  }
  const rows = [];
  for (const [name, module, radius, before, after, metric] of mutations) {
    const source = sources[module];
    assert.equal(source.split(before).length, 2, 'Mutation must match exactly once: ' + name);
    const mutant = source.replace(before, after);
    const changed = await page.evaluate(({ source, mutant }) => mutate(source, mutant), { source, mutant });
    assert.ok(changed > 0, 'No program has the code of ' + name);
    const probe = await openProbe(page, target);
    assert.deepEqual(probe.info, baseline.info, 'Changed physical inputs or device');
    const { image } = await probe.sample(radius, 0, 1);
    const metrics = assess(image, clean.get(radius)!);
    const beam = absoluteBeam(image, baseline.beam);
    const detected = metric === 'beam' ? beam > beamLimit : metrics.missed.includes(metric);
    console.log(detected ? 'detected' : 'SURVIVED', name, metric, metric === 'beam' ? beam : metrics[metric]);
    rows.push({
      name,
      module,
      radius,
      metric,
      detected,
      changed,
      shader: sha(mutant),
      ...metrics,
      beam,
    });
  }
  await page.close();
  // An ordinary page after the mutants. This also tests repeatability across application loads.
  const ordinary = await openPage(browser, url);
  const restored = await openProbe(ordinary, target);
  assert.deepEqual(restored.info, baseline.info);
  for (const [radius, reference] of clean) {
    const { image } = await restored.sample(radius, 0, 1);
    assert.deepEqual(assess(image, reference).missed, [], 'Unstable clean control');
    assert.ok(absoluteBeam(image, baseline.beam) <= beamLimit);
  }
  await ordinary.close();
  return { target, query: baseline.query, info: baseline.info, rows };
}

const { server, url } = await startServer(5201);
try {
  const browser = await launchChrome();
  try {
    const report = {
      browser: browser.version(),
      shaders: Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, sha(source)])),
      width,
      height,
      aperture,
      beamLimit,
      targets: SCALE_TARGETS,
    };
    const out = root + 'checks/out/';
    mkdirSync(out, { recursive: true });
    if (faulty) {
      const controls = await mutationControls(browser, url);
      assert.deepEqual(errors, []);
      writeFileSync(out + 'mutations.json', JSON.stringify({ ...report, controls }, null, 2));
      assert.deepEqual(
        controls.rows.filter((r) => !r.detected).map((r) => r.name),
        [],
        'Surviving mutants',
      );
    } else {
      const results = [];
      const page = await openPage(browser, url);
      for (const target of Object.keys(targets) as Target[]) results.push(await scale(page, target));
      assert.deepEqual(errors, []);
      writeFileSync(out + 'scale-consistency.json', JSON.stringify({ ...report, survey, results }, null, 2));
      assert.ok(
        results.every((r) => r.worst <= beamLimit),
        'Absolute beam residual exceeds observation.beam',
      );
      if (!survey)
        assert.ok(
          results.every((r) => !r.gaps),
          'Draft scale goals missed. See checks/out/scale-consistency.json',
        );
    }
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
