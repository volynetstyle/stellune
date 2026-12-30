// How far apart the heights of the kept skies may be, and in what measure of light the cubic between them goes best: the
// light itself, its roots or its logarithm. Against skies made for a dense row of heights by the app's own program.
import { launchChrome, openSky, startServer } from '../../checks/browser.mts';
import type { RenderState } from '../../src/render/frame.ts';

type App = { stellune: { renderer: RenderState } };
const { server, url } = await startServer(5264),
  browser = await launchChrome();
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 200 }, deviceScaleFactor: 1 });
  await openSky(page, `${url}?t=2026-06-21T12:00:00Z&rate=0&lat=45&lon=0&h=0&az=270&el=20&fov=60&terrain=0&milkyway=0&labels=0`);
  const out = await page.evaluate(async () => {
    holdFrames(true);
    const { renderer: r } = (window as unknown as App).stellune,
      { device, atmosphere } = r,
      B = GPUBufferUsage,
      { sight, night } = atmosphere.sights(true);
    const { SUNLIT } = (await import('/src/physics/relight.ts' as string)) as typeof import('../../src/physics/relight.ts');
    const { rowElevation } = (await import('/src/physics/sight.ts' as string)) as typeof import('../../src/physics/sight.ts');
    const p = r.skyMap.p as unknown as { atmoLayout: GPUBindGroupLayout; sliceLayout: GPUBindGroupLayout; fillSlice: GPUComputePipeline };
    const range = (from: number, to: number, step: number) => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);
    const heights = [...range(-24, 6, 0.25), ...range(6.5, 20, 0.5), ...range(21, 90, 1)];
    const TEXELS = 33 * 256, RAD = Math.PI / 180;
    const scaleOf = (h: number) => 10 ** (0.42 * Math.max(0, -3 - h)) / 8;
    const buffer = (size: number, usage: number, data?: Float32Array<ArrayBuffer>) => {
      const b = device.createBuffer({ size, usage: usage | B.COPY_DST });
      if (data) device.queue.writeBuffer(b, 0, data);
      return b;
    };
    const sunlit = Float32Array.from({ length: 64 }, (_, i) => SUNLIT[i % 4]![i >> 2]!);
    const partsData = new ArrayBuffer(128), words = new Uint32Array(partsData), numbers = new Float32Array(partsData);
    const parts = buffer(128, B.STORAGE), slices = buffer(TEXELS * 16, B.STORAGE | B.COPY_SRC), staging = device.createBuffer({ size: TEXELS * 16, usage: B.COPY_DST | B.MAP_READ });
    const buffers = [buffer(sight.byteLength, B.STORAGE, sight), parts, slices, buffer(256, B.UNIFORM, sunlit)];
    const group = device.createBindGroup({ layout: p.sliceLayout, entries: buffers.map((b, binding) => ({ binding, resource: { buffer: b } })) });
    const half = (h: number) => {
      const e = (h >> 10) & 31, f = h & 1023;
      return (h & 32768 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + f / 1024) : (2 ** -14 * f) / 1024);
    };
    const texels: [number, number][] = [];
    for (let row = 1; row < 256; row += 5) for (let column = 0; column < 33; column += 4) texels.push([row, column]);
    const light: Float64Array[] = [];
    for (const h of heights) {
      for (let q = 0; q < 4; q++) {
        words[8 * q] = q * 64 * 33;
        words[8 * q + 1] = q * 64;
        numbers[8 * q + 2] = Math.sin(h * RAD);
        numbers[8 * q + 3] = Math.cos(h * RAD);
        numbers[8 * q + 4] = scaleOf(h);
      }
      device.queue.writeBuffer(parts, 0, partsData);
      const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
      pass.setPipeline(p.fillSlice);
      pass.setBindGroup(0, atmosphere.group);
      pass.setBindGroup(1, group);
      pass.dispatchWorkgroups(33, 4);
      pass.end();
      encoder.copyBufferToBuffer(slices, 0, staging, 0, TEXELS * 16);
      device.queue.submit([encoder.finish()]);
      await staging.mapAsync(GPUMapMode.READ);
      const raw = new Uint16Array(staging.getMappedRange());
      light.push(Float64Array.from(texels.flatMap(([row, column]) => Array.from({ length: 8 }, (_, k) => half(raw[8 * (row * 33 + column) + k]!) / scaleOf(h)))));
      staging.unmap();
    }
    const g = atmosphere.aerosolG;
    const phase = (c: number) => {
      const g2 = g * g, d = Math.max(1 + g2 - 2 * g * c, 1e-6);
      return ((3 / (8 * Math.PI)) * (1 - g2) * (1 + c * c)) / ((2 + g2) * d * Math.sqrt(d));
    };
    const root = (n: number) => ({ to: (v: number) => Math.max(v, 0) ** (1 / n), from: (v: number) => Math.max(v, 0) ** n });
    const log = (floor: number) => ({ to: (v: number) => Math.log2(Math.max(v, 0) + floor), from: (v: number) => Math.max(2 ** v - floor, 0) });
    // What stands in a slice, and back.
    const domains: Record<string, { to: (v: number, h: number) => number; from: (v: number) => number }> = {
      now: { to: (v) => v, from: (v) => v },
      '2nd root': root(2), '4th root': root(4), '8th root': root(8),
      'log, 1e-6': log(1e-6), 'log, 1e-5': log(1e-5),
    };
    const kept = Object.fromEntries(Object.entries(domains).map(([name, d]) => [name, light.map((l, i) => l.map((v) => d.to(v, heights[i]!)))]));
    const at = (h: number) => heights.findIndex((x) => Math.abs(x - h) < 1e-6);
    // Even steps through all heights: only those near the band matter to it.
    const spacings = [0.5, 1, 1.5, 2, 3, 4, 6, 8];
    const bands = [-24, -18, -14, -10, -6, -3, 0, 4, 10, 20, 90];
    const rows: string[] = [];
    for (const [name, d] of Object.entries(domains))
      for (const step of spacings) {
        const nodes: number[] = [];
        for (let h = -24; h <= 90; h += step) if (at(h) >= 0) nodes.push(at(h));
        const cells: string[] = [];
        for (let b = 0; b < bands.length - 1; b++) {
          let worst = 0, colour = 0, n = 0;
          const off: number[] = [];
          for (const [i, e] of heights.entries()) {
            if (e < bands[b]! || e >= bands[b + 1]! || nodes.includes(i)) continue;
            let k = 0;
            while (k < nodes.length - 2 && heights[nodes[k + 1]!]! <= e) k++;
            const own = nodes.slice(Math.min(Math.max(k - 1, 0), nodes.length - 4)).slice(0, 4), x = own.map((o) => heights[o]!);
            const shares = x.map((a, m) => x.reduce((p, c, o) => (o === m ? p : (p * (e - c)) / (a - c)), 1));
            texels.forEach(([row, column], t) => {
              const el = rowElevation(row), phi = (Math.PI * column) / 32,
                ph = phase(Math.cos(el) * Math.cos(e * RAD) * Math.cos(phi) + Math.sin(el) * Math.sin(e * RAD));
              const a = [0, 0, 0, 0], c = [0, 0, 0, 0];
              for (let ch = 0; ch < 4; ch++) {
                let s = 0, z = 0;
                for (let m = 0; m < 4; m++) {
                  s += shares[m]! * kept[name]![own[m]!]![8 * t + ch]!;
                  z += shares[m]! * kept[name]![own[m]!]![8 * t + 4 + ch]!;
                }
                const dark = night.rows[4 * row + ch]!;
                a[ch] = Math.max(d.from(s), 0) + ph * Math.max(d.from(z), 0) + dark;
                c[ch] = light[i]![8 * t + ch]! + ph * light[i]![8 * t + 4 + ch]! + dark;
              }
              const y = Math.abs(a[1]! / c[1]! - 1), v = Math.abs(a[3]! / c[3]! - 1);
              off.push(y);
              n++;
              worst = Math.max(worst, y, v);
              const uv = (q: number[]) => [(4 * q[0]!) / (q[0]! + 15 * q[1]! + 3 * q[2]!), (9 * q[1]!) / (q[0]! + 15 * q[1]! + 3 * q[2]!)];
              const [u1, v1] = uv(a) as [number, number], [u2, v2] = uv(c) as [number, number];
              colour = Math.max(colour, Math.hypot(u1 - u2, v1 - v2));
            });
          }
          off.sort((x, y) => x - y);
          cells.push(n ? `${(100 * worst).toFixed(2)}/${(100 * off[Math.floor(0.95 * n)]!).toFixed(2)}/${(1000 * colour).toFixed(1)}` : '-');
        }
        rows.push(`${name.padEnd(10)} ${String(step).padEnd(4)} ${cells.map((c) => c.padEnd(16)).join(' ')}`);
      }
    return [`${heights.length} heights; per band worst % of Y or V′ / 95 % of Y / worst 1000 Δu′v′`, `${'from'.padEnd(15)} ${bands.slice(0, -1).map((b) => String(b).padEnd(16)).join(' ')}`, ...rows];
  });
  console.log(out.join('\n'));
} finally {
  await browser.close();
  await server.close();
}
