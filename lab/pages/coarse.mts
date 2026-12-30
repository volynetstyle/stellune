// How far the sky is off when its cubic goes through fewer of the kept slices than there are: every second, every fourth,
// or with holes. Against the cubic through all of them.
import { launchChrome, openSky, startServer } from '../../checks/browser.mts';
import type { RenderState } from '../../src/render/frame.ts';

type App = { stellune: { renderer: RenderState } };
const { server, url } = await startServer(5263),
  browser = await launchChrome();
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 200 }, deviceScaleFactor: 1 });
  await page.addInitScript(() => {
    const { createBuffer } = GPUDevice.prototype;
    GPUDevice.prototype.createBuffer = function (d) {
      const more = d.usage & GPUBufferUsage.STORAGE && !(d.usage & GPUBufferUsage.MAP_READ) ? GPUBufferUsage.COPY_SRC : 0;
      return createBuffer.call(this, { ...d, usage: d.usage | more });
    };
  });
  await openSky(page, `${url}?t=2026-06-21T12:00:00Z&rate=0&lat=45&lon=0&h=0&az=270&el=20&fov=60&terrain=0&milkyway=0&labels=0`);
  const out = await page.evaluate(async () => {
    holdFrames(true);
    const { renderer: r } = (window as unknown as App).stellune,
      { device, skyMap, atmosphere } = r,
      { table } = skyMap;
    const { SLICES } = (await import('/src/render/skyTable.ts' as string)) as typeof import('../../src/render/skyTable.ts');
    const { rowElevation } = (await import('/src/physics/sight.ts' as string)) as typeof import('../../src/physics/sight.ts');
    for (let s = 0; s < SLICES.length; s += 8) {
      const encoder = device.createCommandEncoder();
      for (let i = s; i < Math.min(s + 8, SLICES.length); i++) table.ask(i, 4);
      table.make(encoder, atmosphere.group);
      device.queue.submit([encoder.finish()]);
      await device.queue.onSubmittedWorkDone();
    }
    const { size } = table.slices,
      staging = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }),
      encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(table.slices, 0, staging, 0, size);
    device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const raw = new Uint16Array(staging.getMappedRange()),
      g = atmosphere.aerosolG,
      night = atmosphere.sights(true).night.rows,
      RAD = Math.PI / 180;
    const half = (h: number) => {
      const e = (h >> 10) & 31, f = h & 1023;
      return (h & 32768 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + f / 1024) : (2 ** -14 * f) / 1024);
    };
    const scaleOf = (h: number) => 10 ** (0.42 * Math.max(0, -3 - h)) / 8;
    // Texels looked at, with what the haze is multiplied by at each height.
    const texels: [number, number][] = [];
    for (let row = 1; row < 256; row += 5) for (let column = 0; column < 33; column += 2) texels.push([row, column]);
    // Per slice and texel XYZV smooth, haze, over the scale of the slice: as light.
    const light = SLICES.map((h, s) =>
      Float64Array.from(texels.flatMap(([row, column]) => {
        const at = 8 * (s * 33 * 256 + row * 33 + column);
        return Array.from({ length: 8 }, (_, k) => half(raw[at + k]!) / scaleOf(h));
      })));
    const phase = (c: number) => {
      const g2 = g * g, d = Math.max(1 + g2 - 2 * g * c, 1e-6);
      return ((3 / (8 * Math.PI)) * (1 - g2) * (1 + c * c)) / ((2 + g2) * d * Math.sqrt(d));
    };
    // The cubic goes through light times the scale, as the app's.
    const sky = (e: number, nodes: number[], to: Float64Array) => {
      let i = 0;
      while (i < nodes.length - 2 && SLICES[nodes[i + 1]!]! <= e) i++;
      const first = Math.min(Math.max(i - 1, 0), nodes.length - 4), own = nodes.slice(first, first + 4), at = own.map((n) => SLICES[n]!);
      const fade = Math.min(1, e + 24);
      const shares = at.map((a, k) => at.reduce((p, b, m) => (m === k ? p : (p * (e - b)) / (a - b)), fade));
      const sunE = e * RAD;
      texels.forEach(([row, column], t) => {
        const el = rowElevation(row), phi = (Math.PI * column) / 32,
          p = phase(Math.cos(el) * Math.cos(sunE) * Math.cos(phi) + Math.sin(el) * Math.sin(sunE));
        for (let c = 0; c < 4; c++) {
          let sum = 0;
          // Light, not scaled: a share of a slice carries 1 / scale of the slice, as in the app.
          for (let k = 0; k < 4; k++) sum += shares[k]! * (light[own[k]!]![8 * t + c]! + p * light[own[k]!]![8 * t + 4 + c]!);
          to[4 * t + c] = Math.max(sum, 0) + night[4 * row + c]!;
        }
      });
    };
    const all = SLICES.map((_, i) => i), last = SLICES.length - 1;
    const sets: Record<string, number[]> = {
      'every 2nd': all.filter((i) => i % 2 === 0 || i === last),
      'every 3rd': all.filter((i) => i % 3 === 0 || i === last),
      'every 4th': all.filter((i) => i % 4 === 0 || i === last),
      'every 8th': all.filter((i) => i % 8 === 0 || i === last),
    };
    const bands = [-24, -18, -14, -10, -6, -3, 0, 4, 10, 30, 90];
    const exact = new Float64Array(4 * texels.length), other = new Float64Array(4 * texels.length);
    const uv = (a: Float64Array, t: number) => {
      const d = a[t]! + 15 * a[t + 1]! + 3 * a[t + 2]!;
      return [(4 * a[t]!) / d, (9 * a[t + 1]!) / d] as const;
    };
    const rows: string[] = [];
    for (const [name, nodes] of Object.entries(sets)) {
      const cells: string[] = [];
      for (let b = 0; b < bands.length - 1; b++) {
        let worst = 0, colour = 0, sum = 0, n = 0;
        const off: number[] = [];
        for (let e = bands[b]! + 0.05; e < bands[b + 1]!; e += Math.max(0.1, (bands[b + 1]! - bands[b]!) / 40)) {
          sky(e, all, exact);
          sky(e, nodes, other);
          for (let t = 0; t < exact.length; t += 4) {
            const y = Math.abs(other[t + 1]! / exact[t + 1]! - 1);
            off.push(y);
            worst = Math.max(worst, y);
            sum += y;
            n++;
            const [u, v] = uv(exact, t), [u2, v2] = uv(other, t);
            colour = Math.max(colour, Math.hypot(u - u2, v - v2));
          }
        }
        off.sort((x, y) => x - y);
        cells.push(`${bands[b]}…${bands[b + 1]}: ${(100 * worst).toFixed(2)} % (95 %: ${(100 * off[Math.floor(0.95 * n)]!).toFixed(2)}, mean ${((100 * sum) / n).toFixed(2)}) ${(1000 * colour).toFixed(1)}e-3`);
      }
      rows.push(`${name} (${nodes.length})\n  ${cells.join('\n  ')}`);
    }
    return rows;
  });
  console.log(out.join('\n'));
} finally {
  await browser.close();
  await server.close();
}
