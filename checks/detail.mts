// The scene without its 16 bands (src/render/scene.ts), against the scene with them.
//   transfer   the table of light from beyond the air against the spectra it replaces, over elevation × temperature
//   edges      a disc, a field and a screen at the edge of the view: the frame is the one that draws everything
//   resources  the lunar target is made by the first view with detail, once, and never by a view without
//   node --experimental-strip-types checks/detail.mts [--shard=1/2]
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Sky } from '../src/astro/sky.ts';
import type { Vec3 } from '../src/astro/vec.ts';
import { CLEAR_SKY } from '../src/physics/atmosphere.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { View } from '../src/render/projection.ts';
import type { Options } from '../src/render/state.ts';
import { benign, launchChrome, root, startServer } from './browser.mts';
import { shard } from './shard.ts';

type App = {
  stellune: {
    renderer: RenderState & Inspected;
    state: { view: View; options: Options };
    sky: Sky;
    show(q: string): Promise<void>;
  };
};

// Beyond this the table and the spectra would show as different light: two steps of the half floats that hold the scene.
const STEP = 2 ** -10;
// Error is bounded by max(a, r × the light), as in spec/architecture.md. Below this share of the light outside the air
// the bound is absolute: 2e-6 of the brightest Milky Way is 2e-9 cd/m², a hundred-thousandth of the darkest sky.
const FAINT = 1e-3;

const probe =
  ['common', 'atmosphere', 'scene']
    .map((name) => readFileSync(root + 'src/render/shaders/' + name + '.wgsl', 'utf8'))
    .join('\n') +
  `
  struct Row { table: vec4f, sampled: vec4f, light: vec4f };
  @group(2) @binding(0) var<storage, read_write> rows: array<Row>;
  const COLUMNS = 2048u;
  const SPECTRA = 256u; // black bodies, then zodiacal light, then the first field
  @compute @workgroup_size(64)
  fn probe(@builtin(global_invocation_id) id: vec3u) {
    let low = sqrt(-max(horizonMu(atmo.observerRadius), -0.09));
    let s = mix(-low, 1.0, (f32(id.x) + 0.5) / f32(COLUMNS));
    let z = s * abs(s);
    let mired = mix(MIRED.x, MIRED.y, f32(id.y) / f32(SPECTRA - 1u));
    let planck = planckS16(1e4 / mired);
    var light = sScale(planck, 1.0 / (683.0 * sDot(planck, atmo.cieY)));
    var row = 1.0 + (mired - MIRED.x) / (MIRED.y - MIRED.x) * f32(TEMPERATURES - 1u);
    if (id.y == SPECTRA) { light = sScale(frame.zodiacal, 1.0 / S10_LUMINANCE); row = 0.0; }
    if (id.y == SPECTRA + 1u) { light = sScale(fields[0].spectrum, 1.0 / fields[0].unit); row = f32(TEMPERATURES + 1u); }
    rows[id.y * COLUMNS + id.x] = Row(transferred(s, row),
      toXYZV(sMul(transmittanceToTop(atmo.observerRadius, z), light), atmo), toXYZV(sMul(observerTransmittance(z), light), atmo));
  }`;

// Each half begins with a disc in a narrow view, which nothing with detail comes before.
const EDGES = [
  { name: 'Sun at 2°', t: '2026-06-21T19:35:00Z', source: 'sun', fovs: [1.5, 60, 110] },
  { name: 'Moon', t: '2026-08-28T22:00:00Z', source: 'moon', fovs: [1.5, 60, 110] },
  { name: 'Moon at 1°', t: '2026-08-28T19:00:00Z', source: 'moon', fovs: [1.5, 60, 110] },
  { name: 'screen', t: '2026-06-14T00:00:00Z', source: 'screen', fovs: [0.2, 10] },
  { name: 'field', t: '2026-06-14T00:00:00Z', source: 'field', fovs: [10, 110] },
] as const;

const { server, url } = await startServer(5208);
const browser = await launchChrome();
const report: Record<string, unknown> = {};
try {
  const page = await browser.newPage({ viewport: { width: 64, height: 48 }, deviceScaleFactor: 1 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  const NIGHT = 't=2026-06-14T00:00:00Z&rate=0&terrain=0&labels=0&az=0&el=45&fov=60';
  const PLACE = `lat=45&lon=0&h=0&aod=${CLEAR_SKY.aerosolDepth}`;
  await page.goto(`${url}?${NIGHT}&${PLACE}&presentation=native`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
    timeout: 180_000,
  });
  assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
  const show = (query: string) => page.evaluate((q) => (window as unknown as App).stellune.show(q), query);

  // ---- transfer
  const transfer = { name: 'transfer' } as const;
  const places = {
    'sea level': PLACE,
    hazy: PLACE.replace(/aod=.*/, 'aod=0.5'),
    mountain: PLACE.replace('h=0', 'h=4200'),
  };
  const own = shard([...EDGES, transfer]);
  for (const [place, there] of Object.entries(own.includes(transfer) ? places : {})) {
    await show(`${NIGHT}&${there}`);
    const zones = await page.evaluate(
      async ({ code, faint }) => {
        holdFrames(true);
        const { renderer: r } = (window as unknown as App).stellune;
        const { device, scene, atmosphere, skyMap } = r;
        const COLUMNS = 2048,
          ROWS = 258,
          size = COLUMNS * ROWS * 48;
        const B = GPUBufferUsage,
          C = GPUShaderStage.COMPUTE;
        const output = device.createBuffer({ size, usage: B.STORAGE | B.COPY_SRC });
        const staging = device.createBuffer({ size, usage: B.COPY_DST | B.MAP_READ });
        const inputs = device.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: C, buffer: { type: 'uniform' } },
            { binding: 11, visibility: C, buffer: { type: 'read-only-storage' } },
            { binding: 14, visibility: C, texture: { sampleType: 'float' } },
          ],
        });
        const out = device.createBindGroupLayout({
          entries: [{ binding: 0, visibility: C, buffer: { type: 'storage' } }],
        });
        const pipeline = await device.createComputePipelineAsync({
          layout: device.createPipelineLayout({ bindGroupLayouts: [skyMap.p.atmoLayout, inputs, out] }),
          compute: { module: device.createShaderModule({ code }), entryPoint: 'probe' },
        });
        const encoder = device.createCommandEncoder(),
          pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, atmosphere.group);
        pass.setBindGroup(
          1,
          device.createBindGroup({
            layout: inputs,
            entries: [
              { binding: 0, resource: { buffer: scene.uniform } },
              { binding: 11, resource: { buffer: scene.diffuse.fields } },
              { binding: 14, resource: (scene as unknown as { transfer: GPUTexture }).transfer.createView() },
            ],
          }),
        );
        pass.setBindGroup(
          2,
          device.createBindGroup({ layout: out, entries: [{ binding: 0, resource: { buffer: output } }] }),
        );
        pass.dispatchWorkgroups(COLUMNS / 64, ROWS);
        pass.end();
        encoder.copyBufferToBuffer(output, 0, staging, 0, size);
        device.queue.submit([encoder.finish()]);
        await staging.mapAsync(GPUMapMode.READ);
        const data = new Float32Array(staging.getMappedRange());
        const low = Math.sqrt(Math.max(0, -Math.max(atmosphere.state.groundSin, -0.09)));
        type Zone = {
          light: string;
          elevation: string;
          table: number[];
          bounded: number[];
          sampled: number[];
          at: number[];
          weakest: number;
        };
        const zones: Record<string, Zone> = {};
        let finite = true;
        for (let y = 0; y < ROWS; y++)
          for (let x = 0; x < COLUMNS; x++) {
            const s = -low + ((1 + low) * (x + 0.5)) / COLUMNS,
              degrees = (Math.asin(s * Math.abs(s)) * 180) / Math.PI;
            const elevation =
              degrees < 0
                ? 'below 0°'
                : degrees < 1
                  ? '0–1°'
                  : degrees < 5
                    ? '1–5°'
                    : degrees < 20
                      ? '5–20°'
                      : '20–90°';
            const light =
              y === 256 ? 'zodiacal' : y === 257 ? 'field' : y < 8 ? 'hottest' : y >= 248 ? 'coolest' : 'black body';
            const zone = (zones[light + elevation] ??= {
              light,
              elevation,
              table: [0, 0, 0, 0],
              bounded: [0, 0, 0, 0],
              sampled: [0, 0, 0, 0],
              at: [0, 0],
              weakest: Infinity,
            });
            const o = (y * COLUMNS + x) * 12;
            for (let c = 0; c < 4; c++) {
              const truth = data[o + 8 + c]!,
                off = Math.abs(data[o + c]! - truth);
              // The field's red line has no Z at all.
              const table = truth ? off / truth : off,
                sampled = truth ? Math.abs(data[o + 4 + c]! / truth - 1) : 0;
              finite &&= Number.isFinite(table) && truth >= 0;
              zone.bounded[c] = Math.max(zone.bounded[c]!, off / Math.max(truth, faint));
              zone.weakest = Math.min(zone.weakest, truth);
              if (table > Math.max(...zone.table)) zone.at = [+degrees.toFixed(3), y];
              zone.table[c] = Math.max(zone.table[c]!, table);
              zone.sampled[c] = Math.max(zone.sampled[c]!, sampled);
            }
          }
        staging.destroy();
        output.destroy();
        holdFrames(false);
        return { finite, zones: Object.values(zones) };
      },
      { code: probe, faint: FAINT },
    );
    const percent = (v: number[]) => v.map((e) => (100 * e).toFixed(3)).join(' ');
    console.log(`\n${place}: worst relative error of X Y Z V, %`);
    console.table(
      zones.zones.map((z) => ({
        light: z.light,
        elevation: z.elevation,
        table: percent(z.table),
        bounded: percent(z.bounded),
        'bands through the sampler': percent(z.sampled),
        'at °, row': z.at.join(', '),
        weakest: z.weakest.toExponential(1),
      })),
    );
    report[place] = zones.zones;
    assert.ok(zones.finite);
    for (const z of zones.zones)
      assert.ok(
        Math.max(...z.bounded) < 2 * STEP,
        `${place}, ${z.light} at ${z.elevation}: the table is ${percent(z.bounded)} % off`,
      );
  }

  // ---- edges and resources
  const scenes = own.filter((c) => 't' in c);
  const query = (t: string) => `t=${t}&${PLACE}&rate=0&terrain=0&labels=0&milkyway=1&az=0&el=60&fov=10`;
  await show(query(scenes[0]!.t));
  // Targets of another size are new ones, without a lunar one.
  await page.setViewportSize({ width: 320, height: 240 });
  await page.waitForFunction(() => (window as unknown as App).stellune.renderer.targets!.width === 320);
  assert.ok(await page.evaluate(() => !(window as unknown as App).stellune.renderer.targets!.lunar));
  const table: object[] = [];
  for (const scene of scenes) {
    await page.evaluate((q) => {
      const s = (window as unknown as App).stellune,
        own = window as unknown as { render?: RenderState['render'] };
      if (own.render) s.renderer.render = own.render;
      return s.show(q);
    }, query(scene.t));
    const rows = await page.evaluate(
      async ({ source, fovs }) => {
        const { renderer: r, state, sky } = (window as unknown as App).stellune;
        const { project, unproject } = (await import(
          new URL('/src/render/projection.ts', location.href).href
        )) as typeof import('../src/render/projection.ts');
        const { angle, mulTransposeInto } = (await import(
          new URL('/src/astro/vec.ts', location.href).href
        )) as typeof import('../src/astro/vec.ts');
        // The application's own frames stay out of the sequence.
        const own = window as unknown as { render?: RenderState['render'] };
        const render = (own.render = r.render.bind(r));
        r.render = () => {};
        const { width, height } = r.targets!;
        const { device, scene, frame, atmosphere } = r;
        const made: string[] = [];
        const methods = ['createTexture', 'createBuffer', 'createBindGroup'] as const;
        for (const method of methods) {
          const create = device[method];
          Object.defineProperty(device, method, {
            configurable: true,
            value: (d: GPUObjectDescriptorBase) => {
              made.push(method + ' ' + (d.label ?? ''));
              return Reflect.apply(create, device, [d]);
            },
          });
        }
        const { shown } = scene as unknown as { shown: { valid: boolean } };
        /** Draws at once. What it gives is read back while the next is drawn. */
        const draw = async (view: View, probe?: 'all' | 'none') => {
          scene.probe = probe;
          made.length = 0;
          // Every variant of a view is drawn.
          shown.valid = false;
          render(sky, view, state.options, 0, 1);
          const all = [...made];
          const detail = scene.detailPixels / (width * height);
          const [colour, mask, adaptation] = await Promise.all([
            r.readScene(0, 0, width, height),
            r.readScene(0, 0, width, height, 'mask'),
            r.readAdaptation(),
          ]);
          return { detail, made: all, colour: colour.data.map((v) => v / adaptation[13]!), mask: mask.data };
        };
        type Drawn = Awaited<ReturnType<typeof draw>>;
        const differ = (a: Drawn, b: Drawn) => {
          let colour = 0,
            mask = 0;
          for (let i = 0; i < a.colour.length; i++) {
            colour = Math.max(
              colour,
              Math.abs(a.colour[i]! - b.colour[i]!) / Math.max(a.colour[i]!, b.colour[i]!, 1e-12),
            );
            mask = Math.max(mask, Math.abs(a.mask[i]! - b.mask[i]!) / Math.max(1, a.mask[i]!, b.mask[i]!));
          }
          return { colour, mask };
        };
        const cones = scene as unknown as Record<'fieldCones' | 'screenCones', { axis: Vec3; radius: number }[]>;
        const target = () => {
          if (source === 'sun') return { dir: frame.sunApparent, radius: frame.lighting.sun.angularRadius };
          if (source === 'moon') return { dir: frame.moonApparent, radius: frame.moonRadius };
          const cone = cones[source === 'field' ? 'fieldCones' : 'screenCones'][0]!;
          const dir = mulTransposeInto([0, 0, 1], frame.lighting.enuToGalactic, cone.axis);
          return { dir: atmosphere.apparentInto(dir, true, [0, 0, 1]), radius: cone.radius };
        };
        const border: [number, number][] = [];
        for (let i = 0; i <= 240; i++)
          border.push(
            [(i / 240) * width, 0],
            [(i / 240) * width, height],
            [0, (i / 240) * height],
            [width, (i / 240) * height],
          );
        const rows: {
          fov: number;
          edge: string;
          pixels: number;
          detail: number;
          pop: ReturnType<typeof differ>;
          lost: ReturnType<typeof differ>;
          made: Record<'auto' | 'all' | 'none', string[]>;
        }[] = [];
        let last = Promise.resolve();
        for (const degrees of fovs) {
          const fov = (degrees * Math.PI) / 180;
          render(sky, { ...state.view, fov }, state.options, 0, 1);
          const { dir, radius } = target();
          const centre: View = { azimuth: Math.atan2(dir[0], dir[1]), elevation: Math.asin(dir[2]), fov };
          for (const [edge, x, y] of [
            ['centre', 0, 0],
            ['left', 1, 0],
            ['right', -1, 0],
            ['top', 0, -1],
            ['bottom', 0, 1],
            ['corner', 1, -1],
          ] as const) {
            const at = (a: number): View => ({
              fov,
              azimuth: centre.azimuth + (x * a) / Math.cos(centre.elevation),
              elevation: Math.max(-1.5, Math.min(1.5, centre.elevation + y * a)),
            });
            // Pixels between the limb and the image, negative once they overlap.
            const gap = (view: View) => {
              let near = Infinity,
                pixel = 1;
              for (const [px, py] of border) {
                const p = unproject(px, py, view, width, height),
                  d = angle(p, dir);
                if (d < near) {
                  near = d;
                  pixel = angle(p, unproject(px + (px ? -1 : 1), py, view, width, height));
                }
              }
              const p = project(dir, view, width, height);
              const inside = p && p[0] > 0 && p[0] < width && p[1] > 0 && p[1] < height;
              return ((inside ? -near : near) - radius) / pixel;
            };
            for (const pixels of edge === 'centre' ? [NaN] : [1, 0, -1, -8]) {
              let view = centre;
              if (edge !== 'centre') {
                let lo = 0,
                  hi = Math.min(fov * 1.5 + radius, 1.4);
                if (gap(at(hi)) < pixels) continue;
                for (let i = 0; i < 40; i++) {
                  const m = (lo + hi) / 2;
                  if (gap(at(m)) < pixels) lo = m;
                  else hi = m;
                }
                view = at(hi);
                if (Math.abs(gap(view) - pixels) > 0.2) continue; // the zenith or the nadir stops the view
              }
              const drawn = Promise.all([draw(view), draw(view, 'all'), draw(view, 'none')]);
              await last;
              last = drawn.then(([auto, all, none]) => {
                rows.push({
                  fov: degrees,
                  edge,
                  pixels,
                  detail: auto.detail,
                  pop: differ(auto, all),
                  lost: differ(none, all),
                  made: { auto: auto.made, all: all.made, none: none.made },
                });
              });
            }
          }
        }
        await last;
        // Out of view, and back: nothing is made on the way.
        const away: View = { azimuth: 0, elevation: 1.5, fov: 0.01 };
        const switches = [];
        for (let i = 0; i < 3; i++)
          for (const probe of ['none', 'all'] as const) switches.push(...(await draw(away, probe)).made);
        scene.probe = undefined;
        for (const method of methods) Reflect.deleteProperty(device, method);
        return { rows, switches, lunar: !!r.targets!.lunar };
      },
      { source: scene.source, fovs: [...scene.fovs] },
    );
    table.push(
      ...rows.rows.map((r) => ({
        source: scene.name,
        fov: r.fov,
        edge: r.edge,
        'gap, px': r.pixels,
        'detail, %': +(100 * r.detail).toFixed(1),
        'pop, %': +(100 * r.pop.colour).toFixed(3),
        'pop of mask': +r.pop.mask.toFixed(5),
        'lost without, %': +(100 * r.lost.colour).toFixed(3),
      })),
    );
    report[scene.name] = rows;
    const made = rows.rows.flatMap((r) => [...r.made.auto, ...r.made.all, ...r.made.none]).concat(rows.switches);
    console.log(scene.name, 'made', made);
    report[scene.name + ' made'] = made;
  }
  console.table(table);
  mkdirSync(root + 'checks/out', { recursive: true });
  writeFileSync(root + 'checks/out/detail.json', JSON.stringify(report, null, 1));
  type Drawn = {
    rows: {
      fov: number;
      edge: string;
      pixels: number;
      pop: { colour: number; mask: number };
      lost: { colour: number; mask: number };
      made: Record<'auto' | 'all' | 'none', string[]>;
    }[];
    switches: string[];
  };
  const failures: string[] = [];
  let lunar = 0,
    meters = 0;
  for (const scene of scenes) {
    const { rows, switches } = report[scene.name] as Drawn;
    for (const fov of scene.fovs)
      assert.ok(rows.filter((r) => r.fov === fov).length >= 9, `${scene.name} at ${fov}°: too few positions`);
    for (const r of rows) {
      const where = `${scene.name}, ${r.fov}°, ${r.edge}, ${r.pixels} px`;
      if (r.pop.colour > 2 * STEP || r.pop.mask > STEP)
        failures.push(`${where}: the frame is ${r.pop.colour} (mask ${r.pop.mask}) from the one that draws everything`);
      // A source that is left out must be missed by well over the tolerance above, or the comparison says nothing.
      // The nebula is the faintest: 0.9 % of the sky in a view of 110°.
      if (r.edge === 'centre' && Math.max(r.lost.colour, r.lost.mask) < 4 * STEP)
        failures.push(`${where}: nothing is lost without the source`);
      if (['sun', 'moon'].includes(scene.source) && r.pixels === -8 && Math.max(r.lost.colour, r.lost.mask) < 0.01)
        failures.push(`${where}: no limb inside the view`);
      if (r.made.none.length) failures.push(`${where}: a view without detail made ${r.made.none}`);
      for (const m of [...r.made.auto, ...r.made.all])
        if (m === 'createTexture lunar XYZ') lunar++;
        else if (m === 'createBindGroup meter') meters++;
        else if (m !== 'createBindGroup display') failures.push(`${where} made ${m}`);
    }
    if (switches.length) failures.push(`${scene.name}: switching made ${switches}`);
  }
  // The meter reads the new target too: its two runs are bound anew with it, and never again.
  if (meters !== 2 * lunar) failures.push(`The meter was bound ${meters} times for ${lunar} lunar targets`);
  if (lunar !== 1) failures.push(`The lunar target was made ${lunar} times`);
  assert.deepEqual(failures, []);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
