// The sky map against the sky that it stands for. The map is mixed from skies kept for a few heights of the Sun
// (src/render/skyTable.ts), in half floats, with 33 azimuths, and the Moon's light is made of the Sun's by a matrix of
// colours (src/physics/relight.ts). Here every texel looked at is computed anew, for the very height and the very spectrum
// of its sources, by the same steps along the same line of sight. What differs is what the table costs in accuracy.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tolerance } from '../spec/semantics.ts';
import { rowElevation } from '../src/physics/sight.ts';
import type { RenderState } from '../src/render/frame.ts';
import { benign, launchChrome, openSky, root, startServer } from './browser.mts';
import { shard } from './shard.ts';
import { integrate, probeSky } from './sky-probe.ts';

type App = { stellune: { renderer: RenderState; show(query: string): Promise<void> } };
/** One place and one air, so that its tables are made once: 45° north on the meridian of Greenwich. The heights of the
 *  Sun fall anywhere between those of the slices. */
const SKIES = [
  // A summer day, its evening and its night.
  '2026-06-21T12:00:00Z',
  '2026-06-21T16:40:00Z',
  '2026-06-21T18:31:00Z',
  '2026-06-21T19:25:00Z',
  '2026-06-21T19:44:00Z',
  '2026-06-21T19:53:00Z',
  '2026-06-21T20:07:00Z',
  '2026-06-21T20:21:00Z',
  '2026-06-21T20:39:00Z',
  '2026-06-21T20:58:00Z',
  '2026-06-21T21:19:00Z',
  '2026-06-21T21:51:00Z',
  // The Sun low in winter, and a full Moon after its setting, higher and higher.
  '2026-12-23T16:03:00Z',
  '2026-12-23T16:44:00Z',
  '2026-12-23T19:10:00Z',
  // The Moon in the Earth's shadow, setting in the dawn.
  '2026-08-28T02:50:00Z',
  '2026-08-28T04:12:00Z',
  // A young Moon after the Sun, and one that has just set.
  '2026-04-19T20:20:00Z',
  '2026-04-19T21:50:00Z',
];
/** Texels: every eighth row, and azimuths all around. */
const ROWS = Array.from({ length: 32 }, (_, i) => 8 * i + 3),
  COLUMNS = Array.from({ length: 24 }, (_, i) => Math.floor((i * 512) / 24) + 5);
const directions = ROWS.flatMap((row) =>
  COLUMNS.map((column) => {
    const e = rowElevation(row),
      azimuth = ((column + 0.5) / 512) * 2 * Math.PI;
    return [Math.sin(azimuth) * Math.cos(e), Math.cos(azimuth) * Math.cos(e), Math.sin(e)];
  }),
);
/** The distance of two colours in u′v′. */
const apart = (a: number[], b: number[]) => {
  const [u, v] = [a, b].map(([x, y, z]) => {
    const sum = x! + 15 * y! + 3 * z!;
    return [(4 * x!) / sum, (9 * y!) / sum];
  }) as [number[], number[]];
  return Math.hypot(u[0]! - v[0]!, u[1]! - v[1]!);
};

const { server, url } = await startServer(5248);
const browser = await launchChrome();
/** The furthest off, and where. */
interface Worst {
  off: number;
  at: string;
}
interface Row {
  t: string;
  sun: number;
  moon?: number;
  light: Worst;
  mean: number;
  rods: Worst;
  colour: Worst;
}
const errors: string[] = [],
  rows: Row[] = [];
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 200 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  let opened = false;
  for (const t of shard(SKIES)) {
    const scene = `t=${t}&rate=0&lat=45&lon=0&h=0&az=270&el=20&fov=60&terrain=0&milkyway=0&labels=0`;
    if (opened) await page.evaluate((q) => (window as unknown as App).stellune.show(q), scene);
    else await openSky(page, `${url}?${scene}`);
    opened = true;
    assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
    const { map, night, sun, moon, sunUp } = await page.evaluate(
      async ({ rows, columns }) => {
        holdFrames(true);
        const { renderer: r } = (window as unknown as App).stellune,
          { lighting } = r.frame,
          { texture } = r.skyMap,
          { width, height } = texture,
          size = 16 * width * height;
        const buffer = r.device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        const encoder = r.device.createCommandEncoder();
        r.skyMap.fillLive(
          encoder,
          r.atmosphere.group,
          Uint32Array.from({ length: (width * height) / 64 }, (_, id) => id),
        );
        encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: 16 * width }, [width, height]);
        r.device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        const all = new Float32Array(buffer.getMappedRange());
        const map = rows.map((row) =>
          columns.map((column) => Array.from(all.subarray(4 * (row * width + column), 4 * (row * width + column) + 4))),
        );
        buffer.destroy();
        const night = r.atmosphere.sights(true).night.rows;
        return {
          map: map.flat(),
          night: rows.map((row) => Array.from(night.subarray(4 * row, 4 * row + 4))),
          sun: Math.asin(lighting.sun.direction[2]) * (180 / Math.PI),
          moon: Math.asin(lighting.moonlight[2]) * (180 / Math.PI),
          sunUp: r.frame.sunApparent[2] > 0,
        };
      },
      { rows: ROWS, columns: COLUMNS },
    );
    const bySun = await probeSky(page, directions),
      byMoon = sunUp ? undefined : await probeSky(page, directions, 'moon');
    await page.evaluate(() => holdFrames(false));
    let light: Worst = { off: 0, at: '' },
      rods = light,
      colour = light,
      sum = 0;
    const where = (i: number) =>
      `${((rowElevation(ROWS[Math.floor(i / COLUMNS.length)]!) * 180) / Math.PI).toFixed(1)}° at ${Math.round((COLUMNS[i % COLUMNS.length]! / 512) * 360)}°`;
    for (const [i, drawn] of map.entries()) {
      const own = night[Math.floor(i / COLUMNS.length)]!,
        moonlit = byMoon ? integrate(byMoon.bands[i]!) : [0, 0, 0, 0],
        whole = integrate(bySun.bands[i]!).map((v, c) => v + moonlit[c]! + own[c]!);
      const y = drawn[1]! / whole[1]! - 1,
        v = drawn[3]! / whole[3]! - 1,
        uv = apart(drawn, whole);
      sum += y;
      if (!(Math.abs(y) <= Math.abs(light.off))) light = { off: y, at: where(i) };
      if (!(Math.abs(v) <= Math.abs(rods.off))) rods = { off: v, at: where(i) };
      if (!(uv <= colour.off)) colour = { off: uv, at: where(i) };
    }
    const row: Row = { t, sun, moon: sunUp ? undefined : moon, light, mean: sum / map.length, rods, colour };
    rows.push(row);
    console.log(
      t.slice(0, 16),
      `Sun ${sun.toFixed(2)}°`,
      sunUp ? '' : `Moon ${moon.toFixed(1)}°`,
      `Y ${(100 * light.off).toFixed(2)} % (${light.at}), mean ${(100 * row.mean).toFixed(2)} %,`,
      `V′ ${(100 * rods.off).toFixed(2)} % (${rods.at}), u′v′ ${(1000 * colour.off).toFixed(2)}e-3 (${colour.at})`,
    );
  }
  mkdirSync(root + 'checks/out', { recursive: true });
  writeFileSync(root + 'checks/out/sky-table.json', JSON.stringify(rows, null, 2));
  assert.deepEqual(errors, []);
  const most = (of: (row: Row) => number) => Math.max(...rows.map((row) => Math.abs(of(row))));
  const found = { light: most((r) => r.light.off), rods: most((r) => r.rods.off), colour: most((r) => r.colour.off) };
  console.log(found);
  assert.ok(Math.max(found.light, found.rods) < tolerance('sky.radiance.table'));
  assert.ok(found.colour < tolerance('sky.radiance.table', 'colour'));
} finally {
  await browser.close();
  await server.close();
}
