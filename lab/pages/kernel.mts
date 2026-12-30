// What a quarter of a slice costs with the program of the app and with others that are to give the same light, in turn on
// one GPU, and how far their light is from it.
//   node --experimental-strip-types lab/pages/kernel.mts
import { readFileSync } from 'node:fs';
import { launchChrome, openSky, root, startServer } from '../../checks/browser.mts';
import type { RenderState } from '../../src/render/frame.ts';
import { SHARED } from './kernel.wgsl.ts';

type App = { stellune: { renderer: RenderState } };
const base = ['common', 'atmosphere', 'skytable'].map((n) => readFileSync(root + 'src/render/shaders/' + n + '.wgsl', 'utf8')).join('\n');
const programs = [
  { name: 'now', code: base, entry: 'fillSlice', extra: 0 },
  { name: 'shared', code: base + SHARED(false), entry: 'fillShared', extra: 1 },
  { name: 'shared, heights', code: base + SHARED(true), entry: 'fillShared', extra: 2 },
];
const HEIGHTS = [60, 2, -6, -14];
const { server, url } = await startServer(5261),
  browser = await launchChrome();
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 200 }, deviceScaleFactor: 1 });
  page.on('console', (m) => m.type() === 'error' && console.log('page:', m.text()));
  await openSky(page, `${url}?t=2026-06-21T12:00:00Z&rate=0&lat=45&lon=0&h=0&az=270&el=20&fov=60&terrain=0&milkyway=0&labels=0`);
  const out = await page.evaluate(
    async ({ programs, HEIGHTS }) => {
      holdFrames(true);
      const { renderer: r } = (window as unknown as App).stellune,
        { device } = r,
        B = GPUBufferUsage,
        air = (r.atmosphere as unknown as { current: { coefficients: Record<string, ArrayLike<number>>; state: object } }).current,
        { sight } = r.atmosphere.sights(true),
        { SUNLIT } = (await import('/src/physics/relight.ts' as string)) as typeof import('../../src/physics/relight.ts');
      const ROWS = 256, STEPS = 64, COLUMNS = 33, TEXELS = ROWS * COLUMNS;
      // The share of each step and layer, and what is left at the end.
      const begun = performance.now(),
        taken = new Float32Array(ROWS * (STEPS + 1) * 16),
        { rayleigh, aerosol, ozone } = air.coefficients as { rayleigh: ArrayLike<number>; aerosol: ArrayLike<number>; ozone: ArrayLike<number> };
      for (let b = 0; b < 16; b++)
        for (let row = 0; row < ROWS; row++) {
          let left = 1;
          for (let i = 0; i < STEPS; i++) {
            const at = (row * (STEPS + 1) + i) * 8,
              depth = rayleigh[b]! * sight[at + 4]! + aerosol[b]! * sight[at + 5]! + ozone[b]! * sight[at + 6]!,
              lost = -Math.expm1(-depth);
            taken[(row * (STEPS + 1) + i) * 16 + b] = left * (depth > 0 ? lost / depth : 1);
            left *= 1 - lost;
          }
          taken[(row * (STEPS + 1) + STEPS) * 16 + b] = left;
        }
      const listMs = performance.now() - begun;
      // The radii as the shaders hold them.
      const uniform = (r.atmosphere as unknown as { writer: { data?: ArrayBuffer; buffer?: ArrayBuffer } }).writer;
      void uniform;
      const { placeColumn } = (await import('/src/physics/place.ts' as string)) as typeof import('../../src/physics/place.ts');
      const state = (window as unknown as { stellune: { state: { place: { site: never; eyeHeight: number; atmosphere: never } } } }).stellune.state;
      const { atmosphereProfile } = (await import('/src/physics/atmosphere.ts' as string)) as typeof import('../../src/physics/atmosphere.ts');
      const bottom = Math.fround(placeColumn(state.place.site, state.place.eyeHeight).earthRadiusKm),
        top = Math.fround(placeColumn(state.place.site, state.place.eyeHeight).earthRadiusKm + atmosphereProfile(state.place.atmosphere).topKm),
        toHorizon = Math.sqrt((top - bottom) * (top + bottom)),
        heights = new Float32Array(ROWS * STEPS * 4);
      for (let row = 0; row < ROWS; row++)
        for (let i = 0; i < STEPS; i++) {
          const at = (row * (STEPS + 1) + i) * 8, h = sight[at]!,
            rho = Math.sqrt(Math.max(0, h * (2 * bottom + h)));
          heights.set([rho, (rho / toHorizon) * 127, 0.5 / 32 + (Math.acos(Math.max(-1, Math.min(1, sight[at + 1]!))) / Math.PI) * (1 - 1 / 32),
            Math.sqrt(Math.min(1, Math.max(0, h / (top - bottom))))], 4 * (row * STEPS + i));
        }
      const filled = (data: Float32Array<ArrayBuffer>, usage = B.STORAGE) => {
        const buffer = device.createBuffer({ size: data.byteLength, usage: usage | B.COPY_DST });
        device.queue.writeBuffer(buffer, 0, data);
        return buffer;
      };
      const parts = new ArrayBuffer(16 * 32), words = new Uint32Array(parts), numbers = new Float32Array(parts);
      HEIGHTS.forEach((height, k) => {
        for (let q = 0; q < 4; q++) {
          const at = 8 * (4 * k + q);
          words[at] = k * TEXELS + q * 64 * COLUMNS;
          words[at + 1] = q * 64;
          numbers[at + 2] = Math.sin((height * Math.PI) / 180);
          numbers[at + 3] = Math.cos((height * Math.PI) / 180);
          numbers[at + 4] = 10 ** (0.42 * Math.max(0, -3 - height)) / 8;
        }
      });
      const size = HEIGHTS.length * TEXELS * 16,
        slices = device.createBuffer({ size, usage: B.STORAGE | B.COPY_SRC }),
        staging = device.createBuffer({ size, usage: B.COPY_DST | B.MAP_READ });
      const p = r.skyMap.p as unknown as { atmoLayout: GPUBindGroupLayout; sliceLayout: GPUBindGroupLayout };
      const bound = (layout: GPUBindGroupLayout, buffers: GPUBuffer[]) =>
        device.createBindGroup({ layout, entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })) });
      const sunlit = filled(Float32Array.from({ length: 64 }, (_, i) => SUNLIT[i % 4]![i >> 2]!), B.UNIFORM),
        group = bound(p.sliceLayout, [filled(sight), filled(numbers), slices, sunlit]);
      const lists = [filled(taken), filled(heights)];
      const made = [];
      for (const { name, code, entry, extra } of programs) {
        const own = device.createBindGroupLayout({
          entries: lists.slice(0, extra).map((_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } })),
        });
        const start = performance.now(),
          pipeline = await device.createComputePipelineAsync({
            layout: device.createPipelineLayout({ bindGroupLayouts: [p.atmoLayout, p.sliceLayout, ...(extra ? [own] : [])] }),
            compute: { module: device.createShaderModule({ code }), entryPoint: entry },
          });
        made.push({ name, pipeline, more: extra ? bound(own, lists.slice(0, extra)) : undefined, compiled: performance.now() - start, ms: HEIGHTS.map(() => [] as number[]), light: [] as number[] });
      }
      const run = async (m: (typeof made)[number], k: number) => {
        const one = new ArrayBuffer(4 * 32);
        new Uint8Array(one).set(new Uint8Array(parts, k * 128, 128));
        const mine = filled(new Float32Array(one)),
          g = bound(p.sliceLayout, [sightBuffer, mine, slices, sunlit]);
        const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
        pass.setPipeline(m.pipeline);
        pass.setBindGroup(0, r.atmosphere.group);
        pass.setBindGroup(1, g);
        if (m.more) pass.setBindGroup(2, m.more);
        pass.dispatchWorkgroups(33, 4);
        pass.end();
        await device.queue.onSubmittedWorkDone();
        const start = performance.now();
        device.queue.submit([encoder.finish()]);
        await device.queue.onSubmittedWorkDone();
        const ms = performance.now() - start;
        mine.destroy();
        return ms;
      };
      const sightBuffer = filled(sight);
      void group;
      for (let round = 0; round < 7; round++)
        for (const m of made)
          for (let k = 0; k < HEIGHTS.length; k++) {
            const ms = await run(m, k);
            if (round) m.ms[k]!.push(ms / 4);
          }
      const half = (h: number) => {
        const e = (h >> 10) & 31, f = h & 1023;
        return (h & 32768 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + f / 1024) : (2 ** -14 * f) / 1024);
      };
      const lights: Uint16Array[] = [];
      for (const m of made) {
        for (let k = 0; k < HEIGHTS.length; k++) await run(m, k);
        const encoder = device.createCommandEncoder();
        encoder.copyBufferToBuffer(slices, 0, staging, 0, size);
        device.queue.submit([encoder.finish()]);
        await staging.mapAsync(GPUMapMode.READ);
        lights.push(new Uint16Array(staging.getMappedRange().slice(0)));
        staging.unmap();
      }
      const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;
      return {
        listMs,
        rows: made.map((m, i) => ({
          name: m.name,
          compiled: m.compiled,
          ms: m.ms.map(median),
          off: HEIGHTS.map((_, k) => {
            let same = 0, bits = 0, worst = 0;
            const per = TEXELS * 8;
            for (let n = k * per; n < (k + 1) * per; n++) {
              const a = lights[0]![n]!, b = lights[i]![n]!;
              if (a === b) same++;
              else {
                bits = Math.max(bits, Math.abs(a - b));
                worst = Math.max(worst, Math.abs(half(a) - half(b)) / Math.max(Math.abs(half(a)), 1e-3));
              }
            }
            return { same: same / per, bits, worst };
          }),
        })),
      };
    },
    { programs, HEIGHTS },
  );
  console.log(`the list of shares: ${out.listMs.toFixed(1)} ms on the main thread`);
  console.log(`ms a quarter with the source at ${HEIGHTS.join('°, ')}°; halves equal, the most last bits off, the worst share`);
  for (const r of out.rows)
    console.log(
      r.name.padEnd(18), r.ms.map((v) => v.toFixed(2)).join('  '), `compiled ${r.compiled.toFixed(0)} ms |`,
      r.off.map((o) => `${(100 * o.same).toFixed(2)} % ${o.bits} ${o.worst.toExponential(1)}`).join(' | '),
    );
} finally {
  await browser.close();
  await server.close();
}
