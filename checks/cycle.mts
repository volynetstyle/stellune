// The colour of dusk, night and dawn, from the light to the display. A moonless dusk from Kyiv on 2026-09-11, the
// night and the next dawn, and a night of full Moon. In each scene it reads the zenith, the sky 3° above the horizon
// toward the Sun and away from it, the Moon (when up) and Arcturus:
//   the light: absolute XYZ in cd/m², V′, xy and luminance, from the sky map, the scene, the lunar mask and the points;
//   the display: XYZ of the presented pixels (sRGB decoded, display white Y = 1), xy, luminance and chroma (Δu′v′ from
//   D65) and the chroma kept (Δu′v′ from the display mapping's scotopic white).
// It checks the physical sky pass against a baseline of the same build on the same GPU (sky.radiance.stability) and the
// observer's invariants (eye.colour). `--record` writes the baseline from the current build; record before a change to
// the eye or the display, then run without it.
//   node --experimental-strip-types checks/cycle.mts [--record]
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { tolerance } from '../spec/semantics.ts';
import { benign, launchChrome, root, startServer } from './browser.mts';

const out = `${root}checks/out`;
const BASELINE = `${out}/cycle-mesopic-baseline.json`;
const record = process.argv.includes('--record');
const legacy = process.argv.includes('--legacy-directions');
assert.ok(!legacy || !record, 'A diagnostic shader cannot replace a reference');
mkdirSync(out, { recursive: true });

// Sun elevations from Kyiv (50.45° N): the times of a sweep in 10-minute steps.
const SCENES = [
  { name: 'day', t: '2026-09-11T15:40:00Z' }, //            +5.7°
  { name: 'civil', t: '2026-09-11T16:30:00Z' }, //          −2.3°
  { name: 'civil-end', t: '2026-09-11T16:50:00Z' }, //      −5.4°
  { name: 'nautical', t: '2026-09-11T17:10:00Z' }, //       −8.4°
  { name: 'nautical-end', t: '2026-09-11T17:30:00Z' }, //   −11.5°
  { name: 'astronomical', t: '2026-09-11T17:50:00Z' }, //   −14.4°
  { name: 'night', t: '2026-09-11T19:00:00Z' }, //          −23.7°
  { name: 'dawn', t: '2026-09-12T02:30:00Z' }, //           −9.9°
  { name: 'fullmoon', t: '2026-09-26T21:30:00Z' }, //       −40.9°, the Moon at 44°
];
const STAR = 'Arcturus';
const SKY_PROBES = ['zenith', 'toward', 'away'] as const;
type Probe = (typeof SKY_PROBES)[number] | 'moon' | 'star';
const PATCH = 12; // sky and Moon patches, device pixels
const STAR_PATCH = 9;
// Exercise the observer's mesopic transform explicitly. Its public default is off.
const BASE = 'rate=0&terrain=0&labels=0&glare=1&mesopic=1';
// Hemisphere metering for every probe: eyepiece metering starts below 15°.
const FOV = { sky: 20, moon: 16, star: 20 };

// ---------------------------------------------------------------- colour
const uv = (x: number, y: number) => {
  const d = -2 * x + 12 * y + 3;
  return [(4 * x) / d, (9 * y) / d] as const;
};
const xyOf = (X: number, Y: number, Z: number) => {
  const s = X + Y + Z;
  return s > 0 ? ([X / s, Y / s] as const) : ([NaN, NaN] as const);
};
const D65_UV = uv(0.31271, 0.32902);
const A_UV = uv(0.44757, 0.40745);
const WARM = (() => {
  const d = [A_UV[0] - D65_UV[0], A_UV[1] - D65_UV[1]];
  const n = Math.hypot(d[0]!, d[1]!);
  return [d[0]! / n, d[1]! / n];
})();
const decode = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const rgbToXyz = (r: number, g: number, b: number) =>
  [
    0.4124564 * r + 0.3575761 * g + 0.1804375 * b,
    0.2126729 * r + 0.7151522 * g + 0.072175 * b,
    0.0193339 * r + 0.119192 * g + 0.9503041 * b,
  ] as const;
const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s[s.length >> 1]!;
};

interface Colour {
  X: number;
  Y: number;
  Z: number;
  x: number;
  y: number;
}
const colour = (X: number, Y: number, Z: number): Colour => {
  const [x, y] = xyOf(X, Y, Z);
  return { X, Y, Z, x, y };
};
/** Chroma of a displayed colour from D65 and from the scotopic white, and its component along the warm axis. */
function chroma(c: Colour, white: readonly [number, number]) {
  const p = uv(c.x, c.y),
    w = uv(white[0], white[1]);
  return {
    chroma: Math.hypot(p[0] - D65_UV[0], p[1] - D65_UV[1]),
    kept: Math.hypot(p[0] - w[0], p[1] - w[1]),
    warm: (p[0] - w[0]) * WARM[0]! + (p[1] - w[1]) * WARM[1]!,
  };
}

// ---------------------------------------------------------------- measuring
interface Reading {
  adaptation: number[];
  sunEl: number;
  moonEl: number;
  sunAz: number;
  viewEl: number;
  white: [number, number];
  scene: number[];
  mask: number[];
  points: number[];
  column?: number[];
  width: number;
  height: number;
}
interface Measured {
  physical: Colour & { V: number };
  display: Colour & ReturnType<typeof chroma>;
  codes: [number, number, number];
  raw: { scene: number[]; column?: number[] };
}
interface Baseline {
  adapter: string;
  scenes: Record<
    string,
    Partial<Record<Probe, { scene: number[]; column?: number[]; codes: [number, number, number] }>>
  >;
}

const { server, url } = await startServer(5186);
const browser = await launchChrome();
const errors: string[] = [];
const results: Record<
  string,
  { sunEl: number; moonEl: number; m: number; photopic: number; probes: Partial<Record<Probe, Measured>> }
> = {};
let adapter: string;
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
  // Isolate the pre-aberration Galactic sampling convention of a223d6e. No production file is modified.
  let substituted = false;
  if (legacy) {
    const shader = readFileSync(root + 'src/render/shaders/scene.wgsl', 'utf8');
    const current = 'normalize(frame.enuToGalactic * dir - frame.galacticBeta)';
    assert.equal(shader.split(current).length, 2);
    const previous = shader.replace(current, 'frame.enuToGalactic * dir');
    await page.route('**/shaders/scene.wgsl?*', (route) => {
      substituted = true;
      return route.fulfill({
        contentType: 'application/javascript',
        body: 'export default ' + JSON.stringify(previous),
      });
    });
    console.log('Diagnostic only: legacy Galactic directions');
  }
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  await page.goto(`${url}?t=${SCENES[0]!.t}&${BASE}`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
    timeout: 300_000,
  });
  assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
  if (legacy) assert.ok(substituted);
  // Only the sky canvas: no panel, hint or labels over the probes.
  await page.addStyleTag({ content: '* { visibility: hidden !important } #sky { visibility: visible !important }' });
  adapter = await page.evaluate(async () => {
    const info = (await navigator.gpu.requestAdapter())?.info;
    return info
      ? [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' / ')
      : 'unknown';
  });

  const read = (query: string, patch: number, column?: number) =>
    page.evaluate(
      async ({ query, patch, column }) => {
        type R = {
          readAdaptation(): Promise<Float32Array>;
          readColumn(u: number): Promise<Float32Array>;
          readScene(x: number, y: number, w: number, h: number, t?: string): Promise<{ data: Float32Array }>;
        };
        const s = (
          window as unknown as {
            stellune: {
              renderer: R;
              show(q: string): Promise<void>;
              sky: { sun: { direction: number[] }; moon: { direction: number[] } };
              state: { view: { elevation: number }; options: { observer?: { scotopicWhite: [number, number] } } };
            };
          }
        ).stellune;
        holdFrames(false);
        await s.show(query);
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
        // The frame on screen is the one that is read, here and in the screenshot after it.
        holdFrames(true);
        const canvas = document.getElementById('sky') as HTMLCanvasElement;
        const x = Math.floor(canvas.width / 2 - patch / 2),
          y = Math.floor(canvas.height / 2 - patch / 2);
        const r = s.renderer;
        const [a, scene, mask, points, sky] = await Promise.all([
          r.readAdaptation(),
          r.readScene(x, y, patch, patch, 'scene'),
          r.readScene(x, y, patch, patch, 'mask'),
          r.readScene(x, y, patch, patch, 'points'),
          column === undefined ? undefined : r.readColumn(column),
        ]);
        const sun = s.sky.sun.direction,
          moon = s.sky.moon.direction;
        return {
          adaptation: Array.from(a),
          sunEl: (Math.asin(sun[2]!) * 180) / Math.PI,
          moonEl: (Math.asin(moon[2]!) * 180) / Math.PI,
          sunAz: (Math.atan2(sun[0]!, sun[1]!) * 180) / Math.PI,
          viewEl: (s.state.view.elevation * 180) / Math.PI,
          white: s.state.options.observer?.scotopicWhite ?? [0.285, 0.3],
          scene: Array.from(scene.data),
          mask: Array.from(mask.data),
          points: Array.from(points.data),
          column: sky && Array.from(sky),
          width: canvas.width,
          height: canvas.height,
        };
      },
      { query, patch, column },
    ) as Promise<Reading>;

  const screen = async (r: Reading, patch: number) => {
    const x = Math.floor(r.width / 2 - patch / 2),
      y = Math.floor(r.height / 2 - patch / 2);
    const { data } = await sharp(await page.screenshot({ clip: { x, y, width: patch, height: patch } }))
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const px: [number, number, number][] = [];
    for (let i = 0; i < patch * patch; i++) px.push([data[3 * i]!, data[3 * i + 1]!, data[3 * i + 2]!]);
    return px;
  };

  for (const scene of SCENES) {
    const probes: Partial<Record<Probe, Measured>> = {};
    let first: Reading | undefined;
    const views: [Probe, string, number | undefined][] = [['zenith', 'az=0&el=90', 0]];
    for (const [probe, view, column] of views) {
      const r = await read(`t=${scene.t}&${BASE}&${view}&fov=${FOV.sky}`, PATCH, column);
      first = r;
      probes[probe] = skyProbe(r, await screen(r, PATCH));
    }
    const az = first!.sunAz;
    for (const [probe, a] of [
      ['toward', az],
      ['away', az + 180],
    ] as const) {
      const u = (((a % 360) + 360) % 360) / 360;
      const r = await read(`t=${scene.t}&${BASE}&az=${a}&el=3&fov=${FOV.sky}`, PATCH, u);
      probes[probe] = skyProbe(r, await screen(r, PATCH));
    }
    if (first!.moonEl > 5) {
      const r = await read(`t=${scene.t}&${BASE}&look=moon&fov=${FOV.moon}`, 6);
      probes.moon = moonProbe(r, await screen(r, 6));
    }
    const star = await read(`t=${scene.t}&${BASE}&look=${STAR}&fov=${FOV.star}`, STAR_PATCH);
    if (star.viewEl > 8) {
      const px = await screen(star, STAR_PATCH);
      const probe = starProbe(star, px);
      // Drawn (not lost in daylight) and standing 20 code values above its background on the display: fainter, the
      // background's dither decides its colour.
      const edge = px.filter((_, i) => i % STAR_PATCH === 0 || i < STAR_PATCH).map((p) => p[1]);
      const rise = Math.max(...px.map((p) => p[1])) - median(edge);
      if (probe.physical.Y > 0 && probe.display.Y > 0 && rise >= 20) probes.star = probe;
    }
    const a = first!.adaptation;
    results[scene.name] = { sunEl: first!.sunEl, moonEl: first!.moonEl, m: a[3]!, photopic: a[1]!, probes };
    report(scene.name, results[scene.name]!);
  }
} finally {
  await browser.close();
  await server.close();
}
assert.deepEqual(errors, []);

function skyProbe(r: Reading, px: [number, number, number][]): Measured {
  // Medians reject a star in the patch; the scene holds no points.
  const n = r.scene.length / 4,
    e = r.adaptation[13]!;
  const ch = (k: number) => median(Array.from({ length: n }, (_, i) => r.scene[4 * i + k]!)) / e;
  return measured(r, colour(ch(0), ch(1), ch(2)), ch(3), px, false);
}
function moonProbe(r: Reading, px: [number, number, number][]): Measured {
  const n = r.mask.length / 4;
  const mean = (k: number) => Array.from({ length: n }, (_, i) => r.mask[4 * i + k]!).reduce((s, v) => s + v, 0) / n;
  return measured(r, colour(mean(1), mean(2), mean(3)), NaN, px, false);
}
function starProbe(r: Reading, px: [number, number, number][]): Measured {
  // The brightest drawn pixel: the stimulus the observer model sees for the star.
  const n = r.points.length / 4,
    e = r.adaptation[0]!;
  let best = 0;
  for (let i = 1; i < n; i++) if (r.points[4 * i + 1]! > r.points[4 * best + 1]!) best = i;
  const p = (k: number) => r.points[4 * best + k]! / e;
  return measured(r, colour(p(0), p(1), p(2)), p(3), px, true);
}
function measured(r: Reading, physical: Colour, V: number, px: [number, number, number][], point: boolean): Measured {
  const lin = px.map(([a, b, c]) => [decode(a), decode(b), decode(c)] as const);
  const codes = [0, 1, 2].map((k) => px.reduce((s, p) => s + p[k]!, 0) / px.length) as [number, number, number];
  let rgb: number[];
  if (point) {
    // The star's own light on the display: the patch minus its border's median background, over the pixels that no
    // channel clips. A clipped core is desaturated by the gamut mapping, which would read as chroma of its own.
    const size = Math.sqrt(px.length);
    const border = lin.filter((_, i) => i % size === 0 || i % size === size - 1 || i < size || i >= px.length - size);
    const bg = [0, 1, 2].map((k) => median(border.map((p) => p[k]!)));
    const open = lin.filter((_, i) => Math.max(...px[i]!) < 250);
    rgb = [0, 1, 2].map((k) => open.reduce((s, p) => s + p[k]! - bg[k]!, 0));
  } else {
    // The mean of the darker 90 %: a star in the patch is left out, and the mean resolves the dithered codes finer
    // than a median, which moves by whole code values.
    const lum = (p: readonly number[]) => 0.2126729 * p[0]! + 0.7151522 * p[1]! + 0.072175 * p[2]!;
    const kept = [...lin].sort((p, q) => lum(p) - lum(q)).slice(0, Math.ceil(0.9 * lin.length));
    rgb = [0, 1, 2].map((k) => kept.reduce((s, p) => s + p[k]!, 0) / kept.length);
  }
  const xyz = rgbToXyz(rgb[0]!, rgb[1]!, rgb[2]!);
  const shown = colour(xyz[0], xyz[1], xyz[2]);
  return {
    physical: { ...physical, V },
    display: { ...shown, ...chroma(shown, r.white) },
    codes,
    // Compare in the original baseline's units (eye exposure). The half-float storage
    // scale may be smaller by an exact power of two to preserve the solar disc.
    raw: { scene: r.scene.map((v) => v * (r.adaptation[0]! / r.adaptation[13]!)), column: r.column },
  };
}

function report(name: string, s: (typeof results)[string]) {
  const f = (v: number, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : '—');
  const e = (v: number) => (Number.isFinite(v) ? v.toExponential(2) : '—');
  console.log(
    `\n${name}: Sun ${s.sunEl.toFixed(1)}°, Moon ${s.moonEl.toFixed(1)}°, adapted ${e(s.photopic)} cd/m², m ${s.m.toFixed(3)}`,
  );
  console.log(
    '  probe     light: Y cd/m²   x      y     | display: Y       x      y     chroma  kept    warm   (star: brightest drawn pixel | Σ of unclipped pixels)',
  );
  for (const [probe, m] of Object.entries(s.probes) as [Probe, Measured][]) {
    const p = m.physical,
      d = m.display;
    console.log(
      `  ${probe.padEnd(8)}  ${e(p.Y).padStart(9)}  ${f(p.x)}  ${f(p.y)} | ${e(d.Y).padStart(9)}  ${f(d.x)}  ${f(d.y)}  ${f(d.chroma, 4)}  ${f(d.kept, 4)}  ${f(d.warm, 4)}`,
    );
  }
}

// ---------------------------------------------------------------- baseline and the physical sky pass
const baseline: Baseline = {
  adapter,
  scenes: Object.fromEntries(
    Object.entries(results).map(([name, s]) => [
      name,
      Object.fromEntries(
        (Object.entries(s.probes) as [Probe, Measured][]).map(([p, m]) => [
          p,
          { scene: m.raw.scene, column: m.raw.column, codes: m.codes },
        ]),
      ),
    ]),
  ),
};
// Keep a diagnostic copy for same-revision repeats without replacing the reference on a failed run.
const output = legacy ? 'cycle-legacy' : 'cycle';
if (process.argv.includes('--snapshot')) writeFileSync(`${out}/${output}-current.json`, JSON.stringify(baseline));
writeFileSync(
  `${out}/${output}.json`,
  JSON.stringify(
    {
      adapter,
      results: Object.fromEntries(
        Object.entries(results).map(([n, s]) => [
          n,
          {
            ...s,
            probes: Object.fromEntries(
              (Object.entries(s.probes) as [Probe, Measured][]).map(([p, m]) => [
                p,
                { physical: m.physical, display: m.display, codes: m.codes },
              ]),
            ),
          },
        ]),
      ),
    },
    null,
    1,
  ),
);
const failures: string[] = [];
const expect = (ok: boolean, what: string) => {
  if (!ok) failures.push(what);
};
const before: Baseline | undefined =
  !record && existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : undefined;
if (!before) {
  if (!record)
    console.log(
      `\nno baseline (${BASELINE}): the sky pass and photopic display are not compared; record one with --record`,
    );
} else if (before.adapter !== adapter)
  failures.push(`baseline recorded on ${before.adapter}, this GPU is ${adapter}: record again`);
else {
  const stability = tolerance('sky.radiance.stability');
  let worst = 0,
    texels = 0,
    exact = true;
  let location = '';
  const compare = (key: string, a: number[] | undefined, b: number[] | undefined) => {
    if (!a && !b && key.endsWith('column')) return;
    assert.ok(a && b && a.length > 0, key + ': missing probe');
    assert.equal(a.length, b.length);
    for (let i = 0; i < a.length; i++) {
      if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) throw Error(key + ': invalid sample at ' + i);
      texels++;
      if (a[i] === b[i]) continue;
      exact = false;
      const delta = b[i] === 0 ? Infinity : Math.abs(a[i]! - b[i]!) / Math.abs(b[i]!);
      if (delta > worst) {
        worst = delta;
        location = `${key} texel ${i >> 2} ${'XYZV'[i % 4]} (${b[i]} → ${a[i]})`;
      }
    }
  };
  for (const [name, s] of Object.entries(results)) {
    for (const probe of SKY_PROBES) {
      const now = s.probes[probe],
        then = before.scenes[name]?.[probe];
      compare(`${name} ${probe} column`, now?.raw.column, then?.column);
      compare(`${name} ${probe} scene`, now?.raw.scene, then?.scene);
    }
  }
  console.log(
    `\nsky pass against the baseline: ${texels / 4} texels, ${exact ? 'bit for bit' : `worst relative ${worst.toExponential(2)}`}`,
  );
  expect(worst <= stability, `sky pass moved by ${worst.toExponential(2)} > ${stability} at ${location}`);

  // Photopic adaptation displays as before.
  const photopic = tolerance('eye.colour', 'photopic');
  for (const [name, s] of Object.entries(results)) {
    if (s.m < 1) continue;
    for (const probe of SKY_PROBES) {
      const now = s.probes[probe]!.codes,
        then = before.scenes[name]![probe]!.codes;
      const d = Math.max(...now.map((c, k) => Math.abs(c - then[k]!)));
      expect(d <= photopic, `${name} ${probe}: photopic display moved by ${d.toFixed(3)} code values > ${photopic}`);
    }
  }
}

// ---------------------------------------------------------------- the observer
const contrast = tolerance('eye.colour');
const scotopic = tolerance('eye.colour', 'scotopic');
const kept = (name: string, probe: Probe) => results[name]?.probes[probe]?.display.kept ?? NaN;
for (const [name, s] of Object.entries(results)) {
  const dark = s.sunEl < -18 && s.moonEl < -1;
  if (dark) {
    for (const probe of SKY_PROBES) {
      expect(
        kept(name, probe) <= scotopic,
        `${name} ${probe}: a scotopic background keeps chroma ${kept(name, probe).toFixed(4)} > ${scotopic}`,
      );
    }
  }
  if (s.sunEl < -18 && s.probes.star) {
    const star = s.probes.star.display;
    expect(
      star.kept - kept(name, 'zenith') >= contrast,
      `${name}: ${STAR} keeps chroma ${star.kept.toFixed(4)}, the zenith ${kept(name, 'zenith').toFixed(4)}`,
    );
    expect(star.warm > 0, `${name}: ${STAR} is not warm (${star.warm.toFixed(4)})`);
  }
  if (s.probes.moon && s.sunEl < -18) {
    const sky = Math.max(kept(name, 'zenith'), kept(name, 'toward'), kept(name, 'away'));
    expect(
      s.probes.moon.display.kept - sky >= contrast,
      `${name}: the Moon keeps chroma ${s.probes.moon.display.kept.toFixed(4)}, the sky ${sky.toFixed(4)}`,
    );
  }
  if (s.sunEl < -8 && s.sunEl > -15 && s.moonEl < -1) {
    // The twilight glow toward the Sun keeps its warm colour after the zenith has lost its blue.
    expect(
      kept(name, 'toward') - kept(name, 'zenith') >= contrast,
      `${name}: the glow keeps ${kept(name, 'toward').toFixed(4)}, the zenith ${kept(name, 'zenith').toFixed(4)}`,
    );
    expect(results[name]!.probes.toward!.display.warm > 0, `${name}: the glow is not warm`);
  }
}
// Through the mesopic dusk the glow fades without a jump back: its kept chroma never rises by more than the contrast.
// Brighter, the tone curve and gamut mapping desaturate a bright glow, which is not the observer's doing.
const dusk = Object.entries(results)
  .filter(([n]) => n !== 'dawn' && n !== 'fullmoon')
  .filter(([, s]) => s.m < 0.9)
  .sort((a, b) => b[1].sunEl - a[1].sunEl);
for (let i = 1; i < dusk.length; i++) {
  const [a, b] = [dusk[i - 1]!, dusk[i]!];
  expect(
    kept(b[0], 'toward') <= kept(a[0], 'toward') + contrast,
    `dusk: the glow's chroma rises from ${a[0]} (${kept(a[0], 'toward').toFixed(4)}) to ${b[0]} (${kept(b[0], 'toward').toFixed(4)})`,
  );
}

if (failures.length) {
  console.error(`\n${failures.length} failed:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
if (record) {
  writeFileSync(BASELINE, JSON.stringify(baseline));
  console.log(`\nrecorded ${BASELINE} on ${adapter}`);
}
console.log('\nok: the cycle');
