// The meter reads the pixels of the scene and of the Moon only in a frame that draws them, and keeps their sums
// (shaders/meter.wgsl, `kept`). After each of a series of events the sums that it keeps are compared with those that it
// makes when they are wiped and it is told to read the same frame again. They have to be equal in every bit. Every comparison leaves the
// right sums behind, so each event is judged from a right start, and no series of them can go wrong.
//   node --experimental-strip-types checks/meter.mts
import assert from 'node:assert/strict';
import { benign, launchChrome, openSky, startServer } from './browser.mts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { View } from '../src/render/projection.ts';
import type { Options } from '../src/render/state.ts';
import type { Sky } from '../src/astro/sky.ts';

const { server, url } = await startServer(5187);
const browser = await launchChrome();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  await page.addInitScript(() => {
    const create = GPUDevice.prototype.createBuffer;
    GPUDevice.prototype.createBuffer = function (d) {
      return create.call(
        this,
        d.label === 'meter kept' ? { ...d, usage: d.usage | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST } : d,
      );
    };
  });
  await openSky(page, `${url}?t=2026-08-28T01:30:00Z&lat=50&lon=30&look=Moon&fov=2&eye=1&labels=0&rate=0&land=rogland`);
  const rows = await page.evaluate(async () => {
    const {
      renderer: r,
      sky,
      state,
    } = (
      window as unknown as {
        stellune: { renderer: RenderState & Inspected; sky: Sky; state: { view: View; options: Options } };
      }
    ).stellune;
    const { device } = r,
      { queue } = device,
      own = r.render,
      DEG = Math.PI / 180,
      DRAWN = 12;
    r.render = () => {};
    const kept = (r.display as unknown as { meterKept: GPUBuffer }).meterKept;
    // Stars that arrive between two readings would change the light of those that are not drawn, and with it the scene.
    const { stars } = r.points;
    const select = stars.select.bind(stars);
    stars.select = (...view: Parameters<typeof select>) => {
      const changed = select(...view);
      stars.drawnShare.fill(0);
      return changed;
    };
    // What the frame told the meter, and how to tell it to read again.
    let told = -1,
      again = false;
    /** The words of `kept` that the last frame uses: the scene's cells, then the Moon's from WHERE on. */
    const WHERE = 4 * 262144,
      used = [0, 0];
    const write = queue.writeBuffer.bind(queue);
    queue.writeBuffer = (
      buffer: GPUBuffer,
      offset: number,
      data: GPUAllowSharedBufferSource,
      ...rest: [number?, number?]
    ) => {
      if (buffer.label === 'meter' || buffer.label === 'meter of colours') {
        const words = new Uint32Array((ArrayBuffer.isView(data) ? data.buffer : data) as ArrayBuffer);
        told = words[DRAWN]!;
        used[buffer.label === 'meter' ? 0 : 1] = 4 * words[0]! * words[1]!;
        if (again) words[DRAWN] = 1;
      }
      write(buffer, offset, data as GPUAllowSharedBufferSource, ...rest);
    };
    const sums = async () => {
      const staging = device.createBuffer({
        size: kept.size,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(kept, 0, staging, 0, kept.size);
      queue.submit([encoder.finish()]);
      await staging.mapAsync(GPUMapMode.READ);
      const words = new Uint32Array(staging.getMappedRange()).slice();
      staging.destroy();
      return words;
    };
    const moon = { azimuth: state.view.azimuth, elevation: state.view.elevation, fov: 2 * DEG },
      away = { ...moon, azimuth: moon.azimuth + 0.5 };
    const low = { ...moon, elevation: 2 * DEG, fov: 5 * DEG };
    const { options } = state;
    const rows: {
      event: string;
      read: number;
      drawn: number;
      redrawn: number;
      lunar: boolean;
      wrong: number;
      changed: number;
    }[] = [];
    let last = await sums(),
      clock = 10;
    const frame = async (event: string, view: View, of = options, dt = 0.1, scale = 1) => {
      const version = r.sceneVersion;
      clock += 0.1;
      told = -1;
      used.fill(0);
      own.call(r, sky, view, of, dt, clock, scale);
      const read = told,
        drawn = r.sceneVersion - version,
        now = await sums();
      const wipe = device.createCommandEncoder();
      wipe.clearBuffer(kept);
      queue.submit([wipe.finish()]);
      again = true;
      own.call(r, sky, view, of, 0, clock, scale);
      again = false;
      const right = await sums(),
        redrawn = r.sceneVersion - version - drawn;
      const differ = (a: Uint32Array, b: Uint32Array) =>
        a.reduce((n, v, i) => n + (v === b[i] || i >= (i < WHERE ? used[0]! : WHERE + used[1]!) ? 0 : 1), 0);
      rows.push({
        event,
        read,
        drawn,
        redrawn,
        lunar: r.scene.lunar,
        wrong: differ(now, right),
        changed: differ(last, right),
      });
      last = right;
    };
    r.readapt();
    await frame('the Moon', moon);
    for (let i = 0; i < 3; i++) await frame('still', moon);
    await frame('the eye adapts for a second', moon, options, 1);
    await frame('pan', { ...moon, azimuth: moon.azimuth + 0.2 * DEG });
    await frame('still after the pan', { ...moon, azimuth: moon.azimuth + 0.2 * DEG });
    await frame('zoom', { ...moon, fov: 0.6 * DEG });
    await frame('still after the zoom', { ...moon, fov: 0.6 * DEG });
    await frame('a sky without the Moon', away);
    await frame('still without the Moon', away);
    await frame('back to the Moon', moon);
    await frame('the naked eye', { ...moon, fov: 60 * DEG });
    await frame('still with the naked eye', { ...moon, fov: 60 * DEG });
    await frame('the Moon again', moon);
    await frame('smaller targets', moon, options, 0.1, 0.5);
    await frame('still in smaller targets', moon, options, 0.1, 0.5);
    await frame('full targets', moon);
    await frame('no ground', low, { ...options, terrain: false });
    await frame('the ground', low);
    await frame('still before the ground', low);
    await frame('another calibration of the eye', low, { ...options, mesopic: !options.mesopic });
    r.invalidateSky();
    await frame('another map of the sky', low);
    r.readapt();
    await frame('the eye starts anew', low);
    await frame('still at the end', low);
    queue.writeBuffer = write;
    r.render = own;
    return rows;
  });
  assert.deepEqual(errors, []);
  console.table(rows);
  for (const row of rows) {
    assert.equal(row.wrong, 0, `${row.event}: ${row.wrong} values kept are not those of the frame`);
    assert.equal(row.redrawn, 0, `${row.event}: the scene was drawn again between the two readings`);
    if (row.read >= 0)
      assert.equal(
        row.read,
        row.drawn,
        `${row.event}: the meter reads the scene when it has been drawn, and only then`,
      );
    if (row.event.startsWith('still')) assert.equal(row.drawn, 0, `${row.event}: the scene was drawn`);
  }
  // The test sees something: with other pixels there are other sums.
  for (const event of ['pan', 'zoom', 'back to the Moon', 'the ground', 'smaller targets'])
    assert.ok(rows.find((row) => row.event === event)!.changed > 100, `${event} changes nothing`);
  assert.ok(rows.some((row) => row.lunar && !row.drawn) && rows.some((row) => !row.lunar && !row.drawn));
} finally {
  await browser.close();
  await server.close();
}
console.log('ok');
